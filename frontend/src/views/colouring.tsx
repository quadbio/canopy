// Colouring cells by an obs column or a gene, shared by the views that show cells (embedding,
// spatial): the parameters, their checks, the hook that loads values and builds the GPU colour
// table (colour/gpu.ts), the settings fields and the legend. A view keeps these parameters
// under the same names (`ColourParams`), so they are remembered and reset alike.

import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useGene, useGenes, useMeta, useObs, useObsLabels } from '../api/queries';
import type { ColumnMeta, DatasetMeta, GeneList, GeneVector } from '../api/types';
import {
  categoryColouring,
  constantColouring,
  displayRange,
  numberColouring,
  robustRange,
} from '../colour/colouring';
import { gpuValues, type ValueColour } from '../colour/gpu';
import { isMissing } from '../colour/missing';
import {
  categoryColours,
  COLORMAP_LABELS,
  colormapGradient,
  type ColormapName,
  COLORMAPS,
  coloursExtended,
  hexToRgb,
  MISSING,
  normaliseHex,
  PALETTE_LABELS,
  type PaletteName,
  PALETTES,
  paletteSize,
  resolvePalette,
  type RGB,
  rgbToHex,
} from '../colour/palettes';
import { assignSlots } from '../colour/slots';
import { useWorkspace, type ViewSpec } from '../state/workspace';
import { event } from '../telemetry/telemetry';
import { Conversion } from '../ui/Conversion';
import { ColourInput, Field, Help, type OptionGroup, Select } from '../ui/controls';
import { GeneSearch } from '../ui/GeneSearch';
import { MarkerFields } from './markers';
import { unionColumns, useGroupGenes, useGroupMetas } from './groupMeta';
import { groupScheme, type LinkedEntry, useLinked } from './linked';
import type { ViewOutput } from './registry';

/** What the points are coloured by: an obs column, or a gene (its var index name) read from
 * `matrix` (X or a layer; X when absent). */
export interface ColourBy {
  kind: 'obs' | 'gene';
  name: string;
  matrix?: string;
}

export interface ColourParams {
  colorBy: ColourBy | null;
  hidden: string[]; // hidden category names of the current colorBy column
  palette: PaletteName; // categories
  // Colours chosen by hand: column name → category name → "#rrggbb" (over the palette).
  customColours: Record<string, Record<string, string>>;
  colormap: ColormapName; // numbers
  sortByValue: boolean; // numbers: draw higher values on top
  hover: boolean; // show the value of the cell under the pointer
  legendCollapsed?: boolean;
  unlocked?: boolean; // a linked group's views zoom and pan each on its own (shared by the group)
  [key: string]: unknown;
}

/** The colouring parameters alone (without the index signature of view parameters). */
export type ColourSettings = Pick<
  ColourParams,
  'colorBy' | 'hidden' | 'palette' | 'customColours' | 'colormap' | 'sortByValue' | 'hover'
>;

export const BASE_RGB: RGB = [80, 110, 160];
// Legend order: 2 before 10, "cluster 9" before "cluster 10" (codes keep the stored order).
// Columns with more categories than this are listed but not chosen by default.
const DEFAULT_MAX_CATEGORIES = 60;
// Columns with more categories are neither coloured by nor plotted (the owner's limit: real
// annotations have far fewer; a cell id column chosen by mistake would not); the server
// refuses plot summaries beyond it too (summary.MAX_PLOT_CATEGORIES).
export const MAX_CATEGORIES = 1_000;

export function colourable(c: ColumnMeta): boolean {
  if (c.kind === 'numeric' || c.kind === 'boolean' || c.kind === 'string') return true;
  return c.kind === 'categorical' && c.categories !== null && c.categories.length <= MAX_CATEGORIES;
}

// Names that usually hold the annotation people want to see first.
const PREFERRED = /cell.?type|annotation|cluster|leiden|louvain/i;

/** Default colouring: a categorical column, preferring cell-type/cluster names, then columns
 * that come with colours, then any with few enough categories. */
export function defaultColumn(meta: DatasetMeta): string | null {
  const cats = meta.obs.filter(
    (c) =>
      c.kind === 'categorical' &&
      c.categories &&
      c.categories.length > 1 &&
      c.categories.length <= DEFAULT_MAX_CATEGORIES,
  );
  const rank = (c: ColumnMeta) => (PREFERRED.test(c.name) ? 0 : 2) + (c.colors ? 0 : 1);
  return [...cats].sort((a, b) => rank(a) - rank(b))[0]?.name ?? null;
}

export function defaultColourBy(meta: DatasetMeta): ColourBy | null {
  const name = defaultColumn(meta);
  return name ? { kind: 'obs', name } : null;
}

