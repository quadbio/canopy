// Focus (issue #3) and the legend over its view (issue #5).

import { expect, type Page, test } from '@playwright/test';

import { collectErrors, freshPage, openDataset } from './helpers';

const cells = (page: Page) => page.getByTestId('view-cell');
const box = async (page: Page, i: number) => (await cells(page).nth(i).boundingBox())!;
const zoomOf = async (page: Page, i: number) => Number(await cells(page).nth(i).getAttribute('data-zoom'));

async function openThree(page: Page) {
  const before = await cells(page).count();
  await page.getByTestId('dataset-row').filter({ hasText: 'example_with_layers.h5ad' }).first().click();
  await page.getByTestId('open-several').check();
  await page.getByTestId('open-times').fill('3');
  await page.getByTestId('open-dataset').click();
  await expect(cells(page)).toHaveCount(before + 3);
  for (let k = 0; k < before + 3; k++) await expect(cells(page).nth(k)).toHaveAttribute('data-status', 'ready');
}

test('focus a view: large at the left, the others beside it; switch, keep on reload, unfocus', async ({ page }) => {
  const errors = collectErrors(page);
  await freshPage(page);
  await openDataset(page, 'spatial.h5ad');
  await expect(page.getByTestId('view-focus')).toHaveCount(0); // one view: nothing to focus
  await openThree(page);
  const canvas = (await page.getByTestId('canvas').boundingBox())!;

  await cells(page).nth(1).getByTestId('view-focus').click();
  await expect(page.getByTestId('unfocus')).toBeVisible();
  await expect.poll(async () => Math.round((await box(page, 1)).width)).toBe(Math.round(canvas.width * 0.75));
  const big = await box(page, 1);
  expect(Math.round(big.x)).toBe(Math.round(canvas.x));
  expect(Math.round(big.height)).toBe(Math.round(canvas.height));
  for (const k of [0, 2, 3]) {
    const b = await box(page, k);
    expect(b.x).toBeGreaterThanOrEqual(canvas.x + canvas.width * 0.75);
    await expect(cells(page).nth(k)).toHaveClass(/minor/);
  }
  // columns and dragging wait for the grid
  await expect(page.getByTestId('columns-select')).toBeDisabled();
  await expect(page.getByTestId('view-grip')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/focus.png' });

  // another view's Focus switches to it
  await cells(page).nth(3).getByTestId('view-focus').click();
  await expect.poll(async () => Math.round((await box(page, 3)).x)).toBe(Math.round(canvas.x));
  await expect(cells(page).nth(1)).toHaveClass(/minor/);

  // kept on reload (this tab only)
  await page.reload();
  await expect(cells(page)).toHaveCount(4);
  await expect.poll(async () => Math.round((await box(page, 3)).width)).toBe(Math.round(canvas.width * 0.75));

  // its own button again: back to the grid
  await cells(page).nth(3).getByTestId('view-focus').click();
  await expect(page.getByTestId('unfocus')).toHaveCount(0);
  await expect.poll(async () => new Set(await Promise.all([0, 1, 2, 3].map(async (k) => Math.round((await box(page, k)).width)))).size).toBe(1);
  await expect(page.getByTestId('columns-select')).toBeEnabled();

  // Unfocus in the top bar
  await cells(page).nth(0).getByTestId('view-focus').click();
  await page.getByTestId('unfocus').click();
  await expect(cells(page).nth(0)).not.toHaveClass(/minor/);
  await expect(page.locator('.view-cell.minor')).toHaveCount(0);

  // closing the focused view ends the focus
  await cells(page).nth(2).getByTestId('view-focus').click();
  await cells(page).nth(2).getByRole('button', { name: 'Close view' }).click();
  await expect(cells(page)).toHaveCount(3);
  await expect(page.getByTestId('unfocus')).toHaveCount(0);
  await expect(page.locator('.view-cell.minor')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a split view beside a focused one shows its first panel; its panels come back', async ({ page }) => {
  const errors = collectErrors(page);
  await freshPage(page);
  await openDataset(page, 'spatial.h5ad');
  await page.getByTestId('view-settings').click();
  await page.getByTestId('split-select').click();
  await page.getByRole('option', { name: 'embryo', exact: true }).click();
  await expect(cells(page).nth(0).getByTestId('panel')).toHaveCount(3);
  await openDataset(page, 'dissociated.h5ad');
  await cells(page).nth(1).getByTestId('view-focus').click();
  await expect(cells(page).nth(0).getByTestId('panels-hidden')).toContainText('1 of 3 panels');
  await expect(cells(page).nth(0).getByTestId('panel')).toHaveCount(0);
  await page.getByTestId('unfocus').click();
  await expect(cells(page).nth(0).getByTestId('panel')).toHaveCount(3);

  // zoomed by the user beside a focused view: its zoom is kept on Unfocus, not refitted
  // (review I345 CL-M2): the zoom follows the tile's size, not a new fit
  const fitted = await zoomOf(page, 0);
  await cells(page).nth(1).getByTestId('view-focus').click();
  await expect(cells(page).nth(0)).toHaveClass(/minor/);
  const b0 = await box(page, 0);
  await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
  await page.mouse.wheel(0, -600);
  await expect.poll(async () => zoomOf(page, 0)).toBeGreaterThan(fitted + 0.3);
  const small = await zoomOf(page, 0);
  const smallWidth = b0.width;
  await page.getByTestId('unfocus').click();
  await expect(cells(page).nth(0).getByTestId('panel')).toHaveCount(3);
  const after = await zoomOf(page, 0);
  // not the fit of the whole view again: still zoomed in relative to it
  expect(after).toBeGreaterThan(fitted + 0.2);
  expect(Math.abs(after - small)).toBeLessThan(Math.abs(Math.log2(smallWidth / 50)) + 1);
  expect(errors).toEqual([]);
});

test('linked views: focus a member; all members show the same region', async ({ page }) => {
  const errors = collectErrors(page);
  await freshPage(page);
  for (const name of ['example_with_layers', 'spatial.h5ad', 'dissociated.h5ad']) {
    await page.getByTestId('dataset-row').filter({ hasText: name }).first().locator('..').getByTestId('dataset-tick').check();
  }
  await page.getByTestId('open-linked').click();
  await expect(cells(page)).toHaveCount(3);
  for (const k of [0, 1, 2]) await expect(cells(page).nth(k)).toHaveAttribute('data-status', 'ready');
  await cells(page).nth(0).getByTestId('view-focus').click();
  await expect(cells(page).nth(1)).toHaveClass(/minor/);
  // the member's zoom is the focused one's plus log2 of its size relative to it (the panels
  // showing the same embedding: X_umap in all three)
  const scale = async (k: number) => {
    const [a, b] = [await box(page, 0), await box(page, k)];
    return Math.min(1, b.width / a.width, b.height / a.height);
  };
  const expectSameRegion = async () => {
    for (const k of [1, 2]) {
      // tiles measured with the zooms, in one go (the layout may still settle after a resize)
      await expect
        .poll(async () => (await zoomOf(page, k)) - (await zoomOf(page, 0)) - Math.log2(await scale(k)))
        .toBeCloseTo(0, 1);
    }
  };
  await expectSameRegion();
  // zoom the large one in: the small ones follow, keeping the same region
  const b0 = await box(page, 0);
  await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => zoomOf(page, 0)).toBeGreaterThan(0);
  await expectSameRegion();
  await page.screenshot({ path: 'test-results/screens/focus-linked.png' });
  // a resized window: the members still show the large one's region (review I345 KM-M3)
  await page.setViewportSize({ width: 1200, height: 760 });
  await expectSameRegion();
  // back to the grid: one scale again
  await page.getByTestId('unfocus').click();
  await expect.poll(async () => Math.abs((await zoomOf(page, 1)) - (await zoomOf(page, 0)))).toBeLessThan(0.05);
  expect(errors).toEqual([]);
});

test('the legend lies over its view: folding or opening it does not move the data', async ({ page }) => {
  const errors = collectErrors(page);
  await freshPage(page);
  await openDataset(page, 'dissociated.h5ad');
  const legend = page.getByTestId('legend');
  await expect(legend.locator('.legend-row').first()).toBeVisible();
  const zoom = await zoomOf(page, 0);
  // the data uses the whole cell: no strip is kept for the legend
  const panel = await page.evaluate(() => {
    const deck = (window as unknown as { __canopyDeck?: { deck: { getViewports: () => { width: number }[] } } }).__canopyDeck;
    return deck?.deck.getViewports()[0]?.width ?? 0;
  });
  expect(Math.round(panel)).toBe(Math.round((await box(page, 0)).width));
  await legend.locator('.legend-toggle').click();
  await expect(legend.locator('.legend-row')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await zoomOf(page, 0)).toBe(zoom);
  await legend.locator('.legend-toggle').click();
  await expect(legend.locator('.legend-row').first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(await zoomOf(page, 0)).toBe(zoom);
  expect(errors).toEqual([]);
});
