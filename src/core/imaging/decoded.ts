import type { ImageGeometry } from '../geometry/geometry';
import { allocate, chooseStorage, type IntensityArray } from './volume';

export type RawArray =
  | Uint8Array
  | Int8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

/** An image as decoded from a file, before conversion to display/edit storage. */
export interface DecodedImage {
  geometry: ImageGeometry;
  /** Stored values (only the first 3D volume if the file is 4D). */
  data: RawArray;
  /** Physical value = stored × slope + inter. */
  slope: number;
  inter: number;
  warnings: string[];
}

function isIntegerArray(a: RawArray): boolean {
  return !(a instanceof Float32Array || a instanceof Float64Array);
}

/**
 * Convert decoded data to physical intensities stored as Int16 when lossless, else Float32.
 */
export function toIntensityArray(img: DecodedImage): { data: IntensityArray; range: [number, number]; integral: boolean } {
  const src = img.data;
  const slope = img.slope;
  const inter = img.inter;
  const n = src.length;
  let rawMin = Infinity;
  let rawMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (v < rawMin) rawMin = v;
    if (v > rawMax) rawMax = v;
  }
  if (n === 0) {
    rawMin = 0;
    rawMax = 0;
  }
  let integral = Number.isInteger(slope) && Number.isInteger(inter);
  if (integral && !isIntegerArray(src)) {
    // float data whose values are all integers (CT is often saved as float32)
    for (let i = 0; i < n; i++) {
      if (!Number.isInteger(src[i])) {
        integral = false;
        break;
      }
    }
  }
  const a = rawMin * slope + inter;
  const b = rawMax * slope + inter;
  const min = Math.min(a, b);
  const max = Math.max(a, b);
  const storage = chooseStorage(min, max, integral);
  if (storage === 'int16') {
    if (src instanceof Int16Array && slope === 1 && inter === 0) {
      return { data: src, range: [min, max], integral: true };
    }
    const out = allocate(Int16Array, n, 'image volume');
    for (let i = 0; i < n; i++) out[i] = src[i] * slope + inter;
    return { data: out, range: [min, max], integral: true };
  }
  if (src instanceof Float32Array && slope === 1 && inter === 0) {
    return { data: src, range: [min, max], integral };
  }
  const out = allocate(Float32Array, n, 'image volume');
  for (let i = 0; i < n; i++) out[i] = src[i] * slope + inter;
  // recompute range in float32 precision
  let fmin = Infinity;
  let fmax = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = out[i];
    if (v < fmin) fmin = v;
    if (v > fmax) fmax = v;
  }
  return { data: out, range: n ? [fmin, fmax] : [0, 0], integral };
}

export function swapBytes(buf: Uint8Array, bytesPerElement: number): void {
  if (bytesPerElement === 1) return;
  for (let i = 0; i + bytesPerElement <= buf.length; i += bytesPerElement) {
    for (let a = i, b = i + bytesPerElement - 1; a < b; a++, b--) {
      const t = buf[a];
      buf[a] = buf[b];
      buf[b] = t;
    }
  }
}