/** `colorBy` from saved settings: a column name (older builds) or `{kind, name}`. */
export function normaliseColourBy(v: unknown): ColourBy | null {
  if (typeof v === 'string' && v) return { kind: 'obs', name: v };
  if (v && typeof v === 'object') {
    const c = v as Partial<ColourBy>;
    if (c.kind === 'obs' && typeof c.name === 'string' && c.name) return { kind: 'obs', name: c.name };
    if (c.kind === 'gene' && typeof c.name === 'string' && c.name) {
      return typeof c.matrix === 'string' && c.matrix && c.matrix !== 'X'
        ? { kind: 'gene', name: c.name, matrix: c.matrix }
        : { kind: 'gene', name: c.name };
    }
  }
  return null;
}

/** Hand-picked colours from saved settings: only well-formed entries. */
export function normaliseCustom(v: unknown): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [col, m] of Object.entries(v as Record<string, unknown>)) {
    if (!m || typeof m !== 'object') continue;
    const ok: Record<string, string> = {};
    for (const [label, hex] of Object.entries(m as Record<string, unknown>)) {
      const h = normaliseHex(hex);
      if (h) ok[label] = h;
    }
    if (Object.keys(ok).length) out[col] = ok;
  }
  return out;
}

/** The colouring parameters from saved settings, made valid. */
export function normaliseColourParams(r: Record<string, unknown>): ColourSettings {
  return {
    colorBy: normaliseColourBy(r.colorBy),
    hidden: Array.isArray(r.hidden) ? r.hidden.filter((h): h is string => typeof h === 'string') : [],
    palette: PALETTES.includes(r.palette as PaletteName) ? (r.palette as PaletteName) : 'auto',
    customColours: normaliseCustom(r.customColours),
    sortByValue: typeof r.sortByValue === 'boolean' ? r.sortByValue : true,
    colormap: COLORMAPS.includes(r.colormap as ColormapName) ? (r.colormap as ColormapName) : 'viridis',
    hover: typeof r.hover === 'boolean' ? r.hover : true,
  };
}

/** Default colouring parameters for a dataset. */
export function defaultColourParams(meta: DatasetMeta): ColourSettings {
  return {
    colorBy: defaultColourBy(meta),
    hidden: [],
    palette: 'auto',
    customColours: {},
    colormap: 'viridis',
    sortByValue: true,
    hover: true,
  };
}

/** The colouring this dataset can actually show; notes when a saved choice no longer exists.
 * In a linked group the choice is the group's: kept as it is (a dataset without the column or
 * gene shows its cells as NA). */
export function effectiveColouring<P extends ColourParams>(
  p: P,
  meta: DatasetMeta,
  genes?: GeneList,
  linked = false,
): { p: P; notes: string[] } {
  const notes: string[] = [];
  let out = p;
  if (linked) return { p, notes };
  if (p.colorBy?.kind === 'gene') {
    const { name } = p.colorBy;
    let matrix = meta.matrices.find((m) => m.name === (p.colorBy!.matrix ?? 'X'));
    if (!matrix) {
      notes.push(`values “${p.colorBy.matrix}” not found, using X`);
      matrix = meta.matrices.find((m) => m.name === 'X');
      out = { ...out, colorBy: { kind: 'gene', name } };
    }
    if (!matrix || matrix.access === 'needs_conversion') {
      notes.push('gene expression in this dataset needs a one-time conversion first');
      out = { ...out, colorBy: null, hidden: [] };
    } else if (genes && !genes.names.includes(name)) {
      notes.push(`gene “${name}” not found`);
      out = { ...out, colorBy: null, hidden: [] };
    }
  } else if (p.colorBy && !meta.obs.some((c) => c.name === p.colorBy!.name)) {
    notes.push(`column “${p.colorBy.name}” not found`);
    out = { ...out, colorBy: null, hidden: [] };
  }
  return { p: out, notes };
}

export type ColourLegendData =
  | {
      kind: 'categories';
      name: string;
      labels: string[];
      colours: RGB[];
      counts: number[];
      order: number[]; // natural order of the labels
      extended: boolean; // more categories than palette colours: interpolated colours added
      custom: boolean[]; // colour chosen by hand
      regenerated?: boolean; // linked group: preset colours disagreed, palette colours instead
      na?: { cells: number; datasets: number }; // linked group: datasets without the column
    }
  | { kind: 'numeric'; name: string; range: [number, number]; colormap: ColormapName };

/** A gene's readable name: its symbol when the index holds ids. */
export function geneLabel(genes: GeneList, i: number): string {
  return genes.symbols?.[i] || genes.names[i];
}

/** Colour scale of a gene: from 0 (or the lowest value, if negative) to the 99th percentile of
 * its non-zero values, so a few extreme cells do not wash out the rest. */
export function geneRange(g: GeneVector): [number, number] {
  const lo = Math.min(0, g.min);
  const hi = g.p99 > lo ? g.p99 : g.max > lo ? g.max : lo + 1;
  return [lo, hi];
}

