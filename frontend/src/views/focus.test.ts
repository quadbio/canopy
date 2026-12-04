// Focus (issue #3): the layout of a focused view and the others beside it, and members of a
// focused linked group fitted and linked so that all show the same region.
import { describe, expect, it } from 'vitest';

import { FOCUS_SHARE, focusCells, gridCells, type OrthoState, tileCells, viewCells } from './layout';
import { atZoom, fitLayout, type FitLayout, linkedStates } from './panels';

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
