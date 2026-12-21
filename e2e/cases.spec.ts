import { expect, type Page, test } from '@playwright/test';
import { compareGeometry } from '../src/core/geometry/geometry';
import { readNifti } from '../src/core/imaging/nifti/read';
import { writeNifti } from '../src/core/imaging/nifti/write';
import { PHANTOM_GEOMETRY, phantomNifti } from './phantom';

/**
 * Case review mode on a synthetic dataset kept in the browser's origin-private file system;
 * `showDirectoryPicker` is replaced so that "Open case folder" returns that folder read-write.
 */

const pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors.length = 0;
  page.on('pageerror', (e) => pageErrors.push(`${e.message}\n${e.stack ?? ''}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(m.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('dataset'),
    });
  });
});

test.afterEach(() => {
  expect(pageErrors, pageErrors.join('\n---\n')).toEqual([]);
});

const [NX, NY, NZ] = PHANTOM_GEOMETRY.dims;
const idx = (i: number, j: number, k: number) => i + NX * (j + NY * k);

/** Label 1: ball (r = 3 voxels) at (66, 48, 10); label 2: 5×5×3 box centred at (30, 46, 10). */
function phantomMask(): { bytes: Buffer; counts: Record<number, number> } {
  const m = new Uint8Array(NX * NY * NZ);
  const counts: Record<number, number> = { 1: 0, 2: 0 };
  for (let k = 7; k <= 13; k++)
    for (let j = 45; j <= 51; j++)
      for (let i = 63; i <= 69; i++)
        if ((i - 66) ** 2 + (j - 48) ** 2 + (k - 10) ** 2 <= 9) {
          m[idx(i, j, k)] = 1;
          counts[1]++;
        }
  for (let k = 9; k <= 11; k++)
    for (let j = 44; j <= 48; j++)
      for (let i = 28; i <= 32; i++) {
        m[idx(i, j, k)] = 2;
        counts[2]++;
      }
  return { bytes: Buffer.from(writeNifti({ data: m, geometry: PHANTOM_GEOMETRY, gzip: true })), counts };
}

async function writeDataset(page: Page, files: Record<string, Buffer>) {
  await page.evaluate(async (entries) => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('dataset', { recursive: true }).catch(() => undefined);
    const ds = await root.getDirectoryHandle('dataset', { create: true });
    for (const [path, b64] of entries) {
      const parts = path.split('/');
      let dir = ds;
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
      const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const w = await fh.createWritable();
      await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      await w.close();
    }
  }, Object.entries(files).map(([p, b]) => [p, b.toString('base64')] as const));
}

async function readDatasetFile(page: Page, path: string): Promise<Buffer | null> {
  const b64 = await page.evaluate(async (p) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('dataset');
    const parts = p.split('/');
    try {
      for (const x of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(x);
      const f = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
      const bytes = new Uint8Array(await f.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    } catch {
      return null;
    }
  }, path);
  return b64 === null ? null : Buffer.from(b64, 'base64');
}

function countLabels(data: ArrayLike<number>): Record<number, number> {
  const c: Record<number, number> = {};
  for (let i = 0; i < data.length; i++) if (data[i]) c[data[i]] = (c[data[i]] ?? 0) + 1;
  return c;
}

test('case folder: review, edit, save corrected mask next to the original, navigate', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('top-bar')).toBeVisible();
  const mask = phantomMask();
  const image = phantomNifti();
  await writeDataset(page, {
    'C01/image.nii.gz': image,
    'C01/mask.nii.gz': mask.bytes,
    'C02/image.nii.gz': image,
    'C02/mask.nii.gz': mask.bytes,
    'C10/image.nii.gz': image,
  });

  await page.getByTestId('open-menu').click();
  await page.getByTestId('open-cases').click();

  // dataset listed in natural order, first case opened with the R/L adrenal label names
  await expect(page.getByTestId('case-item')).toHaveCount(3);
  await expect(page.getByTestId('case-item')).toHaveText([/C01/, /C02/, /C10/]);
  await expect(page.getByTestId('case-name')).toHaveText('C01');
  await expect(page.getByTestId('case-progress')).toHaveText('0/3 reviewed');
  await expect(page.getByTestId('case-mask-info')).toContainText('original mask (mask.nii.gz)');
  // case mode: only the case list (Studies / Volumes appear only when other images are open)
  await expect(page.getByTestId('volumes-section')).toHaveCount(0);
  await expect(page.getByTestId('studies-section')).toHaveCount(0);
  const volumes = page.getByTestId('case-volumes');
  await expect(volumes).toContainText('1. Left adrenal gland');
  await expect(volumes).toContainText('2. Right adrenal gland');
  // label 1 lies at i = 66, label 2 at i = 30; i runs towards the patient's left → names agree
  await expect(page.getByTestId('side-ok')).toContainText('Left/right agree with the label names (centroids 29 mm apart)');
  const voxelCm3 = (0.8 * 0.8 * 2.5) / 1000;
  await expect(volumes).toContainText(`${(mask.counts[1] * voxelCm3).toFixed(2)} cm³`);

  // the crosshair was moved to the mask (k = 10 → axial "Slice 11")
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText('Slice 11 / 48');
  await page.screenshot({ path: 'test-results/screens/10-case-opened.png' });

  // the comment field takes text without triggering shortcuts (n = next case)
  await page.getByTestId('case-comment').fill('needs a look: cranial limb');
  await page.getByTestId('case-comment').press('n');
  await expect(page.getByTestId('case-comment')).toHaveValue('needs a look: cranial limbn');
  await expect(page.getByTestId('case-name')).toHaveText('C01');
  await page.getByTestId('case-comment').press('Backspace');

  // paint with the brush (segment 1 is active) in the centre of the axial view
  await page.getByTestId('case-comment').blur();
  await page.keyboard.press('b');
  const box = (await page.getByTestId('viewport-overlay-vp0').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx - 8, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 8, cy, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('case-mask-info')).toContainText('unsaved edits');

  // next case → unsaved-changes dialog → save
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog')).toContainText('Unsaved changes in C01');
  await page.getByRole('button', { name: 'Save mask' }).click();
  await expect(page.getByTestId('case-name')).toHaveText('C02');
  await expect(page.getByTestId('volumes-section')).toHaveCount(0); // previous case closed (section shows from 2 volumes)

  // corrected mask: on the image grid, label 2 unchanged, label 1 grew; original untouched
  const saved = await readDatasetFile(page, 'C01/mask_corrected.nii.gz');
  expect(saved).not.toBeNull();
  const back = readNifti(saved!.buffer.slice(saved!.byteOffset, saved!.byteOffset + saved!.byteLength) as ArrayBuffer);
  expect(back.datatype).toBe(2);
  expect(compareGeometry(back.geometry, PHANTOM_GEOMETRY).equal).toBe(true);
  const c = countLabels(back.data);
  expect(c[2]).toBe(mask.counts[2]);
  expect(c[1]).toBeGreaterThan(mask.counts[1]);
  const orig = await readDatasetFile(page, 'C01/mask.nii.gz');
  expect(orig!.equals(mask.bytes)).toBe(true);

  // review saved next to the data
  const review = JSON.parse((await readDatasetFile(page, 'ct_studio_review.json'))!.toString('utf-8'));
  const r1 = review.cases.find((x: { case: string }) => x.case === 'C01');
  expect(r1).toMatchObject({ status: 'corrected', comment: 'needs a look: cranial limb', savedFile: 'C01/mask_corrected.nii.gz' });
  expect(r1.volumesCm3['2']).toBeCloseTo(mask.counts[2] * voxelCm3, 3);
  const csv = (await readDatasetFile(page, 'ct_studio_review.csv'))!.toString('utf-8');
  expect(csv).toContain('case,status,comment,saved_file,vol_cm3_1_left_adrenal_gland,vol_cm3_2_right_adrenal_gland,updated_at');
  expect(csv).toContain('C01,corrected,needs a look: cranial limb,C01/mask_corrected.nii.gz,');

  // "Mask OK → next" (Ctrl+Enter) on C02; C10 has no mask
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('case-name')).toHaveText('C10');
  await expect(page.getByTestId('case-mask-info')).toContainText('no mask');
  await expect(page.getByTestId('case-progress')).toHaveText('2/3 reviewed');
  await expect(page.getByTestId('case-item').nth(1)).toHaveAttribute('data-status', 'ok');
  await page.getByTestId('status-issue').click();
  await expect(page.getByTestId('case-item').nth(2)).toHaveAttribute('data-status', 'issue');

  // reopening C01 shows the corrected mask
  await page.getByTestId('case-item').first().click();
  await expect(page.getByTestId('case-name')).toHaveText('C01');
  await expect(page.getByTestId('case-mask-info')).toContainText('corrected mask');
  await page.screenshot({ path: 'test-results/screens/11-case-corrected.png' });

  // the review survives closing and reopening the folder
  await page.getByRole('button', { name: 'Close case folder' }).click();
  await expect(page.getByTestId('case-list')).toHaveCount(0);
  await page.getByTestId('open-menu').click();
  await page.getByTestId('open-cases').click();
  await expect(page.getByTestId('case-progress')).toHaveText('3/3 reviewed');
  await expect(page.getByTestId('case-item').first()).toHaveAttribute('data-status', 'corrected');
});

test('dropping many volumes asks before opening them all', async ({ page }) => {
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open image files' }).click();
  const image = phantomNifti();
  await (await chooser).setFiles(Array.from({ length: 8 }, (_, i) => ({ name: `v${i}.nii.gz`, mimeType: 'application/gzip', buffer: image })));
  await expect(page.getByRole('dialog')).toContainText('Open 8 volumes at once?');
  await page.getByRole('button', { name: 'Open the first 6' }).click();
  await expect(page.getByTestId('volume-item')).toHaveCount(6);
});

test('display kept between cases, centre / go to mask, unsaved edits and the folder survive a reload', async ({ page }) => {
  page.on('dialog', (d) => void d.accept()); // "leave site?" on reload with unsaved edits
  await page.goto('/');
  const mask = phantomMask();
  const image = phantomNifti();
  await writeDataset(page, {
    'C01/image.nii.gz': image,
    'C01/mask.nii.gz': mask.bytes,
    'C02/image.nii.gz': image,
    'C02/mask.nii.gz': mask.bytes,
  });
  await page.getByTestId('open-menu').click();
  await page.getByTestId('open-cases').click();
  await expect(page.getByTestId('case-name')).toHaveText('C01');

  // own window (Adrenal preset, Shift+4) is kept when the next CT opens
  await page.keyboard.press('Shift+Digit4');
  await expect(page.getByTestId('window-readout-vp0')).toHaveText('W 200 L 40');
  await page.keyboard.press('n');
  await expect(page.getByTestId('case-name')).toHaveText('C02');
  await expect(page.getByTestId('window-readout-vp0')).toHaveText('W 200 L 40');

  // scroll away, then "Go to mask" brings the crosshair back to the mask (k = 10)
  const box = (await page.getByTestId('viewport-overlay-vp0').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 500);
  await expect(page.getByTestId('slice-indicator-vp0')).not.toHaveText('Slice 11 / 48');
  await page.getByTestId('find-centre-vp2').click(); // from the sagittal view: all views follow
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText('Slice 11 / 48');
  // the view is centred on the mask centre: the voxel under the middle of the view is the crosshair
  // (label 1, nearest to the common centre of both labels)
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await expect(page.getByTestId('readout-vp0')).not.toContainText('Voxel (66, 48, 10)');
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2 + 1);
  await expect(page.getByTestId('readout-vp0')).toContainText('Voxel (66, 48, 10)');
  for (const vp of ['vp1', 'vp2']) {
    const b2 = (await page.getByTestId(`viewport-overlay-${vp}`).boundingBox())!;
    await page.mouse.move(b2.x + b2.width / 2 + 1, b2.y + b2.height / 2 + 1);
    await expect(page.getByTestId(`readout-${vp}`)).toContainText('Voxel (66, 48, 10)');
  }
  await page.getByTestId('center-button').click();
  await page.getByTestId('center-vp1').click();

  // "Find centre" works on the slice being looked at: the slice stays, the crosshair goes to the
  // centre of the mask on that slice
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3); // crosshair elsewhere, same slice
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const sliceText = (await page.getByTestId('slice-indicator-vp0').textContent())!;
  const k = Number(/Slice (\d+)/.exec(sliceText)![1]) - 1;
  expect(Math.abs(k - 10)).toBe(2);
  await page.getByTestId('find-centre-vp0').click();
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText(sliceText);
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2 + 1);
  await expect(page.getByTestId('readout-vp0')).toContainText(`Voxel (66, 48, ${k})`);
  // a slice without mask: moves to the nearest slice that has some
  for (let i = 0; i < 20; i++) await page.keyboard.press(k > 10 ? 'ArrowUp' : 'ArrowDown');
  await page.getByTestId('find-centre-vp0').click();
  await expect(page.getByText(/No mask on this slice: moved to slice/)).toBeVisible();
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText(/Slice (8|14) \/ 48/);

  // paint on C02; the edit is kept as a draft in the browser
  await page.keyboard.press('b');
  await page.mouse.move(box.x + box.width / 2 - 8, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('case-mask-info')).toContainText('unsaved edits');
  await expect(page.getByTestId('case-item').nth(1).getByTestId('case-draft')).toBeVisible({ timeout: 10_000 });

  // reload: the folder (access still granted) and case reopen by themselves, the draft comes back
  // without a question, the window and the slice are kept
  const sliceBefore = await page.getByTestId('slice-indicator-vp0').textContent();
  await page.reload();
  await expect(page.getByTestId('case-name')).toHaveText('C02');
  await expect(page.getByTestId('resume-card')).toHaveCount(0);
  await expect(page.getByText('C02: unsaved edits restored')).toBeVisible();
  await expect(page.getByTestId('slice-indicator-vp0')).toHaveText(sliceBefore!);
  await expect(page.getByTestId('case-mask-info')).toContainText('unsaved edits');
  await expect(page.getByTestId('window-readout-vp0')).toHaveText('W 200 L 40');

  // saving writes the restored edits and removes the draft
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('case-mask-info')).toContainText('corrected mask');
  await expect(page.getByTestId('case-item').nth(1).getByTestId('case-draft')).toHaveCount(0);
  const saved = await readDatasetFile(page, 'C02/mask_corrected.nii.gz');
  const back = readNifti(saved!.buffer.slice(saved!.byteOffset, saved!.byteOffset + saved!.byteLength) as ArrayBuffer);
  const c = countLabels(back.data);
  expect(c[1]).toBeGreaterThan(mask.counts[1]);
  expect(c[2]).toBe(mask.counts[2]);
});

test('writes ITK-SNAP files (label description + workspace per case) into the case folder', async ({ page }) => {
  await page.goto('/');
  const mask = phantomMask();
  const image = phantomNifti();
  await writeDataset(page, { 'C01/image.nii.gz': image, 'C01/mask.nii.gz': mask.bytes, 'C02/image.nii.gz': image, 'C02/mask.nii.gz': mask.bytes });
  await page.getByTestId('open-menu').click();
  await page.getByTestId('open-cases').click();
  await expect(page.getByTestId('case-name')).toHaveText('C01');
  await page.getByTestId('write-itksnap').click();
  await expect(page.getByText('ITK-SNAP files written: 2 workspaces')).toBeVisible();

  const labels = (await readDatasetFile(page, 'itksnap_labels.txt'))!.toString('utf-8');
  expect(labels).toContain('# ITK-SnAP Label Description File');
  expect(labels).toMatch(/^\s+1\s+34\s+197\s+94\s+0\.5\s+1\s+1\s+"Left adrenal gland"$/m);
  expect(labels).toMatch(/^\s+2\s+59\s+130\s+246\s+0\.5\s+1\s+1\s+"Right adrenal gland"$/m);
  const ws = (await readDatasetFile(page, 'C01/C01.itksnap'))!.toString('utf-8');
  expect(ws).toContain('<entry key="SaveLocation" value="/ct-studio-workspace/dataset/C01" />');
  expect(ws).toContain('<entry key="AbsolutePath" value="/ct-studio-workspace/dataset/C01/image.nii.gz" />');
  expect(ws).toContain('<entry key="AbsolutePath" value="/ct-studio-workspace/dataset/C01/mask.nii.gz" />');
  expect(ws).toContain('<entry key="Dimensions" value="96 96 48" />');
  expect(ws).toContain('<entry key="Label" value="Right adrenal gland" />');

  // reopening the folder: the label file is recognised
  await page.getByRole('button', { name: 'Close case folder' }).click();
  await page.getByTestId('open-menu').click();
  await page.getByTestId('open-cases').click();
  await expect(page.getByText('Label names from itksnap_labels.txt in the folder.')).toBeVisible();
});
