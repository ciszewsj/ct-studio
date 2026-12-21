/**
 * Local check on a real case dataset (never committed, never copied into the repo):
 *
 *   CT_STUDIO_DATASET=C:/path/to/dataset npx vitest run src/tests/dataset.local.test.ts
 *
 * For every case: the folder is recognised, the image and mask decode with the code the app uses,
 * the mask lies on the image grid, and re-saving the mask (what "Save mask" does) reproduces the
 * original voxels and the image geometry. The re-saved files are then checked independently with
 * SimpleITK + NiBabel (scripts/sitk/compare_masks.py) and deleted.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyFile } from '@/core/imaging/formats';
import { decodeImageVolume } from '@/core/imaging/loadImage';
import { exportSegmentation } from '@/core/segmentation/exportSeg';
import { computeLabelStats } from '@/core/segmentation/labelStats';
import { decodeSegmentationFile } from '@/core/segmentation/loadSeg';
import { makeSegment } from '@/core/segmentation/model';
import { groupCaseFiles } from '@/features/cases/scan';

const ROOT = process.env.CT_STUDIO_DATASET;

function listFiles(dir: string, depth = 3): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (depth > 0) out.push(...listFiles(p, depth - 1));
    } else out.push(p);
  }
  return out;
}

function arrayBufferOf(path: string): ArrayBuffer {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

function findPython(): string | null {
  for (const cmd of [process.env.CT_STUDIO_PYTHON, 'python', 'python3', 'py'].filter(Boolean) as string[]) {
    const r = spawnSync(cmd, ['-I', '-c', 'import SimpleITK, nibabel, numpy'], { encoding: 'utf-8' });
    if (r.status === 0) return cmd;
  }
  return null;
}

describe.skipIf(!ROOT)('real case dataset (local only)', () => {
  it('every case loads, lies on the image grid and re-saves identically', { timeout: 60 * 60 * 1000 }, () => {
    const root = resolve(ROOT!);
    const paths = listFiles(root).map((p) => relative(root, p).replace(/\\/g, '/'));
    const cases = groupCaseFiles(paths);
    expect(cases.length).toBeGreaterThan(0);
    const out = mkdtempSync(join(tmpdir(), 'ct-studio-dataset-check-'));
    const manifest: { case: string; image: string; original: string; exported: string; counts: Record<string, number> }[] = [];
    const rows: string[] = [];
    try {
      for (const c of cases) {
        if (!c.mask) continue;
        const t0 = performance.now();
        const imgPath = join(root, c.image);
        const img = decodeImageVolume(c.image, arrayBufferOf(imgPath), classifyFile(c.image, readFileSync(imgPath).subarray(0, 512)) as 'nifti');
        const t1 = performance.now();
        const maskPath = join(root, c.mask);
        const seg = decodeSegmentationFile(c.mask, arrayBufferOf(maskPath), 'nifti', img.geometry);
        const t2 = performance.now();
        expect(seg.layers.length, c.name).toBe(1);
        const labels = seg.layers[0].labels;
        expect(labels.length, c.name).toBe(img.data.length);
        expect(seg.warnings, `${c.name}: mask not on the image grid?`).toEqual([]);
        const stats = computeLabelStats(labels, img.geometry.dims, img.geometry.spacing);
        // like the app: classes 1 and 2 of the template are always present, even for an empty mask
        const segments = [...new Set([1, 2, ...seg.layers[0].values])].sort((x, y) => x - y).map((v) => makeSegment(v));
        const files = exportSegmentation({
          baseName: 'mask_corrected',
          labels,
          segments,
          segmentIds: segments.map((s) => s.id),
          geometry: img.geometry,
          referenceSource: img.source,
          referenceName: c.name,
          format: 'nii.gz',
          mode: 'multilabel',
          sidecar: false,
        });
        // the app's own reader must get the same voxels back
        const back = decodeSegmentationFile('mask_corrected.nii.gz', files[0].bytes.slice().buffer as ArrayBuffer, 'nifti', img.geometry);
        expect(back.layers[0].labels.every((v, i) => v === labels[i]), `${c.name}: re-read differs`).toBe(true);
        const exported = join(out, `${c.name}.nii.gz`);
        writeFileSync(exported, files[0].bytes);
        manifest.push({ case: c.name, image: imgPath, original: maskPath, exported, counts: Object.fromEntries(stats.map((s) => [String(s.label), s.count])) });
        rows.push(
          `${c.name}\t${img.geometry.dims.join('x')}\t${stats.map((s) => `${s.label}:${(s.volumeMm3 / 1000).toFixed(2)}cm3`).join(' ') || 'EMPTY'}\timage ${(t1 - t0).toFixed(0)} ms, mask ${(t2 - t1).toFixed(0)} ms`,
        );
      }
      console.log(rows.join('\n'));
      const py = findPython();
      if (!py) {
        console.warn('SimpleITK/NiBabel not available: independent check skipped.');
        return;
      }
      const mf = join(out, 'manifest.json');
      writeFileSync(mf, JSON.stringify(manifest));
      const r = spawnSync(py, ['-I', resolve('scripts/sitk/compare_masks.py'), mf], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
      expect(r.status, r.stderr).toBe(0);
      const res = JSON.parse(r.stdout) as { cases: { case: string; ok: boolean; failures: string[] }[] };
      const bad = res.cases.filter((x) => !x.ok);
      console.log(`SimpleITK/NiBabel: ${res.cases.length - bad.length}/${res.cases.length} cases identical to the original mask and on the image geometry.`);
      expect(bad).toEqual([]);
      expect(res.cases.length).toBe(manifest.length);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
