import {
  type Mat3,
  type Mat4,
  type Vec3,
  affineFrom,
  col3,
  dot,
  fromColumns3,
  invertAffine4,
  linearPart,
  maxAbsDiff,
  mul4p,
  norm,
  orthonormalize3,
  translationPart,
} from './mat';

/**
 * Geometry of a voxel grid in LPS world space (DICOM / ITK / SimpleITK convention).
 *
 * - `dims`      number of voxels along i, j, k (i varies fastest in memory)
 * - `spacing`   voxel size in mm along i, j, k (always > 0)
 * - `origin`    LPS position (mm) of the centre of voxel (0, 0, 0)
 * - `direction` row-major 3×3 whose COLUMNS are the unit LPS directions of i, j, k
 *               (identical meaning to SimpleITK `GetDirection()`)
 */
export interface ImageGeometry {
  dims: [number, number, number];
  spacing: Vec3;
  origin: Vec3;
  direction: Mat3;
}

export const LPS_FROM_RAS: Mat3 = [-1, 0, 0, 0, -1, 0, 0, 0, 1];

export function voxelCount(g: ImageGeometry): number {
  return g.dims[0] * g.dims[1] * g.dims[2];
}

/** 4×4 affine mapping (i, j, k) → LPS mm. */
export function ijkToWorldMatrix(g: ImageGeometry): Mat4 {
  const d = g.direction;
  const s = g.spacing;
  return affineFrom(
    [d[0] * s[0], d[1] * s[1], d[2] * s[2], d[3] * s[0], d[4] * s[1], d[5] * s[2], d[6] * s[0], d[7] * s[1], d[8] * s[2]],
    g.origin,
  );
}

export function worldToIjkMatrix(g: ImageGeometry): Mat4 {
  return invertAffine4(ijkToWorldMatrix(g));
}

export function ijkToWorld(g: ImageGeometry, ijk: Vec3): Vec3 {
  return mul4p(ijkToWorldMatrix(g), ijk);
}

export function worldToIjk(g: ImageGeometry, p: Vec3): Vec3 {
  return mul4p(worldToIjkMatrix(g), p);
}

export function lpsToRas(p: Vec3): Vec3 {
  return [-p[0], -p[1], p[2]];
}
export const rasToLps = lpsToRas;

export interface GeometryFromAffineResult {
  geometry: ImageGeometry;
  /** True if the 3×3 part had to be orthonormalised (shear or non-orthogonal axes). */
  orthonormalized: boolean;
  /** Largest absolute deviation of the dot products of normalised columns from orthogonality. */
  shear: number;
}

/**
 * Split a voxel→world affine (any world convention, already in LPS here) into
 * spacing (column norms), direction (normalised columns) and origin.
 */
export function geometryFromAffine(affineLps: Mat4, dims: [number, number, number]): GeometryFromAffineResult {
  const lin = linearPart(affineLps);
  const c0 = col3(lin, 0);
  const c1 = col3(lin, 1);
  const c2 = col3(lin, 2);
  const spacing: Vec3 = [norm(c0), norm(c1), norm(c2)];
  if (spacing.some((s) => !(s > 0) || !Number.isFinite(s))) {
    throw new Error(`Invalid voxel spacing derived from affine: ${spacing.join(', ')}`);
  }
  const n0: Vec3 = [c0[0] / spacing[0], c0[1] / spacing[0], c0[2] / spacing[0]];
  const n1: Vec3 = [c1[0] / spacing[1], c1[1] / spacing[1], c1[2] / spacing[1]];
  const n2: Vec3 = [c2[0] / spacing[2], c2[1] / spacing[2], c2[2] / spacing[2]];
  const shear = Math.max(Math.abs(dot(n0, n1)), Math.abs(dot(n0, n2)), Math.abs(dot(n1, n2)));
  let direction = fromColumns3(n0, n1, n2);
  let orthonormalized = false;
  if (shear > 1e-6) {
    direction = orthonormalize3(direction);
    orthonormalized = true;
  }
  const z = (v: number) => v + 0; // normalise −0 to 0
  const t = translationPart(affineLps);
  return {
    geometry: { dims, spacing, origin: [z(t[0]), z(t[1]), z(t[2])], direction: direction.map(z) },
    orthonormalized,
    shear,
  };
}

export interface GeometryTolerance {
  /** mm, for origin */
  origin: number;
  /** relative, for spacing */
  spacing: number;
  /** absolute, for direction cosines */
  direction: number;
}

export const DEFAULT_TOLERANCE: GeometryTolerance = { origin: 1e-3, spacing: 1e-4, direction: 1e-4 };

export interface GeometryComparison {
  sameDims: boolean;
  originDiff: number;
  spacingRelDiff: number;
  directionDiff: number;
  equal: boolean;
}

export function compareGeometry(
  a: ImageGeometry,
  b: ImageGeometry,
  tol: GeometryTolerance = DEFAULT_TOLERANCE,
): GeometryComparison {
  const sameDims = a.dims[0] === b.dims[0] && a.dims[1] === b.dims[1] && a.dims[2] === b.dims[2];
  const originDiff = maxAbsDiff(a.origin, b.origin);
  let spacingRelDiff = 0;
  for (let i = 0; i < 3; i++) spacingRelDiff = Math.max(spacingRelDiff, Math.abs(a.spacing[i] - b.spacing[i]) / a.spacing[i]);
  const directionDiff = maxAbsDiff(a.direction, b.direction);
  return {
    sameDims,
    originDiff,
    spacingRelDiff,
    directionDiff,
    equal: sameDims && originDiff <= tol.origin && spacingRelDiff <= tol.spacing && directionDiff <= tol.direction,
  };
}

/** Linear voxel index for (i, j, k). */
export function linearIndex(dims: [number, number, number], i: number, j: number, k: number): number {
  return i + dims[0] * (j + dims[1] * k);
}

export function insideGrid(dims: [number, number, number], i: number, j: number, k: number): boolean {
  return i >= 0 && j >= 0 && k >= 0 && i < dims[0] && j < dims[1] && k < dims[2];
}

export function cloneGeometry(g: ImageGeometry): ImageGeometry {
  return {
    dims: [...g.dims] as [number, number, number],
    spacing: [...g.spacing] as Vec3,
    origin: [...g.origin] as Vec3,
    direction: [...g.direction],
  };
}
