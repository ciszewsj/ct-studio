import type * as dicomParser from 'dicom-parser';
import type { ImageGeometry } from '../../geometry/geometry';
import { allocate, type IntensityArray } from '../volume';
import type { DicomInstanceMeta } from './parse';
import { decodeStoredPixels } from './pixels';

/**
 * Accumulates rescaled slices into an Int16Array; switches to Float32Array as soon as a value is
 * non-integral or outside the int16 range (no precision is ever lost).
 */
export class SliceAccumulator {
  private int16: Int16Array | null;
  private float32: Float32Array | null = null;
  private readonly sliceSize: number;
  private readonly filled: Uint8Array;
  min = Infinity;
  max = -Infinity;

  constructor(
    readonly geometry: ImageGeometry,
    preferFloat = false,
  ) {
    const n = geometry.dims[0] * geometry.dims[1] * geometry.dims[2];
    this.sliceSize = geometry.dims[0] * geometry.dims[1];
    this.filled = new Uint8Array(geometry.dims[2]);
    if (preferFloat) {
      this.int16 = null;
      this.float32 = allocate(Float32Array, n, 'image volume');
    } else {
      this.int16 = allocate(Int16Array, n, 'image volume');
    }
  }

  private promoteToFloat(): void {
    if (!this.int16) return;
    const f = allocate(Float32Array, this.int16.length, 'image volume (float32)');
    f.set(this.int16);
    this.float32 = f;
    this.int16 = null;
  }

  put(k: number, stored: ArrayLike<number>, slope: number, intercept: number): void {
    const base = k * this.sliceSize;
    const n = this.sliceSize;
    let lo = Infinity;
    let hi = -Infinity;
    const integral = Number.isInteger(slope) && Number.isInteger(intercept);
    if (this.int16 && integral) {
      // check range first
      for (let i = 0; i < n; i++) {
        const v = stored[i] * slope + intercept;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (lo < -32768 || hi > 32767) this.promoteToFloat();
    } else if (this.int16) {
      this.promoteToFloat();
    }
    if (this.int16) {
      const out = this.int16;
      for (let i = 0; i < n; i++) out[base + i] = stored[i] * slope + intercept;
    } else {
      const out = this.float32!;
      lo = Infinity;
      hi = -Infinity;
      for (let i = 0; i < n; i++) {
        const v = stored[i] * slope + intercept;
        out[base + i] = v;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (lo < this.min) this.min = lo;
    if (hi > this.max) this.max = hi;
    this.filled[k] = 1;
  }

  result(): { data: IntensityArray; range: [number, number]; integral: boolean } {
    if (this.filled.some((f) => f === 0)) throw new Error('Internal error: not all slices were loaded.');
    const data = (this.int16 ?? this.float32)!;
    let integral = !!this.int16;
    if (!integral) {
      integral = true;
      for (let i = 0; i < data.length; i++) {
        if (!Number.isInteger(data[i])) {
          integral = false;
          break;
        }
      }
    }
    return { data, range: [this.min, this.max], integral };
  }
}

export interface BuildProgress {
  (done: number, total: number): void;
}

/**
 * Decode all slices (in geometry order) and assemble the intensity volume. HU = stored ×
 * RescaleSlope + RescaleIntercept, applied per slice.
 */
export async function buildDicomVolume(
  ordered: DicomInstanceMeta[],
  geometry: ImageGeometry,
  readDataSet: (m: DicomInstanceMeta) => Promise<dicomParser.DataSet>,
  onProgress?: BuildProgress,
  isCancelled?: () => boolean,
): Promise<{ data: IntensityArray; range: [number, number]; integral: boolean }> {
  const acc = new SliceAccumulator(geometry);
  for (let k = 0; k < ordered.length; k++) {
    if (isCancelled?.()) throw new DOMException('Loading cancelled', 'AbortError');
    const m = ordered[k];
    const ds = await readDataSet(m);
    const px = decodeStoredPixels(ds, m);
    acc.put(k, px, m.rescaleSlope, m.rescaleIntercept);
    onProgress?.(k + 1, ordered.length);
  }
  return acc.result();
}
