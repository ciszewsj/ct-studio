import type { ImageGeometry } from './geometry';
import { type Vec3, col3 } from './mat';
import { type AxisIndex, closestAxisMapping, directionLetters } from './orientation';

export type ViewType = 'axial' | 'coronal' | 'sagittal';
export const VIEW_TYPES: ViewType[] = ['axial', 'coronal', 'sagittal'];

/**
 * Radiological screen conventions, expressed as LPS world axes:
 * `right` = world axis + sign shown towards screen right, `down` = towards screen bottom.
 */
const SCREEN_CONVENTION: Record<ViewType, { right: [AxisIndex, 1 | -1]; down: [AxisIndex, 1 | -1] }> = {
  axial: { right: [0, 1], down: [1, 1] }, // right → patient Left, down → Posterior
  coronal: { right: [0, 1], down: [2, -1] }, // right → patient Left, down → Inferior
  sagittal: { right: [1, 1], down: [2, -1] }, // right → Posterior, down → Inferior
};

/**
 * How a view displays an index-space plane of the volume.
 * Display pixel (x, y) — x to the right, y down — corresponds to voxel
 *   ijk[uAxis] = uFlip ? width − 1 − x : x
 *   ijk[vAxis] = vFlip ? height − 1 − y : y
 *   ijk[normalAxis] = slice index
 */
export interface ViewAxes {
  view: ViewType;
  normalAxis: AxisIndex;
  uAxis: AxisIndex;
  vAxis: AxisIndex;
  uFlip: boolean;
  vFlip: boolean;
  /** Display image width/height in pixels (= voxels). */
  width: number;
  height: number;
  /** Physical size of a display pixel in mm (along x, along y). */
  pixelSpacing: [number, number];
  /** Number of slices along the normal axis. */
  sliceCount: number;
  /** Slice spacing in mm. */
  sliceSpacing: number;
}

export function computeViewAxes(g: ImageGeometry, view: ViewType): ViewAxes {
  const m = closestAxisMapping(g.direction);
  const conv = SCREEN_CONVENTION[view];
  const uAxis = m.indexAxis[conv.right[0]];
  const vAxis = m.indexAxis[conv.down[0]];
  const normalAxis = (3 - uAxis - vAxis) as AxisIndex;
  return {
    view,
    normalAxis,
    uAxis,
    vAxis,
    uFlip: m.sign[uAxis] !== conv.right[1],
    vFlip: m.sign[vAxis] !== conv.down[1],
    width: g.dims[uAxis],
    height: g.dims[vAxis],
    pixelSpacing: [g.spacing[uAxis], g.spacing[vAxis]],
    sliceCount: g.dims[normalAxis],
    sliceSpacing: g.spacing[normalAxis],
  };
}

/** Integer display pixel → voxel index. */
export function displayToIjk(a: ViewAxes, x: number, y: number, slice: number): Vec3 {
  const ijk: Vec3 = [0, 0, 0];
  ijk[a.uAxis] = a.uFlip ? a.width - 1 - x : x;
  ijk[a.vAxis] = a.vFlip ? a.height - 1 - y : y;
  ijk[a.normalAxis] = slice;
  return ijk;
}

/**
 * Continuous display coordinates (pixel x covers [x, x+1)) → continuous voxel index
 * (voxel centres at integers).
 */
export function displayToContinuousIjk(a: ViewAxes, xc: number, yc: number, slice: number): Vec3 {
  const ijk: Vec3 = [0, 0, 0];
  ijk[a.uAxis] = a.uFlip ? a.width - 0.5 - xc : xc - 0.5;
  ijk[a.vAxis] = a.vFlip ? a.height - 0.5 - yc : yc - 0.5;
  ijk[a.normalAxis] = slice;
  return ijk;
}

/** Voxel index → integer display pixel (x, y) and slice. */
export function ijkToDisplay(a: ViewAxes, ijk: Vec3): { x: number; y: number; slice: number } {
  const iu = ijk[a.uAxis];
  const iv = ijk[a.vAxis];
  return {
    x: a.uFlip ? a.width - 1 - iu : iu,
    y: a.vFlip ? a.height - 1 - iv : iv,
    slice: ijk[a.normalAxis],
  };
}

/**
 * LPS world direction of display +x and display +y (unit vectors of the index axes,
 * flipped as displayed). Used for orientation markers.
 */
export function displayWorldDirections(g: ImageGeometry, a: ViewAxes): { x: Vec3; y: Vec3 } {
  const cu = col3(g.direction, a.uAxis);
  const cv = col3(g.direction, a.vAxis);
  const su = a.uFlip ? -1 : 1;
  const sv = a.vFlip ? -1 : 1;
  return { x: [cu[0] * su, cu[1] * su, cu[2] * su], y: [cv[0] * sv, cv[1] * sv, cv[2] * sv] };
}

/**
 * Orientation marker letters for a screen direction given in display axes
 * (dx, dy), e.g. (1, 0) = towards display right.
 */
export function markerForDisplayDirection(g: ImageGeometry, a: ViewAxes, dx: number, dy: number): string {
  const d = displayWorldDirections(g, a);
  const v: Vec3 = [d.x[0] * dx + d.y[0] * dy, d.x[1] * dx + d.y[1] * dy, d.x[2] * dx + d.y[2] * dy];
  return directionLetters(v);
}