export function countCodes(codes: ArrayLike<number>, k: number): number[] {
  const counts = new Array<number>(k).fill(0);
  for (let i = 0; i < codes.length; i += 1) {
    const v = codes[i];
    if (v >= 0 && v < k) counts[v] += 1;
  }
  return counts;
}

/** Whole numbers as they are (counts), others with 4 significant digits. */
export function formatValue(v: number): string {
  return Number.isInteger(v) ? String(v) : Number(v).toPrecision(4);
}

export interface Colouring {
  /** Whether a column or gene is chosen (else one base colour). */
  coloured: boolean;
  /** One value per cell for the GPU (`getColourValue`), when loaded. */
  values: { value: Float32Array; size: number } | null;
  valueColour: ValueColour | null;
  legend: ColourLegendData | undefined;
  /** Text for cell `i` (null for hidden cells). */
  tooltip: (i: number) => string | null;
  error: unknown;
  retry: () => void;
  /** The colouring's name (column, or gene symbol and matrix). */
  name: string | null;
  /** Linked group: this dataset lacks the group's column or gene (its cells are NA). */
  missingHere: boolean;
}

/** A view in a linked group (its colours are the group's, views/linked.ts). */
export interface LinkRef {
  group: string;
  view: string;
}


/** Loads what the cells are coloured by and builds the GPU colour table. `n`: the number of
 * cells the values must have (values of another length are ignored while they load). */
