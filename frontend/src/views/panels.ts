// Panels inside a view's cell: their rectangles, and linked pan and zoom (views/registry.ts).

import { type Cell, fitBounds, gridCells, type Insets, type OrthoState, resizeView } from './layout';
import type { Bounds, Link } from './registry';

/** Rectangles (canvas pixels) of `n` panels in `cell`, below the title row and left of an open
 * legend. One panel fills the whole cell (the title and legend float over it). */
export function panelRects(n: number, cell: Cell, insets: { top: number; right: number }, gap = 4): Cell[] {
  if (n <= 1) return n === 1 ? [cell] : [];
  const area = {
    width: Math.max(cell.width - insets.right, 20),
    height: Math.max(cell.height - insets.top, 20),
  };
  return gridCells(n, area.width, area.height, gap).map((r) => ({
    ...r,
    x: cell.x + r.x,
    y: cell.y + insets.top + r.y,
  }));
}

/** View states of linked panels after `changed` moved to `next`. The others follow relative to
 * their own fitted state: zoomed by the same steps and, with 'pan+zoom', moved by the same
 * distance on screen. (With one shared scale, they simply take the same zoom.) `scales`: the
 * panels' tile scales (FitLayout.scales; absent: 1): a panel at a smaller scale moves by less on
 * screen, so that all show the same region. */
export function linkedStates(
  link: Link,
  changed: string,
  next: OrthoState,
  current: Record<string, OrthoState>,
  fitted: Record<string, OrthoState>,
  scales?: Record<string, number>,
): Record<string, OrthoState> {
  const out: Record<string, OrthoState> = { [changed]: next };
  const f0 = fitted[changed];
  if (link === 'none' || !f0) return out;
  const steps = next.zoom - f0.zoom;
  const scale = 2 ** next.zoom;
  const dx = (next.target[0] - f0.target[0]) * scale; // screen pixels
  const dy = (next.target[1] - f0.target[1]) * scale;
  for (const [key, st] of Object.entries(current)) {
    const f = fitted[key];
    if (key === changed || !f) continue;
    const zoom = f.zoom + steps;
    if (link === 'pan+zoom') {
      const s = 2 ** zoom / ((scales?.[key] ?? 1) / (scales?.[changed] ?? 1));
      out[key] = { target: [f.target[0] + dx / s, f.target[1] + dy / s, 0], zoom };
    } else {
      out[key] = { ...st, zoom };
    }
  }
  return out;
}

/** What fitting the panels of a view needs. */
export interface FitLayout {
  keys: string[];
  rects: Cell[];
  fitInsets: Insets;
  sameScale: boolean;
  sameCoordinates: boolean;
  flipY: boolean;
  bounds: (Bounds | null)[];
  /** Per panel, the size of its tile relative to the largest of a focused group (issue #3;
   * absent: 1). Fitted "at one scale", a panel's zoom is the shared zoom plus log2 of its scale,
   * so a small tile shows the same region as the large one. */
  scales?: number[];
}

const log2Scale = (l: FitLayout, j: number) => Math.log2(l.scales?.[j] ?? 1);

/** The smallest box holding all boxes. */
function unionOf(boxes: (Bounds | null)[]): Bounds | null {
  const b = boxes.filter((x): x is Bounds => !!x);
  if (!b.length) return null;
  return [Math.min(...b.map((x) => x[0])), Math.min(...b.map((x) => x[1])), Math.max(...b.map((x) => x[2])), Math.max(...b.map((x) => x[3]))];
}

/** A layout's panels centred on their data at a given shared zoom (to join others at their
 * scale; each panel at that zoom plus log2 of its scale): the inset shift depends on the zoom,
 * so the target is worked out at that zoom. */
export function atZoom(l: FitLayout, zoom: number): Record<string, OrthoState> {
  const out: Record<string, OrthoState> = {};
  l.keys.forEach((key, j) => {
    const b = l.bounds[j];
    const z = zoom + log2Scale(l, j);
    const up = (l.fitInsets.top ?? 0) / 2 / 2 ** z;
    if (b) out[key] = { target: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2 + (l.flipY ? -up : up), 0], zoom: z };
  });
  return out;
}

