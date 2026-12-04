# Canopy progress log

Plan: `../reports/10_implementation_plan.md` (approved 2026-10-09). Decisions: `docs/decisions/`.
Resume rule: read this file, then continue with the first unchecked step.

## Stage 1 steps

- [x] S0 Foundation + compatibility checks
- [x] S1 Inspector + synthetic generator
- [x] S2 Contract v0 — APPROVED 2026-10-10 (decisions in contract/SPEC.md §11)
- [x] Contract v0.2 APPROVED (option A) and implemented in the contract code (2026-10-10)
- [x] S3 Crawler + catalog API (+ review batch 3: logging for several processes)
- [x] S4 Vertical slice (loader, API, skeleton, file browser, embedding view) → demo (awaiting user review)
- [x] S5 Genes + AnnData converter + jobs + memory guard
- [x] S6 Spatial ingest + spatial view + section grid → demo
- [x] S7 Workspace + colours + search + filters — done 2026-10-14 (deferred: filters, gene sets, export, server-side shared workspaces)
- [x] S8 Diagnostics tools — done 2026-10-14 (bundle, selfcheck, analyse; scripted suites and test page dropped)
- [x] S9 Packaging + runbook + Linux dry run — done 2026-10-14 (trial of e5af801: all checks passed) → Checkpoint A next

## Log

- 2026-10-09 S0 done.
  - Repo `canopy/` (git, branch main). pixi workspace: default/dev/frontend envs; `pixi.lock` for
    osx-arm64 + linux-64. Resolved: Python 3.14.8, anndata 0.13.4, zarr 3.4.1, spatialdata 0.8.0,
    fastapi 0.143, node 26, pnpm 12. Frontend: React 19.3, deck.gl 9.4.0, luma.gl 9.4.2, Viv 0.23.0,
    zarrita 0.5.4, Vite 7, vitest 3.
  - Backend: config (TOML, pydantic), structlog JSON logging (rotating file, request ids,
    `timed()` stages, memory sampler incl. cgroup v2), FastAPI app (/api/health, /api/version,
    serves frontend/dist), CLI (`canopy serve`, `canopy env`). 7 tests.
  - Frontend: smoke screen (backend health + one deck.gl canvas with two views), API client + 2 tests.
  - Checks: `pixi run -e dev check`; pre-commit hook via `pixi run -e dev install-hooks`.
  - Compatibility results in docs/decisions/0001: contract will use zarr v3 + OME-NGFF 0.5.
  - Next: S1 (inspector + synthetic generator).
- 2026-10-09 S1 done.
  - `canopy.inspect`: fingerprint (structure only) for h5ad, AnnData-zarr, SpatialData; detection;
    warnings; strict/standard redaction. Example timings: 9–75 ms per dataset.
  - `canopy.synth`: deterministic hash-defined matrix (identical CSR/CSC/dense), streaming AnnData
    writer (h5ad/zarr, chunks, compression, layers, colours), SpatialData writer (images with
    pyramids, labels, points, shapes, tables, transforms), mock from fingerprint +
    `structure_signature`. Round trip matches on all 3 example datasets.
  - CLI: `canopy inspect PATH [--level strict]`, `canopy synth anndata …`, `canopy synth mock FP OUT`.
  - Bench fixtures: `pixi run -e dev synth-bench` (1 M × 2 k CSR/CSC, ~53 s each, 1.4 GB RSS).
  - 26 backend tests (6 s). Decision record 0002. Example SpatialData archives are extracted
    to `.cache/examples/` by the tests.
  - Disk note: this Mac has ~21 GB free; keep bench fixtures ≤ ~5 GB total.
  - Next: S2 contract v0 → needs user approval.
