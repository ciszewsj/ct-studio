/**
 * Opt-in browser performance check with a 512 × 512 × 1000 int16 volume (≈ 524 MB).
 * Run: CT_STUDIO_PERF=1 npx playwright test e2e/perf.spec.ts
 */
import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ImageGeometry } from '../src/core/geometry/geometry';
import { writeNifti } from '../src/core/imaging/nifti/write';

test.skip(!process.env.CT_STUDIO_PERF, 'set CT_STUDIO_PERF=1 to run');
test.setTimeout(600_000);

const G: ImageGeometry = { dims: [512, 512, 1000], spacing: [0.7, 0.7, 0.8], origin: [-179, -179, -800], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };

test('512×512×1000: load, scroll, paint', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'ct-studio-perf-'));
  const file = join(dir, 'large_512x512x1000.nii');
  const [nx, ny, nz] = G.dims;
  const data = new Int16Array(nx * ny * nz);
  let p = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) data[p++] = ((i - 256) ** 2 + (j - 256) ** 2 < (180 + 40 * Math.sin(k / 80)) ** 2 ? 40 : -1000) + ((i * 7 + j * 3 + k) % 60);
  writeFileSync(file, writeNifti({ data, geometry: G, gzip: false }));

  const results: [string, string][] = [];
  try {
    await page.goto('/');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Open image files' }).click();
    const t0 = Date.now();
    await (await chooser).setFiles(file);
    await expect(page.getByTestId('volume-item')).toHaveCount(1, { timeout: 300_000 });
    await expect(page.getByTestId('slice-indicator-vp0')).toHaveText('Slice 501 / 1000');
    results.push(['open 524 MB .nii → views ready', `${Date.now() - t0} ms`]);

    // scroll 100 axial slices with the wheel and measure frame times
    const box = (await page.getByTestId('viewport-overlay-vp0').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.evaluate(() => {
      const w = window as unknown as { __frames: number[] };
      w.__frames = [];
      let last = performance.now();
      const loop = (t: number) => {
        w.__frames.push(t - last);
        last = t;
        if (w.__frames.length < 100000) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    });
    const t1 = Date.now();
    for (let s = 0; s < 100; s++) await page.mouse.wheel(0, 100);
    await expect(page.getByTestId('slice-indicator-vp0')).toHaveText('Slice 601 / 1000');
    results.push(['100 wheel steps (axial)', `${Date.now() - t1} ms`]);
    // the coronal and sagittal views (512×1000) update too: switch the active view and scroll
    const cbox = (await page.getByTestId('viewport-overlay-vp1').boundingBox())!;
    await page.mouse.move(cbox.x + cbox.width / 2, cbox.y + cbox.height / 2);
    const t2 = Date.now();
    for (let s = 0; s < 100; s++) await page.mouse.wheel(0, 100);
    await expect(page.getByTestId('slice-indicator-vp1')).toHaveText('Slice 357 / 512');
    results.push(['100 wheel steps (coronal)', `${Date.now() - t2} ms`]);
    const frames = await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames.slice(5));
    frames.sort((a, b) => a - b);
    const pct = (q: number) => frames[Math.min(frames.length - 1, Math.floor(q * frames.length))];
    results.push(['frame time median / p95 / max during scrolling', `${pct(0.5).toFixed(1)} / ${pct(0.95).toFixed(1)} / ${frames[frames.length - 1].toFixed(1)} ms`]);

    // paint a 3D brush stroke
    await page.getByTestId('new-segmentation').click();
    await page.getByRole('menuitem', { name: /^Adrenal: 1 = left/ }).click();
    await page.keyboard.press('b');
    await page.keyboard.press('Shift+b'); // 3D sphere
    for (let s = 0; s < 6; s++) await page.keyboard.press(']'); // larger brush
    await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2);
    const t3 = Date.now();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 20 });
    await page.mouse.up();
    await expect(page.getByTestId('undo-button')).toBeEnabled();
    results.push(['3D brush stroke (11 mm sphere, 20 moves) incl. commit', `${Date.now() - t3} ms`]);
    const t4 = Date.now();
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('redo-button')).toBeEnabled();
    results.push(['undo', `${Date.now() - t4} ms`]);
    const mem = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0);
    results.push(['JS heap after load + segmentation', `${(mem / 1024 / 1024).toFixed(0)} MB (typed arrays are outside the JS heap)`]);
    await page.screenshot({ path: 'test-results/screens/05-large.png' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
    console.log(`\nBrowser performance, 512×512×1000\n${results.map(([a, b]) => `${a.padEnd(52)} ${b}`).join('\n')}\n`);
  }
});
