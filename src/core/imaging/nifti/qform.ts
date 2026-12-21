import type { Mat3 } from '../../geometry/mat';
import { det3, orthonormalize3 } from '../../geometry/mat';

/**
 * Rotation matrix (row-major) from NIfTI quaternion parameters (b, c, d), a derived.
 * Follows nifti1_io.c `nifti_quatern_to_mat44`.
 */
export function quaternToRotation(b: number, c: number, d: number): Mat3 {
  let a = 1 - (b * b + c * c + d * d);
  if (a < 1e-7) {
    // special case: 180° rotation, renormalise b, c, d
    a = 1 / Math.sqrt(b * b + c * c + d * d);
    b *= a;
    c *= a;
    d *= a;
    a = 0;
  } else {
    a = Math.sqrt(a);
  }
  return [
    a * a + b * b - c * c - d * d,
    2 * (b * c - a * d),
    2 * (b * d + a * c),
    2 * (b * c + a * d),
    a * a + c * c - b * b - d * d,
    2 * (c * d - a * b),
    2 * (b * d - a * c),
    2 * (c * d + a * b),
    a * a + d * d - c * c - b * b,
  ];
}

export interface QuaternResult {
  b: number;
  c: number;
  d: number;
  /** +1 or −1: pixdim[0]. */
  qfac: number;
}

/**
 * Quaternion + qfac for an orthonormal (possibly improper) rotation matrix,
 * following nifti1_io.c `nifti_mat44_to_quatern`.
 */
export function rotationToQuatern(rIn: Mat3): QuaternResult {
  const r = orthonormalize3(rIn);
  let qfac = 1;
  if (det3(r) < 0) {
    qfac = -1;
    r[2] = -r[2];
    r[5] = -r[5];
    r[8] = -r[8];
  }
  const r11 = r[0], r12 = r[1], r13 = r[2];
  const r21 = r[3], r22 = r[4], r23 = r[5];
  const r31 = r[6], r32 = r[7], r33 = r[8];
  let a = r11 + r22 + r33 + 1;
  let b: number, c: number, d: number;
  if (a > 0.5) {
    a = 0.5 * Math.sqrt(a);
    b = (0.25 * (r32 - r23)) / a;
    c = (0.25 * (r13 - r31)) / a;
    d = (0.25 * (r21 - r12)) / a;
  } else {
    const xd = 1 + r11 - (r22 + r33);
    const yd = 1 + r22 - (r11 + r33);
    const zd = 1 + r33 - (r11 + r22);
    if (xd > 1) {
      b = 0.5 * Math.sqrt(xd);
      c = (0.25 * (r12 + r21)) / b;
      d = (0.25 * (r13 + r31)) / b;
      a = (0.25 * (r32 - r23)) / b;
    } else if (yd > 1) {
      c = 0.5 * Math.sqrt(yd);
      b = (0.25 * (r12 + r21)) / c;
      d = (0.25 * (r23 + r32)) / c;
      a = (0.25 * (r13 - r31)) / c;
    } else {
      d = 0.5 * Math.sqrt(zd);
      b = (0.25 * (r13 + r31)) / d;
      c = (0.25 * (r23 + r32)) / d;
      a = (0.25 * (r21 - r12)) / d;
    }
    if (a < 0) {
      b = -b;
      c = -c;
      d = -d;
    }
  }
  return { b, c, d, qfac };
}
