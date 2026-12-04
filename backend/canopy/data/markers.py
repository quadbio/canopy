"""Marker genes from scanpy's `rank_genes_groups` (issue #4): found in a table's `uns`, read
from the source file or a converted store (SPEC §4.7).

A result is any `uns` entry holding `names` (one field per group, genes ranked best first) and
`params` with a `groupby`, whatever its key (`key_added`). Its other fields (`scores`,
`logfoldchanges`, `pvals`, `pvals_adj`; `pts`, `pts_rest` as gene × group tables) are read when
present. Only the first MARKER_DEPTH genes per group are read; genes not in the table's var (a
result computed on `raw`) are skipped. Gene positions refer to the var of the table served (the
store's when converted).

In a store, `tables/<t>/uns/canopy/markers` holds one dict group per result ("0", "1", …): the
result's description in its attributes, `genes` (int32, groups × depth, -1 after the last gene),
`ranks` (int32, each gene's rank in the result, 0 after the last) and one float32 array per
field (NaN where missing). The group without children says the
source has none, so it is not looked for again. Written by conversions, and once by the server
for stores converted before (atomically: built beside it, then renamed; not in the table's
consolidated metadata, so it is read without it).
"""

from __future__ import annotations

import os
import shutil
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import zarr

from canopy.logs import get_logger

MARKER_DEPTH = 100  # genes kept per group (the browser lists 50)
VALUE_FIELDS = ("scores", "logfoldchanges", "pvals_adj", "pvals")
TABLE_FIELDS = ("pts", "pts_rest")
MAX_RESULTS = 16  # results read per table
MAX_GROUPS = 1000  # groups read per result
STORE_GROUP = ("uns", "canopy", "markers")
_TMP_PREFIX = ".markers-tmp-"

log = get_logger("canopy.markers")


@dataclass
class MarkerResult:
    key: str  # the uns key (e.g. rank_genes_groups)
    groupby: str
    method: str | None
    reference: str | None  # "rest" or a group
    groups: list[str]
    genes: np.ndarray  # int32 (groups × depth): positions in the served var, -1 after the last
    # int32 (groups × depth): each gene's rank in the result (1 = best, among named rows), 0
    # after the last; the ranks of genes left out are the gaps
    ranks: np.ndarray
    values: dict[str, np.ndarray] = field(default_factory=dict)  # float32 (groups × depth)
    skipped: list[int] = field(default_factory=list)  # per group: top genes not in var

    @property
    def fields(self) -> list[str]:
        return [f for f in (*VALUE_FIELDS, *TABLE_FIELDS) if f in self.values]


def _text(v: Any) -> str:
    if isinstance(v, bytes):
        return v.decode("utf-8", "replace")
    if isinstance(v, np.ndarray) and v.shape == ():
        return _text(v.item())
    return str(v)


def _opt_text(v: Any) -> str | None:
    return None if v is None else _text(v)


def _is_group(node: Any) -> bool:
    return hasattr(node, "keys") and not hasattr(node, "dtype")


def _attr(node: Any, name: str) -> str | None:
    v = node.attrs.get(name)
    return None if v is None else _text(v)


def _params(node: Any) -> dict[str, Any] | None:
    from anndata.io import read_elem

    if "params" not in node or "names" not in node:
        return None
    p = node["params"]
    if not _is_group(p) or "groupby" not in p:
        return None
    out = read_elem(p)
    return out if isinstance(out, dict) else None


def _decode(values: Any) -> list[str]:
    return [_text(x) for x in np.asarray(values, dtype=object)]


def _frame_columns(node: Any) -> list[str]:
    """The columns of an anndata data frame group, in their order."""
    order = node.attrs.get("column-order", [])
    return [_text(c) for c in np.atleast_1d(np.asarray(order, dtype=object))]