- 2026-10-09 S2 drafted (awaiting user approval).
  - contract/SPEC.md (v0.1), contract/schema/manifest.schema.json (generated:
    `pixi run -e dev contract-schema`), contract/CHANGELOG.md, decision record 0003.
  - backend/canopy/contract: models (manifest), validate (`canopy validate STORE [--deep]`),
    write (array/pyramid/Morton helpers for the converter), example (`canopy contract example OUT`).
  - JS check: frontend/scripts/read-store.mjs (Viv + zarrita read the reference store).
    Finding: zarrita 0.5.4 cannot read zarr v3 string arrays -> names stored as attributes.
  - frontend: added zarrita ~0.5.4 as a direct dependency (same version as Viv's).
  - 43 backend tests.
  - Next after approval: S3 crawler + catalog (S3/S4 do not depend on the contract; S5/S6 do).
- 2026-10-10 S2 APPROVED by user, with decisions (SPEC §11):
  X = source X by default (layer choice optional, never mandatory); one matrix only (no raw,
  other layers, graphs); ALL obsm embeddings copied, browser picks embedding + 2 dims;
  spatial display 2-D, points keep z → z-plane / z-range filter (manifest z_range, z_planes);
  holes dropped. Validator + example + 2 tests updated (45 backend tests).
  - Next: cold code review by 2 subagents (only reports/09 + reports/10 as context) →
    reviews/code_review_S0-S2.md; then adapt; then S3.
- 2026-10-10 Cold review results in ../reviews/code_review_S0-S2/SUMMARY.md (finding IDs C*, I*,
  P*, S*). Fix batches 1–4 planned; contract v0.2 awaits user sign-off.
- 2026-10-10 Review batch 1 DONE (a687539): config strict + path checks + CANOPY_CONFIG; CLI logs
  never in cwd, --config everywhere; contract example safe; legacy h5ad (pre-0.7, 0.7);
  fixed-length strings; per-element errors; SpatialData w/o root attrs; HDF5 locking=False;
  dataset_id with size/store metadata; optional size; secret per-install salt, validated level,
  structured Notice warnings, no-leak test; fingerprint v2. 71 backend tests.
  Note: inspector reads root consolidated metadata when present (fast, one read).
  - Next: batch 2 = contract v0.2 draft (SUMMARY C1–C10, validator rules, JS check) → user sign-off.
- 2026-10-10 Contract v0.2 drafted: contract/drafts/SPEC-v0.2-draft.md + v0.2-comparison.md;
  bench/contract_v02_points.py (region_1: median gene 6.9 MB -> 0.11 MB with 16,384-row chunks;
  zoomed-out 39 MB -> 6.7 MB). Options A (approve all; spatial parts implemented at S6),
  B (cross-cutting now, spatial decided at S6), C (keep v0.1). Awaiting user decision.
- 2026-10-10 Contract v0.2 APPROVED (option A) and implemented: SPEC.md v0.2, CHANGELOG, ADR 0004,
  history/v0.1-to-v0.2-comparison.md; models (reader ignores unknown fields), validator
  (compat policy, layout/codec/shard rules, canonical CSC, root consolidation, names, polygons
  closed+CCW+Morton, points order/chunk_bbox/overview/lod, labels relabel/image-label; chunked
  deep checks), writer helpers for S5/S6 (sharded, polygon_layout, points_layout, relabel),
  example store v0.2; JS check automated (`check-store-js`, in `check`). 91 backend tests.
  Findings: @zarrita/storage 0.1.4 suffix-read bug -> use useSuffixRequest; Viv probes v2 (2x404).
  Still open from review S8: JS check against `canopy serve` (needs S3/S4 store serving),
  Playwright + check-all (S4), examples pytest marker. Batch 3 (logging for workers) before S5.
  - Next: S3 crawler + catalog (batch 3 alongside S3/S4).
- 2026-10-10 S3 DONE with review batch 3 (ADR 0005).
  - `canopy.catalog`: scandir walk (h5ad + AnnData/SpatialData zarr, never inside stores, hidden and
    `catalog.ignore` skipped, symlinks leaving a root skipped, loop-safe, max_depth), SQLite index
    in `<cache>/catalog.sqlite`, incremental rescans by version stamp, threaded inspection
    (`inspect_workers`), states inspected/unsupported/failed with reason codes, unavailable roots
    keep entries. Server: scan at start-up, every `rescan_minutes`, `POST /api/catalog/refresh`.
    API: roots, tree, search, datasets/{id} (fingerprint with root-relative path), status.
    `Catalog.resolve()` re-checks the root at open time (for S4 loaders). CLI `canopy catalog scan`.
  - Batch 3: `canopy.privacy` (salt, tokens, free-text redaction); per-process log files
    `canopy-<role>-<pid>.jsonl` with pid/role/build on every line, retention pruning; exceptions as
    type + code locations + redacted message; warnings captured; strict tokenises name fields;
    nested `timed()` with sampled peak RSS; request failures -> 500 JSON with request id, route
    template logged, bounded request ids; `canopy --version`, `x-canopy-build`; env adds HDF5 version,
    locking, available memory, filesystem type per root/cache.
  - `pixi run -e dev test-examples` (CANOPY_REQUIRE_EXAMPLES=1). 124 backend tests.
  - Measured: examples (4 datasets) indexed in 130 ms; 10k-file tree (300 datasets) in tests.
    Live strict-mode server log checked: no names or paths.
  - Next: S4 vertical slice. First task: adopt reviewer B's S4 kickoff checklist (SUMMARY 2.4
    note); also S6/S7 review items (SPA fallback, gzip, v3-only opens), Playwright + check-all,
    JS read check against `canopy serve`.
- 2026-10-10 S4 DONE (ADR 0006), demo ready for the user.
  - Backend: `canopy.data` (element-wise preview reads for h5ad / AnnData-zarr / SpatialData tables,
    legacy layouts loaded whole below small_file_gb, LRU cache for files + arrays with idle
    timeout), dataset API (meta, obs, obsm as binary + ETag), `/api/stores` with Range (single,
    suffix, clamped; hidden keys 404), gzip for /api, SPA fallback, `/api/telemetry`.
    `check-store-js` now runs against a real `canopy serve`.
  - Frontend (reviewer B checklist): api/ state/ views/ ui/ colour/ telemetry/ styles/; zustand,
    TanStack Query, Radix, tokens light/dark, colour Web Worker, view registry, one Deck with a
    grid of OrthographicViews; file browser (tree, search, details, Open); embedding view
    (embedding + dims, colour by category/number, legend with show/hide, size, opacity, tooltip).
  - Playwright e2e (`pixi run -e dev e2e`, screenshots in frontend/test-results/screens/);
    `check-all`. 155 backend tests, 11 frontend unit tests, 3 e2e tests.
  - Next: user reviews the demo; then S5 (gene expression, converter, jobs, memory guard,
    downsampling).
- 2026-10-10 Cold code review S3–S4 (2 subagents; ../reviews/code_review_S3-S4/: reviewer_A,
  reviewer_B, SUMMARY). A: S3 7, S4 backend 6.5, logging 6.5; B: F9 6.5, F10 7, F11a 7, F7 7.5.
  1 blocker, 13 major. All accepted. Batch R1 DONE (list in SUMMARY §4): Range streaming, hang
  visibility (slow_request, scan_progress, SIGUSR1 stacks), strict leaks closed + end-to-end strict
  test, truncated/not_anndata reasons, error envelope + codes in logs, no gzip on floats, catalog
  keeps entries on transient errors, string labels endpoint, nullable bools; frontend: validated
  workspace restore + error boundaries + Close all, stable GPU attributes (uploads tested), hidden
  not hovered, zoom kept, new palette, legend layout, version-keyed queries, view auto-registration.
  Also added: demo launcher + guide (docs/demo), architecture map (docs/architecture, artifact).
  176 backend tests, 19 frontend unit tests, 7 e2e tests.
  - Planned: R2 (GPU colour module, name-keyed colours) as the first task of S5; R3 (multi-panel
    view contract, per-type view options) before S6.
  - Next: user tries the demo (docs/demo/S4-demo-guide.md) and sends feedback; then S5.

