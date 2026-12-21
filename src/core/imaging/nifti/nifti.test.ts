import { describe, expect, it } from 'vitest';
import { GEOMETRIES, indexCode, makeVolumeData } from '../../../tests/synthetic';
import { compareGeometry } from '../../geometry/geometry';
import { toIntensityArray } from '../decoded';
import { NIFTI_INTENT_LABEL, qformAffine, readNifti, sformAffine } from './read';
import { quaternToRotation, rotationToQuatern } from './qform';
import { niftiFieldsFromGeometry, writeNifti } from './write';

const toBuf = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
const TOL = { origin: 1e-4, spacing: 1e-6, direction: 1e-6 };

describe('NIfTI quaternion', () => {
  it('rotation → quaternion → rotation (proper and improper)', () => {
    for (const g of Object.values(GEOMETRIES)) {
      const ras = [-1, 0, 0, 0, -1, 0, 0, 0, 1];
      const r = g.direction.map((_, idx) => {
        const row = Math.floor(idx / 3);
        return ras[row * 4] * g.direction[idx];
      });
      const q = rotationToQuatern(r);
      const back = quaternToRotation(q.b, q.c, q.d);
      if (q.qfac < 0) {
        back[2] = -back[2];
        back[5] = -back[5];
        back[8] = -back[8];
      }
      back.forEach((v, i) => expect(v).toBeCloseTo(r[i], 9));
    }
  });
});

