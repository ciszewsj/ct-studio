import type { Vec3 } from '../geometry/mat';

export interface LabelStat {
  label: number;
  /** Voxel count. */
  count: number;
  /** count × voxel volume. */
  volumeMm3: number;
  /** Mean voxel index (continuous ijk). */
  centroid: Vec3;
  /** Inclusive bounding box in voxel indices. */
  min: [number, number, number];
  max: [number, number, number];
  /**
   * Voxel of this label nearest (in mm) to the centroid. For curved shapes such as an adrenal
   * gland the centroid itself can lie outside the label; this point never does.
   */
  inside: [number, number, number];
}

/**
 * Per-label voxel count, volume, centroid and bounding box in one pass over the label map.
 * Labels absent from the map are not returned. Order: ascending label value.
 */
export function computeLabelStats(labels: Uint8Array, dims: [number, number, number], spacing: Vec3): LabelStat[] {
  const [nx, ny, nz] = dims;
  if (labels.length !== nx * ny * nz) throw new Error(`computeLabelStats: ${labels.length} values for ${nx}×${ny}×${nz} voxels`);
  const count = new Float64Array(256);
  const sx = new Float64Array(256);
  const sy = new Float64Array(256);
  const sz = new Float64Array(256);
  const lo = new Int32Array(256 * 3).fill(2 ** 30);
  const hi = new Int32Array(256 * 3).fill(-1);
  let p = 0;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++, p++) {
        const v = labels[p];
        if (v === 0) continue;
        count[v]++;
        sx[v] += i;
        sy[v] += j;
        sz[v] += k;
        const b = v * 3;
        if (i < lo[b]) lo[b] = i;
        if (i > hi[b]) hi[b] = i;
        if (j < lo[b + 1]) lo[b + 1] = j;
        if (j > hi[b + 1]) hi[b + 1] = j;
        if (k < lo[b + 2]) lo[b + 2] = k;
        if (k > hi[b + 2]) hi[b + 2] = k;
      }
    }
  }
  const voxelMm3 = spacing[0] * spacing[1] * spacing[2];
  const out: LabelStat[] = [];
  for (let v = 1; v < 256; v++) {
    const c = count[v];
    if (!c) continue;
    const b = v * 3;
    const centroid: Vec3 = [sx[v] / c, sy[v] / c, sz[v] / c];
    const min: [number, number, number] = [lo[b], lo[b + 1], lo[b + 2]];
    const max: [number, number, number] = [hi[b], hi[b + 1], hi[b + 2]];
    out.push({ label: v, count: c, volumeMm3: c * voxelMm3, centroid, min, max, inside: nearestVoxelOfLabel(labels, dims, spacing, v, centroid, min, max) });
  }
  return out;
}

/** Voxel with value `v` inside the box [min, max] nearest (in mm) to `p`. */
function nearestVoxelOfLabel(labels: Uint8Array, dims: [number, number, number], spacing: Vec3, v: number, p: Vec3, min: [number, number, number], max: [number, number, number]): [number, number, number] {
  const [nx, ny] = dims;
  let best = Infinity;
  let bi = min[0];
  let bj = min[1];
  let bk = min[2];
  for (let k = min[2]; k <= max[2]; k++) {
    const dz = (k - p[2]) * spacing[2];
    const dz2 = dz * dz;
    if (dz2 >= best) continue;
    for (let j = min[1]; j <= max[1]; j++) {
      const dy = (j - p[1]) * spacing[1];
      const dyz = dy * dy + dz2;
      if (dyz >= best) continue;
      const row = nx * (j + ny * k);
      for (let i = min[0]; i <= max[0]; i++) {
        if (labels[row + i] !== v) continue;
        const dx = (i - p[0]) * spacing[0];
        const d = dx * dx + dyz;
        if (d < best) {
          best = d;
          bi = i;
          bj = j;
          bk = k;
        }
      }
    }
  }
  return [bi, bj, bk];
}

/**
 * Bounding box and count-weighted centroid of several labels together, or null if none. `inside`
 * is the labels' own inside point nearest to the common centroid (a voxel of the mask).
 */
export function unionOfStats(stats: LabelStat[], spacing: Vec3 = [1, 1, 1]): { centroid: Vec3; min: [number, number, number]; max: [number, number, number]; count: number; inside: [number, number, number] } | null {
  if (!stats.length) return null;
  let n = 0;
  const c: Vec3 = [0, 0, 0];
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const s of stats) {
    n += s.count;
    for (let a = 0; a < 3; a++) {
      c[a] += s.centroid[a] * s.count;
      min[a] = Math.min(min[a], s.min[a]);
      max[a] = Math.max(max[a], s.max[a]);
    }
  }
  const centroid: Vec3 = [c[0] / n, c[1] / n, c[2] / n];
  const dist = (q: Vec3) => (q[0] - centroid[0]) ** 2 * spacing[0] ** 2 + (q[1] - centroid[1]) ** 2 * spacing[1] ** 2 + (q[2] - centroid[2]) ** 2 * spacing[2] ** 2;
  const inside = stats.reduce((a, s) => (dist(s.inside) < dist(a.inside) ? s : a)).inside;
  return { centroid, min, max, count: n, inside };
}
