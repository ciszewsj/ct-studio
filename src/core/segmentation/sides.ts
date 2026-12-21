import { ijkToWorld, type ImageGeometry } from '../geometry/geometry';
import type { LabelStat } from './labelStats';

export type Side = 'left' | 'right';

/** "Left adrenal gland" → 'left'; names without a side → null. */
export function sideFromName(name: string): Side | null {
  const l = /\b(left|lew[aey]?)\b|(^|[_\s-])l($|[_\s-])/i.test(name);
  const r = /\b(right|praw[aey]?)\b|(^|[_\s-])r($|[_\s-])/i.test(name);
  return l === r ? null : l ? 'left' : 'right';
}

export interface SideCheck {
  /** Label value whose centroid is further to the patient's left / right. */
  leftmost: number;
  rightmost: number;
  /** Lateral distance between the two centroids (mm). */
  distanceMm: number;
  /** True when the names say the opposite of the positions. */
  swapped: boolean;
}

/**
 * Compare the names of a "left" and a "right" label with where their voxels are. Uses only the
 * relative position of the two centroids along the patient's left–right axis (LPS +x = left), so
 * it does not depend on where the patient lies on the table. Null when it cannot be decided.
 */
export function checkSides(g: ImageGeometry, stats: LabelStat[], names: Map<number, string>): SideCheck | null {
  const named = stats
    .map((s) => ({ s, side: sideFromName(names.get(s.label) ?? '') }))
    .filter((x): x is { s: LabelStat; side: Side } => x.side !== null);
  const left = named.filter((x) => x.side === 'left');
  const right = named.filter((x) => x.side === 'right');
  if (left.length !== 1 || right.length !== 1) return null;
  const xl = ijkToWorld(g, left[0].s.centroid)[0];
  const xr = ijkToWorld(g, right[0].s.centroid)[0];
  const leftmost = xl >= xr ? left[0].s.label : right[0].s.label;
  return {
    leftmost,
    rightmost: leftmost === left[0].s.label ? right[0].s.label : left[0].s.label,
    distanceMm: Math.abs(xl - xr),
    swapped: xl < xr,
  };
}
