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
