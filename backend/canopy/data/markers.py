"""Marker genes from scanpy's `rank_genes_groups` (issue #4): found in a table's `uns`, read
from the source file or a converted store (SPEC §4.7).

A result is any `uns` entry holding `names` (one field per group, genes ranked best first) and
`params` with a `groupby`, whatever its key (`key_added`). Its other fields (`scores`,
`logfoldchanges`, `pvals`, `pvals_adj`; `pts`, `pts_rest` as gene × group tables) are read when
present. Only the first MARKER_DEPTH genes per group are read; genes not in the table's var (a
result computed on `raw`) are skipped. Gene positions refer to the var of the table served (the
store's when converted).

In a store, `tables/<t>/uns/canopy/markers` holds one dict group per result ("0", "1", …): the
result's description in its attributes, `genes` (int32, groups × depth, -1 after the last gene)
and one float32 array per field (NaN where missing). The group without children says the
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


def _top_rows(node: Any, depth: int) -> pd.DataFrame | None:
    """The first `depth` rows of a per-group field: a rec-array (h5py compound or zarr
    structured array) or a data frame, as a frame with one column per group."""
    from anndata.io import read_elem

    if _is_group(node):
        df = read_elem(node)
        return df.iloc[:depth] if isinstance(df, pd.DataFrame) else None
    names = getattr(node.dtype, "names", None)
    if not names:
        return None
    rows = np.asarray(node[: min(depth, node.shape[0])])
    return pd.DataFrame({_text(n): rows[n] for n in names[:MAX_GROUPS]})


def _gene_table(node: Any) -> pd.DataFrame | None:
    """`pts` / `pts_rest`: genes × groups (index: gene names)."""
    from anndata.io import read_elem

    try:
        df = read_elem(node)
    except Exception:  # noqa: BLE001 - an unreadable optional field is left out
        return None
    return df if isinstance(df, pd.DataFrame) else None


def _read_result(key: str, node: Any, positions: dict[str, int], depth: int) -> MarkerResult | None:
    params = _params(node)
    if params is None:
        return None
    names = _top_rows(node["names"], depth)
    if names is None or names.empty:
        return None
    groups = [str(c) for c in names.columns]
    n = len(groups)
    genes = np.full((n, depth), -1, dtype=np.int32)
    keep: list[np.ndarray] = []  # per group: rows kept (genes in var), in rank order
    skipped: list[int] = []
    for g, col in enumerate(names.columns):
        rows, pos = [], []
        for r, name in enumerate(names[col]):
            p = positions.get(_text(name))
            if p is not None:
                rows.append(r)
                pos.append(p)
        genes[g, : len(pos)] = pos
        keep.append(np.asarray(rows, dtype=np.int64))
        # names filtered out by rank_genes_groups_filter are NaN: not counted as skipped
        skipped.append(
            sum(1 for x in names[col] if _text(x) not in ("nan", "") and _text(x) not in positions)
        )
    values: dict[str, np.ndarray] = {}
    for f in VALUE_FIELDS:
        if f not in node:
            continue
        rows_f = _top_rows(node[f], depth)
        if rows_f is None or len(rows_f.columns) != n:
            continue
        arr = np.full((n, depth), np.nan, dtype=np.float32)
        for g, col in enumerate(rows_f.columns):
            col_v = pd.to_numeric(rows_f[col], errors="coerce").to_numpy(dtype=np.float64)
            k = keep[g][keep[g] < len(col_v)]
            arr[g, : len(k)] = col_v[k]
        values[f] = arr
    for f in TABLE_FIELDS:
        if f not in node:
            continue
        df = _gene_table(node[f])
        if df is None:
            continue
        df.index = df.index.map(_text)
        df.columns = df.columns.map(_text)
        arr = np.full((n, depth), np.nan, dtype=np.float32)
        for g, col in enumerate(names.columns):
            if str(col) not in df.columns:
                continue
            s = pd.to_numeric(df[str(col)], errors="coerce")
            s = s[~s.index.duplicated()]
            gene_names = [_text(x) for x in names[col].iloc[keep[g]]]
            arr[g, : len(gene_names)] = s.reindex(gene_names).to_numpy(dtype=np.float64)
        values[f] = arr
    return MarkerResult(
        key=key,
        groupby=_text(params["groupby"]),
        method=_opt_text(params.get("method")),
        reference=_opt_text(params.get("reference")),
        groups=groups,
        genes=genes,
        values=values,
        skipped=skipped,
    )


def var_positions(var_index: list[str]) -> dict[str, int]:
    """Gene name → its first position in var."""
    out: dict[str, int] = {}
    for i, name in enumerate(var_index):
        out.setdefault(name, i)
    return out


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
                values=values,
                skipped=[int(x) for x in a.get("skipped", [])],
            )
        )
    return out


_write_locks: dict[str, threading.Lock] = {}
_write_guard = threading.Lock()


def add_to_store(table: Path, results: list[MarkerResult]) -> bool:
    """Write `results` into a converted table that has no markers yet: built in a hidden folder
    beside, then renamed into place, so readers never see half a group. False when another
    writer came first (or the store is gone)."""
    parent = table.joinpath(*STORE_GROUP[:-1])
    final = parent / STORE_GROUP[-1]
    with _write_guard:
        lock = _write_locks.setdefault(str(final), threading.Lock())
    with lock:
        if (final / "zarr.json").exists():
            return False
        if not (parent / "zarr.json").is_file():
            return False
        _clear_stale(parent)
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
    with _write_guard:
        _write_locks.pop(str(final), None)
    return True


def _clear_stale(parent: Path, age_s: float = 3600) -> None:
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
