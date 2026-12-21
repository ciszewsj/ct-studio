import { describe, expect, it } from 'vitest';
import { GEOMETRIES } from '../../tests/synthetic';
import { compareGeometry, geometryFromAffine, ijkToWorld, ijkToWorldMatrix, worldToIjk } from './geometry';
import { closestAxisMapping, directionLetters, orientationCode } from './orientation';
import { computeViewAxes, displayToContinuousIjk, displayToIjk, ijkToDisplay, markerForDisplayDirection } from './view';
import { DEFAULT_VIEW_TRANSFORM, apply2h, displayToScreenMatrix, screenToDisplayMatrix, zoomAt } from './viewTransform';

describe('geometry', () => {
  it('ijk ↔ world round trip for all synthetic geometries', () => {
    for (const g of Object.values(GEOMETRIES)) {
      for (const ijk of [
        [0, 0, 0],
        [3, 5, 7],
        [g.dims[0] - 1, g.dims[1] - 1, g.dims[2] - 1],
      ] as [number, number, number][]) {
        const w = ijkToWorld(g, ijk);
        const back = worldToIjk(g, w);
        back.forEach((v, a) => expect(v).toBeCloseTo(ijk[a], 9));
      }
    }
  });

  it('origin is the centre of voxel (0,0,0) and spacing moves along direction columns', () => {
    const g = GEOMETRIES.axialLps;
    expect(ijkToWorld(g, [0, 0, 0])).toEqual(g.origin);
    const w = ijkToWorld(g, [1, 0, 0]);
    expect(w[0] - g.origin[0]).toBeCloseTo(0.7, 12);
    const w2 = ijkToWorld(g, [0, 0, 2]);
    expect(w2[2] - g.origin[2]).toBeCloseTo(5, 12);
  });

  it('geometryFromAffine recovers spacing/direction/origin', () => {
    for (const g of Object.values(GEOMETRIES)) {
      const r = geometryFromAffine(ijkToWorldMatrix(g), g.dims);
      expect(r.orthonormalized).toBe(false);
      expect(compareGeometry(r.geometry, g, { origin: 1e-9, spacing: 1e-12, direction: 1e-12 }).equal).toBe(true);
    }
  });

  it('orientation codes follow the "points to" convention (nibabel aff2axcodes)', () => {
    expect(orientationCode(GEOMETRIES.axialLps.direction)).toBe('LPS');
    expect(orientationCode(GEOMETRIES.rasGrid.direction)).toBe('RAS');
    expect(orientationCode(GEOMETRIES.sagittalAcq.direction)).toBe('PIL');
    expect(directionLetters([0, -1, 0])).toBe('A');
    expect(directionLetters([0.8, 0.6, 0])).toBe('LP');
  });

  it('closestAxisMapping resolves 45° ties into a permutation', () => {
    const c = Math.SQRT1_2;
    const m = closestAxisMapping([c, -c, 0, c, c, 0, 0, 0, 1]);
    expect(new Set(m.worldAxis).size).toBe(3);
  });
});

