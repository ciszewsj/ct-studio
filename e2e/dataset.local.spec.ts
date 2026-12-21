import { expect, test } from '@playwright/test';

/**
 * Local stability run on a real case dataset (never committed):
 *
 *   CT_STUDIO_DATASET=C:/path/to/dataset npx playwright test e2e/dataset.local.spec.ts
 *
 * Opens the folder read-only (the folder is not modified) and steps through every case with
 * "Next case", checking that each image + mask opens, only one volume stays in memory and no
 * error occurs. Prints load times and JS heap use.
 */
const ROOT = process.env.CT_STUDIO_DATASET;

test.skip(!ROOT, 'set CT_STUDIO_DATASET to run');

test('steps through every case of the dataset without errors', async ({ page }) => {
  test.setTimeout(60 * 60 * 1000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('open-menu').click();
  await page.getByTestId('open-cases').click();
  await (await chooser).setFiles(ROOT!);
  const items = page.getByTestId('case-item');
  await expect(items.first()).toBeVisible({ timeout: 120_000 });
  const names = (await items.allTextContents()).map((t) => t.replace(/no mask$/, '').trim());
  console.log(`${names.length} cases`);

  const rows: string[] = [];
  let maxHeap = 0;
  const sides: Record<string, number> = {};
  let t0 = Date.now();
  for (let i = 0; i < names.length; i++) {
    await expect(page.getByTestId('case-name')).toHaveText(names[i], { timeout: 120_000 });
    await expect(page.locator('[data-testid="case-item"] .animate-spin')).toHaveCount(0, { timeout: 120_000 });
    await expect(page.getByTestId('case-mask-info')).toBeVisible();
    const ms = Date.now() - t0;
    await expect(page.getByTestId('volumes-section')).toHaveCount(0); // one image in memory (the list appears from 2)
    const info = await page.evaluate(() => ({
      heap: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0,
      dims: document.querySelector('[data-testid="volume-item"]')?.textContent ?? '',
      vols: document.querySelector('[data-testid="case-volumes"]')?.textContent ?? '',
      slice: document.querySelector('[data-testid="slice-indicator-vp0"]')?.textContent ?? '',
      mem: document.querySelector('[data-testid="memory"]')?.textContent ?? '',
      side: document.querySelector('[data-testid="side-warning"]') ? 'SIDES SWAPPED' : document.querySelector('[data-testid="side-ok"]') ? 'sides ok' : 'sides n/a',
    }));
    sides[info.side] = (sides[info.side] ?? 0) + 1;
    maxHeap = Math.max(maxHeap, info.heap);
    rows.push(`${names[i]}\t${ms} ms\t${info.side}\t${info.mem}\t${info.slice}\t${info.vols.replace(/go to/g, ' | ')}`);
    if (i === 0) await page.screenshot({ path: 'test-results/screens/20-real-case.png' });
    if (i < names.length - 1) {
      t0 = Date.now();
      await page.keyboard.press('n');
    }
  }
  console.log(rows.join('\n'));
  console.log(`max JS heap ${(maxHeap / 2 ** 20).toFixed(0)} MiB`);
  console.log(`left/right check: ${JSON.stringify(sides)}`);
  expect(errors, errors.join('\n')).toEqual([]);
});
