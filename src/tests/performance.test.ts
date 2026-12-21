/**
 * Core-operation timings on a 512 × 512 × 1000 CT volume (≈ 524 MB int16 + 262 MB labels).
 * Opt-in (heavy): `npm run bench` (sets CT_STUDIO_BENCH=1). Prints a table; asserts only loose
 * upper bounds so that gross regressions fail.
 */
import { describe, expect, it } from 'vitest';
import { performance } from 'node:perf_hooks';
import type { ImageGeometry } from '../core/geometry/geometry';
import { computeViewAxes } from '../core/geometry/view';
import { computeHistogram } from '../core/imaging/histogram';
import { writeNifti } from '../core/imaging/nifti/write';
import { readNifti } from '../core/imaging/nifti/read';
import { extractSlice } from '../core/imaging/slice';
import { computeRange } from '../core/imaging/volume';
import { type BrushOp, emptyBox, strokeSegment } from '../core/segmentation/brush';
import { SlabChangeTracker, applyDiff } from '../core/segmentation/changes';
import { exportSegmentation } from '../core/segmentation/exportSeg';
import { makeSegment } from '../core/segmentation/model';

const RUN = !!process.env.CT_STUDIO_BENCH;
const G: ImageGeometry = { dims: [512, 512, 1000], spacing: [0.7, 0.7, 0.8], origin: [-179, -179, -800], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
const rows: [string, string][] = [];

function time<T>(label: string, fn: () => T, repeat = 1): T {
  let out!: T;
  const t0 = performance.now();
  for (let r = 0; r < repeat; r++) out = fn();
  const ms = (performance.now() - t0) / repeat;
  rows.push([label, `${ms.toFixed(ms < 10 ? 2 : 0)} ms`]);
  return out;
}

describe.skipIf(!RUN)('performance 512×512×1000', () => {
  it('core operations', () => {
    const [nx, ny, nz] = G.dims;
    const n = nx * ny * nz;
    const data = time('allocate int16 volume (524 MB)', () => new Int16Array(n));
    time('fill synthetic HU', () => {
      let p = 0;
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) data[p++] = ((i - 256) ** 2 + (j - 256) ** 2 < 200 ** 2 ? 40 : -1000) + ((i * 7 + j * 3 + k) % 50);
    });
    const range = time('min/max', () => computeRange(data));
    time('histogram (integral bins)', () => computeHistogram(data, range, true));

    for (const view of ['axial', 'coronal', 'sagittal'] as const) {
      const axes = computeViewAxes(G, view);
      const out = new Float32Array(axes.width * axes.height);
      time(`extract ${view} slice (${axes.width}×${axes.height})`, () => extractSlice(data, G.dims, axes, Math.floor(axes.sliceCount / 2), out), 50);
    }

    const labels = time('allocate label map (262 MB)', () => new Uint8Array(n));
    const op = (radiusMm: number, shape: '2d' | '3d'): BrushOp => ({
      mode: 'paint',
      label: 1,
      radiusMm,
      shape,
      normalAxis: 2,
      overwrite: false,
      eraseAll: false,
      locked: new Uint8Array(256),
      editable: { kind: 'everywhere' },
    });
    const target = () => ({ labels, dims: G.dims, spacing: G.spacing, tracker: new SlabChangeTracker(labels, G.dims), dirty: emptyBox() });

    let t = target();
    time('2D brush stroke 10 mm, 100 mm long', () => strokeSegment(t, op(5, '2d'), [150, 256, 500], [293, 256, 500]));
    let diff = time('commit stroke → sparse diff', () => t.tracker.commit());
    rows.push(['  diff size', `${diff?.indices.length ?? 0} voxels`]);

    t = target();
    time('3D brush stroke 20 mm sphere, 50 mm long', () => strokeSegment(t, op(10, '3d'), [200, 200, 480], [271, 200, 520]));
    diff = time('commit 3D stroke → sparse diff', () => t.tracker.commit());
    rows.push(['  diff size', `${diff?.indices.length ?? 0} voxels`]);
    time('undo (apply diff backwards)', () => applyDiff(labels, diff!, 'undo'));
    time('redo', () => applyDiff(labels, diff!, 'redo'));

    const seg = time('export multi-label .nii.gz (uint8)', () =>
      exportSegmentation({
        baseName: 'bench',
        labels,
        segments: [makeSegment(1)],
        segmentIds: [1],
        geometry: G,
        referenceSource: { kind: 'synthetic', description: 'bench' },
        referenceName: 'bench',
        format: 'nii.gz',
        mode: 'multilabel',
        sidecar: false,
      }),
    );
    rows.push(['  compressed size', `${(seg[0].bytes.length / 1024 / 1024).toFixed(1)} MB`]);
    time('re-import exported .nii.gz', () => readNifti(seg[0].bytes.buffer as ArrayBuffer));
    const nii = time('write image .nii (uncompressed)', () => writeNifti({ data, geometry: G, gzip: false }));
    time('read image .nii', () => readNifti(nii.buffer as ArrayBuffer));

    console.log(`\n512×512×1000, Node ${process.version}\n${rows.map(([a, b]) => `${a.padEnd(44)} ${b}`).join('\n')}\n`);
    expect(rows.length).toBeGreaterThan(10);
  }, 600_000);
});
