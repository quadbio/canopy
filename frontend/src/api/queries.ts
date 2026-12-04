// TanStack Query hooks: caching, de-duplication and loading states for every backend read.

import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { catalog, datasets, jobs, me } from './endpoints';
import type { Job, SummaryQuery } from './types';
import { timeAsync } from '../telemetry/telemetry';

const MINUTE = 60_000;

export const useRoots = () => useQuery({ queryKey: ['roots'], queryFn: catalog.roots, staleTime: MINUTE });

export const useFolder = (root: string, path: string, enabled = true) =>
  useQuery({ queryKey: ['folder', root, path], queryFn: () => catalog.folder(root, path), enabled, staleTime: MINUTE });

export const useSearch = (q: string) =>
  useQuery({
    queryKey: ['search', q],
    queryFn: ({ signal }) => catalog.search(q, signal),
    enabled: q.trim().length > 0,
    placeholderData: keepPreviousData,
    staleTime: MINUTE,
  });

export const useDatasetDetail = (id: string | null) =>
  useQuery({ queryKey: ['dataset', id], queryFn: () => catalog.dataset(id!), enabled: !!id, staleTime: MINUTE });

export const useCatalogStatus = () =>
  useQuery({
    queryKey: ['catalog-status'],
    queryFn: catalog.status,
    refetchInterval: (q) => (q.state.data?.scanning ? 1000 : 15_000),
  });

/** "admin" or "member" (the link this browser came with); asked once a page. */
export const useAccess = () =>
  useQuery({ queryKey: ['me'], queryFn: me, staleTime: Infinity, retry: 1 }).data?.access ?? null;

/** Query options for a dataset's metadata (shared by `useMeta` and the file browser's Open). */
export const metaQuery = (id: string, table: string | null) => ({
  queryKey: ['meta', id, table],
  queryFn: () => timeAsync('dataset_meta', () => datasets.meta(id, table)),
  staleTime: 10 * MINUTE,
  retry: false,
});

export const useMeta = (id: string, table: string | null) => useQuery(metaQuery(id, table));

// Arrays (10–40 MB each at 10 M cells) are dropped 30 s after no view uses them, and keyed by the
// dataset version, so a rewritten file is never answered from an old copy.
const ARRAY_GC_MS = 30_000;
// Genes are browsed quickly, one after another: keep only the last few around.
const GENE_GC_MS = 5_000;

export const useObs = (id: string, table: string | null, column: string | null, version: string | undefined) =>
  useQuery({
    queryKey: ['obs', id, version, table, column],
    queryFn: ({ signal }) =>
      timeAsync('obs_loaded', () => datasets.obs(id, table, column!, signal), (a) => ({ n: a.data.length })),
    enabled: !!column && !!version,
    staleTime: Infinity,
    gcTime: ARRAY_GC_MS,
    retry: false,
  });

export const useObsLabels = (id: string, table: string | null, column: string | null, version: string | undefined) =>
  useQuery({
    queryKey: ['obs-labels', id, version, table, column],
    queryFn: () => datasets.labels(id, table, column!),
    enabled: !!column && !!version,
    staleTime: Infinity,
    retry: false,
  });

/** Numeric columns a view may be split by; asked for only when `enabled` (settings open, or a
 * numeric column chosen), as every numeric column is read for it. */
export const levelsQuery = (id: string, table: string | null, version: string | undefined, enabled = true) => ({
  queryKey: ['obs-levels', id, version, table],
  queryFn: () => datasets.levels(id, table),
  enabled: enabled && !!version,
  staleTime: Infinity,
  retry: false,
});

export const useObsLevels = (id: string, table: string | null, version: string | undefined, enabled = true) =>
  useQuery(levelsQuery(id, table, version, enabled));

/** Marker gene results of a table (issue #4), once per dataset version. */
export const useMarkerSets = (id: string, table: string | null, version: string | undefined, enabled = true) =>
  useQuery({
    queryKey: ['markers', id, version, table],
    queryFn: () => datasets.markers(id, table),
    enabled: enabled && !!version,
    staleTime: Infinity,
    retry: 1, // one more try for a passing failure; then the section shows the error
  });

/** The top marker genes of one group. */
export const useMarkerList = (
  id: string,
  table: string | null,
  version: string | undefined,
  result: number | null,
  group: string | null,
) =>
  useQuery({
    queryKey: ['marker-list', id, version, table, result, group],
    queryFn: () => datasets.markerList(id, table, result!, group!),
    enabled: !!version && result !== null && group !== null,
    staleTime: Infinity,
    retry: false,
  });

export const useEmbedding = (
  id: string,
  table: string | null,
  key: string | null,
  dims: number[],
  version: string | undefined,
) =>
  useQuery({
    queryKey: ['obsm', id, version, table, key, dims.join(',')],
    queryFn: ({ signal }) =>
      timeAsync('embedding_loaded', () => datasets.obsm(id, table, key!, dims, signal), (a) => ({ n: a.shape[0] })),
    enabled: !!key && !!version,
    staleTime: Infinity,
    gcTime: ARRAY_GC_MS,
    retry: false,
  });

export const useGenes = (id: string, table: string | null, version: string | undefined, enabled = true) =>
  useQuery({
    queryKey: ['genes', id, version, table],
    queryFn: () => timeAsync('genes_loaded', () => datasets.genes(id, table), (g) => ({ n: g.names.length })),
    enabled: enabled && !!version,
    staleTime: Infinity,
    retry: false,
  });

export const useGene = (
  id: string,
  table: string | null,
  index: number | null,
  matrix: string,
  version: string | undefined,
  linked = false, // a view of a linked group: its members load the gene at once (telemetry)
) =>
  useQuery({
    queryKey: ['gene', id, version, table, matrix, index],
    queryFn: ({ signal }) =>
      timeAsync('gene_loaded', () => datasets.gene(id, table, index!, matrix, signal), (g) => ({
        n: g.values.length,
        nnz: g.nnz,
        linked: linked ? 1 : 0,
      })),
    enabled: index !== null && index >= 0 && !!version,
    staleTime: Infinity,
    gcTime: GENE_GC_MS,
    retry: false,
  });

/** A plot's summary (computed on the server, cached there and here). */
export const useSummary = (id: string, table: string | null, version: string | undefined, q: SummaryQuery | null) =>
  useQuery({
    queryKey: ['summary', id, version, table, q],
    queryFn: ({ signal }) => timeAsync('summary_loaded', () => datasets.summary(id, table, q!, signal), (r) => ({ kind: r.kind })),
    enabled: !!q && !!version,
    staleTime: Infinity,
    gcTime: GENE_GC_MS,
    retry: false,
    placeholderData: keepPreviousData,
  });

const ACTIVE = new Set(['queued', 'running']);

/** A job, followed every second while it is queued or running. */
export const useJob = (id: number | null, initial?: Job | null) =>
  useQuery({
    queryKey: ['job', id],
    queryFn: () => jobs.get(id!),
    enabled: id !== null,
    initialData: initial ?? undefined,
    refetchInterval: (q) => (q.state.data && ACTIVE.has(q.state.data.state) ? 1000 : false),
  });

/** Representative cells of a large dataset (sorted int32 indices). */
export const useSubset = (id: string, table: string | null, n: number | null, version: string | undefined) =>
  useQuery({
    queryKey: ['subset', id, version, table, n],
    queryFn: ({ signal }) => timeAsync('subset_loaded', () => datasets.subset(id, table, n!, signal), (a) => ({ n: a.data.length })),
    enabled: n !== null && !!version,
    staleTime: Infinity,
    retry: false,
  });