export function useColouring(
  datasetId: string,
  table: string | null,
  p: ColourParams,
  n: number | null,
  link?: LinkRef,
): Colouring {
  const meta = useMeta(datasetId, table);
  const version = meta.data?.version;
  const genes = useGenes(datasetId, table, version, p.colorBy?.kind === 'gene');
  const column = (p.colorBy?.kind === 'obs' && meta.data?.obs.find((c) => c.name === p.colorBy!.name)) || null;
  const obs = useObs(datasetId, table, column ? column.name : null, version);
  const labelsQ = useObsLabels(datasetId, table, column?.kind === 'string' ? column.name : null, version);
  const geneIndexOf = useMemo(() => (genes.data ? new Map(genes.data.names.map((g, i) => [g, i])) : null), [genes.data]);
  const geneChoice = p.colorBy?.kind === 'gene' ? p.colorBy : null;
  const geneIndex = geneChoice && geneIndexOf ? (geneIndexOf.get(geneChoice.name) ?? null) : null;
  const geneQ = useGene(datasetId, table, geneIndex, geneChoice?.matrix ?? 'X', version, !!link);
  const gene = geneQ.data && geneQ.data.values.length === n ? geneQ.data : undefined;
  const values = obs.data && obs.data.data.length === n ? obs.data : undefined;
  // What the colour legend and tooltips call the colouring: a column, or a gene (its symbol).
  const colourName = column
    ? column.name
    : geneChoice && geneIndex !== null
      ? geneLabel(genes.data!, geneIndex) + (geneChoice.matrix ? ` (${geneChoice.matrix})` : '')
      : null;

  // Linked group: the column or gene is not in this dataset (or its values cannot be read).
  const geneMatrix = geneChoice ? meta.data?.matrices.find((m) => m.name === (geneChoice.matrix ?? 'X')) : undefined;
  const missingHere =
    !!link &&
    !!meta.data &&
    !!p.colorBy &&
    (p.colorBy.kind === 'obs'
      ? !column
      : !geneMatrix || geneMatrix.access === 'needs_conversion' || (!!genes.data && geneIndex === null));

  // Values for the GPU and the range of numbers: once per loaded column.
  const prepared = useMemo(() => {
    const t0 = performance.now();
    let out: { attr: { value: Float32Array; size: number }; range: [number, number] | null } | null = null;
    if (gene) {
      // decoded in the GPU's form already (missing = MISSING_VALUE): no copy
      out = { attr: { value: gene.values, size: 1 }, range: geneRange(gene) };
    } else if (values) {
      const gpu = gpuValues(values.data, values.kind === 'numeric');
      out = { attr: { value: gpu, size: 1 }, range: values.kind === 'numeric' ? robustRange(values.data) : null };
    }
    if (out) event('colour_values_prepared', performance.now() - t0, { n: out.attr.value.length });
    return out;
  }, [values, gene]);

  // a text column's labels are known once read: too many and it is not coloured
  const textCount = column?.kind === 'string' ? (labelsQ.data?.categories?.length ?? 0) : 0;
  const tooMany = useMemo(
    () =>
      textCount > MAX_CATEGORIES
        ? new Error(`“${column!.name}” has ${textCount.toLocaleString()} different values: at most ${MAX_CATEGORIES.toLocaleString()} categories are coloured.`)
        : null,
    [textCount, column],
  );
  const labels = useMemo<string[] | null>(() => {
    if (!column || !values || values.kind === 'numeric' || tooMany) return null;
    if (values.kind === 'boolean') return ['false', 'true'];
    if (column.kind === 'string') return labelsQ.data?.categories ?? null;
    return column.categories;
  }, [column, values, labelsQ.data, tooMany]);
  // the column's own order: a category column's `.cat.categories` (often meaningful: stages,
  // time points), a text column's sorted values (as the server sends them, as scanpy orders
  // them), false before true (owner, 2026-10-15: legends were re-sorted by name)
  const order = useMemo(() => (labels ? labels.map((_, i) => i) : null), [labels]);

  // Category colours: by name (a stable hash of the label, see colour/slots.ts), or the
  // dataset's own (uns['<col>_colors'], the default whenever it has them; for a text column
  // they come with its labels).
  const given =
    column?.kind === 'categorical' || column?.kind === 'boolean'
      ? column.colors
      : column?.kind === 'string'
        ? (labelsQ.data?.colors ?? null)
        : null;
  const palette = labels ? resolvePalette(p.palette, labels.length, given) : null;

  // Linked group: publish what this dataset holds, and take the group's colours and range.
  const colourKey = p.colorBy ? `${p.colorBy.kind}:${p.colorBy.name}:${p.colorBy.matrix ?? ''}` : '';
  const entry = useMemo<LinkedEntry | null>(() => {
    if (!link || !p.colorBy || missingHere) return null;
    if (labels) return { key: colourKey, labels, given: given && given.length === labels.length ? given : null };
    if (prepared?.range) return { key: colourKey, range: prepared.range };
    return null;
  }, [link, colourKey, missingHere, labels, given, prepared]); // eslint-disable-line react-hooks/exhaustive-deps
  const publishLinked = useLinked((s) => s.publish);
  const linkGroup = link?.group;
  const linkView = link?.view;
  useEffect(() => {
    if (!linkGroup || !linkView) return;
    publishLinked(linkGroup, linkView, entry);
  }, [linkGroup, linkView, entry, publishLinked]);
  useEffect(
    () => () => {
      if (linkGroup && linkView) publishLinked(linkGroup, linkView, null);
    },
    [linkGroup, linkView, publishLinked],
  );
  // the group's colours and range, made once per group and kept while unchanged (B-M3)
  const shared = useLinked((s) => (linkGroup ? groupScheme(linkGroup, s.entries[linkGroup], colourKey, p.palette) : null));
  const scheme = link && labels ? (shared?.colours ?? null) : null;
  const sharedRange = link && prepared?.range ? (shared?.range ?? null) : null;
  const range = sharedRange ?? prepared?.range ?? null;
  const slots = useMemo(
    () => (labels && order && palette && palette !== 'dataset' ? assignSlots(labels, order, paletteSize(palette, labels.length)) : []),
    [labels, order, palette],
  );
  // Colours picked by hand (in the legend) replace the palette's, per column and category.
  const custom = column ? p.customColours[column.name] : undefined;
  const customKey = custom ? JSON.stringify(custom) : '';
  const colours = useMemo(() => {
    if (!labels || !palette) return null;
    const base = scheme ? labels.map((l) => scheme.colourOf.get(l) ?? MISSING) : categoryColours(palette, slots, given);
    const picked: Record<string, string> = customKey ? JSON.parse(customKey) : {};
    return base.map((c, i) => (picked[labels[i]] ? hexToRgb(picked[labels[i]]) : c));
  }, [labels, palette, slots, given, customKey, scheme]);

  const hiddenKey = p.hidden.join('\u0000');
  const coloured = (!!column || geneIndex !== null) && !missingHere;
  const valueColour = useMemo<ValueColour | null>(() => {
    if (missingHere) return constantColouring(MISSING);
    if (!coloured) return constantColouring(BASE_RGB);
    if (!prepared) return null;
    if (range) return { ...numberColouring(p.colormap, range), sortByValue: p.sortByValue };
    if (!labels || !colours) return null;
    const hidden = new Set(hiddenKey ? hiddenKey.split('\u0000') : []);
    return categoryColouring(colours, labels.map((l) => hidden.has(l)));
  }, [missingHere, coloured, prepared, range, labels, colours, p.colormap, p.sortByValue, hiddenKey]);

  const legend = useMemo<ColourLegendData | undefined>(() => {
    if (missingHere) return undefined;
    if (gene && colourName && range) {
      return { kind: 'numeric', name: colourName, range: displayRange(range, p.colormap), colormap: p.colormap };
    }
    if (!column || !values) return undefined;
    if (values.kind === 'numeric') {
      return range ? { kind: 'numeric', name: column.name, range: displayRange(range, p.colormap), colormap: p.colormap } : undefined;
    }
    if (!labels || !colours || !order || !palette) return undefined;
    return {
      kind: 'categories',
      name: column.name,
      labels,
      colours,
      counts: countCodes(values.data, labels.length),
      order,
      extended: scheme ? scheme.extended : coloursExtended(palette, labels.length),
      custom: labels.map((l) => !!custom?.[l]),
      ...(scheme?.regenerated ? { regenerated: true } : {}),
    };
  }, [missingHere, gene, colourName, column, values, labels, colours, order, palette, range, p.colormap, custom, scheme]);

  const hiddenSet = useMemo(() => new Set(p.hidden), [p.hidden]);
  const tooltip = useCallback((i: number): string | null => {
    if (missingHere) return `${p.colorBy!.name}: NA (not in this dataset)`;
    if (gene && colourName) {
      const v = gene.values[i];
      // counts above 65,534 come capped: said so, not as an exact number (review full-2 B-M1)
      const shown = gene.capped !== undefined && v >= gene.capped ? `≥ ${gene.capped.toLocaleString()}` : formatValue(v);
      return `${colourName}: ${isMissing(v) ? 'NA' : shown}`;
    }
    if (!column || !values) return null;
    const v = values.data[i];
    if (values.kind === 'numeric') return `${column.name}: ${Number.isFinite(v) ? formatValue(v) : 'NA'}`;
    const label = v >= 0 ? labels?.[v] : undefined;
    if (label !== undefined && hiddenSet.has(label)) return null; // hidden cells are not reported
    return `${column.name}: ${label ?? 'NA'}`;
  }, [missingHere, p.colorBy, gene, colourName, column, values, labels, hiddenSet]);

  const error = tooMany ?? obs.error ?? labelsQ.error ?? genes.error ?? geneQ.error;
  const retry = useCallback(() => {
    for (const q of [obs, labelsQ, genes, geneQ]) if (q.error) void q.refetch();
  }, [obs, labelsQ, genes, geneQ]);
  return {
    coloured,
    values: coloured && prepared ? prepared.attr : null,
    valueColour,
    legend,
    tooltip,
    error,
    retry,
    name: colourName,
    missingHere,
  };
}

