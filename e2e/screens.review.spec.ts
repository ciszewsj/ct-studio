import { type Page, test } from '@playwright/test';
import { writeNifti } from '../src/core/imaging/nifti/write';
import { PHANTOM_GEOMETRY, phantomNifti } from './phantom';

/** UI review screenshots (CT_STUDIO_SCREENS=1). Not part of the regular suite. */
test.skip(!process.env.CT_STUDIO_SCREENS, 'set CT_STUDIO_SCREENS=1');
test.use({ viewport: { width: 1536, height: 864 } });

const [NX, NY, NZ] = PHANTOM_GEOMETRY.dims;
function mask(): Buffer {
  const m = new Uint8Array(NX * NY * NZ);
  for (let k = 7; k <= 13; k++) for (let j = 45; j <= 51; j++) for (let i = 63; i <= 69; i++) if ((i - 66) ** 2 + (j - 48) ** 2 + (k - 10) ** 2 <= 9) m[i + NX * (j + NY * k)] = 1;
  for (let k = 9; k <= 11; k++) for (let j = 44; j <= 48; j++) for (let i = 28; i <= 32; i++) m[i + NX * (j + NY * k)] = 2;
  return Buffer.from(writeNifti({ data: m, geometry: PHANTOM_GEOMETRY, gzip: true }));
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
      const w = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
      await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      await w.close();
    }
  }, Object.entries(files).map(([p, b]) => [p, b.toString('base64')] as const));
}

const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/screens/review-${name}.png` });

test('ui review screenshots', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('dataset') });
  });
  await page.goto('/');
  await page.waitForTimeout(500);
  await shot(page, '01-empty');
  const img = phantomNifti();
  const m = mask();
  await writeDataset(page, { 'P01_s2/image.nii.gz': img, 'P01_s2/mask.nii.gz': m, 'P02_s3/image.nii.gz': img, 'P02_s3/mask.nii.gz': m, 'P03_s2/image.nii.gz': img });
  await page.getByTestId('open-menu').click();
  await shot(page, '02-open-menu');
  await page.getByTestId('open-cases').click();
  await page.getByTestId('case-name').waitFor();
  await page.waitForTimeout(800);
  await shot(page, '03-case');
  await page.keyboard.press('b');
  await page.waitForTimeout(300);
  await shot(page, '04-case-brush');
  for (const name of ['Segmentation', 'Display', 'History', 'Info', 'Measure']) {
    const tab = page.getByRole('tab', { name });
    if (await tab.count()) {
      await tab.first().click();
      await page.waitForTimeout(200);
      await shot(page, `05-tab-${name}`);
    }
  }
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(400);
  await shot(page, '06-export');
  await page.keyboard.press('Escape');
  await page.getByTestId('open-menu').click();
  await page.waitForTimeout(200);
  const settings = page.getByRole('menuitem', { name: /settings/i });
  if (await settings.count()) {
    await settings.click();
    await page.waitForTimeout(300);
    await shot(page, '07-settings');
    await page.keyboard.press('Escape');
  }
});
