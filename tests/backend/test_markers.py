"""Marker genes from scanpy's rank_genes_groups (issue #4): read from files and stores, kept by
conversions, added once to stores converted before contract 0.3."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pytest
import zarr
from fastapi.testclient import TestClient
from test_datasets import client_for

from canopy.catalog import entry_id
from canopy.config import Config
from canopy.contract import validate_store
from canopy.contract.write import consolidate
from canopy.convert.anndata import TABLE, ConvertOptions, convert_anndata, store_dir
from canopy.data import markers
from canopy.inspect import inspect_path
from canopy.synth.demo import write_demo


@pytest.fixture(scope="module")
def demo_file(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return write_demo(tmp_path_factory.mktemp("demo") / "demo.h5ad", n_obs=1500, n_vars=200)


def _client(cfg: Config, demo_file: Path, name: str = "demo.h5ad") -> tuple[TestClient, str]:
    shutil.copy(demo_file, cfg.data_roots[0].path / name)
    return client_for(cfg), entry_id("data", name)


def test_results_are_listed_with_their_column_checked(cfg: Config, demo_file: Path) -> None:
    c, id = _client(cfg, demo_file)
    r = c.get(f"/api/datasets/{id}/markers")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["available"]
    by = {x["key"]: x for x in body["results"]}
    assert set(by) == {
        "rank_genes_groups",
        "rank_genes_groups_leiden_old",
        "rank_genes_groups_before_qc",
    }
    main = by["rank_genes_groups"]
    assert main["groupby"] == "cell_type" and main["method"] == "t-test"
    assert main["reference"] == "rest" and main["column"] == "categories"
    assert main["missing_groups"] == [] and main["groups"][0] == "T cell"
    assert set(main["fields"]) == {"scores", "logfoldchanges", "pvals", "pvals_adj", "pts"}
    assert by["rank_genes_groups_leiden_old"]["column"] == "missing"
    assert by["rank_genes_groups_before_qc"]["missing_groups"] == ["Doublet"]


def test_a_group_lists_its_top_genes_without_genes_missing_from_x(
    cfg: Config, demo_file: Path
) -> None:
    c, id = _client(cfg, demo_file)
    sets = {x["key"]: x for x in c.get(f"/api/datasets/{id}/markers").json()["results"]}
    k = sets["rank_genes_groups"]["id"]
    body = c.get(f"/api/datasets/{id}/markers/{k}", params={"group": "T cell"}).json()
    genes = body["genes"]
    assert len(genes) == 50
    # the best gene of the file ("RawOnlyGene1") is not in the matrix: skipped and counted
    assert body["skipped"] == 1 and all(g["name"] != "RawOnlyGene1" for g in genes)
    assert genes[0]["name"].startswith("Tcell_m")
    scores = [g["values"]["scores"] for g in genes]
    assert all(a >= b for a, b in zip(scores, scores[1:], strict=False))
    assert 0 <= genes[0]["values"]["pts"] <= 1
    # the names are what colouring takes: names of the gene list
    names = c.get(f"/api/datasets/{id}/genes").json()["names"]
    assert all(g["name"] in names for g in genes)
    n = c.get(f"/api/datasets/{id}/markers/{k}", params={"group": "T cell", "n": 5}).json()
    assert [g["name"] for g in n["genes"]] == [g["name"] for g in genes[:5]]
    bad = c.get(f"/api/datasets/{id}/markers/{k}", params={"group": "nope"})
    assert bad.status_code == 404 and bad.json()["detail"]["code"] == "unknown_group"
    bad = c.get(f"/api/datasets/{id}/markers/99", params={"group": "T cell"})
    assert bad.status_code == 404 and bad.json()["detail"]["code"] == "unknown_marker_result"


def test_a_dataset_without_results_has_none(cfg: Config) -> None:
    from test_datasets import tiny

    tiny(cfg.data_roots[0].path / "tiny.h5ad")
    c = client_for(cfg)
    body = c.get(f"/api/datasets/{entry_id('data', 'tiny.h5ad')}/markers").json()
    assert body == {"available": True, "reason": None, "results": []}


def test_old_anndata_layouts_offer_no_markers(cfg: Config) -> None:
    from legacy_h5ad import write_v07

    write_v07(cfg.data_roots[0].path / "old.h5ad")
    c = client_for(cfg)
    body = c.get(f"/api/datasets/{entry_id('data', 'old.h5ad')}/markers").json()
    assert body["available"] is False and body["reason"] == "legacy_layout"


def test_the_reader_reads_zarr_like_h5ad(tmp_path: Path, demo_file: Path) -> None:
    import anndata as ad
    import h5py

    a = ad.read_h5ad(demo_file)
    a.write_zarr(tmp_path / "demo.zarr")
    var = [str(x) for x in a.var_names]
    with h5py.File(demo_file) as f:
        from_h5 = markers.find_in_uns(f["uns"], var)
    from_zarr = markers.find_in_uns(zarr.open_group(tmp_path / "demo.zarr", mode="r")["uns"], var)
    assert [r.key for r in from_h5] == [r.key for r in from_zarr]
    for x, y in zip(from_h5, from_zarr, strict=True):
        np.testing.assert_array_equal(x.genes, y.genes)
        for f in x.values:
            np.testing.assert_allclose(x.values[f], y.values[f], equal_nan=True)


def test_conversion_keeps_the_markers(tmp_path: Path, demo_file: Path) -> None:
    fp = inspect_path(demo_file)
    r = convert_anndata(demo_file, fp, tmp_path / "cache", ConvertOptions(), lambda s, f: None)
    rep = validate_store(r.store, deep=True)
    assert rep.ok, rep.errors
    stored = markers.read_store(r.store / "tables" / TABLE)
    assert stored is not None and [m.key for m in stored] == sorted(m.key for m in stored)
    import anndata as ad
    import h5py

    var = [str(x) for x in ad.read_h5ad(demo_file, backed="r").var_names]
    with h5py.File(demo_file) as f:
        direct = markers.find_in_uns(f["uns"], var)
    for x, y in zip(direct, stored, strict=True):
        assert (x.key, x.groupby, x.groups, x.skipped) == (y.key, y.groupby, y.groups, y.skipped)
        np.testing.assert_array_equal(x.genes, y.genes)


def test_a_store_converted_before_gets_the_markers_once(cfg: Config, demo_file: Path) -> None:
    from test_convert import _wait

    c, id = _client(cfg, demo_file)
    job = c.post(f"/api/datasets/{id}/convert", json={}).json()
    assert _wait(c, job["id"], c.app)["state"] == "done"
    store = next(p.parent for p in cfg.cache_dir.rglob("manifest.json"))
    # as a contract 0.2 store: no markers group, consolidated without it
    table = store / "tables" / TABLE
    shutil.rmtree(table / "uns" / "canopy" / "markers")
    consolidate(table)
    consolidate(store)
    manifest = json.loads((store / "manifest.json").read_text())
    manifest["contract_version"] = "0.2.0"
    (store / "manifest.json").write_text(json.dumps(manifest))
    assert validate_store(store).ok
    assert markers.read_store(table) is None

    meta = c.get(f"/api/datasets/{id}/meta").json()
    assert meta["mode"] == "converted"
    body = c.get(f"/api/datasets/{id}/markers").json()
    assert len(body["results"]) == 3
    written = markers.read_store(table)
    assert written is not None and len(written) == 3
    # valid: the late group is outside the consolidated metadata on purpose
    rep = validate_store(store, deep=True)
    assert rep.ok, rep.errors
    assert not [p for p in (table / "uns" / "canopy").iterdir() if p.name.startswith(".markers")]
    # a second writer finds it there
    assert markers.add_to_store(table, written) is False
    k = body["results"][0]["id"]
    g = body["results"][0]["groups"][0]
    assert c.get(f"/api/datasets/{id}/markers/{k}", params={"group": g}).status_code == 200


def test_a_source_without_results_leaves_an_empty_group(tmp_path: Path) -> None:
    from test_datasets import tiny

    tiny(tmp_path / "tiny.h5ad")
    fp = inspect_path(tmp_path / "tiny.h5ad")
    r = convert_anndata(
        tmp_path / "tiny.h5ad", fp, tmp_path / "cache", ConvertOptions(), lambda s, f: None
    )
    assert markers.read_store(r.store / "tables" / TABLE) == []
    assert validate_store(r.store).ok


def test_a_0_3_store_without_markers_is_invalid(tmp_path: Path) -> None:
    from test_datasets import tiny

    tiny(tmp_path / "tiny.h5ad")
    fp = inspect_path(tmp_path / "tiny.h5ad")
    r = convert_anndata(
        tmp_path / "tiny.h5ad", fp, tmp_path / "cache", ConvertOptions(), lambda s, f: None
    )
    table = r.store / "tables" / TABLE
    shutil.rmtree(table / "uns" / "canopy" / "markers")
    consolidate(table)
    consolidate(r.store)
    rep = validate_store(r.store)
    assert not rep.ok and any("markers missing" in e for e in rep.errors)
    assert store_dir(tmp_path / "cache", fp.dataset_id) == r.store


# ---------------------------------------------------------------- review I345 (batch R12)
def _rgg(names: dict[str, list[str]], groupby: str = "cluster", frame: bool = False) -> dict:
    """A small rank_genes_groups result; `frame`: names as a data frame (not a rec-array)."""
    import pandas as pd

    n = max(len(v) for v in names.values())
    cols = {g: v + ["nan"] * (n - len(v)) for g, v in names.items()}
    scores = {g: np.linspace(10, 1, n).astype(np.float32) for g in names}
    rec = lambda d: np.rec.fromarrays(list(d.values()), names=list(d.keys()))  # noqa: E731
    return {
        "params": {"groupby": groupby, "reference": "rest", "method": "wilcoxon"},
        "names": pd.DataFrame(cols)
        if frame
        else rec({g: np.array(v, dtype=object) for g, v in cols.items()}),
        "scores": rec(scores),
    }


def _small(path: Path, var: list[str], uns: dict, obs_kind: str = "categorical") -> None:
    import anndata as ad
    import pandas as pd

    a = ad.AnnData(X=np.ones((6, len(var)), dtype=np.float32))
    a.var_names = var
    labels = ["a", "b", "a", "b", "a", "b"]
    a.obs["cluster"] = pd.Categorical(labels) if obs_kind == "categorical" else labels
    a.uns["rank_genes_groups"] = uns
    path.parent.mkdir(parents=True, exist_ok=True)
    a.write_h5ad(path)


def test_duplicate_names_point_at_different_genes(cfg: Config) -> None:
    import warnings

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # anndata warns about the non-unique var names
        _small(
            cfg.data_roots[0].path / "dup.h5ad",
            ["A", "A", "B"],
            _rgg({"a": ["A", "A", "B"], "b": ["B"]}),
        )
    c = client_for(cfg)
    id = entry_id("data", "dup.h5ad")
    body = c.get(f"/api/datasets/{id}/markers/0", params={"group": "a"}).json()
    assert [g["name"] for g in body["genes"]] == ["A", "A-1", "B"]
    assert [g["rank"] for g in body["genes"]] == [1, 2, 3]


def test_filtered_names_and_genes_not_in_x_leave_rank_gaps(cfg: Config) -> None:
    names = {"a": ["nan", "OnlyRaw", "A", "nan", "B", "OnlyRaw2", "C"], "b": ["C"]}
    _small(cfg.data_roots[0].path / "f.h5ad", ["A", "B", "C"], _rgg(names, frame=True))
    c = client_for(cfg)
    id = entry_id("data", "f.h5ad")
    body = c.get(f"/api/datasets/{id}/markers/0", params={"group": "a"}).json()
    # ranks count named rows only; the two genes not in X are the gaps
    assert [(g["name"], g["rank"]) for g in body["genes"]] == [("A", 2), ("B", 3), ("C", 5)]
    assert body["skipped"] == 2
    two = c.get(f"/api/datasets/{id}/markers/0", params={"group": "a", "n": 1}).json()
    assert two["skipped"] == 1  # only the gene ranked above the last one listed


def test_text_columns_are_checked_and_replies_revalidate(cfg: Config) -> None:
    _small(
        cfg.data_roots[0].path / "t.h5ad",
        ["A", "B"],
        _rgg({"a": ["A"], "gone": ["B"]}),
        obs_kind="string",
    )
    c = client_for(cfg)
    id = entry_id("data", "t.h5ad")
    r = c.get(f"/api/datasets/{id}/markers")
    s0 = r.json()["results"][0]
    assert s0["column"] == "categories" and s0["missing_groups"] == ["gone"]
    again = c.get(f"/api/datasets/{id}/markers", headers={"if-none-match": r.headers["etag"]})
    assert again.status_code == 304
    lst = c.get(f"/api/datasets/{id}/markers/0", params={"group": "a"})
    assert lst.headers["cache-control"] == "private, no-cache"
    assert (
        c.get(
            f"/api/datasets/{id}/markers/0",
            params={"group": "a"},
            headers={"if-none-match": lst.headers["etag"]},
        ).status_code
        == 304
    )


def test_pts_is_read_at_the_marker_genes_only(tmp_path: Path) -> None:
    """A large `pts` frame (100,000 genes × 100 groups, 80 MB) is not read whole."""
    import tracemalloc

    import anndata as ad
    import h5py
    import pandas as pd

    n_genes, groups = 100_000, [f"g{i}" for i in range(100)]
    var = [f"G{i}" for i in range(n_genes)]
    rng = np.random.default_rng(0)
    pts = pd.DataFrame(rng.random((n_genes, len(groups))), index=var, columns=groups)
    uns = _rgg({g: [f"G{i * 7 + j}" for j in range(100)] for i, g in enumerate(groups)})
    uns["pts_rest"] = pts
    a = ad.AnnData(X=np.zeros((2, n_genes), dtype=np.float32))
    a.var_names = var
    a.uns["rank_genes_groups"] = uns
    a.write_h5ad(tmp_path / "big.h5ad")
    del a, uns
    with h5py.File(tmp_path / "big.h5ad") as f:
        tracemalloc.start()
        found = markers.find_in_uns(f["uns"], var)
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
    assert peak < 40 * 2**20, peak / 2**20
    r = found[0]
    np.testing.assert_allclose(
        r.values["pts_rest"][3, :5], pts.loc[[f"G{21 + j}" for j in range(5)], "g3"]
    )


def test_too_many_results_are_capped(tmp_path: Path) -> None:
    import anndata as ad
    import h5py

    a = ad.AnnData(X=np.zeros((2, 2), dtype=np.float32))
    a.var_names = ["A", "B"]
    for k in range(markers.MAX_RESULTS + 2):
        a.uns[f"rgg_{k:02d}"] = _rgg({"a": ["A", "B"]})
    a.write_h5ad(tmp_path / "many.h5ad")
    with h5py.File(tmp_path / "many.h5ad") as f:
        assert len(markers.find_in_uns(f["uns"], ["A", "B"])) == markers.MAX_RESULTS


def test_a_dataset_whose_file_is_gone_answers_like_its_other_requests(
    cfg: Config, demo_file: Path
) -> None:
    """Review KM-M2 assumed the rest of a converted dataset keeps working when its file is gone:
    every request answers 410 then (the catalog rescans), markers as the others."""
    from test_convert import _wait

    c, id = _client(cfg, demo_file)
    job = c.post(f"/api/datasets/{id}/convert", json={}).json()
    assert _wait(c, job["id"], c.app)["state"] == "done"
    store = next(p.parent for p in cfg.cache_dir.rglob("manifest.json"))
    table = store / "tables" / TABLE
    shutil.rmtree(table / "uns" / "canopy" / "markers")
    (cfg.data_roots[0].path / "demo.h5ad").rename(cfg.data_roots[0].path.parent / "elsewhere.h5ad")
    assert c.get(f"/api/datasets/{id}/meta").status_code == 410
    assert c.get(f"/api/datasets/{id}/markers").status_code == 410
    assert markers.read_store(table) is None  # nothing written


def test_leftovers_of_a_dead_write(tmp_path: Path) -> None:
    import os
    import time

    from test_datasets import tiny

    tiny(tmp_path / "tiny.h5ad")
    fp = inspect_path(tmp_path / "tiny.h5ad")
    r = convert_anndata(
        tmp_path / "tiny.h5ad", fp, tmp_path / "cache", ConvertOptions(), lambda s, f: None
    )
    table = r.store / "tables" / TABLE
    canopy_g = table / "uns" / "canopy"
    shutil.rmtree(canopy_g / "markers")
    consolidate(table)
    consolidate(r.store)
    m = json.loads((r.store / "manifest.json").read_text())
    m["contract_version"] = "0.2.0"
    (r.store / "manifest.json").write_text(json.dumps(m))
    # a write that died: its hidden folder does not make the store invalid
    zarr.open_group(canopy_g / ".markers-tmp-dead", mode="w", zarr_format=3).create_group("markers")
    rep = validate_store(r.store)
    assert rep.ok, rep.errors
    # an incomplete markers folder (no zarr.json), young: left alone and logged; old: replaced
    (canopy_g / "markers").mkdir()
    (canopy_g / "markers" / "junk").write_text("x")
    assert markers.add_to_store(table, []) is False
    old = time.time() - 2 * markers.STALE_S
    os.utime(canopy_g / "markers", (old, old))
    os.utime(canopy_g / ".markers-tmp-dead", (old, old))
    assert markers.add_to_store(table, []) is True
    assert markers.read_store(table) == []
    assert not (canopy_g / ".markers-tmp-dead").exists()


def test_the_validator_checks_depth_ranks_and_each_result(tmp_path: Path, demo_file: Path) -> None:
    fp = inspect_path(demo_file)
    r = convert_anndata(demo_file, fp, tmp_path / "cache", ConvertOptions(), lambda s, f: None)
    g = zarr.open_group(
        r.store / "tables" / TABLE / "uns" / "canopy" / "markers", mode="a", use_consolidated=False
    )
    # result 0: ranks out of order; result 1: genes of the wrong depth; result 2 untouched
    ranks = np.asarray(g["0"]["ranks"][...])
    ranks[0, :2] = [5, 3]
    g["0"]["ranks"][...] = ranks
    del g["1"]["genes"]
    g["1"].create_array("genes", data=np.zeros((13, 5), dtype=np.int32))
    errors = validate_store(r.store).errors
    assert any("markers/0" in e and "ranks must increase" in e for e in errors), errors
    assert any("markers/1" in e and "shape groups × 100" in e for e in errors), errors
    assert not any("markers/2" in e for e in errors), errors


def test_a_0_3_store_must_list_its_markers_in_the_consolidated_metadata(tmp_path: Path) -> None:
    from test_datasets import tiny

    tiny(tmp_path / "tiny.h5ad")
    fp = inspect_path(tmp_path / "tiny.h5ad")
    r = convert_anndata(
        tmp_path / "tiny.h5ad", fp, tmp_path / "cache", ConvertOptions(), lambda s, f: None
    )
    table = r.store / "tables" / TABLE
    shutil.rmtree(table / "uns" / "canopy" / "markers")
    consolidate(table)
    consolidate(r.store)
    assert markers.add_to_store(table, []) is True  # added late, outside consolidated metadata
    rep = validate_store(r.store)
    assert not rep.ok and any("consolidated metadata is stale" in e for e in rep.errors)
