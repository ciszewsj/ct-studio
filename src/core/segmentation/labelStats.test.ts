import { describe, expect, it } from 'vitest';
import { computeLabelStats, unionOfStats } from './labelStats';
import { checkSides, sideFromName } from './sides';

describe('label statistics', () => {
  it('counts, volumes, centroids and boxes per label', () => {
    const dims: [number, number, number] = [10, 8, 6];
    const labels = new Uint8Array(10 * 8 * 6);
    const set = (i: number, j: number, k: number, v: number) => (labels[i + 10 * (j + 8 * k)] = v);
    // label 1: 2×2×2 cube at (1..2, 3..4, 0..1)
    for (let k = 0; k < 2; k++) for (let j = 3; j < 5; j++) for (let i = 1; i < 3; i++) set(i, j, k, 1);
    // label 7: two voxels
    set(9, 7, 5, 7);
    set(5, 0, 2, 7);
    const s = computeLabelStats(labels, dims, [0.5, 0.5, 2]);
    expect(s.map((x) => x.label)).toEqual([1, 7]);
    expect(s[0]).toMatchObject({ count: 8, volumeMm3: 8 * 0.5, centroid: [1.5, 3.5, 0.5], min: [1, 3, 0], max: [2, 4, 1] });
    expect(s[1]).toMatchObject({ count: 2, centroid: [7, 3.5, 3.5], min: [5, 0, 2], max: [9, 7, 5] });
    expect(s[0].inside).toEqual([1, 3, 0]); // ties: first voxel in memory order
    expect([[9, 7, 5], [5, 0, 2]]).toContainEqual(s[1].inside); // centroid lies between the two voxels
    const u = unionOfStats(s)!;
    expect(u.count).toBe(10);
    expect(u.min).toEqual([1, 0, 0]);
    expect(u.max).toEqual([9, 7, 5]);
    expect(u.centroid[0]).toBeCloseTo((1.5 * 8 + 7 * 2) / 10);
  });

  it('empty label map → no stats', () => {
    expect(computeLabelStats(new Uint8Array(24), [2, 3, 4], [1, 1, 1])).toEqual([]);
    expect(unionOfStats([])).toBeNull();
  });
});

describe('left/right check', () => {
  // LAS-like grid: i runs towards the patient's left; second grid mirrored (i towards the right)
  const base = { dims: [100, 10, 10] as [number, number, number], spacing: [1, 1, 1] as [number, number, number], origin: [0, 0, 0] as [number, number, number] };
  const towardsLeft = { ...base, direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  const towardsRight = { ...base, direction: [-1, 0, 0, 0, 1, 0, 0, 0, 1] };
  const stat = (label: number, i: number) => ({ label, count: 1, volumeMm3: 1, centroid: [i, 5, 5] as [number, number, number], min: [i, 5, 5] as [number, number, number], max: [i, 5, 5] as [number, number, number], inside: [i, 5, 5] as [number, number, number] });
  const names = new Map([
    [1, 'Left adrenal gland'],
    [2, 'Right adrenal gland'],
  ]);
  it('names agree with positions', () => {
    expect(checkSides(towardsLeft, [stat(1, 80), stat(2, 20)], names)).toMatchObject({ leftmost: 1, rightmost: 2, distanceMm: 60, swapped: false });
  });
  it('swapped names are detected, also on a mirrored grid', () => {
    expect(checkSides(towardsLeft, [stat(1, 20), stat(2, 80)], names)?.swapped).toBe(true);
    expect(checkSides(towardsRight, [stat(1, 20), stat(2, 80)], names)?.swapped).toBe(false);
  });
  it('undecidable cases', () => {
    expect(checkSides(towardsLeft, [stat(1, 20)], names)).toBeNull();
    expect(checkSides(towardsLeft, [stat(1, 20), stat(2, 80)], new Map([[1, 'Label 1'], [2, 'Label 2']]))).toBeNull();
  });
  it('side from names', () => {
    expect(sideFromName('Left adrenal gland')).toBe('left');
    expect(sideFromName('Right kidney')).toBe('right');
    expect(sideFromName('nadnercze prawe')).toBe('right');
    expect(sideFromName('Lesion')).toBeNull();
    expect(sideFromName('Liver')).toBeNull();
  });
});

describe('inside point', () => {
  it('a crescent: the centroid lies outside, the inside point is a voxel of the label', () => {
    const dims: [number, number, number] = [40, 40, 1];
    const labels = new Uint8Array(40 * 40);
    // ring sector (C shape) around (20, 20), radius 12..15, open towards +x
    for (let j = 0; j < 40; j++)
      for (let i = 0; i < 40; i++) {
        const r = Math.hypot(i - 20, j - 20);
        if (r >= 12 && r <= 15 && i < 26) labels[i + 40 * j] = 3;
      }
    const [s] = computeLabelStats(labels, dims, [1, 1, 1]);
    const at = (p: number[]) => labels[Math.round(p[0]) + 40 * Math.round(p[1])];
    expect(at(s.centroid)).toBe(0);
    expect(at(s.inside)).toBe(3);
    // the nearest label voxel to the centroid is on the inner edge of the ring
    expect(Math.hypot(s.inside[0] - 20, s.inside[1] - 20)).toBeLessThan(13);
    const u = unionOfStats([s])!;
    expect(u.inside).toEqual(s.inside);
  });
});
