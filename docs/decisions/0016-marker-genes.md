# 0016 Marker genes from rank_genes_groups (issue #4)

Date: 2026-12-04 · Status: accepted (owner, 2026-12-04); contract 0.3 approved with the cold review's changes

## Context
GitHub #4 (internal testing): "outputs from `sc.tl.rank_genes_groups` could be parsed so that one
can easily plot marker genes for specific cell populations". The owner narrowed it: the
markers already identified, listed for a chosen group, are enough (no dot or matrix plot);
genes not in X are skipped; not offered in linked views; it loads a result the file already
has, unlike gene sets or differential expression (computing something new), which stay on the
roadmap. Converted copies keep the markers, so stores must carry them (contract 0.3).

## Decisions
- **What counts as a result:** any `uns` entry with `names` (one field per group, best first)
  and `params.groupby`, whatever its key (`key_added`), so rapids-singlecell's results count
  too; scanpy's layout only (owner): `names`, `scores`, `logfoldchanges`, `pvals`, `pvals_adj`
  as rec-arrays (h5py compound datasets, zarr structured arrays; checked with anndata 0.13 on
  h5ad and zarr v3), `pts`/`pts_rest` as gene × group frames. At most 16 results and 1,000
  groups; a result that cannot be read is logged (`markers_unreadable`, error type only) and
  left out. Files in anndata's pre-0.8 layouts: not offered (`reason: legacy_layout`, owner).
- **Read once, small:** only the first 100 rows of each field are read (a slice of the
  rec-array, also when `n_genes` was "all"); names are placed in the var served (positions;
  the first of duplicate names); genes not in it are left out and counted per group
  (`skipped`, e.g. results computed on `raw`). Names that `rank_genes_groups_filter` set to NaN
  are not counted.
- **Stores (contract 0.3, SPEC §4.7):** `uns/canopy/markers` with one group per result (`genes`
  int32 groups × 100 var positions, -1 after the last; float32 fields of the same shape; the
  description in attributes) or none: an empty group says the source has no results, so the
  check is not made again. Conversions write it before consolidating.
- **Stores converted before (owner's design):** the first request finds no group, reads the
  results from the source file, and writes the group into the store once: built in a hidden
  folder beside it and renamed into place under a per-store lock, so a reader never sees half
  of it; a second writer finds it there. It is *not* added to the table's consolidated
  metadata (rewriting `zarr.json` while the store is served could expose a half-written file);
  the server reads the group without consolidated metadata, and the validator accepts this one
  exception. A failed write is logged (`markers_write_failed`, errno) and the results are
  served from the file all the same. Results are kept in the array cache per dataset version
  and store build.
- **API:** `GET /api/datasets/{id}/markers?table=`: the results with groupby, method,
  reference, groups and fields, and how the column matches the table's obs (`column`:
  categories | other | missing; `missing_groups`). `GET …/markers/{result}?group=&n=50`: the
  group's top genes with the gene list's name (what colouring takes), the readable symbol and
  the statistics (null when not finite), and `skipped`. Refusals: 404 `unknown_marker_result`,
  `unknown_group`.
- **Browser:** a *Markers* section in the colour settings of embedding and spatial views (not
  in linked views): the result (named by its column, plus the key where columns repeat), the
  group, notes when the column is missing or the group is not one of its categories any more
  (the list is still shown), then the 50 genes with score, log fold change and adjusted
  p-value; a click colours the view by the gene, the coloured one highlighted. The choice is
  kept per view for the page.

## Revised after the cold review (R12, 2026-12-04)
Four reviewers were asked (Claude, Codex, Kimi; Antigravity gave no report):
`../reviews/code_review_I345/`, fixes in `R12-fixes.md`.
- **Memory:** `pts`/`pts_rest` frames are read at the marker genes only (their index, then the
  rows of those genes per group); data-frame `names`/statistics only their first 100 rows and
  1,000 columns. The read reserves its peak (`read_bytes_estimate`) and answers 503
  `memory_busy` beyond the budget. Measured: a 100,000 × 100 `pts_rest` frame (80 MB) is read
  with a peak under 40 MB.
- **Duplicate names:** the k-th mention of a name in a group is the k-th gene of that name, so
  two rows never point at one gene.
- **Ranks:** each gene's rank in the result is kept (`ranks`, SPEC §4.7) and shown; `skipped`
  counts the genes left out above the last one listed (the gaps).
- **Text columns** are checked against the groups too. Both endpoints have ETags.
- **Write-back:** a converted dataset reads its original only to add the group; a missing
  original gives no results and writes nothing (every request of a dataset whose file is gone
  answers 410 anyway, until the rescan). Leftover hidden folders are ignored and removed after an
  hour; an incomplete `markers` folder is removed after an hour, else logged
  (`markers_incomplete_folder`); the write lock is always released.
- **Validator:** the consolidated-metadata exception holds only for stores converted before 0.3,
  and the comparison now lists the nodes from the folders on disk (zarr answered a consolidated
  subgroup from its consolidated metadata, so nodes added later were invisible to the check).
  Each result is checked on its own (depth 100, ranks, `-1` tail, caps).
- **Browser:** a failed request shows an error with Retry (one automatic retry) instead of
  hiding the section; statistics have names for screen readers; per-view choices are dropped
  when the view closes.

## Consequences
- Markers of converted datasets do not need a new conversion; the first look writes them.
- The consolidated-metadata exception means stock anndata reading a store converted before 0.3
  does not see `uns/canopy/markers` (it is Canopy's own extra; new conversions include it).
- A dot or matrix plot of marker genes, and markers in linked views, can come later on the same
  endpoints.

## Evidence
- Backend tests `tests/backend/test_markers.py` (9): listing with column checks, a group's top
  genes without the gene missing from X, none in a file without results, not offered for the
  0.7 layout, h5ad and zarr read alike, conversion keeps them (valid, deep), a 0.2 store gets
  them once and stays valid, an empty group for a source without results, a 0.3 store without
  the group is invalid.
- Unit `views/markers.test.ts`; e2e `markers.spec.ts` (list, skipped note, click colours, other
  group, both mismatch notes; none in linked views or datasets without results). The generated
  example (`canopy synth demo`) carries three results: by cell type (best gene not in X), by a
  renamed column, and with a group dropped since.