/** Fitted view states of all panels of a view; with `sameScale` they share the smallest zoom;
 * with `sameCoordinates` every panel shows the union of the panels' data. */
export function fitLayout(l: FitLayout): Record<string, OrthoState> {
  if (l.sameCoordinates) {
    const all = unionOf(l.bounds);
    if (!all) return {};
    return Object.fromEntries(l.keys.map((key, j) => [key, fitBounds(all, l.rects[j], 0.06, l.fitInsets, l.flipY)]));
  }
  const fits = l.keys.map((_, j) => (l.bounds[j] ? fitBounds(l.bounds[j]!, l.rects[j], 0.06, l.fitInsets, l.flipY) : null));
  const out: Record<string, OrthoState> = {};
  // the shared zoom, of a tile at scale 1 (a smaller tile: plus log2 of its scale)
  const zooms = fits.flatMap((f, j) => (f ? [f.zoom - log2Scale(l, j)] : []));
  const common = l.sameScale && zooms.length > 1 ? Math.min(...zooms) : null;
  l.keys.forEach((key, j) => {
    const f = fits[j];
    if (!f) return;
    if (common === null) {
      out[key] = f;
      return;
    }
    // the same centre, at the shared zoom (the inset shift depends on the zoom)
    const zoom = common + log2Scale(l, j);
    const b = l.bounds[j]!;
    const up = (l.fitInsets.top ?? 0) / 2 / 2 ** zoom;
    out[key] = { target: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2 + (l.flipY ? -up : up), 0], zoom };
  });
  return out;
}


/** A panel's scale relative to a reference panel (the focused member's first panel): the share
 * of its size, at most 1 (FitLayout.scales; issue #3). From panels, not tiles: a member split
 * into panels has panels smaller than its tile (review I345 CL-M3). */
export function panelScale(rect: Pick<Cell, 'width' | 'height'>, ref: Pick<Cell, 'width' | 'height'>): number {
  return Math.min(1, rect.width / Math.max(ref.width, 1), rect.height / Math.max(ref.height, 1));
}

/** A member of a linked group, for re-linking. */
export interface LinkedLayout extends FitLayout {
  scaleKey: string;
}

/** After the tiles of a linked group changed size (focus, unfocus, a resized window) once the
 * user had moved it: `fits` are the members' new fits; in each class of coordinates the largest
 * member keeps its view (scaled with its tile, `resizeView`) and the others follow it, so all
 * show the region it shows. `before`: each panel's rectangle before. Members whose largest
 * panel has no state yet are left as they are. */
export function relinkResized(
  members: LinkedLayout[],
  current: Record<string, OrthoState>,
  before: Record<string, Pick<Cell, 'width' | 'height'>>,
  fits: Record<string, OrthoState>,
): Record<string, OrthoState> {
  const classes = new Map<string, LinkedLayout[]>();
  for (const m of members) classes.set(m.scaleKey, [...(classes.get(m.scaleKey) ?? []), m]);
  const out: Record<string, OrthoState> = {};
  for (const ls of classes.values()) {
    const area = (m: LinkedLayout) => (m.rects[0] ? m.rects[0].width * m.rects[0].height : 0);
    const ref = ls.reduce((a, b) => (area(b) > area(a) ? b : a));
    const k = ref.keys[0];
    if (!k || !current[k] || !before[k] || !fits[k]) continue;
    const scales: Record<string, number> = {};
    const mine: Record<string, OrthoState> = {};
    for (const m of ls) {
      m.keys.forEach((key, j) => {
        scales[key] = m.scales?.[j] ?? 1;
        if (current[key]) mine[key] = current[key];
      });
    }
    Object.assign(out, linkedStates('pan+zoom', k, resizeView(current[k], before[k], ref.rects[0]), mine, fits, scales));
  }
  return out;
}
