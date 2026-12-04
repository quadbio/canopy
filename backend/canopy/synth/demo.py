"""A small, internally consistent example dataset for demos and browser tests.

Unlike the generic generator (random values per matrix), the matrices here belong together, as in
a scanpy-processed file: `layers["counts"]` holds integer counts and `X` holds
log1p(counts / total × 10 000). Cell types have marker genes, so colouring by a gene shows a
population. It also has a column with more categories than the default palette (`sample`, no
colours saved) and a boolean column. Marker genes per cell type are stored as scanpy's
`rank_genes_groups` would (rec-arrays, `pts`), with a result whose column no longer exists and a
group that is no longer a category, as in files edited after the analysis (issue #4).
"""

from __future__ import annotations

from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp

CELL_TYPES = [
    "T cell",
    "B cell",
    "NK cell",
    "Monocyte",
    "Macrophage",
    "Dendritic cell",
    "Neutrophil",
    "Erythroblast",
    "Endothelial",
    "Fibroblast",
    "Epithelial",
    "Hepatocyte",
]
MARKERS_PER_TYPE = 8
N_SAMPLES = 80  # more than the 54 colours of the default palette


def write_demo(out: Path, n_obs: int = 8_000, n_vars: int = 600, seed: int = 0) -> Path:
    """Write the example to `out` (.h5ad); returns the path."""
    rng = np.random.default_rng(seed)
    k = len(CELL_TYPES)
    if n_vars < k * MARKERS_PER_TYPE:
        raise ValueError(f"n_vars must be at least {k * MARKERS_PER_TYPE}")
    cell_type = rng.integers(0, k, n_obs)

    # Means per gene: a low background, raised for each type's markers.
    base = rng.lognormal(mean=-1.5, sigma=1.0, size=n_vars)
    means = np.tile(base, (k, 1))
    for t in range(k):
        markers = slice(t * MARKERS_PER_TYPE, (t + 1) * MARKERS_PER_TYPE)
        means[t, markers] = rng.uniform(3, 12, MARKERS_PER_TYPE)
    size = rng.lognormal(0, 0.4, n_obs)  # library size per cell
    counts = rng.poisson(means[cell_type] * size[:, None]).astype(np.int32)
    counts_csr = sp.csr_matrix(counts)
    total = counts.sum(axis=1, keepdims=True).clip(min=1)
    x = sp.csr_matrix(np.log1p(counts / total * 1e4).astype(np.float32))

    # Clusters on a ring in the embedding, so cell types are easy to see.
    angle = 2 * np.pi * cell_type / k
    umap = np.c_[np.cos(angle), np.sin(angle)] * 10 + rng.normal(0, 1.2, (n_obs, 2))

    # Marker genes are named after their cell type ("Monocyte_m3"), the others "GENE0001".
    gene_names = [
        f"{CELL_TYPES[i // MARKERS_PER_TYPE].replace(' ', '')}_m{i % MARKERS_PER_TYPE + 1}"
        for i in range(k * MARKERS_PER_TYPE)
    ]
    gene_names += [f"GENE{i:04d}" for i in range(n_vars - len(gene_names))]
    obs = pd.DataFrame(
        {
            "cell_type": pd.Categorical.from_codes(cell_type, categories=CELL_TYPES),
            "sample": pd.Categorical.from_codes(
                rng.integers(0, N_SAMPLES, n_obs),
                categories=[f"donor{i // 4 + 1:02d}_s{i % 4 + 1}" for i in range(N_SAMPLES)],
            ),
            "total_counts": total[:, 0].astype(np.float32),
            # time points as numbers (Split by offers numbers with few values)
            "day": np.array([0.0, 3.5, 7.0, 14.0])[np.arange(n_obs) % 4],
            "is_doublet": rng.random(n_obs) < 0.04,
        },
        index=pd.Index([f"cell{i:06d}" for i in range(n_obs)], name="barcode"),
    )
    var = pd.DataFrame(index=pd.Index(gene_names, name="gene"))
    adata = ad.AnnData(
        X=x,
        obs=obs,
        var=var,
        obsm={"X_umap": umap.astype(np.float32)},
        layers={"counts": counts_csr},
        uns={
            "cell_type_colors": [
                "#1b9e77",
                "#d95f02",
                "#7570b3",
                "#e7298a",
                "#66a61e",
                "#e6ab02",
                "#a6761d",
                "#b2182b",
                "#2166ac",
                "#8c510a",
                "#01665e",
                "#762a83",
            ]
        },
    )
    adata.uns["rank_genes_groups"] = _rank_genes_groups(x, cell_type, gene_names, "cell_type")
    # an older result: its column was renamed since, and it has a group dropped later
    old = _rank_genes_groups(x, cell_type % 4, gene_names, "leiden_old", [f"{i}" for i in range(4)])
    adata.uns["rank_genes_groups_leiden_old"] = old
    # before doublets were removed: a group that is no longer a category of cell_type
    qc = _rank_genes_groups(x, cell_type % 4, gene_names, "cell_type", [*CELL_TYPES[:3], "Doublet"])
    adata.uns["rank_genes_groups_before_qc"] = qc
    out.parent.mkdir(parents=True, exist_ok=True)
    adata.write_h5ad(out)
    return out


def _rec(d: dict[str, np.ndarray]) -> np.recarray:
    """Per-group columns as a rec-array, as scanpy stores them."""
    return np.rec.fromarrays(list(d.values()), names=list(d.keys()))


def _rank_genes_groups(
    x: sp.csr_matrix,
    codes: np.ndarray,
    gene_names: list[str],
    groupby: str,
    groups: list[str] | None = None,
    n_genes: int = 100,
) -> dict[str, object]:
    """A `rank_genes_groups` result as scanpy stores it (t-test against the rest): rec-arrays of
    names, scores, log fold changes and p-values (`n_genes` per group, best first), `pts`.
    The first group's best gene is one that is not in the matrix (as with `use_raw`)."""
    from scipy import stats

    groups = groups or CELL_TYPES
    dense = x.toarray()
    names, scores, lfc, pvals = {}, {}, {}, {}
    pts = {}
    for g, group in enumerate(groups):
        inside, rest = dense[codes == g], dense[codes != g]
        t, p = stats.ttest_ind(inside, rest, equal_var=False)
        t = np.nan_to_num(t, nan=0.0)
        order = np.argsort(-t)[:n_genes]
        top = [gene_names[i] for i in order]
        if g == 0:
            top = ["RawOnlyGene1", *top[:-1]]
            order = np.r_[order[0], order[:-1]]
        names[group] = np.array(top, dtype=object)
        scores[group] = t[order].astype(np.float32)
        mean_in, mean_out = np.expm1(inside).mean(0), np.expm1(rest).mean(0)
        lfc[group] = np.log2((mean_in[order] + 1e-9) / (mean_out[order] + 1e-9)).astype(np.float32)
        pvals[group] = np.nan_to_num(p[order], nan=1.0)
        pts[group] = (inside > 0).mean(0)
    adj = {k: np.minimum(v * len(gene_names), 1.0) for k, v in pvals.items()}
    return {
        "params": {
            "groupby": groupby,
            "reference": "rest",
            "method": "t-test",
            "use_raw": False,
            "layer": None,
            "corr_method": "benjamini-hochberg",
        },
        "names": _rec(names),
        "scores": _rec(scores),
        "logfoldchanges": _rec(lfc),
        "pvals": _rec(pvals),
        "pvals_adj": _rec(adj),
        "pts": pd.DataFrame(pts, index=pd.Index(gene_names)),
    }