describe('NIfTI write → read round trip', () => {
  for (const [name, g] of Object.entries(GEOMETRIES)) {
    it(`${name}: geometry and voxels preserved (gzip and plain)`, () => {
      const data = makeVolumeData(g, indexCode);
      for (const gzip of [false, true]) {
        const bytes = writeNifti({ data, geometry: g, gzip });
        const r = readNifti(toBuf(bytes));
        const cmp = compareGeometry(r.geometry, g, TOL);
        expect(cmp, JSON.stringify(cmp)).toMatchObject({ equal: true });
        expect(r.data).toBeInstanceOf(Int16Array);
        expect(Array.from(r.data.subarray(0, 50))).toEqual(Array.from(data.subarray(0, 50)));
        expect(r.data.length).toBe(data.length);
        expect((r.data as Int16Array).every((v, i) => v === data[i])).toBe(true);
        expect(r.warnings).toEqual([]);
      }
    });
  }

  it('qform and sform written consistently', () => {
    const f = niftiFieldsFromGeometry(GEOMETRIES.oblique);
    const h = { version: 1 as const, ...f, used: 'sform' as const };
    const q = qformAffine(h);
    const s = sformAffine(h);
    q.forEach((v, i) => expect(v).toBeCloseTo(s[i], 9));
  });

  it('copies the reference header verbatim (segmentation export)', () => {
    const g = GEOMETRIES.oblique;
    const img = readNifti(toBuf(writeNifti({ data: makeVolumeData(g, indexCode), geometry: g })));
    const seg = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
    seg[5] = 3;
    const out = readNifti(toBuf(writeNifti({ data: seg, geometry: img.geometry, header: img.header, intentCode: NIFTI_INTENT_LABEL })));
    expect(out.header.srow_x).toEqual(img.header.srow_x);
    expect(out.header.quatern_b).toEqual(img.header.quatern_b);
    expect(out.intentCode).toBe(NIFTI_INTENT_LABEL);
    expect(out.data).toBeInstanceOf(Uint8Array);
    expect(out.data[5]).toBe(3);
  });

  it('stores and reads back CT Studio metadata in a header extension', () => {
    const g = GEOMETRIES.axialLps;
    const seg = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
    const meta = { segments: [{ id: 1, name: 'Left adrenal gland', color: '#22c55e' }] };
    const r = readNifti(toBuf(writeNifti({ data: seg, geometry: g, ctStudioMeta: meta, gzip: true })));
    expect(r.ctStudioMeta).toEqual(meta);
  });

  it('applies scl_slope / scl_inter', () => {
    const g = GEOMETRIES.axialLps;
    const data = makeVolumeData(g, () => 100);
    const bytes = writeNifti({ data, geometry: g });
    const dv = new DataView(bytes.buffer);
    dv.setFloat32(112, 1, true);
    dv.setFloat32(116, -1024, true);
    const conv = toIntensityArray(readNifti(toBuf(bytes)));
    expect(conv.data[0]).toBe(-924);
    expect(conv.data).toBeInstanceOf(Int16Array);
    dv.setFloat32(112, 0.5, true);
    const half = toIntensityArray(readNifti(toBuf(bytes)));
    expect(half.data).toBeInstanceOf(Float32Array); // non-integer slope → float storage
    expect(half.data[0]).toBe(-974);
    dv.setFloat32(112, 0.3, true);
    const conv2 = toIntensityArray(readNifti(toBuf(bytes)));
    expect(conv2.data).toBeInstanceOf(Float32Array);
    expect(conv2.data[0]).toBeCloseTo(-994, 3);
  });

  it('falls back to qform when sform_code is 0, and to pixdim with neither', () => {
    const g = GEOMETRIES.rasGrid;
    const bytes = writeNifti({ data: makeVolumeData(g, indexCode), geometry: g });
    const dv = new DataView(bytes.buffer);
    dv.setInt16(254, 0, true); // sform_code
    const r = readNifti(toBuf(bytes));
    expect(r.header.used).toBe('qform');
    expect(compareGeometry(r.geometry, g, TOL).equal).toBe(true);
    dv.setInt16(252, 0, true); // qform_code
    const r2 = readNifti(toBuf(bytes));
    expect(r2.header.used).toBe('pixdim');
    expect(r2.warnings.length).toBe(1);
    expect(r2.geometry.spacing).toEqual([1.2000000476837158, 1.100000023841858, 3]);
  });

  it('converts metre units to mm', () => {
    const g = GEOMETRIES.axialLps;
    const bytes = writeNifti({ data: makeVolumeData(g, indexCode), geometry: { ...g, spacing: [0.0007, 0.0008, 0.0025], origin: [-0.1005, -0.08025, 0.03] } });
    bytes[123] = 1; // metres
    const r = readNifti(toBuf(bytes));
    expect(r.geometry.spacing[0]).toBeCloseTo(0.7, 4);
    expect(r.geometry.origin[2]).toBeCloseTo(30, 3);
  });

  it('reads big-endian files', () => {
    const g = GEOMETRIES.axialLps;
    const data = makeVolumeData(g, indexCode);
    const le = writeNifti({ data, geometry: g });
    // build a big-endian copy of the header fields we use and of the data
    const be = new Uint8Array(le.length);
    const src = new DataView(le.buffer);
    const dst = new DataView(be.buffer);
    be.set(le);
    dst.setInt32(0, 348, false);
    for (let i = 0; i < 8; i++) dst.setInt16(40 + i * 2, src.getInt16(40 + i * 2, true), false);
    for (const o of [68, 70, 72, 252, 254]) dst.setInt16(o, src.getInt16(o, true), false);
    for (let o = 76; o < 120; o += 4) dst.setFloat32(o, src.getFloat32(o, true), false);
    for (let o = 124; o < 148; o += 4) dst.setFloat32(o, src.getFloat32(o, true), false);
    for (let o = 256; o < 328; o += 4) dst.setFloat32(o, src.getFloat32(o, true), false);
    for (let i = 0; i < data.length; i++) dst.setInt16(352 + i * 2, data[i], false);
    const r = readNifti(toBuf(be));
    expect(compareGeometry(r.geometry, g, TOL).equal).toBe(true);
    expect((r.data as Int16Array).every((v, i) => v === data[i])).toBe(true);
  });
});