/** Columns left out of category choices for having more than MAX_CATEGORIES categories. */
export function TooManyNote({ meta }: { meta: DatasetMeta }) {
  const n = meta.obs.filter((c) => c.kind === 'categorical' && (c.n_categories ?? c.categories?.length ?? 0) > MAX_CATEGORIES).length;
  if (!n) return null;
  return (
    <p className="muted small" data-testid="too-many-categories">
      {n === 1 ? '1 column has' : `${n} columns have`} more than {MAX_CATEGORIES.toLocaleString()} categories: not offered.
    </p>
  );
}

/** The colouring settings: Colour by, Gene, Values from, the colour map or palette. */
export function ColourFields({ spec }: { spec: ViewSpec<ColourParams> }) {
  const meta = useMeta(spec.datasetId, spec.table);
  const update = useWorkspace((s) => s.updateParams);
  const p = spec.params;
  const readable = meta.data?.matrices.filter((x) => x.access !== 'needs_conversion') ?? [];
  const genes = useGenes(spec.datasetId, spec.table, meta.data?.version, readable.length > 0);
  const textColumn =
    p.colorBy?.kind === 'obs' && meta.data?.obs.find((c) => c.name === p.colorBy!.name && c.kind === 'string');
  const textLabels = useObsLabels(spec.datasetId, spec.table, textColumn ? textColumn.name : null, meta.data?.version);
  // a linked group offers what any member has (review full-2 C-H1)
  const metas = useGroupMetas(spec);
  const groupGenes = useGroupGenes(spec, metas);
  if (!meta.data) return <p className="muted">{meta.error ? String(meta.error.message) : 'Loading…'}</p>;
  const m = meta.data;
  const members = metas.length;
  const columns = spec.group ? unionColumns(metas) : m.obs.map((column) => ({ column, k: 1 }));
  const geneList = spec.group ? groupGenes : genes.data;
  const inK = (k: number) => (spec.group && k < members ? ` · in ${k} of ${members}` : '');
  const geneChoice = p.colorBy?.kind === 'gene' ? p.colorBy : null;
  const geneIdx = geneChoice && geneList ? geneList.names.indexOf(geneChoice.name) : -1;

  const colourGroups: OptionGroup[] = [
    {
      label: 'Categories',
      options: columns
        .filter(({ column: c }) => colourable(c) && c.kind !== 'numeric')
        .map(({ column: c, k }) => ({
          value: `obs:${c.name}`,
          label: c.name,
          hint: (c.kind === 'boolean' ? 'yes/no' : c.kind === 'string' ? 'text' : `${c.categories?.length}`) + inK(k),
        })),
    },
    {
      label: 'Numbers',
      options: columns
        .filter(({ column: c }) => c.kind === 'numeric')
        .map(({ column: c, k }) => ({ value: `obs:${c.name}`, label: c.name, ...(inK(k) ? { hint: inK(k).slice(3) } : {}) })),
    },
  ].filter((g) => g.options.length);
  if (geneChoice) {
    // the chosen gene, so the Colour by list can show it
    const label = geneList && geneIdx >= 0 ? geneLabel(geneList, geneIdx) : geneChoice.name;
    colourGroups.unshift({ label: 'Gene', options: [{ value: `gene:${geneChoice.name}`, label, hint: 'gene' }] });
  }
  // A new gene keeps the chosen matrix; the first time, X if it can be read, else the first
  // readable layer.
  const defaultMatrix = readable.some((x) => x.name === 'X') ? 'X' : readable[0]?.name;
  const pickGene = (name: string) => {
    const matrix = geneChoice ? (geneChoice.matrix ?? 'X') : defaultMatrix;
    update(spec.id, { colorBy: matrix && matrix !== 'X' ? { kind: 'gene', name, matrix } : { kind: 'gene', name }, hidden: [] });
  };
  const matrixName = geneChoice?.matrix ?? 'X';
  const colorColumn = p.colorBy?.kind === 'obs' ? m.obs.find((c) => c.name === p.colorBy!.name) : undefined;
  const ownColours = colorColumn?.kind === 'string' ? textLabels.data?.colors : colorColumn?.colors;
  const nCategories = colorColumn?.kind === 'string' ? textLabels.data?.categories?.length : colorColumn?.categories?.length;
  const hasOwnColours = !!ownColours && ownColours.length === nCategories;
  const paletteOptions = PALETTES.filter((x) => x !== 'dataset' || hasOwnColours).map((x) => ({
    value: x,
    label: PALETTE_LABELS[x],
    hint: x === 'auto' ? (hasOwnColours ? 'dataset’s own' : 'default') : undefined,
  }));

  return (
    <>
      <Field label="Colour by">
        <Select
          label="Colour by"
          testId="colour-select"
          value={p.colorBy ? `${p.colorBy.kind}:${p.colorBy.name}` : null}
          allowNone="None"
          onChange={(v) => {
            if (v?.startsWith('gene:')) return; // the gene already chosen
            update(spec.id, { colorBy: v ? { kind: 'obs', name: v.slice(4) } : null, hidden: [] });
          }}
          groups={colourGroups}
        />
        <TooManyNote meta={m} />
      </Field>
      <Field
        label="Gene"
        help={
          <>
          <p>
            Colour the cells by a gene’s expression. Type part of a gene symbol or id. Cells with higher values are drawn
            on top; the colour scale ends at the 99th percentile of the cells that express the gene.
          </p>
          {m.matrices.length > 1 && (
            <p>
              Values come from <code>X</code>; once a gene is chosen, “Values from” switches to one of the dataset’s
              layers ({m.matrices.filter((x) => x.name !== 'X').map((x) => x.name).join(', ')}).
            </p>
          )}
          </>
        }
      >
        {readable.length === 0 ? (
          <div data-testid="genes-need-conversion">
            <p className="muted small">
              Gene expression in this dataset needs a one-time conversion first: its matrix is stored cell by cell and
              is too large to load whole.
            </p>
            <Conversion key={spec.datasetId} datasetId={spec.datasetId} compact />
          </div>
        ) : geneList ? (
          <GeneSearch genes={geneList} onPick={pickGene} testId="gene-search" />
        ) : (
          <p className="muted small">{genes.error ? String(genes.error.message) : 'Loading genes…'}</p>
        )}
      </Field>
      {geneChoice && m.matrices.length > 1 && (
        <Field
          label="Values from"
          help={
            <p>
              The matrix the expression values are read from: <code>X</code>, or one of the dataset’s layers (e.g. raw
              counts or normalised values). Layers that need conversion first are not listed.
            </p>
          }
        >
          <Select
            label="Values from"
            testId="matrix-select"
            value={matrixName}
            onChange={(v) => v && update(spec.id, { colorBy: v === 'X' ? { kind: 'gene', name: geneChoice.name } : { kind: 'gene', name: geneChoice.name, matrix: v } })}
            groups={[{ label: 'matrices', options: readable.map((x) => ({ value: x.name, label: x.name, hint: x.dtype })) }]}
          />
        </Field>
      )}
      {!spec.group && readable.length > 0 && (
        // marker genes saved with the dataset (issue #4; not in linked views, owner)
        <MarkerFields
          key={spec.id}
          viewId={spec.id}
          datasetId={spec.datasetId}
          table={spec.table}
          version={m.version}
          current={geneChoice?.name ?? null}
          onPick={pickGene}
        />
      )}
      {(colorColumn?.kind === 'numeric' || geneChoice) && (
        <label className="check" data-testid="sort-by-value">
          <input
            type="checkbox"
            checked={p.sortByValue}
            onChange={(e) => update(spec.id, { sortByValue: e.target.checked })}
          />
          Higher values on top
        </label>
      )}
      {(colorColumn?.kind === 'numeric' || geneChoice) && (
        <Field label="Colour map">
          <Select
            label="Colour map"
            value={p.colormap}
            onChange={(v) => v && update(spec.id, { colormap: v })}
            testId="colormap-select"
            groups={[{ label: 'maps', options: COLORMAPS.map((c) => ({ value: c, label: COLORMAP_LABELS[c] })) }]}
          />
        </Field>
      )}
      {colorColumn && colorColumn.kind !== 'numeric' && (
        <Field
          label="Palette"
          help={
            <>
              <p>
                Colours follow the category <em>name</em>: within a column, and between columns with a similar number of
                categories, a name keeps its colour. Columns of very different sizes can give a name different colours
                (shared colours across datasets come later).
              </p>
              <p>
                “From the dataset” (the automatic choice when the data brings colours, e.g. from scanpy) uses the
                colours saved with <em>this</em> dataset; choose Default to compare datasets by name.
              </p>
              <p>
                With more categories than the palette has colours, colours in between are added, so no two categories
                share a colour (some look alike; the colour-blind safe palette is then no longer fully safe).
              </p>
              <p>Click a colour in the legend to choose your own; it is remembered for this dataset.</p>
            </>
          }
        >
          <Select
            label="Palette"
            testId="palette-select"
            value={p.palette === 'dataset' && !hasOwnColours ? 'auto' : p.palette}
            onChange={(v) => v && update(spec.id, { palette: v })}
            groups={[{ label: 'palettes', options: paletteOptions }]}
          />
        </Field>
      )}
      <label className="check" data-testid="hover-info">
        <input type="checkbox" checked={p.hover !== false} onChange={(e) => update(spec.id, { hover: e.target.checked })} />
        Show values on hover
        <Help label="About “Show values on hover”">
          <p>
            Pointing at a cell shows its value of what colours the view (its category, or the gene’s expression). Small
            cells are easier to hit when zoomed in.
          </p>
        </Help>
      </label>
    </>
  );
}

