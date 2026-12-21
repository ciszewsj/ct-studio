import type { Vec3 } from '@/core/geometry/mat';
import { computeViewAxes, type ViewAxes } from '@/core/geometry/view';
import { apply2h, displayToScreenMatrix, fitScale, type ViewTransformState } from '@/core/geometry/viewTransform';
import { volumeRegistry } from '@/core/imaging/registry';
import type { LabelStat } from '@/core/segmentation/labelStats';
import { unionOfStats } from '@/core/segmentation/labelStats';
import { labelMapRegistry } from '@/core/segmentation/registry';
import { nearestLabelledSlice, sectionOnSlice } from '@/core/segmentation/sliceStats';
import { useSegStore } from '@/stores/segmentation';
import { useStudyStore } from '@/stores/studies';
import { useViewerStore, type ViewportState } from '@/stores/viewer';
import { runWorkerTask } from '@/workers/client';
import { getViewportController } from './Viewport';

export interface FocusRegion {
  /** Continuous voxel index of the centre. */
  centroid: Vec3;
  min: [number, number, number];
  max: [number, number, number];
  /** Voxel of the mask where the crosshair goes (default: the rounded centroid). */
  inside?: [number, number, number];
}

/** Transform that shows the continuous voxel index `c` in the middle of the viewport. */
function centredTransform(size: { width: number; height: number }, axes: ViewAxes, t: ViewTransformState, c: Vec3, zoom: number): ViewTransformState {
  const frame = { width: axes.width, height: axes.height, pixelSpacing: axes.pixelSpacing };
  // display coordinates of the centre (display pixel x covers [x, x+1))
  const cu = c[axes.uAxis];
  const cv = c[axes.vAxis];
  const xd = axes.uFlip ? axes.width - 0.5 - cu : cu + 0.5;
  const yd = axes.vFlip ? axes.height - 0.5 - cv : cv + 0.5;
  const t0 = { ...t, zoom, panX: 0, panY: 0 };
  const [sx, sy] = apply2h(displayToScreenMatrix(size, frame, t0), xd, yd);
  return { ...t0, panX: size.width / 2 - sx, panY: size.height / 2 - sy };
}

function forEachVisibleViewport(volumeId: string, fn: (vp: ViewportState, axes: ViewAxes, size: { width: number; height: number }) => ViewTransformState | null): void {
  const vol = volumeRegistry.get(volumeId);
  if (!vol) return;
  const vs = useViewerStore.getState();
  for (const vp of vs.viewports) {
    const ctrl = getViewportController(vp.id);
    if (!ctrl) continue;
    const size = ctrl.size;
    if (size.width < 4 || size.height < 4) continue;
    const t = fn(vp, computeViewAxes(vol.geometry, vp.view), size);
    if (t) vs.setTransform(vp.id, t);
  }
}

function clampCursor(volumeId: string, c: Vec3): Vec3 | null {
  const vol = volumeRegistry.get(volumeId);
  if (!vol) return null;
  return [0, 1, 2].map((a) => Math.max(0, Math.min(vol.geometry.dims[a] - 1, Math.round(c[a])))) as Vec3;
}

/**
 * Put the crosshair on the region's centre (a voxel of the mask) and centre every visible view on
 * it; zoom so that the whole region still fits in about `fill` of the view (zoom clamped to
 * [1, maxZoom]). Rotation and flips of each view are kept.
 */
export function focusOnRegion(volumeId: string, r: FocusRegion, fill = 0.45, maxZoom = 6): void {
  const cursor = clampCursor(volumeId, r.inside ?? r.centroid);
  if (!cursor) return;
  useViewerStore.getState().setCursor(volumeId, cursor);
  forEachVisibleViewport(volumeId, (vp, axes, size) => {
    const frame = { width: axes.width, height: axes.height, pixelSpacing: axes.pixelSpacing };
    // the view is centred on the crosshair, so the region must fit on both sides of it
    const half = (a: number) => Math.max(cursor[a] - r.min[a], r.max[a] - cursor[a]) + 0.5;
    const extU = 2 * half(axes.uAxis) * axes.pixelSpacing[0];
    const extV = 2 * half(axes.vAxis) * axes.pixelSpacing[1];
    const extentPx = Math.max(extU, extV, 1) * fitScale(size, frame, vp.transform.rotation); // at zoom 1
    const zoom = Math.max(1, Math.min(maxZoom, (fill * Math.min(size.width, size.height)) / extentPx));
    return centredTransform(size, axes, vp.transform, cursor, zoom);
  });
}

