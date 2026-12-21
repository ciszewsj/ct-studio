import { describe, expect, it } from 'vitest';
import { GEOMETRIES, indexCode, makeDicomSeries, makeVolumeData, shuffle } from '../../../tests/synthetic';
import { compareGeometry, ijkToWorld, type ImageGeometry } from '../../geometry/geometry';
import { det3 } from '../../geometry/mat';
import { buildDicomVolume } from './build';
import { parseDicomDataSet, parseDicomHeader, type DicomInstanceMeta } from './parse';
import { decodeRle, normalizeStoredBits } from './pixels';
import { computeSeriesGeometry, groupDicomInstances } from './series';

const TOL = { origin: 1e-4, spacing: 1e-6, direction: 1e-6 };

async function loadSeries(files: { name: string; bytes: Uint8Array }[]) {
  const metas = files.map((f, i) => parseDicomHeader(f.bytes, i, f.name)).filter((m): m is DicomInstanceMeta => !!m);
  const studies = groupDicomInstances(metas);
  const series = studies[0].series[0];
  const geo = computeSeriesGeometry(series.instances);
  const vol = await buildDicomVolume(geo.ordered, geo.geometry, async (m) => parseDicomDataSet(files[m.fileIndex].bytes)!);
  return { studies, series, geo, vol };
}

/**
 * DICOM stacks are always right-handed (k = row × column). A left-handed source grid is the same
 * object with the slice order reversed: origin at the last slice, k negated.
 */
function rightHanded(g: ImageGeometry, hu: Int16Array): { g: ImageGeometry; hu: Int16Array } {
  if (det3(g.direction) > 0) return { g, hu };
  const [nx, ny, nz] = g.dims;
  const d = g.direction.slice();
  d[2] = -d[2];
  d[5] = -d[5];
  d[8] = -d[8];
  const out = new Int16Array(hu.length);
  const slice = nx * ny;
  for (let k = 0; k < nz; k++) out.set(hu.subarray((nz - 1 - k) * slice, (nz - k) * slice), k * slice);
  return { g: { ...g, origin: ijkToWorld(g, [0, 0, nz - 1]), direction: d }, hu: out };
}

function expectVolume(g0: ImageGeometry, hu0: Int16Array, got: { geometry: ImageGeometry }, data: ArrayLike<number>) {
  const { g, hu } = rightHanded(g0, hu0);
  const cmp = compareGeometry(got.geometry, g, TOL);
  expect(cmp, JSON.stringify(cmp)).toMatchObject({ equal: true });
  for (let i = 0; i < hu.length; i++) if (data[i] !== hu[i]) throw new Error(`voxel ${i}: ${data[i]} ≠ ${hu[i]}`);
}

