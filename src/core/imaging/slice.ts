import type { ViewAxes } from '../geometry/view';

type AnyTypedArray =
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

/**
 * Copy one index-space plane of a volume into `out` in display order
 * (row-major, x to the right, y down), applying the view flips.
 * `out` must have length width × height. Works for any typed array pair.
 */
export function extractSlice(
  data: AnyTypedArray,
  dims: [number, number, number],
  axes: ViewAxes,
  slice: number,
  out: AnyTypedArray,
): void {
  const strides = [1, dims[0], dims[0] * dims[1]];
  const su = strides[axes.uAxis];
  const sv = strides[axes.vAxis];
  const sn = strides[axes.normalAxis];
  const W = axes.width;
  const H = axes.height;
  if (out.length < W * H) throw new Error('extractSlice: output buffer too small');
  const base = slice * sn;
  const stepX = axes.uFlip ? -su : su;
  const startX = axes.uFlip ? (W - 1) * su : 0;
  let o = 0;
  for (let y = 0; y < H; y++) {
    const iv = axes.vFlip ? H - 1 - y : y;
    let p = base + iv * sv + startX;
    for (let x = 0; x < W; x++) {
      out[o++] = data[p];
      p += stepX;
    }
  }
}

/** Linear voxel index of display pixel (x, y) on `slice`. */
export function displayPixelToIndex(dims: [number, number, number], axes: ViewAxes, x: number, y: number, slice: number): number {
  const strides = [1, dims[0], dims[0] * dims[1]];
  const iu = axes.uFlip ? axes.width - 1 - x : x;
  const iv = axes.vFlip ? axes.height - 1 - y : y;
  return iu * strides[axes.uAxis] + iv * strides[axes.vAxis] + slice * strides[axes.normalAxis];
}
