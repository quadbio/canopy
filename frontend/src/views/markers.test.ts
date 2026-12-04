import { describe, expect, it } from 'vitest';

import type { MarkerSet } from '../api/types';
import { mismatchNote, resultLabels } from './markers';

const set = (over: Partial<MarkerSet>): MarkerSet => ({
  id: 0,
  key: 'rank_genes_groups',
  groupby: 'leiden',
  method: 'wilcoxon',
  reference: 'rest',
  groups: ['0', '1'],
  fields: ['scores'],
  column: 'categories',
  missing_groups: [],
  ...over,
});

describe('marker results', () => {
  it('are named by their column, with the key where columns repeat', () => {
    const rs = [set({}), set({ id: 1, key: 'rgg_old' }), set({ id: 2, groupby: 'cell_type' })];
    expect(resultLabels(rs)).toEqual(['leiden · rank_genes_groups', 'leiden · rgg_old', 'cell_type']);
  });

  it('say when their column or group no longer matches the dataset', () => {
    expect(mismatchNote(set({}), '0')).toBeNull();
    expect(mismatchNote(set({ column: 'missing' }), '0')).toContain('not a column');
    expect(mismatchNote(set({ missing_groups: ['1'] }), '1')).toContain('“1” is not a category of “leiden”');
    expect(mismatchNote(set({ missing_groups: ['1'] }), '0')).toBeNull();
  });
});
