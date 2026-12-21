import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { GEOMETRIES, indexCode, makeVolumeData } from '../../../tests/synthetic';
import { compareGeometry } from '../../geometry/geometry';
import { readNrrd } from './read';
import { parseSlicerSegments, slicerSegmentationKeyValues, writeNrrd } from './write';

const toBuf = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
const TOL = { origin: 1e-9, spacing: 1e-12, direction: 1e-12 };

describe('NRRD', () => {
  for (const [name, g] of Object.entries(GEOMETRIES)) {
    it(`${name}: write → read round trip`, () => {
      const data = makeVolumeData(g, indexCode);
      for (const gzip of [false, true]) {
        const r = readNrrd(toBuf(writeNrrd({ data, geometry: g, gzip })));
        expect(compareGeometry(r.geometry, g, TOL).equal).toBe(true);
        expect((r.data as Int16Array).every((v, i) => v === data[i])).toBe(true);
      }
    });
  }

  it('reads RAS space and converts to LPS', () => {
    const header = [
      'NRRD0004',
      'type: short',
      'dimension: 3',
      'space: right-anterior-superior',
      'sizes: 2 2 2',
      'space directions: (0.5,0,0) (0,0.5,0) (0,0,2)',
      'kinds: domain domain domain',
      'endian: big',
      'encoding: raw',
      'space origin: (10,20,30)',
      '',
      '',
    ].join('\n');
    const h = new TextEncoder().encode(header);
    const data = new Uint8Array(16);
    const dv = new DataView(data.buffer);
    for (let i = 0; i < 8; i++) dv.setInt16(i * 2, i * 100 - 300, false);
    const bytes = new Uint8Array(h.length + data.length);
    bytes.set(h);
    bytes.set(data, h.length);
    const r = readNrrd(toBuf(bytes));
    expect(r.geometry.origin).toEqual([-10, -20, 30]);
    expect(r.geometry.direction).toEqual([-1, 0, 0, 0, -1, 0, 0, 0, 1]);
    expect(r.geometry.spacing).toEqual([0.5, 0.5, 2]);
    expect(Array.from(r.data)).toEqual([-300, -200, -100, 0, 100, 200, 300, 400]);
  });

  it('Slicer segmentation metadata round trip', () => {
    const g = GEOMETRIES.axialLps;
    const seg = new Uint8Array(g.dims[0] * g.dims[1] * g.dims[2]);
    seg[10] = 2;
    const segments = [
      { labelValue: 1, name: 'Left adrenal gland', color: '#22c55e' },
      { labelValue: 2, name: 'Right adrenal lesion', color: '#f97316' },
    ];
    const kv = slicerSegmentationKeyValues(segments, g.dims);
    const r = readNrrd(toBuf(writeNrrd({ data: seg, geometry: g, gzip: true, keyValues: kv })));
    const parsed = parseSlicerSegments(r.header.keyValues);
    expect(parsed.map((s) => [s.labelValue, s.name, s.color])).toEqual(segments.map((s) => [s.labelValue, s.name, s.color]));
    expect(r.data[10]).toBe(2);
  });

  it('splits 4D layered Slicer segmentations into layers', () => {
    const dims = [3, 2, 2];
    const nvox = 12;
    const layers = 2;
    const raw = new Uint8Array(nvox * layers);
    for (let v = 0; v < nvox; v++) {
      raw[v * layers] = v % 2; // layer 0
      raw[v * layers + 1] = v % 3 === 0 ? 1 : 0; // layer 1
    }
    const header = [
      'NRRD0004',
      'type: unsigned char',
      'dimension: 4',
      'space: left-posterior-superior',
      `sizes: ${layers} ${dims.join(' ')}`,
      'space directions: none (1,0,0) (0,1,0) (0,0,1)',
      'kinds: list domain domain domain',
      'encoding: gzip',
      'space origin: (0,0,0)',
      '',
      '',
    ].join('\n');
    const h = new TextEncoder().encode(header);
    const z = gzipSync(raw);
    const bytes = new Uint8Array(h.length + z.length);
    bytes.set(h);
    bytes.set(z, h.length);
    const r = readNrrd(toBuf(bytes));
    expect(r.components).toBe(2);
    expect(r.geometry.dims).toEqual([3, 2, 2]);
    expect(Array.from(r.layers![0])).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
    expect(Array.from(r.layers![1])).toEqual([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]);
  });
});
