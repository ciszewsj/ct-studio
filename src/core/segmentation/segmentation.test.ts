import { describe, expect, it } from 'vitest';
import { GEOMETRIES, indexCode, makeVolumeData } from '../../tests/synthetic';
import { type ImageGeometry, ijkToWorld } from '../geometry/geometry';
import { readNifti } from '../imaging/nifti/read';
import { writeNifti } from '../imaging/nifti/write';
import { readNrrd } from '../imaging/nrrd/read';
import { parseSlicerSegments } from '../imaging/nrrd/write';
import { type BrushOp, type BrushTarget, emptyBox, stamp, strokeSegment } from './brush';
import { SlabChangeTracker, applyDiff } from './changes';
import { exportSegmentation } from './exportSeg';
import { HistoryManager } from './history';
import { toReferenceLabelMap } from './importSeg';
import { makeSegment } from './model';

function target(g: ImageGeometry, labels = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2])): BrushTarget {
  return { labels, dims: g.dims, spacing: g.spacing, tracker: new SlabChangeTracker(labels, g.dims), dirty: emptyBox() };
}

function op(partial: Partial<BrushOp> = {}): BrushOp {
  return {
    mode: 'paint',
    label: 1,
    radiusMm: 5,
    shape: '3d',
    normalAxis: 2,
    overwrite: true,
    eraseAll: false,
    locked: new Uint8Array(256),
    editable: { kind: 'everywhere' },
    ...partial,
  };
}

const count = (a: Uint8Array, v: number) => a.reduce((s, x) => s + (x === v ? 1 : 0), 0);

describe('brush', () => {
  const big: ImageGeometry = { dims: [80, 80, 40], spacing: [0.5, 0.5, 2], origin: [0, 0, 0], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };

  it('3D sphere on an anisotropic grid has the physical volume of a sphere', () => {
    const t = target(big);
    const r = 8;
    stamp(t, op({ radiusMm: r }), [40, 40, 20]);
    const vol = count(t.labels, 1) * 0.5 * 0.5 * 2;
    const exact = (4 / 3) * Math.PI * r ** 3;
    expect(Math.abs(vol - exact) / exact).toBeLessThan(0.05);
    // extent along k is ±4 slices (8 mm / 2 mm), along i ±16 voxels (8 mm / 0.5 mm)
    const t2 = target(big);
    stamp(t2, op({ radiusMm: r }), [40, 40, 20]);
    expect(t2.dirty.min).toEqual([24, 24, 16]);
    expect(t2.dirty.max).toEqual([56, 56, 24]);
  });

  it('2D disc stays in one slice and has area πr²', () => {
    const t = target(big);
    stamp(t, op({ radiusMm: 6, shape: '2d', normalAxis: 2 }), [40, 40, 20]);
    expect(t.dirty.min[2]).toBe(20);
    expect(t.dirty.max[2]).toBe(20);
    const area = count(t.labels, 1) * 0.25;
    expect(Math.abs(area - Math.PI * 36) / (Math.PI * 36)).toBeLessThan(0.03);
  });

  it('2D disc in a sagittal plane (normal = i) uses j/k spacing', () => {
    const t = target(big);
    stamp(t, op({ radiusMm: 6, shape: '2d', normalAxis: 0 }), [40, 40, 20]);
    expect(t.dirty.min[0]).toBe(40);
    expect(t.dirty.max[0]).toBe(40);
    expect(t.dirty.max[2] - t.dirty.min[2]).toBe(6); // ±3 slices of 2 mm
  });

  it('tiny brush always paints the voxel under the cursor', () => {
    const t = target(big);
    stamp(t, op({ radiusMm: 0.01 }), [10.2, 11.7, 3.4]);
    expect(count(t.labels, 1)).toBe(1);
    expect(t.labels[10 + 80 * (12 + 80 * 3)]).toBe(1);
  });

  it('respects locks, overwrite switch, editable area and intensity range', () => {
    const g = GEOMETRIES.axialLps;
    const n = g.dims[0] * g.dims[1] * g.dims[2];
    const labels = new Uint8Array(n).fill(2);
    const locked = new Uint8Array(256);
    locked[2] = 1;
    let t = target(g, labels);
    expect(stamp(t, op({ locked }), [10, 10, 8])).toBe(0); // label 2 locked
    t = target(g, labels);
    expect(stamp(t, op({ overwrite: false }), [10, 10, 8])).toBe(0); // no overwrite
    const mask = new Uint8Array(n);
    mask[10 + 20 * (10 + 24 * 8)] = 7;
    t = target(g, labels);
    expect(stamp(t, op({ editable: { kind: 'inside', mask, maskLabel: 7 } }), [10, 10, 8])).toBe(1);
    const hu = makeVolumeData(g, (i) => (i < 10 ? 0 : 500));
    const t3 = target(g);
    stamp(t3, op({ radiusMm: 50, intensity: { data: hu, min: -10, max: 10 } }), [10, 10, 8]);
    for (let i = 0; i < n; i++) if (t3.labels[i] === 1) expect(hu[i]).toBe(0);
    expect(count(t3.labels, 1)).toBeGreaterThan(0);
  });

  it('inside-segment painting replaces that segment in the same label map', () => {
    const g = GEOMETRIES.axialLps;
    const labels = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
    labels[100] = 1; // gland
    labels[101] = 0;
    const t = target(g, labels);
    stamp(t, op({ label: 3, radiusMm: 30, overwrite: false, editable: { kind: 'inside', mask: labels, maskLabel: 1 } }), [0, 5, 0]);
    expect(labels[100]).toBe(3);
    expect(labels[101]).toBe(0);
  });

  it('eraser removes only the active label unless eraseAll', () => {
    const g = GEOMETRIES.axialLps;
    const labels = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
    labels.fill(1, 0, 100);
    labels.fill(2, 100, 200);
    let t = target(g, labels);
    stamp(t, op({ mode: 'erase', label: 1, radiusMm: 100 }), [5, 5, 0]);
    expect(count(labels, 1)).toBe(0);
    expect(count(labels, 2)).toBe(100);
    t = target(g, labels);
    stamp(t, op({ mode: 'erase', label: 1, radiusMm: 100, eraseAll: true }), [5, 5, 0]);
    expect(count(labels, 2)).toBe(0);
  });

  it('stroke interpolation leaves no gaps', () => {
    const t = target(big);
    strokeSegment(t, op({ radiusMm: 1, shape: '2d' }), [5, 40, 20], [75, 40, 20]);
    for (let i = 5; i <= 75; i++) expect(t.labels[i + 80 * (40 + 80 * 20)]).toBe(1);
  });
});

