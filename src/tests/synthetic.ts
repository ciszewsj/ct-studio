/**
 * Synthetic data with known geometry and intensities, shared by unit, integration and e2e tests.
 */
import type { ImageGeometry } from '../core/geometry/geometry';
import { ijkToWorld } from '../core/geometry/geometry';
import { type Mat3, type Vec3, col3, fromColumns3, mul3 } from '../core/geometry/mat';

export function rotationXYZ(ax: number, ay: number, az: number): Mat3 {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
  const rx: Mat3 = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const ry: Mat3 = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const rz: Mat3 = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mul3(rz, mul3(ry, rx));
}

/** A value that encodes the voxel index uniquely (fits int16 for dims ≤ 31). */
export const indexCode = (i: number, j: number, k: number) => i + 32 * j + 1024 * k - 16000;

export function makeVolumeData(g: ImageGeometry, fn: (i: number, j: number, k: number) => number): Int16Array {
  const [nx, ny, nz] = g.dims;
  const out = new Int16Array(nx * ny * nz);
  let p = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out[p++] = fn(i, j, k);
  return out;
}

export const GEOMETRIES: Record<string, ImageGeometry> = {
  axialLps: { dims: [20, 24, 16], spacing: [0.7, 0.8, 2.5], origin: [-100.5, -80.25, 30], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
  rasGrid: { dims: [18, 22, 12], spacing: [1.2, 1.1, 3], origin: [90, 110, -40], direction: [-1, 0, 0, 0, -1, 0, 0, 0, 1] },
  oblique: { dims: [16, 18, 14], spacing: [0.9, 0.9, 1.5], origin: [12.3, -45.6, 78.9], direction: rotationXYZ(0.17, -0.09, 0.35) },
  sagittalAcq: {
    // i → posterior, j → inferior, k → left  (typical sagittal acquisition)
    dims: [20, 16, 10],
    spacing: [0.6, 0.6, 3.3],
    origin: [-30, -60, 120],
    direction: fromColumns3([0, 1, 0], [0, 0, -1], [1, 0, 0]),
  },
};

// ---------------------------------------------------------------------------------------------
// Minimal DICOM Part 10 writer (explicit VR little endian, optional RLE)
// ---------------------------------------------------------------------------------------------

type VR = 'UI' | 'CS' | 'DS' | 'IS' | 'US' | 'SS' | 'LO' | 'SH' | 'PN' | 'DA' | 'OB' | 'OW' | 'UL';

interface El {
  tag: number; // (group << 16) | element
  vr: VR;
  value: string | number | number[] | Uint8Array;
  undefinedLength?: boolean;
}

const LONG_VR = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN']);

function encodeValue(el: El): Uint8Array {
  if (el.value instanceof Uint8Array) return el.value;
  switch (el.vr) {
    case 'US': {
      const vals = Array.isArray(el.value) ? el.value : [el.value as number];
      const b = new Uint8Array(vals.length * 2);
      const dv = new DataView(b.buffer);
      vals.forEach((v, i) => dv.setUint16(i * 2, v, true));
      return b;
    }
    case 'SS': {
      const vals = Array.isArray(el.value) ? el.value : [el.value as number];
      const b = new Uint8Array(vals.length * 2);
      const dv = new DataView(b.buffer);
      vals.forEach((v, i) => dv.setInt16(i * 2, v, true));
      return b;
    }
    case 'UL': {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, el.value as number, true);
      return b;
    }
    default: {
      const s = Array.isArray(el.value) ? el.value.map(formatDS).join('\\') : typeof el.value === 'number' ? formatDS(el.value) : el.value;
      let bytes = new TextEncoder().encode(s);
      if (bytes.length % 2) {
        const padded = new Uint8Array(bytes.length + 1);
        padded.set(bytes);
        padded[bytes.length] = el.vr === 'UI' ? 0 : 0x20;
        bytes = padded;
      }
      return bytes;
    }
  }
}

function formatDS(v: number): string {
  // DS max 16 chars
  let s = String(v);
  if (s.length > 16) s = v.toPrecision(10).replace(/\.?0+(e|$)/, '$1');
  if (s.length > 16) s = v.toExponential(8);
  return s;
}