- 2026-10-11 S4 demo feedback (docs/demo/feedback-S4.md): all 16 steps worked, no correctness
  issue. Batch F1 (triage: docs/demo/S4-feedback-triage.md): `?` help (Radix Tooltip) for Table
  and Embedding; table hint (rows, annotated region); dataset notes in plain language with
  take-home (ui/notes.tsx); guide steps 11/12/14 reworded; `CANOPY_DEMO_LARGE=1` adds synthetic 1M/3M
  h5ad; synth embeddings clustered by the first categorical column. 8 e2e tests.
  - Measured (Chrome, M2 GPU via ANGLE Metal): 1M/3M open -> ready 0.45/0.41 s; idle 58 fps;
    3M zoomed out ~60 ms/frame at 1440x900 (144 ms at 720x450: overdraw), zoomed in ~18 ms.
    Headless software GL is not representative (3M first draw 49 s).
  - Planned: R2 now also covers palette choice for categories and more colour maps; S5 subset
    drawing when zoomed out (frame budget target: 3M cells, zoomed out, < 20 ms).
  - Open question to user: remember last view settings per dataset on re-open?
  - Next: S5, starting with R2.
- 2026-10-11 Batch F2 (user said yes): remembered view settings per dataset/table/view type
  (workspace `remembered`, max 200, validated through `normalise` on recall), "Reset to defaults"
  in the settings panel; default point size 0.8 px above 1 M cells (user: bigger points are
  slower, as expected from fill cost). Storage falls back to memory when localStorage is missing.
  23 frontend unit tests, 9 e2e tests. Next: S5, starting with R2.
- 2026-10-11 S5 started. R2 DONE (ADR 0007): GPU colouring (ValueColourExtension: one float per
  point + RGBA lookup texture; palette/map/range/hidden change no point data), colour worker
  removed; colours by name (workspace labelSlots, slots.ts); palettes auto/dataset/default/
  colour-blind/many and 8 colour maps (d3-scale-chromatic, diverging centred on 0); colorBy is
  {kind, name}. Found and fixed: extension attribute needed stepMode 'dynamic' (all points read
  the first values); e2e now counts colours on screen. 30 frontend unit tests, 10 e2e tests.
  3M cells: ready 0.67 s, switch to numbers 0.4 s.
  - Next in S5: F7 gene endpoint (CSC direct, quantised) + gene colouring; then converter/jobs/
    memory guard; subset drawing when zoomed out.
- 2026-10-11 S5 gene expression DONE (ADR 0008). Backend: canopy.data.genes (access per matrix:
  direct CSC/dense, memory = CSR loaded once as CSC within small_file_gb and half the cache,
  needs_conversion above), /genes (names, symbols for Ensembl-like indexes, matrices) and /gene
  (sparse/dense, uint16 option, min/max/p99 headers). Frontend: gene search (combobox), Values
  from (X/layers), gene colouring with p99 scale, higher values drawn in front (shader). Fixed:
  front-shift pushed points past the near plane (e2e coverage check added, verified to fail on
  the bug). 190 backend tests, 38 frontend unit tests, 11 e2e tests. 3M cells: first gene 0.5 s,
  then 50–200 ms per gene switch.
  - Next: cold code review round (S5 part 1, R2, F1/F2) with two subagents; then converter +
    jobs + memory guard, subset drawing.
- 2026-10-11 Cold code review S5a (2 subagents; ../reviews/code_review_S5a/). A: gene backend 6.5,
  tests 6, demo backend 8; B: GPU colour 7, colours by name 5, gene UX 6.5, demo changes 7.5.
  0 blocker, 10 major. All accepted; batch R4 DONE (SUMMARY §4): chunk-aware dense access,
  single-flight + memory reservation (503 memory_busy), block-wise float32 CSR->CSC (radix sort;
  300k x 20k first gene 19.5 s -> 8.6 s, peak 2.14 -> 1.65 GB), gene log lines, exact
  quantisation, unique gene names, errno in logs; frontend: hash-based colours by name, never-blank
  views with Retry, depth only on the points layer (option), stronger e2e, faster gene search,
  safe throttled storage, help popover. bench/genes.py. 206 backend, 41 frontend unit, 14 e2e.
  - Deferred: subset drawing (S5 next), shared colour state (R3), colour range + zero grey (S7).
  - Next: S5 converter + jobs + memory guard (reuse block-wise build and reservation), then
    subset drawing.
- 2026-10-11 User rule: a column's uns['<col>_colors'] is the default palette whenever present.
  Already the "Automatic" behaviour; widened what counts as usable: colour names and #rgb via
  matplotlib, longer lists cut to the categories (as scanpy), colours for plain text columns
  (with /obs/labels); unusable lists logged as uns_colors_ignored with the reason. All example
  datasets' colour lists (15 columns) are used. 208 backend tests, 14 e2e.
  - Note for the converter (S5): SPEC 4.3 copies `<col>_colors`; apply the same rules there.
- 2026-10-11 S5 converter + jobs + memory guard (IN PROGRESS, committed, all tests pass: 222 backend,
  15 e2e). canopy.convert (out-of-core CSR/CSC/dense -> contract CSC via per-gene-bucket spill files,
  gene stats, stratified downsample, colours, validate, atomic publish), canopy.jobs (SQLite jobs,
  worker processes, cancel via SIGTERM, interrupted on restart, memory guard 1.5x jobs.memory_gb
  free, RSS watchdog), API /api/datasets/{id}/convert, /api/jobs; converted stores served
  (mode "converted", genes direct); UI Convert button + progress + cancel/retry.
  - Measured (M2): 3 M x 300 CSR (18 M values) 12 s, peak 1.32 GB; 300 k x 20 k CSR (120 M values)
    44 s, peak 2.02 GB with a 1 GB budget -> peak exceeds budget ~2x: tune block sizing (TODO).
  - TODO next: fix peak vs budget, ADR 0009 + README/guide docs, jobs config in demo, then subset
    drawing (B-M4); then S5 review round if wanted.
- 2026-10-11 S5 DONE. Converter memory fixed (radix sort, 12-byte spill records; 300k x 20k CSR
  in 22 s, peak 1.43 GB at 1 GB budget). ADR 0009 (converter, jobs, memory guard). Level of detail
  (B-M4): /subset endpoint, views/lod.ts, >1.5 M cells draw 1 M representative cells zoomed out
  (3 M: 18 ms/frame vs 56-66 before), "Show all cells". Demo guide docs/demo/S5-demo-guide.md +
  feedback-S5.md. 224 backend, 43 frontend unit, 15 e2e.
  - Next: user tries the S5 demo; optional review round on S5 part 2 (converter/jobs/LOD); then
    R3 (multi-panel view contract) and S6 (spatial).