describe('history diffs', () => {
  it('undo/redo restore exact label maps; one stroke = one entry', () => {
    const g = GEOMETRIES.axialLps;
    const labels = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
    const h = new HistoryManager();
    const snapshots: Uint8Array[] = [labels.slice()];
    for (let s = 0; s < 3; s++) {
      const t = target(g, labels);
      strokeSegment(t, op({ label: s + 1, radiusMm: 2 + s }), [2 + s, 3, 2 * s], [15, 20 - s, 2 * s + 3]);
      const diff = t.tracker.commit();
      expect(diff).not.toBeNull();
      h.push({ label: `stroke ${s}`, segmentationId: 'a', diff });
      snapshots.push(labels.slice());
    }
    for (let s = 3; s > 0; s--) {
      applyDiff(labels, h.undo()!.diff!, 'undo');
      expect(labels).toEqual(snapshots[s - 1]);
    }
    expect(h.undo()).toBeNull();
    applyDiff(labels, h.redo()!.diff!, 'redo');
    expect(labels).toEqual(snapshots[1]);
    const plan = h.planJump(3);
    for (const e of plan.redo) applyDiff(labels, e.diff!, 'redo');
    expect(labels).toEqual(snapshots[3]);
  });

  it('diff memory is proportional to changed voxels', () => {
    const g: ImageGeometry = { dims: [256, 256, 64], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
    const t = target(g);
    stamp(t, op({ radiusMm: 3 }), [100, 100, 30]);
    const d = t.tracker.commit()!;
    expect(d.indices.length).toBe(count(t.labels, 1));
    expect(d.indices.byteLength + d.before.byteLength + d.after.byteLength).toBe(d.indices.length * 6);
  });

  it('evicts oldest entries above the budget; removing a segmentation keeps others', () => {
    const h = new HistoryManager(100);
    const diff = { indices: new Uint32Array(5), before: new Uint8Array(5), after: new Uint8Array(5) }; // 30 B
    h.push({ label: '1', segmentationId: 'a', diff });
    h.push({ label: '2', segmentationId: 'b', diff });
    h.push({ label: '3', segmentationId: 'a', diff });
    h.push({ label: '4', segmentationId: 'b', diff });
    expect(h.length).toBe(3);
    h.removeSegmentation('a');
    expect(h.summaries().map((s) => s.label)).toEqual(['2', '4']);
    expect(h.position).toBe(2);
  });
});

describe('segmentation import', () => {
  it('identical geometry → direct copy', () => {
    const g = GEOMETRIES.oblique;
    const data = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
    data[17] = 4;
    const r = toReferenceLabelMap(data, 1, 0, g, g);
    expect(r.resampled).toBe(false);
    expect(r.values).toEqual([4]);
  });

  it('a flipped/permuted grid with the same voxel centres is resampled exactly', () => {
    const g = GEOMETRIES.axialLps;
    const [nx, ny, nz] = g.dims;
    const ref = makeVolumeData(g, (i, j, k) => (i * 3 + j * 5 + k * 7) % 200);
    // same voxels stored with i and j reversed (RAS-style) and axes kept: origin moves to the far corner
    const flipped: ImageGeometry = {
      dims: g.dims,
      spacing: g.spacing,
      origin: ijkToWorld(g, [nx - 1, ny - 1, 0]),
      direction: [-1, 0, 0, 0, -1, 0, 0, 0, 1],
    };
    const fdata = new Uint8Array(nx * ny * nz);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) fdata[nx - 1 - i + nx * (ny - 1 - j + ny * k)] = ref[i + nx * (j + ny * k)];
    const r = toReferenceLabelMap(fdata, 1, 0, flipped, g);
    expect(r.resampled).toBe(true);
    expect(Array.from(r.labels)).toEqual(Array.from(ref));
  });

  it('rejects labels above 255 and non-overlapping masks', () => {
    const g = GEOMETRIES.axialLps;
    expect(() => toReferenceLabelMap(new Int16Array([300, 0]), 1, 0, { ...g, dims: [2, 1, 1] }, g)).toThrow(/0–255/);
    const far = { ...g, origin: [5000, 5000, 5000] as [number, number, number] };
    const d = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]).fill(1);
    expect(() => toReferenceLabelMap(d, 1, 0, far, g)).toThrow(/does not overlap/);
  });
});