describe('view mapping', () => {
  it('axial view of an LPS grid: right = L (+i), down = P (+j)', () => {
    const a = computeViewAxes(GEOMETRIES.axialLps, 'axial');
    expect([a.uAxis, a.vAxis, a.normalAxis, a.uFlip, a.vFlip]).toEqual([0, 1, 2, false, false]);
    expect(a.pixelSpacing).toEqual([0.7, 0.8]);
  });

  it('axial view of a RAS grid flips both in-plane axes', () => {
    const a = computeViewAxes(GEOMETRIES.rasGrid, 'axial');
    expect([a.uAxis, a.vAxis, a.uFlip, a.vFlip]).toEqual([0, 1, true, true]);
  });

  it('coronal/sagittal views put superior at the top', () => {
    for (const g of Object.values(GEOMETRIES)) {
      for (const view of ['coronal', 'sagittal'] as const) {
        const a = computeViewAxes(g, view);
        expect(markerForDisplayDirection(g, a, 0, -1)[0]).toBe('S');
        expect(markerForDisplayDirection(g, a, 0, 1)[0]).toBe('I');
      }
      const ax = computeViewAxes(g, 'axial');
      expect(markerForDisplayDirection(g, ax, 1, 0)[0]).toBe('L');
      expect(markerForDisplayDirection(g, ax, 0, -1)[0]).toBe('A');
      const sag = computeViewAxes(g, 'sagittal');
      expect(markerForDisplayDirection(g, sag, 1, 0)[0]).toBe('P');
    }
  });

  it('sagittal acquisition: axial view uses i (P) vertically and k (L) horizontally', () => {
    const g = GEOMETRIES.sagittalAcq;
    const a = computeViewAxes(g, 'axial');
    expect(a.uAxis).toBe(2); // k → L
    expect(a.vAxis).toBe(0); // i → P
    expect(a.normalAxis).toBe(1);
    expect(a.uFlip).toBe(false);
    expect(a.vFlip).toBe(false);
    const sag = computeViewAxes(g, 'sagittal');
    expect([sag.uAxis, sag.vAxis, sag.normalAxis]).toEqual([0, 1, 2]);
  });

  it('displayToIjk and ijkToDisplay are inverse; continuous mapping hits voxel centres', () => {
    for (const g of Object.values(GEOMETRIES)) {
      for (const view of ['axial', 'coronal', 'sagittal'] as const) {
        const a = computeViewAxes(g, view);
        const ijk = displayToIjk(a, 2, 3, 1);
        expect(ijkToDisplay(a, ijk)).toEqual({ x: 2, y: 3, slice: 1 });
        const c = displayToContinuousIjk(a, 2.5, 3.5, 1);
        expect(c.map((v) => Math.round(v * 1e9) / 1e9)).toEqual(ijk);
      }
    }
  });
});

describe('view transform', () => {
  const vp = { width: 800, height: 600 };
  const img = { width: 512, height: 300, pixelSpacing: [0.7, 2.5] as [number, number] };

  it('screen ↔ display inverse for rotations and flips', () => {
    for (let r = 0; r < 4; r++) {
      for (const flipH of [false, true]) {
        const t = { ...DEFAULT_VIEW_TRANSFORM, rotation: r, flipH, zoom: 1.7, panX: 13, panY: -7 };
        const m = displayToScreenMatrix(vp, img, t);
        const inv = screenToDisplayMatrix(vp, img, t);
        const s = apply2h(m, 100.25, 37.5);
        const d = apply2h(inv, s[0], s[1]);
        expect(d[0]).toBeCloseTo(100.25, 9);
        expect(d[1]).toBeCloseTo(37.5, 9);
      }
    }
  });

  it('image centre is at viewport centre and aspect is physical', () => {
    const m = displayToScreenMatrix(vp, img, DEFAULT_VIEW_TRANSFORM);
    const c = apply2h(m, img.width / 2, img.height / 2);
    expect(c).toEqual([400, 300]);
    const a = apply2h(m, 0, 0);
    const b = apply2h(m, 1, 1);
    expect((b[1] - a[1]) / (b[0] - a[0])).toBeCloseTo(2.5 / 0.7, 9);
  });

  it('zoomAt keeps the point under the cursor fixed', () => {
    const t0 = DEFAULT_VIEW_TRANSFORM;
    const inv0 = screenToDisplayMatrix(vp, img, t0);
    const before = apply2h(inv0, 250, 410);
    const t1 = zoomAt(vp, t0, 250, 410, 2.3);
    const after = apply2h(screenToDisplayMatrix(vp, img, t1), 250, 410);
    expect(after[0]).toBeCloseTo(before[0], 9);
    expect(after[1]).toBeCloseTo(before[1], 9);
  });
});
