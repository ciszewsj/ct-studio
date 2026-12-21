import { type Mat3, type Vec3, col3 } from './mat';

/**
 * Anatomical letters for the positive direction of each LPS world axis
 * and for the negative direction.
 */
const POS_LETTER = ['L', 'P', 'S'] as const;
const NEG_LETTER = ['R', 'A', 'I'] as const;

export type AxisIndex = 0 | 1 | 2;

/**
 * Letter(s) for a direction in LPS space, e.g. [1,0,0] → "L", [0,-1,0] → "A".
 * For oblique directions secondary components larger than `secondaryThreshold`
 * are appended (e.g. "LA").
 */
export function directionLetters(v: Vec3, secondaryThreshold = 0.5): string {
  const order = [0, 1, 2].sort((a, b) => Math.abs(v[b]) - Math.abs(v[a]));
  let s = '';
  for (let n = 0; n < 3; n++) {
    const a = order[n];
    const c = v[a];
    if (n === 0 || Math.abs(c) >= secondaryThreshold) {
      if (Math.abs(c) < 1e-9) continue;
      s += c > 0 ? POS_LETTER[a] : NEG_LETTER[a];
    }
  }
  return s;
}

export interface AxisMapping {
  /** worldAxis[a] = LPS world axis (0=x/L, 1=y/P, 2=z/S) best aligned with index axis a. */
  worldAxis: [AxisIndex, AxisIndex, AxisIndex];
  /** sign[a] = +1 if index axis a points to the positive world axis, else −1. */
  sign: [1 | -1, 1 | -1, 1 | -1];
  /** indexAxis[w] = index axis mapped to world axis w (inverse permutation). */
  indexAxis: [AxisIndex, AxisIndex, AxisIndex];
}

const PERMUTATIONS: [AxisIndex, AxisIndex, AxisIndex][] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/**
 * Assign each index axis to a distinct world axis maximising the total |cosine|.
 * Robust for oblique acquisitions where two columns have the same dominant axis.
 */
export function closestAxisMapping(direction: Mat3): AxisMapping {
  let best = PERMUTATIONS[0];
  let bestScore = -Infinity;
  for (const p of PERMUTATIONS) {
    // p[a] = world axis for index axis a; direction[row=world][col=index]
    const score = Math.abs(direction[p[0] * 3 + 0]) + Math.abs(direction[p[1] * 3 + 1]) + Math.abs(direction[p[2] * 3 + 2]);
    if (score > bestScore + 1e-12) {
      bestScore = score;
      best = p;
    }
  }
  const sign = [0, 1, 2].map((a) => (direction[best[a] * 3 + a] >= 0 ? 1 : -1)) as [1 | -1, 1 | -1, 1 | -1];
  const indexAxis = [0, 0, 0] as [AxisIndex, AxisIndex, AxisIndex];
  for (let a = 0; a < 3; a++) indexAxis[best[a]] = a as AxisIndex;
  return { worldAxis: [...best] as [AxisIndex, AxisIndex, AxisIndex], sign, indexAxis };
}

/**
 * Orientation code of an image: the anatomical direction each index axis points TO,
 * e.g. identity direction → "LPS", NIfTI-style RAS+ grid → "RAS".
 * Same convention as nibabel `aff2axcodes` and DICOM.
 */
export function orientationCode(direction: Mat3): string {
  const m = closestAxisMapping(direction);
  return [0, 1, 2].map((a) => (m.sign[a] > 0 ? POS_LETTER[m.worldAxis[a]] : NEG_LETTER[m.worldAxis[a]])).join('');
}

/** Maximum angle (degrees) between an index axis and its closest world axis. */
export function obliquityDegrees(direction: Mat3): number {
  const m = closestAxisMapping(direction);
  let worst = 0;
  for (let a = 0; a < 3; a++) {
    const c = Math.min(1, Math.abs(col3(direction, a)[m.worldAxis[a]]));
    worst = Math.max(worst, (Math.acos(c) * 180) / Math.PI);
  }
  return worst;
}
