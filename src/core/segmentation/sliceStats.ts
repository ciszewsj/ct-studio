/**
 * The mask on one slice of a view: where its centre is, for "Find centre" (centre of the mask on
 * the slice being looked at, not of the whole 3D mask).
 */
export type Ijk = [number, number, number];

export interface SectionRegion {
  label: number;
  /** Continuous voxel index of the section's centre (normal axis = the slice). */
  centroid: Ijk;
  min: Ijk;
  max: Ijk;
  /** Voxel of the label nearest to the centre (in mm), on the slice. */
  inside: Ijk;
  count: number;
}

interface Acc {
  n: number;
  su: number;
  sv: number;
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

/**
 * Per-label sections on slice `slice` of axis `normal`; `uAxis`/`vAxis` are the in-plane axes.
 * With `near` (a voxel), the label whose section centre is closest to it (in mm) is returned;
 * otherwise the largest section. Null when the slice has no labelled voxel.
 */
export function sectionOnSlice(
  labels: Uint8Array,
  dims: readonly number[],
  spacing: readonly number[],
  normal: number,
  slice: number,
  near?: readonly number[],
  onlyLabel?: number,
): SectionRegion | null {
  if (slice < 0 || slice >= dims[normal]) return null;
  const [uAxis, vAxis] = [0, 1, 2].filter((a) => a !== normal);
  const stride = [1, dims[0], dims[0] * dims[1]];
  const acc = new Map<number, Acc>();
  const base = slice * stride[normal];
  for (let v = 0; v < dims[vAxis]; v++) {
    const row = base + v * stride[vAxis];
    for (let u = 0; u < dims[uAxis]; u++) {
      const l = labels[row + u * stride[uAxis]];
      if (!l || (onlyLabel && l !== onlyLabel)) continue;
      let a = acc.get(l);
      if (!a) acc.set(l, (a = { n: 0, su: 0, sv: 0, minU: u, maxU: u, minV: v, maxV: v }));
      a.n++;
      a.su += u;
      a.sv += v;
      if (u < a.minU) a.minU = u;
      if (u > a.maxU) a.maxU = u;
      if (v < a.minV) a.minV = v;
      if (v > a.maxV) a.maxV = v;
    }
  }
  if (!acc.size) return null;
  const su = spacing[uAxis];
  const sv = spacing[vAxis];
  let best: [number, Acc] | null = null;
  let bestScore = Infinity;
  for (const [l, a] of acc) {
    const cu = a.su / a.n;
    const cv = a.sv / a.n;
    const score = near ? ((cu - near[uAxis]) * su) ** 2 + ((cv - near[vAxis]) * sv) ** 2 : -a.n;
    if (score < bestScore) {
      bestScore = score;
      best = [l, a];
    }
  }
  const [label, a] = best!;
  const cu = a.su / a.n;
  const cv = a.sv / a.n;
  // nearest voxel of the label to the centre (a crescent's centre can lie outside it)
  let iu = Math.round(cu);
  let iv = Math.round(cv);
  let bestD = Infinity;
  for (let v = a.minV; v <= a.maxV; v++) {
    const row = base + v * stride[vAxis];
    for (let u = a.minU; u <= a.maxU; u++) {
      if (labels[row + u * stride[uAxis]] !== label) continue;
      const d = ((u - cu) * su) ** 2 + ((v - cv) * sv) ** 2;
      if (d < bestD) {
        bestD = d;
        iu = u;
        iv = v;
      }
    }
  }
  const mk = (u: number, v: number): Ijk => {
    const p: Ijk = [0, 0, 0];
    p[normal] = slice;
    p[uAxis] = u;
    p[vAxis] = v;
    return p;
  };
  return { label, centroid: mk(cu, cv), min: mk(a.minU, a.minV), max: mk(a.maxU, a.maxV), inside: mk(iu, iv), count: a.n };
}

/** The slice nearest to `slice` (itself included) that holds a labelled voxel, or -1. */
export function nearestLabelledSlice(labels: Uint8Array, dims: readonly number[], normal: number, slice: number, onlyLabel?: number): number {
  const [uAxis, vAxis] = [0, 1, 2].filter((a) => a !== normal);
  const stride = [1, dims[0], dims[0] * dims[1]];
  const has = (s: number) => {
    const base = s * stride[normal];
    for (let v = 0; v < dims[vAxis]; v++) {
      const row = base + v * stride[vAxis];
      for (let u = 0; u < dims[uAxis]; u++) {
        const l = labels[row + u * stride[uAxis]];
        if (l && (!onlyLabel || l === onlyLabel)) return true;
      }
    }
    return false;
  };
  const n = dims[normal];
  for (let d = 0; d < n; d++) {
    if (slice - d >= 0 && slice - d < n && has(slice - d)) return slice - d;
    if (d && slice + d < n && slice + d >= 0 && has(slice + d)) return slice + d;
  }
  return -1;
}