describe('segmentation export', () => {
  const g = GEOMETRIES.oblique;
  const n = g.dims[0] * g.dims[1] * g.dims[2];
  const labels = new Uint8Array(n);
  labels[3] = 1;
  labels[4] = 2;
  labels[5] = 3;
  const segments = [makeSegment(1, { name: 'Left adrenal gland' }), makeSegment(2, { name: 'Right adrenal gland' }), makeSegment(3, { name: 'Left adrenal lesion' })];
  const imgBytes = writeNifti({ data: makeVolumeData(g, indexCode), geometry: g, gzip: true });
  const img = readNifti(imgBytes.slice().buffer as ArrayBuffer);
  const base = {
    baseName: 'case01_seg',
    labels,
    segments,
    geometry: img.geometry,
    referenceSource: { kind: 'nifti' as const, fileName: 'case01.nii.gz', header: img.header, datatype: 4, description: '' },
    referenceName: 'case01',
    sidecar: true,
  };

  it('multi-label NIfTI keeps class ids, drops unselected classes, keeps geometry', () => {
    const files = exportSegmentation({ ...base, segmentIds: [1, 3], format: 'nii.gz', mode: 'multilabel' });
    expect(files.map((f) => f.name)).toEqual(['case01_seg.nii.gz', 'case01_seg.json']);
    const r = readNifti(files[0].bytes.slice().buffer as ArrayBuffer);
    expect([r.data[3], r.data[4], r.data[5]]).toEqual([1, 0, 3]);
    expect(r.header.srow_x).toEqual(img.header.srow_x);
    expect((r.ctStudioMeta as { segments: { name: string }[] }).segments.map((s) => s.name)).toEqual(['Left adrenal gland', 'Left adrenal lesion']);
    const side = JSON.parse(new TextDecoder().decode(files[1].bytes));
    expect(side.segments.map((s: { id: number }) => s.id)).toEqual([1, 3]);
  });

  it('binary masks: one 0/1 file per segment', () => {
    const files = exportSegmentation({ ...base, segmentIds: [1, 2], format: 'nii', mode: 'binary', sidecar: false });
    expect(files.map((f) => f.name)).toEqual(['case01_seg_01_left_adrenal_gland.nii', 'case01_seg_02_right_adrenal_gland.nii']);
    const r = readNifti(files[1].bytes.slice().buffer as ArrayBuffer);
    expect([r.data[3], r.data[4], r.data[5]]).toEqual([0, 1, 0]);
  });

  it('Slicer .seg.nrrd carries names, colours and label values', () => {
    const files = exportSegmentation({ ...base, segmentIds: [1, 2, 3], format: 'seg.nrrd', mode: 'multilabel', sidecar: false });
    const r = readNrrd(files[0].bytes.slice().buffer as ArrayBuffer);
    expect(parseSlicerSegments(r.header.keyValues).map((s) => [s.labelValue, s.name])).toEqual([
      [1, 'Left adrenal gland'],
      [2, 'Right adrenal gland'],
      [3, 'Left adrenal lesion'],
    ]);
    expect(r.geometry.origin[0]).toBeCloseTo(img.geometry.origin[0], 9);
  });
});
