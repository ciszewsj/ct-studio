import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { compareGeometry } from '../src/core/geometry/geometry';
import { readNifti } from '../src/core/imaging/nifti/read';
import { HU, LESION, PHANTOM_GEOMETRY, phantomDicomFiles, phantomNifti } from './phantom';

const pageErrors: string[] = [];

/** Use downloads instead of the native save dialog, which automation cannot drive. */
test.beforeEach(async ({ page }) => {
  pageErrors.length = 0;
  page.on('pageerror', (e) => pageErrors.push(`${e.message}\n${e.stack ?? ''}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(m.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
});

/** Any uncaught error or console error fails the test. */
test.afterEach(() => {
  expect(pageErrors, pageErrors.join('\n---\n')).toEqual([]);
});

async function openPhantom(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('top-bar')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open image files' }).click();
  await (await chooser).setFiles({ name: 'phantom.nii.gz', mimeType: 'application/gzip', buffer: phantomNifti() });
  await expect(page.getByTestId('volume-item')).toHaveCount(1);
  await expect(page.getByTestId('volume-item')).toContainText('phantom');
}

/** Rendered RGBA at a point of a viewport (WebGL canvas, preserveDrawingBuffer). */
async function pixelAt(page: Page, vpId: string, fx: number, fy: number): Promise<number[]> {
  return page.evaluate(
    ([id, x, y]) => {
      const root = document.querySelector(`[data-testid="viewport-${id}"]`)!;
      const gl = root.querySelector('canvas') as HTMLCanvasElement;
      const c = document.createElement('canvas');
      c.width = gl.width;
      c.height = gl.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(gl, 0, 0);
      const d = ctx.getImageData(Math.round(gl.width * (x as number)), Math.round(gl.height * (y as number)), 1, 1).data;
      return Array.from(d);
    },
    [vpId, fx, fy] as const,
  );
}

async function viewportBox(page: Page, vpId: string) {
  const box = await page.getByTestId(`viewport-overlay-${vpId}`).boundingBox();
  if (!box) throw new Error('viewport not visible');
  return box;
}

test('loads a NIfTI phantom: MPR views, orientation, HU read-out, presets', async ({ page }) => {
  await openPhantom(page);
  for (const vp of ['vp0', 'vp1', 'vp2']) await expect(page.getByTestId(`viewport-${vp}`)).toBeVisible();
  await expect(page.getByTestId('viewport-vp0')).toHaveAttribute('data-view', 'axial');
  await expect(page.getByTestId('viewport-vp1')).toHaveAttribute('data-view', 'coronal');
  await expect(page.getByTestId('viewport-vp2')).toHaveAttribute('data-view', 'sagittal');
  // no WebGL failure message
  await expect(page.locator('text=WebGL')).toHaveCount(0);

  // slice indicator: axial shows k, 48 slices, cursor in the middle
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText('Slice 25 / 48');

  // radiological orientation markers on the axial view: patient left on screen right
  const axial = page.getByTestId('viewport-vp0');
  await expect(axial.getByText('L', { exact: true })).toBeVisible();
  await expect(axial.getByText('R', { exact: true })).toBeVisible();
  await expect(axial.getByText('A', { exact: true })).toBeVisible();
  await expect(axial.getByText('P', { exact: true })).toBeVisible();

  // hover the image centre → body HU
  const box = await viewportBox(page, 'vp0');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('value-vp0')).toHaveText(`HU ${HU.body}`);
  // the lesion lies to the patient's LEFT of centre → screen right on the axial view
  const lesionX = box.x + box.width / 2 + ((LESION.ijk[0] - 47.5) / 96) * Math.min(box.width, box.height) * 0.96;
  await page.mouse.move(lesionX, box.y + box.height / 2);
  await expect(page.getByTestId('value-vp0')).toHaveText(`HU ${HU.lesion}`);
  // outside the body → air
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - Math.min(box.width, box.height) * 0.45);
  await expect(page.getByTestId('value-vp0')).toHaveText(`HU ${HU.air}`);

  // default preset Soft Tissue 40/400; Shift+7 → Bone 500/2000 in all views (sync on)
  await expect(page.getByTestId('window-readout-vp0')).toHaveText('W 400 L 40');
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.keyboard.press('Shift+Digit7');
  for (const vp of ['vp0', 'vp1', 'vp2']) await expect(page.getByTestId(`window-readout-${vp}`)).toHaveText('W 2000 L 500');
  // body pixel grey level for 40 HU in a 500/2000 window: (40 − (−500)) / 2000 ≈ 0.27
  // the read-outs change at once, the canvas on the next frame (slower with software WebGL in CI)
  await expect.poll(async () => Math.abs((await pixelAt(page, 'vp0', 0.5, 0.5))[0] - 0.27 * 255), { timeout: 10_000 }).toBeLessThan(6);
  const px = await pixelAt(page, 'vp0', 0.5, 0.5);
  expect(px[0]).toBe(px[1]);

  // wheel scrolls slices on the active view
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 100);
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText('Slice 26 / 48');

  await page.screenshot({ path: 'test-results/screens/01-mpr.png' });
});

test('window preset editor keeps WW/WL and min/max in sync and saves a custom preset', async ({ page }) => {
  await openPhantom(page);
  await page.getByTestId('presets-menu').click();
  await page.getByRole('menuitem', { name: 'Manage presets…' }).click();
  await expect(page.getByTestId('preset-table')).toBeVisible();
  await page.getByRole('button', { name: 'New from current window' }).click();
  const dialog = page.getByRole('dialog', { name: 'New window preset' });
  await dialog.getByLabel('Name').fill('Adrenal research');
  const min = dialog.getByLabel('Minimum HU value');
  await min.fill('-100');
  await min.press('Enter');
  const max = dialog.getByLabel('Maximum HU value');
  await max.fill('300');
  await max.press('Enter');
  await expect(dialog.getByLabel('Window width value')).toHaveValue('400');
  await expect(dialog.getByLabel('Window level value')).toHaveValue('100');
  // live preview on the views
  await expect(page.getByTestId('window-readout-vp0')).toHaveText('W 400 L 100');
  await dialog.getByRole('button', { name: 'Save preset' }).click();
  await expect(page.getByTestId('preset-table')).toContainText('Adrenal research');
  await page.screenshot({ path: 'test-results/screens/02-presets.png' });
  await page.keyboard.press('Escape');
  // persisted across reloads (IndexedDB)
  await page.reload();
  await page.getByTestId('presets-menu').click();
  await expect(page.getByRole('menuitemcheckbox', { name: /Adrenal research/ })).toBeVisible();
});

test('segment with the Adrenal template, brush, undo/redo and export NIfTI aligned with the image', async ({ page }) => {
  await openPhantom(page);
  await page.getByTestId('new-segmentation').click();
  await page.getByRole('menuitem', { name: /^Adrenal: 1 = left/ }).click();
  await expect(page.getByTestId('segment-row')).toHaveCount(6);
  await expect(page.getByTestId('segment-name').first()).toHaveText('Left adrenal gland');

  const box = await viewportBox(page, 'vp0');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const before = await pixelAt(page, 'vp0', 0.5, 0.5);

  await page.keyboard.press('b');
  await page.mouse.move(cx - 6, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy, { steps: 4 });
  await page.mouse.move(cx + 6, cy, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('undo-button')).toBeEnabled();
  await page.mouse.move(box.x + 5, box.y + 5); // brush cursor away from the sampled pixel

  // overlay is green-ish (segment 1, #22c55e at 50 %)
  await expect.poll(async () => {
    const p = await pixelAt(page, 'vp0', 0.5, 0.5);
    return p[1] - p[0];
  }).toBeGreaterThan(40);
  await page.screenshot({ path: 'test-results/screens/03-brush.png' });

  // undo restores the image, redo brings the stroke back
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await pixelAt(page, 'vp0', 0.5, 0.5)).join(',')).toBe(before.join(','));
  await page.keyboard.press('Control+y');
  await expect.poll(async () => {
    const p = await pixelAt(page, 'vp0', 0.5, 0.5);
    return p[1] - p[0];
  }).toBeGreaterThan(40);

  // Ctrl+S: multi-label NIfTI + JSON sidecar in a ZIP
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.zip$/);
  const zip = unzipSync(new Uint8Array(readFileSync(await file.path())));
  const niiName = Object.keys(zip).find((n) => n.endsWith('.nii.gz'))!;
  const jsonName = Object.keys(zip).find((n) => n.endsWith('.json'))!;
  expect(niiName).toBeTruthy();
  const nii = readNifti(zip[niiName].slice().buffer);
  expect(compareGeometry(nii.geometry, PHANTOM_GEOMETRY, { origin: 1e-4, spacing: 1e-6, direction: 1e-6 }).equal).toBe(true);
  expect(nii.intentCode).toBe(1002);
  const labels = nii.data as Uint8Array;
  const [nx, ny] = PHANTOM_GEOMETRY.dims;
  const at = (i: number, j: number, k: number) => labels[i + nx * (j + ny * k)];
  // stroke through the centre of the middle axial slice (k = 24), 2D brush → neighbours untouched
  expect([at(47, 47, 24), at(48, 48, 24), at(47, 48, 24), at(48, 47, 24)]).toContain(1);
  let painted = 0;
  let outsideSlice = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 1) {
      painted++;
      if (Math.floor(i / (nx * ny)) !== 24) outsideSlice++;
    } else if (labels[i] !== 0) throw new Error(`unexpected label ${labels[i]}`);
  }
  expect(painted).toBeGreaterThan(10);
  expect(outsideSlice).toBe(0);
  const sidecar = JSON.parse(new TextDecoder().decode(zip[jsonName]));
  expect(sidecar.segments.map((s: { name: string }) => s.name)).toEqual([
    'Left adrenal gland',
    'Right adrenal gland',
    'Left adrenal lesion',
    'Right adrenal lesion',
    'Left kidney',
    'Right kidney',
  ]);
  expect(nii.ctStudioMeta).toBeTruthy();
  // segmentation no longer marked dirty
  await expect(page.getByTestId('segmentation-item')).not.toContainText('●');
});

test('DICOM series import: study list, thumbnail, rescaled HU', async ({ page }) => {
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open image files' }).click();
  await (await chooser).setFiles(phantomDicomFiles());
  await expect(page.getByTestId('series-item')).toHaveCount(1);
  await expect(page.getByTestId('series-item')).toContainText('12 img');
  await expect(page.getByTestId('volume-item')).toHaveCount(1);
  await expect(page.getByTestId('series-item').locator('img')).toBeVisible();
  const box = await viewportBox(page, 'vp0');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('value-vp0')).toHaveText("HU 50");
  await page.screenshot({ path: 'test-results/screens/04-dicom.png' });
});

test('works offline after the first visit (service worker)', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // let the worker take control of the page
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('top-bar')).toBeVisible();
  await expect(page.getByText('Research use only').first()).toBeVisible();
  await context.setOffline(false);
});

test('a reload brings back the open image and its segmentation with unsaved edits', async ({ page }) => {
  page.on('dialog', (d) => void d.accept()); // "leave site?" with unsaved edits
  await openPhantom(page);
  await page.getByTestId('new-segmentation').click();
  await page.getByRole('menuitem', { name: /^Adrenal: 1 = left/ }).click();
  const box = await viewportBox(page, 'vp0');
  await page.keyboard.press('b');
  await page.mouse.move(box.x + box.width / 2 - 8, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press('c');
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.45); // move the crosshair
  const readout = await page.getByTestId('slice-indicator-vp1').textContent();
  await page.waitForTimeout(2500); // written to the browser storage in the background
  await page.reload();
  await expect(page.getByText(/Restored 1 image\(s\) and 1 segmentation\(s\)/)).toBeVisible();
  await expect(page.getByTestId('volume-item')).toHaveCount(1);
  await expect(page.getByTestId('segment-row')).toHaveCount(6);
  await expect(page.getByTestId('slice-indicator-vp1')).toHaveText(readout!);
  // the stroke is there (green overlay at the centre of the axial view)
  await page.mouse.move(box.x + 5, box.y + 5);
  await expect.poll(async () => {
    const p = await pixelAt(page, 'vp0', 0.5, 0.5);
    return p[1] - p[0];
  }).toBeGreaterThan(40);
  // closing the image forgets it: nothing comes back after the next reload
  await page.getByTestId('volume-item').hover();
  await page.getByRole('button', { name: 'Close phantom' }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByTestId('start-screen')).toBeVisible();
  await expect(page.getByTestId('volume-item')).toHaveCount(0);
});