function encodeElement(el: El): Uint8Array {
  const value = encodeValue(el);
  const long = LONG_VR.has(el.vr);
  const header = new Uint8Array(long ? 12 : 8);
  const dv = new DataView(header.buffer);
  dv.setUint16(0, el.tag >>> 16, true);
  dv.setUint16(2, el.tag & 0xffff, true);
  header[4] = el.vr.charCodeAt(0);
  header[5] = el.vr.charCodeAt(1);
  if (long) dv.setUint32(8, el.undefinedLength ? 0xffffffff : value.length, true);
  else dv.setUint16(6, value.length, true);
  const out = new Uint8Array(header.length + value.length);
  out.set(header);
  out.set(value, header.length);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function packBitsLiteral(plane: Uint8Array): Uint8Array {
  const parts: number[] = [];
  for (let i = 0; i < plane.length; i += 128) {
    const len = Math.min(128, plane.length - i);
    parts.push(len - 1);
    for (let j = 0; j < len; j++) parts.push(plane[i + j]);
  }
  if (parts.length % 2) parts.push(0x80); // no-op pad byte (−128)
  return new Uint8Array(parts);
}

/** RLE Lossless frame (PS3.5 Annex G) for 16-bit little-endian pixels. */
export function encodeRle16(pixels: Uint8Array): Uint8Array {
  const n = pixels.length / 2;
  const msb = new Uint8Array(n);
  const lsb = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    lsb[i] = pixels[2 * i];
    msb[i] = pixels[2 * i + 1];
  }
  const s0 = packBitsLiteral(msb);
  const s1 = packBitsLiteral(lsb);
  const header = new Uint8Array(64);
  const dv = new DataView(header.buffer);
  dv.setUint32(0, 2, true);
  dv.setUint32(4, 64, true);
  dv.setUint32(8, 64 + s0.length, true);
  return concat([header, s0, s1]);
}

function item(tag: number, data: Uint8Array, undefinedLen = false): Uint8Array {
  const h = new Uint8Array(8);
  const dv = new DataView(h.buffer);
  dv.setUint16(0, tag >>> 16, true);
  dv.setUint16(2, tag & 0xffff, true);
  dv.setUint32(4, undefinedLen ? 0xffffffff : data.length, true);
  return concat([h, data]);
}

export interface DicomSeriesOptions {
  /** Stored = (HU − intercept) / slope */
  rescaleSlope?: number;
  rescaleIntercept?: number;
  /** PixelRepresentation 0 (unsigned) or 1 (signed). */
  signed?: boolean;
  rle?: boolean;
  studyUID?: string;
  seriesUID?: string;
  seriesNumber?: number;
  seriesDescription?: string;
  /** Per-slice extra offsets along the slice normal (mm) to create irregular spacing. */
  positionJitter?: (k: number) => number;
  /** Omit files for these k (missing slices). */
  skip?: (k: number) => boolean;
}

/**
 * Write one DICOM CT file per slice for a volume of HU values on geometry g.
 * Returns files in slice order k = 0..N−1 (callers may shuffle).
 */