- 2026-10-11 Cold review S5b (../reviews/code_review_S5b/): A converter 7, jobs 5, serving 6; B LOD 5,
  conversion UX 5, colours 8; 1 blocker, 15 major. All accepted; batch R5 DONE (SUMMARY §4): job
  robustness (leftover cleanup by job id, disk check, heartbeats, re-queue on server stop, one
  server per cache, one store per version + atomic swap, layers kept), memory guard with obs
  estimate + cgroup, richer worker logs, strict-safe, faithfulness fixes, canopy cache prune;
  frontend: server-truth conversion state + app-wide job watcher, LOD as prefix of a representative
  order with a canvas budget (3M: 18 ms zoomed out; 4 views 21 ms vs 72). 234 backend, 46 unit,
  16 e2e.
  - Next: user tries the S5 demo; then R3 (multi-panel view contract) and S6.
- 2026-10-11 S5 demo feedback (docs/demo/feedback-S5.md): 9/10 steps worked, no scientific issue,
  smooth. Batch F3 DONE (triage docs/demo/S5-feedback-triage.md): palettes extended by OKLCH
  midpoints instead of repeating (no duplicate colours); colours picked by hand in the legend
  (per column/category, remembered, reset); generated example_with_layers.h5ad (counts layer + log
  X, marker genes, 80-category column; `canopy synth demo`, new root "generated" in demo + e2e);
  Layers row in details. 235 backend, 49 unit, 17 e2e.
  - Proposed (awaiting user choice): Plot view for two features (scatter/density, violin, stacked
    bars; server-side summaries), ~4-6 days; recommended after S6 as start of S7.
  - Next: user's choice on plots; then R3 (multi-panel view contract, allowing non-map views) and S6.
- 2026-10-11 User chose (a): Plot view after S6, as the start of S7. Work paused until the user's usage resets; next: R3 (allow non-map views), then S6.
- 2026-10-11 R3 DONE (ADR 0010): views may return panels (one deck.gl view each, ids
  `<view>/<panel>`), grid inside the view's cell left of an open legend, one legend per view, linked
  pan+zoom relative to each panel's fit, "same scale" option, flipY per output (spatial coords
  y-down), legend-aware fitting. Embedding "Split by" (categorical <=64 / boolean) as the first
  user: panels share the point budget and upload ~one copy. 51 panels: median frame 16.7 ms
  (same as 1 panel). 57 unit, 18 e2e.
  - Next: S6 spatial (SpatialData path, pyramids, polygons, transcripts, section grid on panels).
