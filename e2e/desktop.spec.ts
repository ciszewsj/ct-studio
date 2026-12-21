import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { compareGeometry } from '../src/core/geometry/geometry';
import { readNifti } from '../src/core/imaging/nifti/read';
import { writeNifti } from '../src/core/imaging/nifti/write';
import { PHANTOM_GEOMETRY, phantomNifti } from './phantom';

/**
 * CT Studio desktop: the real local server (desktop/ct-studio.cjs) serving dist/, a case folder on
 * disk opened through the app's file browser, the corrected mask written next to the original,
 * reload without any prompt, exports saved into a chosen folder.
 */
const PORT = 47791;
const TOKEN = 'e2e-desktop-token';
const URL0 = `http://127.0.0.1:${PORT}/?ct-token=${TOKEN}`;
const tmp = mkdtempSync(join(tmpdir(), 'ct-e2e-desktop-'));
const ds = join(tmp, 'adrenal_cases');
let server: ChildProcess;
const pageErrors: string[] = [];
const originals: Record<string, Buffer> = {};

const [NX, NY, NZ] = PHANTOM_GEOMETRY.dims;
function mask(): Buffer {
  const m = new Uint8Array(NX * NY * NZ);
  for (let k = 7; k <= 13; k++) for (let j = 45; j <= 51; j++) for (let i = 63; i <= 69; i++) if ((i - 66) ** 2 + (j - 48) ** 2 + (k - 10) ** 2 <= 9) m[i + NX * (j + NY * k)] = 1;
  return Buffer.from(writeNifti({ data: m, geometry: PHANTOM_GEOMETRY, gzip: true }));
}

test.beforeAll(async () => {
  for (const c of ['P01_s2', 'P02_s3']) {
    mkdirSync(join(ds, c), { recursive: true });
    writeFileSync(join(ds, c, 'image.nii.gz'), phantomNifti());
    originals[c] = mask();
    writeFileSync(join(ds, c, 'mask.nii.gz'), originals[c]);
  }
  server = spawn(process.execPath, ['desktop/ct-studio.cjs', '--no-open', '--port', String(PORT), '--dist', 'dist', '--data', join(tmp, 'data'), '--token', TOKEN, '--idle-exit', '0'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/api/hello`)).ok) return;
    } catch {
      /* starting */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('desktop server did not start');
});

test.afterAll(() => {
  server?.kill();
  rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(({ page }) => {
  pageErrors.length = 0;
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(m.text());
  });
  page.on('dialog', (d) => void d.accept());
});

test.afterEach(() => expect(pageErrors, pageErrors.join('\n')).toEqual([]));

test('desktop: open a case folder by path, save next to the original, reload resumes without prompts', async ({ page }) => {
  await page.goto(URL0);
  await expect(page.getByTestId('start-screen')).toContainText('CT Studio desktop');
  await page.getByTestId('start-open-cases').click();
  const browser = page.getByTestId('file-browser');
  await expect(browser).toBeVisible();
  await browser.getByTestId('browse-path').fill(ds);
  await browser.getByTestId('browse-path').press('Enter');
  await expect(browser.getByTestId('browse-case-hint')).toContainText('2 folder(s) here contain images');
  await expect(browser.getByTestId('browse-row')).toHaveCount(2);
  await browser.getByTestId('browse-open-here').click();
  await expect(page.getByTestId('case-name')).toHaveText('P01_s2');
  await expect(page.getByTestId('mask-edit')).toBeVisible();
  await expect(page.getByTestId('studies-section')).toHaveCount(0);

  // paint with label 1 from the Case tab, save: mask_corrected.nii.gz next to the original
  await page.getByTestId('edit-tool-brush').click();
  const box = (await page.getByTestId('viewport-overlay-vp0').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2 - 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('case-mask-info')).toContainText('corrected mask');
  const saved = join(ds, 'P01_s2', 'mask_corrected.nii.gz');
  await expect.poll(() => existsSync(saved)).toBe(true);
  const b = readFileSync(saved);
  const back = readNifti(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  expect(compareGeometry(back.geometry, PHANTOM_GEOMETRY).equal).toBe(true);
  expect(readFileSync(join(ds, 'P01_s2', 'mask.nii.gz')).equals(originals.P01_s2)).toBe(true); // original untouched
  await expect.poll(() => existsSync(join(ds, 'ct_studio_review.json'))).toBe(true);

  // next case, scroll somewhere, paint (unsaved), reload: same case and slice, edits back, no prompt
  await page.keyboard.press('n');
  await expect(page.getByTestId('case-name')).toHaveText('P02_s3');
  await page.getByTestId('edit-tool-brush').click();
  await page.mouse.move(box.x + box.width / 2 - 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 4, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('case-mask-info')).toContainText('unsaved edits');
  await expect(page.getByTestId('case-item').nth(1).getByTestId('case-draft')).toBeVisible({ timeout: 10_000 });
  const slice = await page.getByTestId('slice-indicator-vp0').textContent();
  await page.reload();
  await expect(page.getByTestId('case-name')).toHaveText('P02_s3');
  await expect(page.getByTestId('resume-card')).toHaveCount(0);
  await expect(page.getByText('P02_s3: unsaved edits restored')).toBeVisible();
  await expect(page.getByTestId('case-mask-info')).toContainText('unsaved edits');
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText(slice!);

  // export into a folder chosen in the save dialog (default: next to the image)
  await page.keyboard.press('Control+e');
  await page.getByRole('button', { name: 'Export segmentation' }).click();
  const save = page.getByTestId('file-browser');
  await expect(save.getByTestId('browse-path')).toHaveValue(join(ds, 'P02_s3'));
  await save.getByTestId('browse-filename').fill('my_export.zip');
  await save.getByTestId('browse-confirm').click();
  await expect.poll(() => existsSync(join(ds, 'P02_s3', 'my_export.zip'))).toBe(true);

  // the folder is listed under recent case folders
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: 'Close case folder' }).click();
  await expect(page.getByTestId('recent-folder')).toContainText('adrenal_cases');
  await page.getByTestId('recent-folder').first().click();
  await expect(page.getByTestId('case-name')).toHaveText('P02_s3');
});