export function makeDicomSeries(g: ImageGeometry, hu: Int16Array | Float32Array, opts: DicomSeriesOptions = {}): { name: string; bytes: Uint8Array }[] {
  const slope = opts.rescaleSlope ?? 1;
  const intercept = opts.rescaleIntercept ?? 0;
  const signed = opts.signed ?? true;
  const studyUID = opts.studyUID ?? '1.2.826.0.1.3680043.8.498.1';
  const seriesUID = opts.seriesUID ?? '1.2.826.0.1.3680043.8.498.1.1';
  const ts = opts.rle ? '1.2.840.10008.1.2.5' : '1.2.840.10008.1.2.1';
  const [nx, ny, nz] = g.dims;
  const rowDir = col3(g.direction, 0);
  const colDir = col3(g.direction, 1);
  const files: { name: string; bytes: Uint8Array }[] = [];
  for (let k = 0; k < nz; k++) {
    if (opts.skip?.(k)) continue;
    const jitter = opts.positionJitter?.(k) ?? 0;
    const p0 = ijkToWorld(g, [0, 0, k]);
    const kd = col3(g.direction, 2);
    const ipp: Vec3 = [p0[0] + kd[0] * jitter, p0[1] + kd[1] * jitter, p0[2] + kd[2] * jitter];
    const px = new Uint8Array(nx * ny * 2);
    const dv = new DataView(px.buffer);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const v = hu[i + nx * (j + ny * k)];
        const stored = Math.round((v - intercept) / slope);
        if (signed) dv.setInt16((i + nx * j) * 2, stored, true);
        else dv.setUint16((i + nx * j) * 2, stored, true);
      }
    }
    const sopUID = `${seriesUID}.${k + 1}`;
    const meta: El[] = [
      { tag: 0x00020001, vr: 'OB', value: new Uint8Array([0, 1]) },
      { tag: 0x00020002, vr: 'UI', value: '1.2.840.10008.5.1.4.1.1.2' },
      { tag: 0x00020003, vr: 'UI', value: sopUID },
      { tag: 0x00020010, vr: 'UI', value: ts },
      { tag: 0x00020012, vr: 'UI', value: '1.2.826.0.1.3680043.8.498' },
    ];
    const metaBytes = concat(meta.map(encodeElement));
    const groupLen = encodeElement({ tag: 0x00020000, vr: 'UL', value: metaBytes.length });
    const pixelEl: Uint8Array = opts.rle
      ? concat([
          encodeElement({ tag: 0x7fe00010, vr: 'OB', value: new Uint8Array(0), undefinedLength: true }),
          item(0xfffee000, new Uint8Array(0)),
          item(0xfffee000, encodeRle16(px)),
          item(0xfffee0dd, new Uint8Array(0)),
        ])
      : encodeElement({ tag: 0x7fe00010, vr: 'OW', value: px });
    const ds: El[] = [
      { tag: 0x00080016, vr: 'UI', value: '1.2.840.10008.5.1.4.1.1.2' },
      { tag: 0x00080018, vr: 'UI', value: sopUID },
      { tag: 0x00080020, vr: 'DA', value: '20261220' },
      { tag: 0x00080060, vr: 'CS', value: 'CT' },
      { tag: 0x0008103e, vr: 'LO', value: opts.seriesDescription ?? 'Synthetic series' },
      { tag: 0x00100010, vr: 'PN', value: 'Synthetic^Phantom' },
      { tag: 0x00100020, vr: 'LO', value: 'SYN001' },
      { tag: 0x00180050, vr: 'DS', value: g.spacing[2] },
      { tag: 0x0020000d, vr: 'UI', value: studyUID },
      { tag: 0x0020000e, vr: 'UI', value: seriesUID },
      { tag: 0x00200011, vr: 'IS', value: String(opts.seriesNumber ?? 1) },
      { tag: 0x00200013, vr: 'IS', value: String(k + 1) },
      { tag: 0x00200032, vr: 'DS', value: ipp },
      { tag: 0x00200037, vr: 'DS', value: [...rowDir, ...colDir] },
      { tag: 0x00280002, vr: 'US', value: 1 },
      { tag: 0x00280004, vr: 'CS', value: 'MONOCHROME2' },
      { tag: 0x00280010, vr: 'US', value: ny },
      { tag: 0x00280011, vr: 'US', value: nx },
      { tag: 0x00280030, vr: 'DS', value: [g.spacing[1], g.spacing[0]] },
      { tag: 0x00280100, vr: 'US', value: 16 },
      { tag: 0x00280101, vr: 'US', value: 16 },
      { tag: 0x00280102, vr: 'US', value: 15 },
      { tag: 0x00280103, vr: 'US', value: signed ? 1 : 0 },
      { tag: 0x00281050, vr: 'DS', value: 40 },
      { tag: 0x00281051, vr: 'DS', value: 400 },
      { tag: 0x00281052, vr: 'DS', value: intercept },
      { tag: 0x00281053, vr: 'DS', value: slope },
    ];
    const body = concat([...ds.map(encodeElement), pixelEl]);
    const preamble = new Uint8Array(132);
    preamble.set([0x44, 0x49, 0x43, 0x4d], 128);
    files.push({ name: `IM${String(k + 1).padStart(4, '0')}`, bytes: concat([preamble, groupLen, metaBytes, body]) });
  }
  return files;
}

/** Deterministic shuffle. */
export function shuffle<T>(arr: T[], seed = 42): T[] {
  const a = arr.slice();
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