describe('DICOM series assembly', () => {
  for (const [name, g] of Object.entries(GEOMETRIES)) {
    it(`${name}: shuffled files → correct geometry and HU`, async () => {
      const hu = makeVolumeData(g, indexCode);
      const files = shuffle(makeDicomSeries(g, hu));
      const { geo, vol, series } = await loadSeries(files);
      expect(series.loadable).toBe(true);
      expect(geo.warnings).toEqual([]);
      expectVolume(g, hu, geo, vol.data);
      expect(vol.data).toBeInstanceOf(Int16Array);
    });
  }

  it('unsigned storage with RescaleIntercept −1024', async () => {
    const g = GEOMETRIES.axialLps;
    const hu = makeVolumeData(g, (i, j, k) => -1024 + ((i * 7 + j * 13 + k * 31) % 3000));
    const { geo, vol } = await loadSeries(makeDicomSeries(g, hu, { signed: false, rescaleIntercept: -1024 }));
    expectVolume(g, hu, geo, vol.data);
    expect(vol.range[0]).toBeGreaterThanOrEqual(-1024);
  });

  it('non-integer RescaleSlope produces float32 HU', async () => {
    const g = GEOMETRIES.oblique;
    const hu = makeVolumeData(g, (i, j) => (i + j) * 2);
    const files = makeDicomSeries(g, hu, { rescaleSlope: 0.5, rescaleIntercept: -10.25 });
    const { vol } = await loadSeries(files);
    expect(vol.data).toBeInstanceOf(Float32Array);
    // stored = round((hu + 10.25) / 0.5); value = stored * 0.5 − 10.25
    const expected0 = Math.round((hu[0] + 10.25) / 0.5) * 0.5 - 10.25;
    expect(vol.data[0]).toBeCloseTo(expected0, 5);
  });

  it('RLE compressed series decodes identically', async () => {
    const g = GEOMETRIES.rasGrid;
    const hu = makeVolumeData(g, indexCode);
    const { geo, vol } = await loadSeries(shuffle(makeDicomSeries(g, hu, { rle: true })));
    expectVolume(g, hu, geo, vol.data);
  });

  it('warns about non-uniform spacing (missing slice)', async () => {
    const g = GEOMETRIES.axialLps;
    const hu = makeVolumeData(g, indexCode);
    const { geo } = await loadSeries(makeDicomSeries(g, hu, { skip: (k) => k === 5 }));
    expect(geo.geometry.dims[2]).toBe(15);
    expect(geo.warnings.some((w) => w.startsWith('Non-uniform slice spacing'))).toBe(true);
  });

  it('separates two series and two studies', () => {
    const g = GEOMETRIES.axialLps;
    const hu = makeVolumeData(g, indexCode);
    const a = makeDicomSeries(g, hu, { seriesUID: '1.2.3.1', seriesNumber: 2 });
    const b = makeDicomSeries(g, hu, { seriesUID: '1.2.3.2', seriesNumber: 1 });
    const c = makeDicomSeries(g, hu, { studyUID: '9.9', seriesUID: '9.9.1' });
    const metas = [...a, ...b, ...c].map((f, i) => parseDicomHeader(f.bytes, i, f.name)!);
    const studies = groupDicomInstances(metas);
    expect(studies.length).toBe(2);
    const st = studies.find((s) => s.studyInstanceUID !== '9.9')!;
    expect(st.series.map((s) => s.seriesInstanceUID)).toEqual(['1.2.3.2', '1.2.3.1']);
    expect(st.series[0].instances.length).toBe(16);
  });

  it('header-only parse works on a truncated buffer', () => {
    const g = GEOMETRIES.axialLps;
    const f = makeDicomSeries(g, makeVolumeData(g, indexCode))[0];
    const pixelStart = f.bytes.length - g.dims[0] * g.dims[1] * 2;
    const m = parseDicomHeader(f.bytes.subarray(0, pixelStart + 4), 0, f.name);
    expect(m?.rows).toBe(24);
    expect(m?.pixelSpacing).toEqual([0.8, 0.7]);
  });

  it('non-DICOM bytes are rejected', () => {
    expect(parseDicomHeader(new TextEncoder().encode('hello world, not dicom'), 0, 'x')).toBeNull();
  });
});

describe('pixel helpers', () => {
  it('sign-extends 12-bit stored values', () => {
    const px = new Int16Array([0x0fff, 0x0800, 0x07ff, 0x0001]);
    normalizeStoredBits(px, 16, 12, 11, true);
    expect(Array.from(px)).toEqual([-1, -2048, 2047, 1]);
    const u = new Uint16Array([0xf123]);
    normalizeStoredBits(u, 16, 12, 11, false);
    expect(u[0]).toBe(0x123);
  });

  it('decodes PackBits replicate runs', () => {
    // 2 segments, 4 pixels: MSB plane = replicate 0x01 ×4 ; LSB plane = literal 1,2,3,4
    const seg0 = [-3 & 0xff, 0x01];
    const seg1 = [3, 1, 2, 3, 4];
    const header = new Uint8Array(64);
    const dv = new DataView(header.buffer);
    dv.setUint32(0, 2, true);
    dv.setUint32(4, 64, true);
    dv.setUint32(8, 64 + seg0.length, true);
    const frame = new Uint8Array([...header, ...seg0, ...seg1]);
    const out = decodeRle(frame, 2, 2, 16);
    expect(Array.from(new Uint16Array(out.buffer))).toEqual([0x0101, 0x0102, 0x0103, 0x0104]);
  });
});
