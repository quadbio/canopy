// Focus (issue #3): the layout of a focused view and the others beside it, and members of a
// focused linked group fitted and linked so that all show the same region.
import { describe, expect, it } from 'vitest';

import { FOCUS_SHARE, focusCells, gridCells, type OrthoState, tileCells, viewCells } from './layout';
import { atZoom, fitLayout, type FitLayout, linkedStates, panelScale, relinkResized } from './panels';

describe('focusCells', () => {
  it('gives the focused tile the left 75 % at full height, the others the right 25 %', () => {
    const c = focusCells(3, 1, 1000, 600, 2);
    expect(c[1]).toEqual({ x: 0, y: 0, width: 750, height: 600 });
    for (const k of [0, 2]) {
      expect(c[k].minor).toBe(true);
      expect(c[k].x).toBe(752);
      expect(c[k].x + c[k].width).toBeLessThanOrEqual(1000);
    }
    expect(c[0].y).toBeLessThan(c[2].y); // in order, one column
    expect(c[1].minor).toBeUndefined();
  });

  it('stacks up to four tiles in one column, then uses two', () => {
    const five = focusCells(5, 0, 1200, 800);
    expect(new Set(five.slice(1).map((c) => c.x)).size).toBe(1);
    const six = focusCells(6, 0, 1200, 800);
    expect(new Set(six.slice(1).map((c) => c.x)).size).toBe(2);
    expect(six[0].width).toBe(Math.round(1200 * FOCUS_SHARE));
  });

  it('is a plain grid without a valid focus or with one tile', () => {
    expect(focusCells(3, -1, 900, 600)).toEqual(gridCells(3, 900, 600));
    expect(focusCells(1, 0, 900, 600)).toEqual(gridCells(1, 900, 600));
  });
});

describe('viewCells and tileCells with a focus', () => {
  it('ignore the columns, and keep a plot below its focused view', () => {
    const cells = viewCells(['a', 'p', 'b'], [null, 'a', null], 1000, 600, 0, 3, 'a');
    expect(cells[0].x).toBe(0);
    expect(cells[0].width).toBe(750);
    expect(cells[1].y).toBeGreaterThan(cells[0].y); // the plot: below its view, in the big tile
    expect(cells[1].width).toBe(750);
    expect(cells[2].minor).toBe(true);
  });

  it('focus a member inside its group tile', () => {
    const views = ['a', 'b', 'c'].map((id) => ({ id, follows: null, group: 'g' }));
    const { cells, groups } = tileCells(views, 1000, 630, 2, 30, {}, null, 'c');
    expect(groups.g).toMatchObject({ x: 0, y: 0, width: 1000, height: 630 });
    expect(cells[2]).toMatchObject({ x: 0, y: 30, width: 750, height: 600 });
    expect(cells[0].minor && cells[1].minor).toBe(true);
  });
});

function layout(keys: string[], rects: { width: number; height: number }[], scales: number[]): FitLayout {
  return {
    keys,
    rects: rects.map((r) => ({ x: 0, y: 0, ...r })),
    fitInsets: {},
    sameScale: true,
    sameCoordinates: false,
    flipY: false,
    bounds: keys.map(() => [0, 0, 100, 100] as [number, number, number, number]),
    scales,
  };
}

describe('members at their tile scales', () => {
  // a focused 800 × 800 tile and a 200 × 200 one: a quarter of its size
  const l = layout(['big', 'small'], [{ width: 800, height: 800 }, { width: 200, height: 200 }], [1, 0.25]);

  it('are fitted so that both show the same region', () => {
    const f = fitLayout(l);
    expect(f.small.zoom - f.big.zoom).toBeCloseTo(Math.log2(0.25));
    expect(f.small.target).toEqual(f.big.target);
    const joined = atZoom(l, f.big.zoom);
    expect(joined.small.zoom).toBeCloseTo(f.small.zoom);
  });

  it('follow a move by the same distance in data, not on screen', () => {
    const f = fitLayout(l);
    const next: OrthoState = { target: [f.big.target[0] + 10, f.big.target[1] - 4, 0], zoom: f.big.zoom + 1 };
    const out = linkedStates('pan+zoom', 'big', next, { ...f }, f, { big: 1, small: 0.25 });
    expect(out.small.target[0]).toBeCloseTo(f.small.target[0] + 10);
    expect(out.small.target[1]).toBeCloseTo(f.small.target[1] - 4);
    expect(out.small.zoom).toBeCloseTo(f.small.zoom + 1);
  });

  it('without scales: unchanged (one shared zoom)', () => {
    const plain = { ...l, scales: undefined };
    const f = fitLayout(plain);
    expect(f.small.zoom).toBe(f.big.zoom);
  });
});

