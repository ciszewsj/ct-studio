import { type ImageGeometry, compareGeometry, ijkToWorldMatrix, worldToIjkMatrix } from '../geometry/geometry';
import { mul4 } from '../geometry/mat';
import type { RawArray } from '../imaging/decoded';
import { allocate } from '../imaging/volume';

export interface LabelMapImport {
  labels: Uint8Array;
  /** Distinct non-zero label values present (after resampling). */
  values: number[];
  resampled: boolean;
  warnings: string[];
}

/**
 * Convert decoded segmentation values to a Uint8 label map on the reference grid.
 * Identical geometry → direct copy; otherwise nearest-neighbour resampling in world space
 * (exact for grids that differ only by axis permutation/flips, e.g. RAS-reoriented exports).
 */
export function toReferenceLabelMap(
  data: RawArray,
  slope: number,
  inter: number,
  source: ImageGeometry,
  reference: ImageGeometry,
): LabelMapImport {
  const warnings: string[] = [];
  const n = data.length;
  // 1. values → uint8 in source grid
  const src = allocate(Uint8Array, n, 'segmentation');
  let nonIntegral = 0;
  for (let i = 0; i < n; i++) {
    const v = data[i] * slope + inter;
    const r = Math.round(v);
    if (r !== v) nonIntegral++;
    if (r < 0 || r > 255) throw new Error(`Segmentation contains label value ${v}; only 0–255 is supported.`);
    src[i] = r;
  }
  if (nonIntegral) warnings.push(`${nonIntegral} voxel(s) had non-integer values and were rounded to the nearest label.`);

  // 2. geometry
  const cmp = compareGeometry(source, reference);
  let labels: Uint8Array;
  let resampled = false;
  if (cmp.equal) {
    labels = src;
  } else {
    resampled = true;
    labels = resampleNearest(src, source, reference);
    const reason = !cmp.sameDims
      ? `dimensions ${source.dims.join('×')} vs ${reference.dims.join('×')}`
      : `origin Δ ${cmp.originDiff.toFixed(3)} mm, spacing Δ ${(cmp.spacingRelDiff * 100).toFixed(3)} %, direction Δ ${cmp.directionDiff.toExponential(1)}`;
    warnings.push(`Segmentation grid differs from the image (${reason}); resampled to the image grid (nearest neighbour).`);
  }
  const present = new Uint8Array(256);
  for (let i = 0; i < labels.length; i++) present[labels[i]] = 1;
  const values: number[] = [];
  for (let v = 1; v < 256; v++) if (present[v]) values.push(v);
  if (resampled && values.length === 0) {
    let any = false;
    for (let i = 0; i < src.length; i++)
      if (src[i]) {
        any = true;
        break;
      }
    if (any) throw new Error('The segmentation does not overlap the image (no labelled voxel falls inside the image grid).');
  }
  return { labels, values, resampled, warnings };
}

/** Nearest-neighbour resampling of a label map from grid `src` to grid `dst` (world space). */
export function resampleNearest(data: Uint8Array, src: ImageGeometry, dst: ImageGeometry): Uint8Array {
  const m = mul4(worldToIjkMatrix(src), ijkToWorldMatrix(dst)); // dst ijk → src ijk
  const [nx, ny, nz] = dst.dims;
  const [sx, sy, sz] = src.dims;
  const out = allocate(Uint8Array, nx * ny * nz, 'resampled segmentation');
  const eps = 1e-6; // half-voxel ties round consistently
  let o = 0;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      let x = m[1] * j + m[2] * k + m[3];
      let y = m[5] * j + m[6] * k + m[7];
      let z = m[9] * j + m[10] * k + m[11];
      for (let i = 0; i < nx; i++, o++) {
        const ii = Math.floor(x + 0.5 + eps);
        const jj = Math.floor(y + 0.5 + eps);
        const kk = Math.floor(z + 0.5 + eps);
        if (ii >= 0 && jj >= 0 && kk >= 0 && ii < sx && jj < sy && kk < sz) out[o] = data[ii + sx * (jj + sy * kk)];
        x += m[0];
        y += m[4];
        z += m[8];
      }
    }
  }
  return out;
}
