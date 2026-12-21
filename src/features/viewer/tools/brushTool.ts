import { toast } from 'sonner';
import type { Vec3 } from '@/core/geometry/mat';
import type { AxisIndex } from '@/core/geometry/orientation';
import { volumeRegistry } from '@/core/imaging/registry';
import { type BrushOp, type BrushTarget, type EditableArea, emptyBox, stamp, strokeSegment } from '@/core/segmentation/brush';
import { SlabChangeTracker } from '@/core/segmentation/changes';
import { lockTable } from '@/core/segmentation/model';
import { labelMapRegistry } from '@/core/segmentation/registry';
import { history, syncHistoryStore, afterVoxelChange } from '@/features/segmentation/service';
import { notifyLabelsChanged } from '@/features/viewer/renderBus';
import { useSegStore } from '@/stores/segmentation';
import { useStudyStore } from '@/stores/studies';
import { useToolStore } from '@/stores/tools';

interface Stroke {
  segId: string;
  target: BrushTarget;
  op: BrushOp;
  last: Vec3;
  label: string;
}

let stroke: Stroke | null = null;

export function isStroking(): boolean {
  return stroke !== null;
}

/** Resolve the editable-area setting to label-map masks. Returns null if the setting is invalid. */
function resolveEditable(labels: Uint8Array): EditableArea | null {
  const e = useToolStore.getState().brush.editable;
  if (e.kind === 'everywhere' || e.kind === 'empty') return e;
  const mask = labelMapRegistry.get(e.segmentationId);
  if (!mask || mask.length !== labels.length) return null;
  return { kind: 'inside', mask, maskLabel: e.segmentId };
}

/**
 * Start a brush/eraser stroke at continuous voxel position `p` on the plane with normal `normalAxis`.
 * Returns false (with a message) when editing is not possible.
 */
export function beginStroke(mode: 'paint' | 'erase', p: Vec3, normalAxis: AxisIndex): boolean {
  const volumeId = useStudyStore.getState().activeVolumeId;
  const vol = volumeRegistry.get(volumeId);
  if (!vol || !volumeId) return false;
  const segState = useSegStore.getState();
  const segId = segState.activeByVolume[volumeId];
  const meta = segId ? segState.segmentations[segId] : undefined;
  if (!segId || !meta) {
    toast.info('Create or import a segmentation first (Segmentation panel).');
    return false;
  }
  const labels = labelMapRegistry.get(segId);
  if (!labels) return false;
  if (meta.locked) {
    toast.warning(`Segmentation "${meta.name}" is locked.`);
    return false;
  }
  const segment = meta.segments.find((s) => s.id === meta.activeSegmentId);
  if (!segment) {
    toast.info('Select or add a segment to paint with.');
    return false;
  }
  if (mode === 'paint' && segment.locked) {
    toast.warning(`Segment "${segment.name}" is locked.`);
    return false;
  }
  const b = useToolStore.getState().brush;
  const editable = resolveEditable(labels);
  if (!editable) {
    toast.warning('The editable-area mask is no longer available; reset it in the brush options.');
    return false;
  }
  if (!meta.visible) useSegStore.getState().update(segId, { visible: true });
  const op: BrushOp = {
    mode,
    label: segment.id,
    radiusMm: b.diameterMm / 2,
    shape: b.shape,
    normalAxis,
    overwrite: b.overwrite,
    eraseAll: b.eraseAll,
    locked: lockTable(meta),
    editable,
    intensity: b.intensityRange.enabled ? { data: vol.data, min: Math.min(b.intensityRange.min, b.intensityRange.max), max: Math.max(b.intensityRange.min, b.intensityRange.max) } : undefined,
  };
  const target: BrushTarget = {
    labels,
    dims: vol.geometry.dims,
    spacing: vol.geometry.spacing,
    tracker: new SlabChangeTracker(labels, vol.geometry.dims),
    dirty: emptyBox(),
  };
  const what = mode === 'paint' ? 'Brush' : 'Eraser';
  const desc = `${what} ${b.diameterMm} mm ${b.shape.toUpperCase()}${op.intensity ? ` [${op.intensity.min}…${op.intensity.max}]` : ''}`;
  stroke = { segId, target, op, last: p, label: `${desc} · ${mode === 'erase' && b.eraseAll ? 'all segments' : segment.name}` };
  stamp(target, op, p);
  notifyLabelsChanged(segId, target.dirty);
  return true;
}

export function continueStroke(p: Vec3): void {
  if (!stroke) return;
  const box = emptyBox();
  const t = { ...stroke.target, dirty: box };
  strokeSegment(t, stroke.op, stroke.last, p);
  // merge into the stroke's total box
  for (let a = 0; a < 3; a++) {
    stroke.target.dirty.min[a] = Math.min(stroke.target.dirty.min[a], box.min[a]);
    stroke.target.dirty.max[a] = Math.max(stroke.target.dirty.max[a], box.max[a]);
  }
  stroke.last = p;
  notifyLabelsChanged(stroke.segId, box);
}

export function endStroke(): void {
  if (!stroke) return;
  const s = stroke;
  stroke = null;
  const diff = s.target.tracker.commit();
  if (!diff) return;
  history.push({ label: s.label, segmentationId: s.segId, diff });
  afterVoxelChange(s.segId, diff);
  syncHistoryStore();
}

export function cancelStroke(): void {
  if (!stroke) return;
  const s = stroke;
  stroke = null;
  s.target.tracker.rollback();
  notifyLabelsChanged(s.segId, null);
}