function ColourBar({ colormap, range }: { colormap: ColormapName; range: [number, number] }) {
  const gradient = useMemo(() => colormapGradient(colormap), [colormap]);
  const fmt = (v: number) =>
    Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(1) : v.toPrecision(3);
  return (
    <div className="colourbar">
      <div className="colourbar-ramp" style={{ background: gradient }} />
      <div className="colourbar-labels">
        <span>{fmt(range[0])}</span>
        <span>{fmt(range[1])}</span>
      </div>
    </div>
  );
}

/** One Tab stop for a list of rows with two controls each (colour, name): the arrow keys move
 * between rows (up, down) and controls (left, right). */
function useRoving() {
  const [at, setAt] = useState<[number, number]>([0, 1]);
  const ref = useRef<HTMLUListElement>(null);
  const tab = (row: number, col: number) => (row === at[0] && col === at[1] ? 0 : -1);
  const onKeyDown = (e: KeyboardEvent) => {
    const rows = ref.current?.querySelectorAll('li').length ?? 0;
    const moves: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const m = moves[e.key];
    if (!m || !rows) return;
    e.preventDefault();
    const next: [number, number] = [Math.min(rows - 1, Math.max(0, at[0] + m[0])), Math.min(1, Math.max(0, at[1] + m[1]))];
    setAt(next);
    const li = ref.current?.querySelector(`li[data-row="${next[0]}"]`);
    (li?.querySelectorAll<HTMLElement>('input, button')[next[1]])?.focus();
  };
  return { ref, tab, onKeyDown };
}