/** Pan every visible view (zoom kept) so that the crosshair is in its middle. */
export function centerOnCrosshair(volumeId = useStudyStore.getState().activeVolumeId, viewportId?: string): void {
  if (!volumeId) return;
  const cursor = useViewerStore.getState().cursors[volumeId];
  if (!cursor) return;
  forEachVisibleViewport(volumeId, (vp, axes, size) => (viewportId && vp.id !== viewportId ? null : centredTransform(size, axes, vp.transform, cursor, vp.transform.zoom)));
}

/** Segmentation to focus on: the given one, else the active one of the active volume. */
export function segmentationToFocus(segId?: string | null): string | null {
  if (segId) return segId;
  const vid = useStudyStore.getState().activeVolumeId;
  return vid ? (useSegStore.getState().activeByVolume[vid] ?? null) : null;
}

/**
 * Crosshair + zoom on a segmentation (all labels, or one label) using its current voxels.
 * Returns the label statistics, or null when there is nothing to show.
 */
export async function goToSegmentation(segId: string, label?: number): Promise<{ stats: LabelStat[]; found: boolean } | null> {
  const meta = useSegStore.getState().segmentations[segId];
  const labels = labelMapRegistry.get(segId);
  const vol = meta ? volumeRegistry.get(meta.volumeId) : undefined;
  if (!meta || !labels || !vol) return null;
  const stats = await runWorkerTask<LabelStat[]>({ type: 'labelStats', labels, dims: vol.geometry.dims, spacing: vol.geometry.spacing });
  const u = unionOfStats(label ? stats.filter((s) => s.label === label) : stats, vol.geometry.spacing);
  if (u) focusOnRegion(vol.id, u);
  return { stats, found: u !== null };
}

export interface SectionFocusResult {
  found: boolean;
  /** Slice moved to when the current slice had no mask (1-based, as displayed), else null. */
  movedTo: number | null;
  label?: number;
}

/**
 * "Find centre" in one view: the crosshair goes to the centre of the mask on the slice shown in
 * that view (when two labels are on the slice, the one nearest the crosshair); the slice stays
 * the same unless it holds no mask, then the nearest slice with mask is used. That view is
 * centred and zoomed to the section, the other views are centred on the new crosshair.
 */
export function focusOnSection(segId: string, viewportId: string, fill = 0.45, maxZoom = 8): SectionFocusResult {
  const meta = useSegStore.getState().segmentations[segId];
  const labels = labelMapRegistry.get(segId);
  const vol = meta ? volumeRegistry.get(meta.volumeId) : undefined;
  const vs = useViewerStore.getState();
  const vp = vs.viewports.find((v) => v.id === viewportId);
  const cursor = meta ? vs.cursors[meta.volumeId] : undefined;
  if (!meta || !labels || !vol || !vp || !cursor) return { found: false, movedTo: null };
  const g = vol.geometry;
  const axes = computeViewAxes(g, vp.view);
  const normal = 3 - axes.uAxis - axes.vAxis;
  let slice = cursor[normal];
  let movedTo: number | null = null;
  let sec = sectionOnSlice(labels, g.dims, g.spacing, normal, slice, cursor);
  if (!sec) {
    slice = nearestLabelledSlice(labels, g.dims, normal, slice);
    if (slice < 0) return { found: false, movedTo: null };
    sec = sectionOnSlice(labels, g.dims, g.spacing, normal, slice, cursor);
    if (!sec) return { found: false, movedTo: null };
    movedTo = slice;
  }
  const target = sec.inside as Vec3;
  useViewerStore.getState().setCursor(vol.id, target);
  forEachVisibleViewport(vol.id, (v, ax, size) => {
    if (v.id !== viewportId) return centredTransform(size, ax, v.transform, target, v.transform.zoom);
    const frame = { width: ax.width, height: ax.height, pixelSpacing: ax.pixelSpacing };
    const half = (a: number) => Math.max(target[a] - sec.min[a], sec.max[a] - target[a]) + 0.5;
    const extentPx = Math.max(2 * half(ax.uAxis) * ax.pixelSpacing[0], 2 * half(ax.vAxis) * ax.pixelSpacing[1], 1) * fitScale(size, frame, v.transform.rotation);
    const fit = Math.max(1, Math.min(maxZoom, (fill * Math.min(size.width, size.height)) / extentPx));
    return centredTransform(size, ax, v.transform, target, Math.max(v.transform.zoom, fit));
  });
  // shown as "Slice n / N" (1-based) in the view
  return { found: true, movedTo: movedTo === null ? null : movedTo + 1, label: sec.label };
}