def _column_rows(node: Any, rows: np.ndarray | int) -> np.ndarray | None:
    """Rows of one data frame column without reading the rest: `rows` = the first n, or sorted
    unique positions. Plain arrays and categoricals; other encodings: None (left out)."""
    if not _is_group(node):
        if isinstance(rows, int):
            return np.asarray(node[: min(rows, node.shape[0])])
        return np.asarray(node[rows]) if len(rows) else np.zeros(0)
    kind = _attr(node, "encoding-type")
    if kind in ("string-array", "nullable-string-array") or (
        kind is None and hasattr(node, "keys") and "values" in node
    ):
        # strings stored as a group: read whole (a column of names, as long as the var)
        from anndata.io import read_elem

        whole = np.asarray(read_elem(node), dtype=object)
        return whole[:rows] if isinstance(rows, int) else whole[rows]
    if kind == "categorical" and "codes" in node:
        codes = (
            np.asarray(node["codes"][: min(rows, node["codes"].shape[0])])
            if isinstance(rows, int)
            else np.asarray(node["codes"][rows])
        )
        from anndata.io import read_elem

        cats = np.asarray(read_elem(node["categories"]), dtype=object)
        return np.array([cats[c] if c >= 0 else "nan" for c in codes], dtype=object)
    return None


def _top_rows(node: Any, depth: int) -> pd.DataFrame | None:
    """The first `depth` rows of a per-group field: a rec-array (h5py compound or zarr
    structured array) or a data frame group (only those rows and at most MAX_GROUPS columns
    are read), as a frame with one column per group."""
    if _is_group(node):
        if _attr(node, "encoding-type") != "dataframe":
            return None
        out = {}
        for c in _frame_columns(node)[:MAX_GROUPS]:
            if c not in node:
                continue
            v = _column_rows(node[c], depth)
            if v is not None:
                out[c] = v
        return pd.DataFrame(out) if out else None
    names = getattr(node.dtype, "names", None)
    if not names:
        return None
    rows = np.asarray(node[: min(depth, node.shape[0])])
    return pd.DataFrame({_text(n): rows[n] for n in names[:MAX_GROUPS]})


def _gene_values(
    node: Any, groups: list[str], wanted: list[list[str]], depth: int
) -> np.ndarray | None:
    """`pts` / `pts_rest` (a genes × groups data frame) at the marker genes only: the index is
    read, then for each group just the rows of its genes. groups × depth, NaN where missing."""
    if not _is_group(node) or _attr(node, "encoding-type") != "dataframe":
        return None
    index_key = _attr(node, "_index") or "_index"
    if index_key not in node:
        return None
    first: dict[str, int] = {}
    from anndata.io import read_elem

    for i, name in enumerate(_decode(read_elem(node[index_key]))):  # the gene names only
        first.setdefault(name, i)
    columns = set(_frame_columns(node))
    out = np.full((len(groups), depth), np.nan, dtype=np.float32)
    for g, group in enumerate(groups):
        if group not in columns or group not in node:
            continue
        at = [first.get(n, -1) for n in wanted[g]]
        rows = np.unique([a for a in at if a >= 0])
        v = _column_rows(node[group], rows)
        if v is None:
            continue
        got = dict(
            zip(
                rows.tolist(),
                pd.to_numeric(pd.Series(v), errors="coerce").to_numpy(np.float64),
                strict=False,
            )
        )
        out[g, : len(at)] = [got.get(a, np.nan) for a in at]
    return out