export function ColourLegend({
  spec,
  output,
  folded,
}: {
  spec: ViewSpec<ColourParams>;
  output: ViewOutput;
  compact: boolean;
  folded: boolean;
}) {
  const update = useWorkspace((s) => s.updateParams);
  const roving = useRoving();
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  const p = spec.params;
  const data = output.legend as ColourLegendData | undefined;
  if (!data) return null;
  const collapsed = p.legendCollapsed ?? folded;
  const title = (
    <button
      className="legend-toggle"
      onClick={() => update(spec.id, { legendCollapsed: !collapsed })}
      aria-expanded={!collapsed}
      title="Collapse or expand the legend"
    >
      {collapsed ? '▸' : '▾'} {data.name}
    </button>
  );
  if (data.kind === 'numeric') {
    return (
      <div className={`legend${collapsed ? ' collapsed' : ''}`} data-testid="legend">
        <div className="legend-title">{title}</div>
        {!collapsed && <ColourBar colormap={data.colormap} range={data.range} />}
      </div>
    );
  }
  const hidden = new Set(p.hidden);
  const toggle = (c: string) =>
    update(spec.id, { hidden: hidden.has(c) ? p.hidden.filter((h) => h !== c) : [...p.hidden, c] });
  const picked = p.customColours[data.name] ?? {};
  const pick = (c: string, hex: string) =>
    update(spec.id, { customColours: { ...p.customColours, [data.name]: { ...picked, [c]: hex } } });
  // search (issue #2): rows narrowed to the matching categories, which can then be shown alone
  const searchable = present(data).length > SEARCH_ABOVE;
  const q = searchable ? query.trim() : '';
  const matches = q ? legendMatches(data, q) : null;
  const matchLabels = matches?.map((i) => data.labels[i]) ?? [];
  const onlyMatches = () => {
    const keep = new Set(matchLabels);
    update(spec.id, { hidden: data.labels.filter((l) => !keep.has(l)) });
  };
  const hideMatches = () => update(spec.id, { hidden: [...new Set([...p.hidden, ...matchLabels])] });
  const rows = matches ?? shownRows(data, showAll);
  const resetColours = () => {
    const rest = { ...p.customColours };
    delete rest[data.name];
    update(spec.id, { customColours: rest });
  };
  return (
    <div className={`legend${collapsed ? ' collapsed' : ''}`} data-testid="legend">
      <div className="legend-title">
        {title}
        {!collapsed && data.custom.some(Boolean) && (
          <button className="link" onClick={resetColours} data-testid="reset-colours" title="Back to the palette’s colours">
            reset colours
          </button>
        )}
        {!collapsed && (
          <button className="link" onClick={() => update(spec.id, { hidden: hidden.size ? [] : data.labels })}>
            {hidden.size ? 'show all' : 'hide all'}
          </button>
        )}
      </div>
      {!collapsed && searchable && (
        <div className="legend-search">
          <input
            type="search"
            placeholder="Search categories…"
            aria-label={`Search the categories of ${data.name}`}
            data-testid="legend-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          />
          {matches && (
            <div className="legend-search-actions">
              <span className="muted">{matches.length.toLocaleString()} found</span>
              {matches.length > 0 && (
                <>
                  <button className="link" onClick={onlyMatches} data-testid="legend-only" title="Show these, hide all others">
                    show only these
                  </button>
                  <button className="link" onClick={hideMatches} data-testid="legend-hide-found" title="Hide these">
                    hide these
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {!collapsed && data.extended && (
        <p className="legend-note">More categories than the palette has colours: in-between colours added (extended palette).</p>
      )}
      {!collapsed && (
        <ul className="legend-list" onKeyDown={(e) => roving.onKeyDown(e)} ref={roving.ref}>
          {rows
            .map((i, row) => {
              const c = data.labels[i];
              return (
                <li key={c} className={`legend-row${hidden.has(c) ? ' off' : ''}`} data-row={row}>
                  <ColourInput
                    label={`Colour of ${c}`}
                    value={rgbToHex(data.colours[i])}
                    onChange={(hex) => pick(c, hex)}
                    tabIndex={roving.tab(row, 0)}
                    swatchClass={`swatch${data.custom[i] ? ' custom' : ''}`}
                  />
                  <button
                    className={`legend-item${hidden.has(c) ? ' off' : ''}`}
                    onClick={() => toggle(c)}
                    aria-pressed={!hidden.has(c)}
                    title={hidden.has(c) ? 'Show' : 'Hide'}
                    tabIndex={roving.tab(row, 1)}
                  >
                    <span className="legend-name">{c}</span>
                    <span className="legend-count">{data.counts[i].toLocaleString()}</span>
                  </button>
                </li>
              );
            })}
        </ul>
      )}
      {!collapsed && data.na && (
        <p className="legend-na" data-testid="legend-na">
          <span className="swatch" style={{ background: 'rgb(190,190,190)' }} />
          NA: {data.na.cells.toLocaleString()} cells ({data.na.datasets} dataset{data.na.datasets === 1 ? '' : 's'} without “{data.name}”)
        </p>
      )}
      {!collapsed && !matches && !showAll && present(data).length > LEGEND_ROWS && (
        <button className="link small" onClick={() => setShowAll(true)} data-testid="legend-more">
          {present(data).length - LEGEND_ROWS} more categories…
        </button>
      )}
    </div>
  );
}

// A long legend (e.g. thousands of clusters) shows its first rows, then "N more" on request.
const LEGEND_ROWS = 200;
// Legends with more categories than this get a search box.
export const SEARCH_ABOVE = 10;

/** The legend rows (category indices, legend order, present ones only) whose name contains
 * `query`, ignoring case; all matches, not only the first LEGEND_ROWS. */
export function legendMatches(data: { order: number[]; counts: ArrayLike<number>; labels: string[] }, query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return present(data);
  return present(data).filter((i) => data.labels[i].toLowerCase().includes(q));
}
const present = (data: { order: number[]; counts: ArrayLike<number> }) => data.order.filter((i) => data.counts[i] > 0);
const shownRows = (data: { order: number[]; counts: ArrayLike<number> }, all: boolean) =>
  all ? present(data) : present(data).slice(0, LEGEND_ROWS);