describe('review I345', () => {
  it('scales come from panels: a split focused member against a small one', () => {
    // the focused member split into 4 panels (2 × 2 in 800 × 800): each panel 400 × 400; a
    // small member's single panel of 200 × 200 is half of a panel, not a quarter of the tile
    expect(panelScale({ width: 200, height: 200 }, { width: 400, height: 400 })).toBeCloseTo(0.5);
    expect(panelScale({ width: 900, height: 900 }, { width: 400, height: 400 })).toBe(1);
  });

  it('a move from a small tile reaches the large one by the same distance in data', () => {
    const l = layout(['big', 'small'], [{ width: 800, height: 800 }, { width: 200, height: 200 }], [1, 0.25]);
    const f = fitLayout(l);
    const next: OrthoState = { target: [f.small.target[0] - 7, f.small.target[1] + 2, 0], zoom: f.small.zoom + 0.5 };
    const out = linkedStates('pan+zoom', 'small', next, { ...f }, f, { big: 1, small: 0.25 });
    expect(out.big.target[0]).toBeCloseTo(f.big.target[0] - 7);
    expect(out.big.target[1]).toBeCloseTo(f.big.target[1] + 2);
    expect(out.big.zoom).toBeCloseTo(f.big.zoom + 0.5);
  });

  it('after the tiles change size, members follow the largest and show its region', () => {
    // before: two equal tiles, panned by the user; after: one focused (800), one small (200)
    const before = { a: { width: 400, height: 400 }, b: { width: 400, height: 400 } };
    const after = layout(['a', 'b'], [{ width: 800, height: 800 }, { width: 200, height: 200 }], [1, 0.25]);
    const fits = fitLayout(after);
    const moved = { a: { target: [30, -10, 0], zoom: 3 }, b: { target: [30, -10, 0], zoom: 3 } } as Record<string, OrthoState>;
    const out = relinkResized([{ ...after, scaleKey: 'umap' }], moved, before, fits);
    // a: kept, zoom scaled with its tile (twice as large: one step)
    expect(out.a.target).toEqual([30, -10, 0]);
    expect(out.a.zoom).toBeCloseTo(4);
    // b: the same place in data, at its scale relative to a
    expect(out.b.target[0]).toBeCloseTo(30);
    expect(out.b.target[1]).toBeCloseTo(-10);
    expect(out.b.zoom - out.a.zoom).toBeCloseTo(Math.log2(0.25));
  });

  it('classes of different coordinates are re-linked each to its own largest member', () => {
    const umap = { ...layout(['u'], [{ width: 800, height: 800 }], [1]), scaleKey: 'umap' };
    const space = { ...layout(['s'], [{ width: 200, height: 200 }], [0.25]), scaleKey: 'spatial' };
    const fits = { ...fitLayout(umap), ...fitLayout(space) };
    const cur = { u: { target: [1, 1, 0], zoom: 2 }, s: { target: [5, 5, 0], zoom: 1 } } as Record<string, OrthoState>;
    const out = relinkResized([umap, space], cur, { u: { width: 400, height: 400 }, s: { width: 400, height: 400 } }, fits);
    expect(out.s.target).toEqual([5, 5, 0]); // its own reference: not moved to the UMAP's place
    expect(out.s.zoom).toBeCloseTo(0); // half the size: one step out
  });
});
