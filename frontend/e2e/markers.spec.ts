// Marker genes saved by scanpy's rank_genes_groups (issue #4): pick a result and a group, see the
// top genes, colour the view by one; notes when the result no longer matches the dataset.

import { expect, test } from '@playwright/test';

import { collectErrors, freshPage, openDataset } from './helpers';

test('marker genes: list a group’s best genes and colour the view by one', async ({ page }) => {
  const errors = collectErrors(page);
  await freshPage(page);
  await openDataset(page, 'example_with_layers.h5ad');
  await page.getByTestId('view-settings').click();
  const markers = page.getByTestId('markers');
  await expect(markers).toBeVisible();
  // three results: two for cell_type (named with their keys), one for a column renamed since
  await expect(page.getByTestId('marker-result')).toContainText('cell_type · rank_genes_groups');
  await expect(page.getByTestId('marker-group')).toContainText('T cell');
  const rows = page.getByTestId('marker-list').locator('.marker-row');
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText('Tcell_m');
  // the file's best gene is not in the matrix (computed on raw): left out, its rank skipped
  await expect(rows.first().locator('.marker-rank')).toHaveText('2');
  await expect(page.getByTestId('marker-skipped')).toContainText('1 gene ranked above the last one listed is not among');
  await expect(page.getByTestId('marker-note')).toHaveCount(0);

  // a click colours the view by the gene
  const second = (await rows.nth(1).locator('.marker-name').textContent())!;
  await rows.nth(1).click();
  await expect(page.getByTestId('legend')).toContainText(second);
  await expect(page.getByTestId('view-cell').first()).toHaveAttribute('data-status', 'ready');
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'test-results/screens/markers.png' });

  // another group
  await page.getByTestId('marker-group').click();
  await page.getByRole('option', { name: 'B cell', exact: true }).click();
  await expect(rows.first()).toContainText('Bcell_m');
  await expect(page.getByTestId('marker-skipped')).toHaveCount(0);

  // a result whose column was renamed since, and one with a group that is no longer a category
  await page.getByTestId('marker-result').click();
  await page.getByRole('option', { name: /^leiden_old/ }).click();
  await expect(page.getByTestId('marker-note')).toContainText('“leiden_old” is not a column');
  await page.getByTestId('marker-result').click();
  await page.getByRole('option', { name: /rank_genes_groups_before_qc/ }).click();
  await page.getByTestId('marker-group').click();
  await page.getByRole('option', { name: 'Doublet', exact: true }).click();
  await expect(page.getByTestId('marker-note')).toContainText('“Doublet” is not a category of “cell_type”');
  await expect(rows).toHaveCount(50);
  expect(errors).toEqual([]);
});

test('linked views and datasets without results show no markers', async ({ page }) => {
  const errors = collectErrors(page);
  await freshPage(page);
  await openDataset(page, 'spatial.h5ad');
  await page.getByTestId('view-settings').click();
  await expect(page.getByTestId('colour-select')).toBeVisible();
  await expect(page.getByTestId('markers')).toHaveCount(0);
  await page.getByTestId('view-cell').first().getByRole('button', { name: 'Close view' }).click();
  for (const name of ['example_with_layers', 'dissociated.h5ad']) {
    await page.getByTestId('dataset-row').filter({ hasText: name }).first().locator('..').getByTestId('dataset-tick').check();
  }
  await page.getByTestId('open-linked').click();
  await expect(page.getByTestId('view-cell')).toHaveCount(2);
  await page.getByTestId('group-tile').getByTestId('view-settings').click();
  await expect(page.getByTestId('colour-select')).toBeVisible();
  await expect(page.getByTestId('markers')).toHaveCount(0);
  expect(errors).toEqual([]);
});
