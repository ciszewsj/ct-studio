/**
 * Minimal linear algebra for 3-vectors, 3×3 and 4×4 matrices.
 * Matrices are stored row-major in plain number arrays: m[r * n + c].
 */

export type Vec3 = [number, number, number];
/** 3×3 row-major. */
export type Mat3 = number[];
/** 4×4 row-major. */
export type Mat4 = number[];

export const identity3 = (): Mat3 => [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const identity4 = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function vadd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function vsub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function vscale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function norm(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
export function normalize(a: Vec3): Vec3 {
  const n = norm(a);
  if (n === 0) throw new Error('Cannot normalize a zero vector');
  return [a[0] / n, a[1] / n, a[2] / n];
}

/** Column c of a row-major 3×3 matrix. */
export function col3(m: Mat3, c: number): Vec3 {
  return [m[c], m[3 + c], m[6 + c]];
}
/** Build a row-major 3×3 matrix from three column vectors. */
export function fromColumns3(c0: Vec3, c1: Vec3, c2: Vec3): Mat3 {
  return [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]];
}

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const r = new Array<number>(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return r;
}

export function mul3v(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function transpose3(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function det3(m: Mat3): number {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

export function invert3(m: Mat3): Mat3 {
  const d = det3(m);
  if (Math.abs(d) < 1e-15) throw new Error('Singular 3×3 matrix');
  const inv = 1 / d;
  return [
    (m[4] * m[8] - m[5] * m[7]) * inv,
    (m[2] * m[7] - m[1] * m[8]) * inv,
    (m[1] * m[5] - m[2] * m[4]) * inv,
    (m[5] * m[6] - m[3] * m[8]) * inv,
    (m[0] * m[8] - m[2] * m[6]) * inv,
    (m[2] * m[3] - m[0] * m[5]) * inv,
    (m[3] * m[7] - m[4] * m[6]) * inv,
    (m[1] * m[6] - m[0] * m[7]) * inv,
    (m[0] * m[4] - m[1] * m[3]) * inv,
  ];
}

export function mul4(a: Mat4, b: Mat4): Mat4 {
  const r = new Array<number>(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[i * 4 + k] * b[k * 4 + j];
      r[i * 4 + j] = s;
    }
  }
  return r;
}

/** Apply a 4×4 affine to a point (w = 1). */
export function mul4p(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

/** Invert an affine 4×4 (last row 0 0 0 1). */
export function invertAffine4(m: Mat4): Mat4 {
  const r3 = invert3([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
  const t: Vec3 = [m[3], m[7], m[11]];
  const ti = mul3v(r3, t);
  return [r3[0], r3[1], r3[2], -ti[0], r3[3], r3[4], r3[5], -ti[1], r3[6], r3[7], r3[8], -ti[2], 0, 0, 0, 1];
}

/** Compose an affine from a 3×3 linear part and a translation. */
export function affineFrom(linear: Mat3, t: Vec3): Mat4 {
  return [
    linear[0], linear[1], linear[2], t[0],
    linear[3], linear[4], linear[5], t[1],
    linear[6], linear[7], linear[8], t[2],
    0, 0, 0, 1,
  ];
}

export function linearPart(m: Mat4): Mat3 {
  return [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
}
export function translationPart(m: Mat4): Vec3 {
  return [m[3], m[7], m[11]];
}

export function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Infinity;
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

/**
 * Closest orthonormal matrix (polar decomposition) via Newton iteration
 * R_{k+1} = (R_k + R_k^{-T}) / 2. Converges quadratically for well-conditioned input.
 */
export function orthonormalize3(m: Mat3): Mat3 {
  let r = m.slice();
  for (let it = 0; it < 50; it++) {
    const inv = transpose3(invert3(r));
    const next = r.map((v, i) => 0.5 * (v + inv[i]));
    if (maxAbsDiff(next, r) < 1e-13) return next;
    r = next;
  }
  return r;
}