def _read_result(
    key: str, node: Any, positions: dict[str, list[int]], depth: int
) -> MarkerResult | None:
    params = _params(node)
    if params is None:
        return None
    names = _top_rows(node["names"], depth)
    if names is None or names.empty:
        return None
    groups = [str(c) for c in names.columns]
    n = len(groups)
    genes = np.full((n, depth), -1, dtype=np.int32)
    ranks = np.zeros((n, depth), dtype=np.int32)
    keep: list[np.ndarray] = []  # per group: rows kept (genes in var), in rank order
    kept_names: list[list[str]] = []
    skipped: list[int] = []
    for g, col in enumerate(names.columns):
        rows, pos, rk, nm = [], [], [], []
        seen: dict[str, int] = {}
        named = 0  # rank among real names (rank_genes_groups_filter leaves NaN in place)
        missing = 0
        for r, raw in enumerate(names[col]):
            name = _text(raw)
            if name in ("nan", "", "None"):
                continue
            named += 1
            # a name the var holds several times: its k-th mention is the k-th gene of that
            # name, so two rows never point at one gene (which one is which cannot be known)
            k = seen.get(name, 0)
            seen[name] = k + 1
            at = positions.get(name, [])
            if k >= len(at):
                missing += 1
                continue
            rows.append(r)
            pos.append(at[k])
            rk.append(named)
            nm.append(name)
        genes[g, : len(pos)] = pos
        ranks[g, : len(rk)] = rk
        keep.append(np.asarray(rows, dtype=np.int64))
        kept_names.append(nm)
        skipped.append(missing)
    values: dict[str, np.ndarray] = {}
    for f in VALUE_FIELDS:
        if f not in node:
            continue
        rows_f = _top_rows(node[f], depth)
        if rows_f is None or [str(c) for c in rows_f.columns] != groups:
            continue
        arr = np.full((n, depth), np.nan, dtype=np.float32)
        for g, col in enumerate(rows_f.columns):
            col_v = pd.to_numeric(pd.Series(rows_f[col]), errors="coerce").to_numpy(
                dtype=np.float64
            )
            sel = keep[g][keep[g] < len(col_v)]
            arr[g, : len(sel)] = col_v[sel]
        values[f] = arr
    for f in TABLE_FIELDS:
        if f not in node:
            continue
        try:
            arr_t = _gene_values(node[f], groups, kept_names, depth)
        except Exception as e:  # noqa: BLE001 - an unreadable optional field is left out
            log.warning("markers_field_unreadable", error_type=type(e).__name__)
            continue
        if arr_t is not None:
            values[f] = arr_t
    return MarkerResult(
        key=key,
        groupby=_text(params["groupby"]),
        method=_opt_text(params.get("method")),
        reference=_opt_text(params.get("reference")),
        groups=groups,
        genes=genes,
        ranks=ranks,
        values=values,
        skipped=skipped,
    )


def var_positions(var_index: list[str]) -> dict[str, list[int]]:
    """Gene name → its positions in var, in order."""
    out: dict[str, list[int]] = {}
    for i, name in enumerate(var_index):
        out.setdefault(name, []).append(i)
    return out


def read_bytes_estimate(n_vars: int) -> int:
    """Peak memory of reading a table's results: the gene list and indexes of `pts` frames
    (names), and at most MAX_RESULTS × MAX_GROUPS × MARKER_DEPTH values per field."""
    return 400 * n_vars + MAX_GROUPS * MARKER_DEPTH * (8 * 8 + 64) + (64 << 20)


def find_in_uns(uns: Any, var_index: list[str], depth: int = MARKER_DEPTH) -> list[MarkerResult]:
    """Marker results in a table's `uns` group (h5py or zarr; None: none). A result that cannot
    be read is logged (`markers_unreadable`, its error type only) and left out."""
    if uns is None:
        return []
    positions = var_positions(var_index)
    out: list[MarkerResult] = []
    for key in sorted(uns.keys()):
        if len(out) >= MAX_RESULTS:
            log.warning("markers_capped", limit=MAX_RESULTS)
            break
        node = uns[key]
        if not _is_group(node) or "names" not in node or "params" not in node:
            continue
        try:
            r = _read_result(str(key), node, positions, depth)
        except Exception as e:  # noqa: BLE001 - one bad result does not hide the others
            log.warning("markers_unreadable", error_type=type(e).__name__)
            continue
        if r is not None:
            out.append(r)
    return out


# --------------------------------------------------------------------------- converted stores
def write_group(canopy: zarr.Group, results: list[MarkerResult]) -> None:
    """`results` as `markers` in a table's `uns/canopy` group (an empty group: none)."""
    from canopy.contract.write import ANNDATA_ARRAY, ANNDATA_DICT, anndata_dict_group, array

    if "markers" in canopy:
        del canopy["markers"]
    g = anndata_dict_group(canopy, "markers")
    g.attrs.update({"canopy": {"markers": len(results)}})
    for k, r in enumerate(results):
        rg = g.require_group(str(k))
        rg.attrs.update(ANNDATA_DICT)
        rg.attrs.update(
            {
                "canopy": {
                    "key": r.key,
                    "groupby": r.groupby,
                    "method": r.method,
                    "reference": r.reference,
                    "groups": r.groups,
                    "fields": r.fields,
                    "skipped": r.skipped,
                }
            }
        )
        array(rg, "genes", r.genes.astype(np.int32), attrs=ANNDATA_ARRAY)
        array(rg, "ranks", r.ranks.astype(np.int32), attrs=ANNDATA_ARRAY)
        for f, v in r.values.items():
            array(rg, f, v.astype(np.float32), attrs=ANNDATA_ARRAY)