- 2026-10-11 S6 DONE (ADR 0011), in parts: S6a SpatialData converter (tables via write_table
  factored out of the AnnData converter; images tile by tile from dask; labels with lookup;
  polygons/circles; transcripts by gene + Morton with cell link; affines per system; jobs +
  serving of converted SpatialData tables). Shared colouring module (views/colouring.tsx).
  S6b spatial view (Viv image with channels/colour/contrast, cells filled/outlined coloured on the
  GPU, transcripts of up to 6 genes, coordinate systems; "Open spatial view"/"Open embedding").
  S6c reading in view (canvas publishes view areas; outline blocks in view above 4 M vertices;
  transcript chunks in view for genes above the cap). Section grid = embedding Split by (R3).
  MERSCOPE region: 10 s, 1.7 GB; synthetic 200 k cells + 5 M transcripts + 8k² image: 12 s.
  239 backend, 62 unit, 20 e2e. Demo: docs/demo/S6-demo-guide.md (+ feedback-S6.md).
  - Open: z-plane filter (no example with z), labels colouring (stretch), scale bar (units
    unknown), vectorised outline conversion if needed.
  - Next: user demo S6; optional cold review round; then S7 (plot view first, user's choice).
- 2026-10-12 Cold review S6 (../reviews/code_review_S6/): A converter 5, memory 3, serving/jobs/logs
  6; B panels 7, spatial view 5, colours 6; 4 blockers, 13 major. Batch R6 DONE (table per finding:
  ../reviews/code_review_S6/R6-fixes.md; ADR 0010/0011 revised): multi-region tables + region-aware
  cell link + section_keys; reader without tables; transcripts partition-wise into compact arrays;
  masks block-wise; shapes vectorised and repaired; NaN dropped, strict-JSON manifest; sharded
  large image levels; units; feature_key option (+ UI field); disk check; progress inside
  elements; estimates calibrated (bench/spatial_memory.py, all peaks below estimate); impossible
  jobs fail, waiting jobs do not block; strict-readable validator problems; aggregated store
  request logs; ranges no-store/no 304. Frontend: own store layer (no-store, retry, cached arrays
  and chunks, one request per shard for whole arrays, abort, counters), visible failures + Retry,
  draw-style ids, stable polygon data, block colours, in-view by chunk boxes, panel fit modes
  (same area / same scale / fill), robust panel bounds, fitKey refit, contrast range from data,
  gene colours kept, debounced colour input, roving legend focus, telemetry (deck_error codes,
  store_reads, frames, panels, spatial view_ready). B-M3 (count-dependent palette slots) kept by
  the owner's decision; B-m2 (picked colours shared across views) to S7. 247 backend, 69 unit,
  21 e2e.
  - Next: user demo S6 (guide updated: steps 5, 8, 9); then S7 starting with the plot view.
- 2026-10-12 S6 demo feedback (docs/demo/feedback-S6.md; triage docs/demo/S6-feedback-triage.md):
  fixed blank view after Split by -> None (re-drawn released layer objects; canvas now copies a
  returning layer); hover: not reproduced (GPU + Retina probes fine), picking radius 3 px, telemetry
  `hover`, "Show values on hover" toggle for every view (user's wish); note that SpatialData needs
  converting before the spatial view; memory estimate recalibrated (MERSCOPE 1.62 vs 1.36 GB
  measured, was 3.0). 247 backend, 69 unit, 22 e2e.
  - Next: NOT S7 yet. The user may propose a cold review of everything built so far.
- 2026-10-12 Hover fixed (user: still nothing on hover): demo logs showed values produced but invisible; deck.gl's tooltip sat off screen at devicePixelRatio 2. Canvas draws the hover text itself; e2e at 2x checks placement. 23 e2e.
  - Next: NOT S7; user may propose a full cold review.
- 2026-10-12 Full cold review (../reviews/code_review_full_1/): A backend 7.5/7/5.5/7/7, B frontend
  7.5/7/8/6.5/5.5/7, C host readiness 3/3/7/6/4/4; 2 blockers, 21 major. Owner: token+cookie, keep
  default colours, host readiness before S7, rename to Canopy (logo). Batch R7 DONE (table:
  ../reviews/code_review_full_1/R7-fixes.md; ADR 0012): rename; access token + private files +
  state_dir; strict leaks closed, ids linked, browser error details; canopy bundle, start-up
  records, token find; cgroup v1/hybrid/parent limits, OOM labels; one memory budget, adopted and
  silent workers, per-block final check, queue and store caps; release archive + host guide +
  host config; robustness (barcode columns, HDF5 locking, ESTALE retry, meta cache); frontend
  (spatial view without copy, uint16 embeddings, foldable panels, long legends, GPU 2x e2e).
  270 backend, 72 unit, 25 e2e (also 25 on GPU at 2x).
  - Open: Linux run (needs Docker/Podman or a Linux machine; scripts/linux-smoke.sh).
  - Next: the owner's first host test (docs/host/host-guide.md); S7 starts with the view
    contract for plots (ADR 0012).
- 2026-10-12 S7 started with the plot view (owner's choice; ADR 0013): server summaries
  (/summary: violins, count tables, densities; 10 M cells 0.1-1.5 s), view contract for charts
  (content, overlays, margins, panel sizes), Plot view (violins, composition, scatter with axes,
  density map; shared colours; log1p axes), "Plot" button in the details. 275 backend, 79 unit,
  26 e2e.
  - Next: rest of S7 (multi-dataset workspace and shared colours, gene search, filters) after the
    owner tries the plot view.
- 2026-10-12 Plot redesign (owner: plot bound to the opened view): "Plot against a second feature"
  (unticked by default) under Colour by in embedding and spatial settings opens a plot view
  beside it; x follows the view's Colour by, y chosen there; the view's colours, hidden
  categories and legend apply; unticking or closing the view closes the plot. Plot button
  removed (ADR 0013 revised, S7a guide and form rewritten). 276 backend, 81 unit, 26 e2e.
  Commit 20acd51. Cold review of 477c92f..20acd51 launched (../reviews/code_review_S7a/).
  - Next: report reviews; owner does the S7a demo review.
- 2026-10-12 S7a cold review (../reviews/code_review_S7a/): A backend (4 high: unbounded
  categories, library text in bundles, cgroup headroom, token in output file), B frontend
  (1 high: categories; violin hairlines, squeezed scatter, density legend, hidden bars, labels).
  Owner: at most 1 000 categories for plots and Colour by; hidden categories leave bars; tmux;
  bundles from the start; cgroup commands in the guide. Batch R8 DONE (table:
  ../reviews/code_review_S7a/R8-fixes.md): category cap (server 409 + lists), bundle drops
  library text, headroom per limited cgroup less inactive file cache, link only to a terminal,
  per-token cookie name + any valid credential, summary reserve/slots/log fields, violins 0.37 s
  at 10 M, open redirect, missing counts, barcode code; frontend: free fit area published,
  axes clear of title/legend, trimmed violins + zero bar, natural order, middle-ellipsis labels,
  hidden rows in bars, idle status, stale dim, companion beside its view, full-canvas notice,
  orphan drop. 283 backend, 84 unit, 26 e2e (also 26 on GPU at 2x).
  - Next: owner's S7a demo review (docs/demo/S7a-plot-guide.md); then the first host test.
- 2026-10-13 S7a demo feedback (docs/demo/feedback-S7a.md): all steps work, correctness and
  speed good. Two changes done: the plot takes the bottom third of its view's tile instead of a
  tile of its own (viewCells; the view keeps its width, each plot stays under its dataset), and
  the scatter's axes cover points panned beyond them (title row kept above). Also: the store
  check waits for its server before cleanup. 283 backend, 87 unit, 26 e2e (also 26 on GPU at 2x).
  - Next: the owner's first host test (docs/host/host-guide.md), or the rest of S7.
- 2026-10-13 Linux trial (owner approved Colima + Docker on the Mac): scripts/linux-trial.sh runs
  a release in a fresh Ubuntu 24.04 container (x86-64 via Rosetta, 4 GB limit, normal user)
  through the host guide; 33 checks all pass (lock file on linux-64, backend tests with examples,
  token and 401, private files under umask 022, cgroup v2 limit 4.0 GB and headroom, data API,
  SIGUSR1 stacks, bundle, clean stop). New: start-up warning memory_budget_above_limit.
  linux-smoke.sh removed (replaced). Results in .cache/linux-trial/<time>/.
  - Next: the owner's first host test, or the rest of S7.
- 2026-10-13 First host test (owner): the server runs; new files appear after Refresh;
  .zarr.tar.gz archives must be unpacked (the demo pre-extracts them into .cache/examples).
  `canopy bundle` refused on the host: false matches. A SpatialData store's `software_version`
  was taken as a name and matched the installed spatialdata version (host.json, start-up line);
  locally also a var index "gene" matched the log field `what`. Version numbers are no longer
  names, `what` is a program field, and `--show-names` prints the matched names to the owner's
  terminal only (host guide section 8).
- 2026-10-13 First host bundle (bundles/, git-ignored) read. Healthy: no crashes, 1 error line
  (an expected too_many_values refusal logged at error level), 5 conversions done (largest:
  47 GB h5ad, 1.77 M cells, 45 min, X stage 45 min, peak 11.4 GB), server RSS ≤ 0.6 GB, API p95
  < 0.5 s. Found: interaction at ~1.7 M cells runs at ~9 fps (median frame 100–115 ms, M2);
  /api/jobs stalled 1–2.4 s four times while a conversion started; a new store was inspected
  twice at once (1.07 s each); the server's start-up line says nfs4 for cache and root, the
  bundle run says xfs; the browser's error code is dropped from client events at strict; a
  second job waited 48 min behind the 45 min one (max_running 1).
- 2026-10-13 Fixes from the first host bundle (owner: go ahead with items 1 and 3; NFS data and
  cache accepted). Frame benchmark `frontend/e2e/frames.spec.ts` (CANOPY_BENCH=1, synthetic 1 M /
  3 M, GPU 2×): on this M2 panning holds 60 fps; a full-view draw of 1 M points costs ~22 ms and
  a hover pick ~10 ms; the host's ~110 ms was not reproduced. Done: hover picks at most every
  100 ms while moving (plus one at rest); the canvas budget adapts (lowered when moving at its
  full budget runs below ~40 fps, kept per browser, `lod_budget` events); `frames` reports
  moving frames, views, cells, budget and device pixels. Backend: a new store is described once
  for concurrent requests; expected refusals log `stage_refused` (info); plain client codes
  (`c_code`, `c_kind`) kept at strict. Host guide: state_dir local (NFS stall explained), job
  settings for a large host.
- 2026-10-13 Owner: host retest first (release a530caa640, state_dir local), meanwhile the S7
  design note: docs/design/S7-workspace-note.md (A workspace across datasets, B colours, C search
  and filters; 7 questions). Waiting for the owner's answers before building.
- 2026-10-13 Second host bundle (release a530caa640, run on the storage host: data, cache and
  state on local xfs; 10 min, M2 laptop screen 1440×778 at 2×). Healthy: no errors, RSS ≤ 0.5 GB,
  API max 0.4 s (obsm of 1.77 M cells), gene max 57 ms (NFS run: 225 ms), /api/jobs max 14 ms
  (no conversion ran, so the NFS stall was not re-tested). Frames: moving median 16.6 ms (60 fps)
  with 2 and 4 views, 3.4 M cells, budget 1 M; no `lod_budget` change (none needed); hover throttled
  (picked ≤ moves). Open: the first test's ~110 ms was on a 2560×1440 display; re-check there.
- 2026-10-13 Owner: the server test counts as successful. S7 answers (note §7): 1–3 independent
  views usually; linked opening of up to 10–20 datasets by ticking them; linked views share all
  settings but the embedding; NA for a missing column; preset colours checked for conflicts and
  regenerated; lasso with the two-feature plot now; export, saved workspaces (on the server,
  shared) later. S7b built: linked groups (ADR 0014): ticks and *Open linked* in the file
  browser, one tile per group with one legend, shared settings (`ownKeys` per type), fitted at
  one scale and linked pan and zoom, group colours (`views/linked.ts`: union of categories,
  preset-colour check, one number range, NA). Tests: `linked.test.ts` (11), e2e `linked.spec.ts` (2) and
  linked spatial views. Demo guide `docs/demo/S7b-linked-guide.md`. Next: S7c lasso.
- 2026-10-13 S7c built: lasso selection (ADR 0015): *lasso* in a view's title row (embedding,
  spatial), Shift adds, Esc stops; all cells inside (not only those drawn), hidden ones left out;
  kept per view in the page (mask), outline while the coordinates stay; *N selected ×*. *Plot
  against: Lasso selection*: composition (categories) or violins (numbers, genes) of the selected
  cells vs the others, computed in the browser. Tests: `selection.test.ts` (6), e2e lasso. The
  linked spatial e2e moved to the end of browse.spec.ts (it converts region_3, which two tests
  there need unconverted).
- 2026-10-13 Owner: plots and lasso staying out of linked groups, and page-only selections, are
  right. Cold review of 54855a9..0b0a822 launched before the S7b–c demo
  (../reviews/code_review_S7bc/: A backend/ops/bundle privacy, B frontend S7b–c, LOD, hover).
- 2026-10-13 S7b–c cold review (../reviews/code_review_S7bc/): A backend/ops 2 high (bundle
  refuses on common words with no way out; version filter hides dated names), 4 medium, 6 low;
  B frontend 1 high (lasso 30 px above the pointer), 5 medium, 13 low. Owner: go ahead, option 2
  (one scale per coordinates in a group), and a linked group and independent views are mutually
  exclusive (Close all offered; ticks kept). Batch R9 DONE (table:
  ../reviews/code_review_S7bc/R9-fixes.md): bundle check without its own text, `--accept-name`,
  bare versions only; refusal codes logged; strict keeps the server's own codes only; host guide
  (absolute paths on upgrade, conversion sizing); trial scripts; lasso position and lifetime;
  scale classes and refits keeping the user's zoom; tuner on drags only, display-relative,
  per session; group colours once per group; parallel *Open linked*; most-shared default
  column and an NA line; group reset; restore caps; stale hover text. Linux trial not re-run.
- 2026-10-13 S7b–c demo feedback (docs/demo/feedback-S7b.md, triage S7b-feedback-triage.md): all
  steps work except converting the two regions, which failed with "the file changed": the
  index kept dataset ids from before the project folder was renamed (a rescan skipped datasets
  whose file times had not changed). Fixed: a rescan compares the id (real path) too; the same
  would have hit a host whose root moved. Also: in a group only views showing the same
  coordinates pan and zoom together; ticking replaces the dataset details; lasso icon.
- 2026-10-13 Owner: local demo issues fixed; next the third host test. Host guide §12 checklist
  (upgrade, conversion of indexed datasets, linked spatial views at 10–20 regions, frames on the
  external display, lasso at 1.7 M cells, bundle). Release built for it.
- 2026-10-14 Third host bundle (release 1b5f2a67e0; 144 cores, 3 TB, xfs, no cgroup limit; one
  name let through with `--accept-name`). Healthy: 34 conversions all done, no crashes (the 74
  crash files are empty); 21 older-format (zarr v2) SpatialData stores converted and opened (one
  reader UserWarning each; 4 dropped polygon holes); the 1.65 M-cell h5ad 10 min / 14 GB, the
  55 GB one 16 min; spatial 5–38 s, ≤ 3.4 GB; server RSS ≤ 0.6 GB. Linked groups of 19 and 21
  spatial regions and 19 embeddings on 2560 × 1318: moving 10–15 ms (spatial), ~20 ms
  (embeddings), stalls to ~190 ms while tiles and outlines load; budget never lowered. Views ready
  0.17 s median, 3.8 s at most in the big groups. Lasso at 1.65 M: 23–165 ms. Found: two
  unhandled browser errors after opening two regions linked: Viv reads a tile starting past the
  image's right/bottom edge as an empty slice, which zarrita refuses ("Input contains an empty
  iterator"), and Viv only passes over its own bounds errors; the bundle check refused a folder
  called "private" (the start-up line's `file_access` setting); empty crash files listed.
- 2026-10-14 Host test 3 batch (owner: all; clean-up in the docs only): tiles outside an image
  refused before reading (and quietly); zero-length arrays read as empty; errors report two
  caller frames and keep known library messages at strict; `file_access`/`auth` are program
  fields for the check; empty crash files left out. Group lock (unlock: views move alone; lock:
  back to one fitted scale, linked); shift-click range ticking; *Convert all N* for ticked
  spatial datasets (fed to the server's queue, retried when full); a gear in every view's and
  group's title row (unfolds the settings panel). Host guide §13: `canopy cache prune` after
  moves. ADR 0014 revised.
- 2026-10-14 Owner: `canopy cache prune --dry-run` said "would free 0.00 GB" after a folder
  rename. A read-only listing on the host (bundles/prune_log.txt, names: not to be copied) found
  29 of 54 converted copies unused (≈ 58 GB), so prune had looked elsewhere: without `--config`
  it fell back to the defaults, a `cache` folder in the current directory, made on the spot.
  Fixed: `cache prune` and `catalog scan` need the config (refuse otherwise); prune refuses a
  missing cache folder, names the cache folder and index it uses, and `--dry-run` lists every
  copy (kept, with the datasets using it, or to remove). Host guide §13, README.
- 2026-10-14 Owner: host test good, no further bundle; next: a cold review of 0b0a822..a9a19c7
  (../reviews/code_review_H3/, running), the S8 leftovers, the Linux trial, then Checkpoint A.
- 2026-10-14 S8 leftovers: `canopy selfcheck --config` (config paths absolute; cache/state/log
  folders writable, private, file system, free space, locks where the index is; memory budget and
  conversions against the account limit; each data root listed and timed with a test read; the
  port; the index; unused converted copies). Plain lines on the terminal, `selfcheck` events with
  codes and numbers only (`area`, `fstype` are program fields for the bundle check). `canopy
  analyse <bundle> [--previous] [--out]` on this Mac: problems first, the performance targets
  (reports/09), browser and server timings, memory, conversions, index, change from an earlier
  bundle; read in memory, never extracted. On the third host bundle it found what the manual
  reading missed: genes in the 19-region group took 1.6 s per view (the views load at once;
  server ≤ 225 ms each); gene loads in linked groups are now marked (`linked`) and reported
  apart from the targets. Scripted test suites and a browser test page dropped (the host tests
  covered them). Linux trial runs selfcheck (passes; fails on a budget above the 4 GB limit) and
  analyses its bundle. Host guide §6, README.
- 2026-10-14 Linux trial (release 4c263e5): every install check passed, incl. selfcheck (passes;
  fails on a budget above the 4 GB limit) and the analyser on its bundle; one backend test
  assumed the default 8 GB budget (fixed, e07df40).
- 2026-10-14 H3 cold review (../reviews/code_review_H3/): A backend/ops 1 high (prune deletes
  every copy when its index is new or empty), 3 medium, 9 low, a design note (versions by real
  path); B frontend 0 high, 4 medium, 9 low. Owner: fix all; Close all confirms; versions
  relative to the data folder. Batch R10 DONE (../reviews/code_review_H3/R10-fixes.md): safe
  prune; version = root name + path in root + stamp, earlier copies carried over on the first
  scan; bundle check spares program text, ignores case, checks lists; config required for
  bundle/link/token find; complete code vocabulary with a test over the source; fixed-shape
  telemetry fields; one scale for groups zoomed while loading; tuner on input-to-draw delay;
  lasso failures shown; stable fit (no redraw of every cell per pan frame); relock by Reset
  refits; Close all asks; convert ticked shows failures and can stop waiting.
- 2026-10-14 Linux trial of e5af801 (R10): ALL CHECKS PASSED. S7, S8, S9 marked done; next is
  Checkpoint A (the owner uses the prototype; then decide stage 3).
- 2026-10-14 Full cold review 2 (../reviews/code_review_full_2/; three reviewers, resumed once
  after the usage limit): A security/ops 2 high, 6 medium, 9 low (files inside a data root could
  read any file of the account; paths in strict logs); B data 2 high, 2 medium, 7 low (64-bit
  label ids through float64; violins dropped low counts); C frontend 3 high, 7 medium, 6 low
  (group settings were one member's; two tabs overwrite; unbounded split in groups). Owner:
  admin and member links; capped integer genes; groundwork after Checkpoint A; the share above
  0 more visible. Batch R11 DONE (../reviews/code_review_full_2/R11-fixes.md).
- 2026-10-15 Owner: a new view opened the first embedding in the file (often a PCA or a latent
  space). Embeddings are now ranked: UMAP, t-SNE, other visualisation methods (draw_graph/FA2,
  PHATE, MDE, TriMap, PaCMAP, densMAP, SPRING), other 2-column embeddings, then the rest; within a
  rank the usual name (X_umap, X_tsne), 2 columns, shorter names first (`embedding_rank`).
- 2026-10-15 Owner: legends listed categories by name. Legends, Split-by panels, violins and
  composition bars now keep the column's own order: a category column's `.cat.categories`
  (stages, time points), text columns sorted as the server sends them (as scanpy orders them),
  false before true; a linked group's legend keeps the first dataset's order, then categories
  only later datasets have.
- 2026-10-16 Internal testing (via the owner): Split by offered only category columns. Number
  columns with 2 to 64 different values (time points, replicate numbers) are offered too, one
  panel per value, titled with the column ("day 3.5"). The server lists them on request
  (`/obs/levels`: every number column read once per dataset version, asked for by the selected
  view's settings and by a view split by numbers); the browser matches values exactly to the
  levels. Groups: the values of any member. The demo dataset gained a `day` column; unit and e2e
  tests.
- 2026-10-22 GitHub issues from internal testing (quadbio/canopy #1, #2) and the owner:
  #2 legend search: legends with more than 10 categories have a search box (any part of the
  name, ignoring case, all categories, not only the first 200), with "show only these" and
  "hide these". #1, option A (owner; free-floating windows not done: one WebGL canvas, overlap
  would cost the drawing speed): views move by dragging their grip onto another view (it takes
  that place) or Alt+←/→; within a linked group among its members; a plot below a view moves
  with it. *Columns* (Auto, 1–6; saved with the workspace) fixes the grid, also inside a linked
  group. Owner: "Open several times" with a count (default 1; refused, with the number that
  fits, beyond the 9 views); copies titled (1), (2), … Unit and e2e tests (arrange.spec.ts).
- 2026-10-22 Owner: a fixed number of columns stayed after all views were closed, and with one
  view the choice was hidden, so it could not be set back. Now the columns go back to Auto when
  the last view closes (one by one or Close all), and the choice is shown with one view while
  a number is set. Unit and e2e tests.
- 2026-10-22 Docs: ADR 0010 (split by numbers, `/obs/levels`; arranging views and columns, why
  not free-floating windows) and ADR 0014 (reorder and columns in a group, legend search); the
  user guide artifact gained "Arranging views", the legend search, split by numbers, open
  several times, and the column order and default embedding of 2026-10-15.
- 2026-10-22 Owner: the grip did not drag in a real browser (Alt+arrows worked; the e2e drag
  passed with Playwright's synthetic drag). The grip used the browser's drag and drop, and the
  drop targets appearing over the grip as the drag started let browsers cancel it. Now plain
  pointer events (pointer capture on the grip, the target found under the pointer, a 4 px start
  threshold, Esc cancels); also works with a pen or touch. Checked by hand in Chrome.
- 2026-12-04 Plan for issues #3, #4, #5 (owner's decisions):
  - #5: the legend lies over the view; opening/closing it never refits; the first fit ignores it.
    Views split into panels fold their legend by default; plots keep their legend strip; linked
    groups as single views.
  - #3: Focus button per view (focused: left 75 % × full height; the others share the right
    25 %, one column up to 4, then two; small tiles fold legends); Focus again or Unfocus in the
    top bar ends it; closing the focused view or a mixed linked/unlinked canvas ends it; no
    button with one view; Columns ignored and dragging off while focused; zoom kept on resize;
    only when no view is linked or all views are in one group (then a member is focused and
    all members show the same region, zoom by tile size); off with several groups. Kept in
    session storage (refresh only).
  - #4: Markers section (scanpy rank_genes_groups layout only): pick the result's groupby
    column, then the group: top 50 genes in X (others skipped); note on mismatch with obs.
    Off in linked groups and for pre-0.8 files. Converted copies: contract v0.3
    `uns/canopy/markers/` (results or an empty "none" group), written by conversions and, for
    older copies, once by the server from the source (atomic, locked). v0.3 draft needs sign-off.
  - Release 1 = #5 + #3 (frontend); then #4. One cold review after #4 by four independent
    reviewers: a Claude subagent, Codex, Kimi, Antigravity.
- 2026-12-04 Issues #5 and #3 done (frontend only; ADR 0010, 0014):
  - #5: legends lie over their views (no 250 px strip; first fit ignores the legend; folding or
    opening never refits). Folded by default in small cells, split views and tiles beside a
    focused view; plots keep the strip (`legendBeside`). A group's legend lies over its views
    below their title rows (it covered the top-right member's buttons otherwise), above them.
  - #3: Focus button per view (`focusCells`, `workspace.focusable/focusedOf/setFocus`), Unfocus in
    the top bar, Columns disabled and dragging off while focused, minor tiles (legend folded,
    first panel, "1 of N panels"), session storage. Group members: tile scales in `FitLayout`
    (fit, atZoom, linkedStates by data distance), re-linking to the largest member when tiles
    change size after the user moved the group; the group legend at the focused member's right.
  - Tests: unit `views/focus.test.ts` + workspace focus tests (146 unit); e2e `focus.spec.ts`
    (4 tests). Two older e2e tests adjusted to the legend over the view (wheel left of the
    group legend; colour share measured in the left half). `browse.spec` "hiding a category…"
    had failed since 7200316 (Erythroid's share 0.1 % after the category-order change, under the
    0.2 % threshold): it now uses Gut. All 40 e2e tests pass.
- 2026-12-04 Issue #4 done (ADR 0016; contract 0.3 draft, SPEC §4.7, awaiting sign-off):
  `canopy.data.markers` reads scanpy `rank_genes_groups` results (any uns key with `names` +
  `params.groupby`; first 100 rows of each rec-array; pts frames; genes placed in the served
  var, others skipped and counted); `/markers` and `/markers/{k}?group=` (column and group
  checks); conversions write `uns/canopy/markers` (empty when none); stores converted before get
  it once from the source (hidden folder + rename, per-store lock, outside the consolidated
  metadata; validator exception). Pre-0.8 layouts: not offered. Browser: Markers section in the
  colour settings (not in linked views), 50 genes, click colours. Demo data: three results.
  Tests: 9 backend, 2 unit, 2 e2e.
- 2026-12-04 Cold review of #3/#4/#5 (../reviews/code_review_I345/: Claude, Codex, Kimi read-only;
  Antigravity gave no report: its headless mode needs the auto-approve flag, blocked here). One
  high (marker frames read whole, outside the memory budget), medium: split members in a focused
  group, zoom lost on Unfocus, group legend over buttons, duplicate var names, silent errors,
  validator exemption for 0.3, depth not enforced, tmp leftovers, vanished source. Owner: fix
  all (batch R12); group legend folded by default when the group shows more than one view;
  contract 0.3 approved with R12's changes (exactly 100 per group; the late-group exception only
  for stores converted before 0.3).
- 2026-12-04 Batch R12 DONE (../reviews/code_review_I345/R12-fixes.md): marker frames read at the
  marker genes only and the read reserved; panel-based scales in focused groups; a split view
  keeps its zoom on Unfocus; group legend folded when the group shows more than one view;
  duplicate names, ranks and skipped counts; errors with Retry; ETags; text columns checked;
  validator: exception only before 0.3, nodes listed from the folders on disk (a pre-existing
  blind spot), depth/ranks/caps per result, tmp folders ignored; write-back leftovers cleaned.
  Contract 0.3 approved (SPEC §4.7: `ranks`, exactly 100 per group).
