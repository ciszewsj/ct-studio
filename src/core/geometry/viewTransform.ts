/**
 * 2D transform between display-image pixel coordinates and screen (canvas CSS px, y down).
 *
 *   screen = T(centre + pan) · F(flipH, flipV) · R(quarterTurns) · S(scale) · A(su, sv) · T(−W/2, −H/2) · p
 *
 * where p are continuous display pixel coordinates (pixel x covers [x, x+1)), A gives the physical
 * pixel aspect (mm), S is px per mm, R rotates by 90° steps clockwise and F flips on screen.
 */

/** 2D homogeneous 3×3, row-major. */
export type Mat2h = [number, number, number, number, number, number, number, number, number];

export interface ViewTransformState {
  /** Zoom relative to "fit to viewport" (1 = fit). */
  zoom: number;
  /** Pan in screen CSS px. */
  panX: number;
  panY: number;
  /** Clockwise quarter turns, 0..3. */
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

export const DEFAULT_VIEW_TRANSFORM: ViewTransformState = {
  zoom: 1,
  panX: 0,
  panY: 0,
  rotation: 0,
  flipH: false,
  flipV: false,
};

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ImageFrame {
  width: number;
  height: number;
  pixelSpacing: [number, number];
}

const FIT_MARGIN = 0.96;

function mul(a: Mat2h, b: Mat2h): Mat2h {
  const r = new Array(9) as Mat2h;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return r;
}

function translate(x: number, y: number): Mat2h {
  return [1, 0, x, 0, 1, y, 0, 0, 1];
}
function scale(sx: number, sy: number): Mat2h {
  return [sx, 0, 0, 0, sy, 0, 0, 0, 1];
}
function rotateQuarter(q: number): Mat2h {
  const n = ((q % 4) + 4) % 4;
  // clockwise on a y-down screen: (x, y) → (−y, x) for one quarter turn
  switch (n) {
    case 1:
      return [0, -1, 0, 1, 0, 0, 0, 0, 1];
    case 2:
      return [-1, 0, 0, 0, -1, 0, 0, 0, 1];
    case 3:
      return [0, 1, 0, -1, 0, 0, 0, 0, 1];
    default:
      return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
}

/** px per mm at zoom = 1. */
export function fitScale(vp: ViewportSize, img: ImageFrame, rotation: number): number {
  const wmm = img.width * img.pixelSpacing[0];
  const hmm = img.height * img.pixelSpacing[1];
  const rotated = ((rotation % 2) + 2) % 2 === 1;
  const ew = rotated ? hmm : wmm;
  const eh = rotated ? wmm : hmm;
  if (ew <= 0 || eh <= 0 || vp.width <= 0 || vp.height <= 0) return 1;
  return Math.min(vp.width / ew, vp.height / eh) * FIT_MARGIN;
}

export function displayToScreenMatrix(vp: ViewportSize, img: ImageFrame, t: ViewTransformState): Mat2h {
  const s = fitScale(vp, img, t.rotation) * t.zoom;
  let m = translate(-img.width / 2, -img.height / 2);
  m = mul(scale(img.pixelSpacing[0], img.pixelSpacing[1]), m);
  m = mul(scale(s, s), m);
  m = mul(rotateQuarter(t.rotation), m);
  m = mul(scale(t.flipH ? -1 : 1, t.flipV ? -1 : 1), m);
  m = mul(translate(vp.width / 2 + t.panX, vp.height / 2 + t.panY), m);
  return m;
}

export function invert2h(m: Mat2h): Mat2h {
  const det = m[0] * m[4] - m[1] * m[3];
  if (Math.abs(det) < 1e-20) throw new Error('Singular 2D transform');
  const a = m[4] / det;
  const b = -m[1] / det;
  const c = -m[3] / det;
  const d = m[0] / det;
  return [a, b, -(a * m[2] + b * m[5]), c, d, -(c * m[2] + d * m[5]), 0, 0, 1];
}

export function screenToDisplayMatrix(vp: ViewportSize, img: ImageFrame, t: ViewTransformState): Mat2h {
  return invert2h(displayToScreenMatrix(vp, img, t));
}

export function apply2h(m: Mat2h, x: number, y: number): [number, number] {
  return [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
}

/** Direction (no translation). */
export function applyDir2h(m: Mat2h, x: number, y: number): [number, number] {
  return [m[0] * x + m[1] * y, m[3] * x + m[4] * y];
}

/** Screen px per mm for the current transform. */
export function pixelsPerMm(vp: ViewportSize, img: ImageFrame, t: ViewTransformState): number {
  return fitScale(vp, img, t.rotation) * t.zoom;
}

/**
 * Zoom about a screen point so that the image point under the cursor stays fixed.
 */
export function zoomAt(
  vp: ViewportSize,
  t: ViewTransformState,
  screenX: number,
  screenY: number,
  factor: number,
): ViewTransformState {
  const zoom = Math.min(64, Math.max(0.05, t.zoom * factor));
  const real = zoom / t.zoom;
  // screen point p relative to centre+pan scales by `real`
  const cx = vp.width / 2 + t.panX;
  const cy = vp.height / 2 + t.panY;
  const panX = t.panX + (screenX - cx) * (1 - real);
  const panY = t.panY + (screenY - cy) * (1 - real);
  return { ...t, zoom, panX, panY };
}