def read_store(table: Path) -> list[MarkerResult] | None:
    """The markers of a converted table (`tables/<t>` folder); None when the store has none
    written yet (converted before contract 0.3)."""
    path = table.joinpath(*STORE_GROUP)
    if not (path / "zarr.json").is_file():
        return None
    g: Any = zarr.open_group(path, mode="r", use_consolidated=False)
    out: list[MarkerResult] = []
    for k in range(int(dict(g.attrs).get("canopy", {}).get("markers", 0))):
        rg: Any = g[str(k)]
        a: dict[str, Any] = dict(rg.attrs)["canopy"]
        values = {f: np.asarray(rg[f][...]) for f in a.get("fields", []) if f in rg}
        out.append(
            MarkerResult(
                key=str(a["key"]),
                groupby=str(a["groupby"]),
                method=a.get("method"),
                reference=a.get("reference"),
                groups=[str(x) for x in a["groups"]],
                genes=np.asarray(rg["genes"][...]),
                ranks=_ranks(rg),
                values=values,
                skipped=[int(x) for x in a.get("skipped", [])],
            )
        )
    return out


def _ranks(rg: Any) -> np.ndarray:
    """A result's `ranks`; a group written by a development build before ranks existed: the
    order of its genes."""
    if "ranks" in rg:
        return np.asarray(rg["ranks"][...])
    genes = np.asarray(rg["genes"][...])
    return np.where(genes >= 0, np.arange(1, genes.shape[1] + 1), 0).astype(np.int32)


_write_locks: dict[str, threading.Lock] = {}
_write_guard = threading.Lock()


def add_to_store(table: Path, results: list[MarkerResult]) -> bool:
    """Write `results` into a converted table that has no markers yet: built in a hidden folder
    beside, then renamed into place, so readers never see half a group. False when another
    writer came first, the store is gone, or an incomplete `markers` folder younger than an
    hour is in the way (logged); an older one is removed first."""
    parent = table.joinpath(*STORE_GROUP[:-1])
    final = parent / STORE_GROUP[-1]
    with _write_guard:
        lock = _write_locks.setdefault(str(final), threading.Lock())
    try:
        with lock:
            if (final / "zarr.json").exists():
                return False
            if not (parent / "zarr.json").is_file():
                return False
            _clear_stale(parent)
            if final.exists():
                # left by hand (a copy, an interrupted rsync): in the way of the rename
                if time.time() - final.stat().st_mtime > STALE_S:
                    shutil.rmtree(final, ignore_errors=True)
                if final.exists():
                    log.warning("markers_incomplete_folder")
                    return False
            tmp = parent / f"{_TMP_PREFIX}{uuid.uuid4().hex[:12]}"
            try:
                root = zarr.open_group(tmp, mode="w", zarr_format=3)
                write_group(root, results)
                os.rename(tmp / "markers", final)
            except OSError:
                if (final / "zarr.json").exists():
                    return False
                raise
            finally:
                shutil.rmtree(tmp, ignore_errors=True)
    finally:
        with _write_guard:
            _write_locks.pop(str(final), None)
    return True


STALE_S = 3600.0  # a leftover of a write older than this died with its writer


def _clear_stale(parent: Path, age_s: float = STALE_S) -> None:
    """Folders left by a write that died (older than an hour)."""
    now = time.time()
    try:
        entries = list(parent.iterdir())
    except OSError:
        return
    for p in entries:
        if p.name.startswith(_TMP_PREFIX):
            try:
                if now - p.stat().st_mtime > age_s:
                    shutil.rmtree(p, ignore_errors=True)
            except OSError:
                pass
