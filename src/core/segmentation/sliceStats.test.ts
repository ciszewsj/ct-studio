import { describe, expect, it } from 'vitest';
import { nearestLabelledSlice, sectionOnSlice } from './sliceStats';

const dims = [20, 16, 10];
const idx = (i: number, j: number, k: number) => i + dims[0] * (j + dims[1] * k);

function volume() {
  const m = new Uint8Array(dims[0] * dims[1] * dims[2]);
  // label 1: square i 2..4, j 3..5 on slices k 4..5; label 2: square i 13..17, j 8..12 on slice k 4
  for (let k = 4; k <= 5; k++) for (let j = 3; j <= 5; j++) for (let i = 2; i <= 4; i++) m[idx(i, j, k)] = 1;
  for (let j = 8; j <= 12; j++) for (let i = 13; i <= 17; i++) m[idx(i, j, 4)] = 2;
  return m;
}

describe('mask section on one slice', () => {
  it('axial slice: label nearest to the crosshair, centre and bounding box on that slice', () => {
    const m = volume();
    const s = sectionOnSlice(m, dims, [1, 1, 2], 2, 4, [3, 4, 4])!;
    expect(s).toMatchObject({ label: 1, centroid: [3, 4, 4], inside: [3, 4, 4], min: [2, 3, 4], max: [4, 5, 4], count: 9 });
    const s2 = sectionOnSlice(m, dims, [1, 1, 2], 2, 4, [16, 9, 4])!;
    expect(s2).toMatchObject({ label: 2, centroid: [15, 10, 4], count: 25 });
    // without a reference point: the largest section
    expect(sectionOnSlice(m, dims, [1, 1, 2], 2, 4)!.label).toBe(2);
    expect(sectionOnSlice(m, dims, [1, 1, 2], 2, 4, undefined, 1)!.label).toBe(1);
  });
  it('sagittal / coronal slices keep the slice index on the normal axis', () => {
    const m = volume();
    expect(sectionOnSlice(m, dims, [1, 1, 2], 0, 3, [3, 4, 4])).toMatchObject({ label: 1, centroid: [3, 4, 4.5], min: [3, 3, 4], max: [3, 5, 5] });
    expect(sectionOnSlice(m, dims, [1, 1, 2], 1, 10)).toMatchObject({ label: 2, centroid: [15, 10, 4] });
    expect(sectionOnSlice(m, dims, [1, 1, 2], 2, 0)).toBeNull();
  });
  it('a crescent: the crosshair goes to a voxel of the mask, not to the empty centre', () => {
    const m = new Uint8Array(dims[0] * dims[1] * dims[2]);
    for (let j = 2; j <= 12; j++) for (let i = 2; i <= 12; i++) {
      const r = Math.hypot(i - 7, j - 7);
      if (r >= 4 && r <= 5 && i <= 8) m[idx(i, j, 1)] = 1;
    }
    const s = sectionOnSlice(m, dims, [1, 1, 1], 2, 1)!;
    expect(m[idx(s.inside[0], s.inside[1], 1)]).toBe(1);
  });
  it('nearest slice holding the mask', () => {
    const m = volume();
    expect(nearestLabelledSlice(m, dims, 2, 0)).toBe(4);
    expect(nearestLabelledSlice(m, dims, 2, 9)).toBe(5);
    expect(nearestLabelledSlice(m, dims, 2, 5, 2)).toBe(4);
    expect(nearestLabelledSlice(new Uint8Array(m.length), dims, 2, 3)).toBe(-1);
  });
});
