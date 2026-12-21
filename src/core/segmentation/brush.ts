import type { Vec3 } from '../geometry/mat';
import type { AxisIndex } from '../geometry/orientation';
import type { IntensityArray } from '../imaging/volume';
import type { SlabChangeTracker } from './changes';

/** Which voxels an edit may change, in addition to lock rules. */
export type EditableArea =
  | { kind: 'everywhere' }
  /** Only background (label 0) voxels. */
  | { kind: 'empty' }
  /** Only voxels where `mask[idx] === maskLabel` (mask may be this or another label map). */
  | { kind: 'inside'; mask: Uint8Array; maskLabel: number };

export interface BrushOp {
  mode: 'paint' | 'erase';
  /** Label painted (paint) or the active label (erase when !eraseAll). */
  label: number;
  radiusMm: number;
  shape: '2d' | '3d';
  /** For the 2D brush: the index axis perpendicular to the drawing plane. */
  normalAxis: AxisIndex;
  /** Paint over voxels that already belong to another (unlocked) label. */
  overwrite: boolean;
  /** Erase every unlocked label instead of the active one only. */
  eraseAll: boolean;
  /** 256 flags, 1 = label locked. */
  locked: Uint8Array;
  editable: EditableArea;
  /** Smart Brush: only voxels with intensity in [min, max] are changed. */
  intensity?: { data: IntensityArray; min: number; max: number };
}

export interface Box3 {
  min: [number, number, number];
  max: [number, number, number];
}

export function emptyBox(): Box3 {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}

export function boxIsEmpty(b: Box3): boolean {
  return b.min[0] > b.max[0];
}

export interface BrushTarget {
  labels: Uint8Array;
  dims: [number, number, number];
  spacing: Vec3;
  tracker: SlabChangeTracker;
  /** Accumulated box of stamped regions (for redraw decisions). */
  dirty: Box3;
}

/**
 * Apply one brush stamp centred at a continuous voxel position (voxel centres at integers).
 * Distances are physical: d² = Σ(Δindex · spacing)². Returns the number of changed voxels.
 */
export function stamp(t: BrushTarget, op: BrushOp, center: Vec3): number {
  const { dims, spacing, labels } = t;
  const r = Math.max(0, op.radiusMm);
  const r2 = r * r;
  const lo: number[] = [0, 0, 0];
  const hi: number[] = [0, 0, 0];
  const nearest = [Math.round(center[0]), Math.round(center[1]), Math.round(center[2])];
  for (let a = 0; a < 3; a++) {
    if (op.shape === '2d' && a === op.normalAxis) {
      lo[a] = hi[a] = nearest[a];
    } else {
      const ext = r / spacing[a];
      lo[a] = Math.min(Math.ceil(center[a] - ext), nearest[a]);
      hi[a] = Math.max(Math.floor(center[a] + ext), nearest[a]);
    }
    lo[a] = Math.max(0, lo[a]);
    hi[a] = Math.min(dims[a] - 1, hi[a]);
    if (lo[a] > hi[a]) return 0;
  }
  t.tracker.touchRange(lo[2], hi[2]);
  for (let a = 0; a < 3; a++) {
    if (lo[a] < t.dirty.min[a]) t.dirty.min[a] = lo[a];
    if (hi[a] > t.dirty.max[a]) t.dirty.max[a] = hi[a];
  }

  const nx = dims[0];
  const nxy = dims[0] * dims[1];
  const [sx, sy, sz] = spacing;
  const paint = op.mode === 'paint';
  const label = op.label;
  const locked = op.locked;
  const ed = op.editable;
  const edKind = ed.kind;
  const edMask = ed.kind === 'inside' ? ed.mask : null;
  const edLabel = ed.kind === 'inside' ? ed.maskLabel : 0;
  const insideSameMap = edMask === labels;
  const hu = op.intensity;
  const huData = hu?.data;
  const huMin = hu?.min ?? -Infinity;
  const huMax = hu?.max ?? Infinity;
  let changed = 0;

  for (let k = lo[2]; k <= hi[2]; k++) {
    const dz = (k - center[2]) * sz;
    const dz2 = dz * dz;
    for (let j = lo[1]; j <= hi[1]; j++) {
      const dy = (j - center[1]) * sy;
      const dyz2 = dy * dy + dz2;
      const row = k * nxy + j * nx;
      for (let i = lo[0]; i <= hi[0]; i++) {
        const dx = (i - center[0]) * sx;
        if (dx * dx + dyz2 > r2 && !(i === nearest[0] && j === nearest[1] && k === nearest[2])) continue;
        const idx = row + i;
        const cur = labels[idx];
        if (huData) {
          const v = huData[idx];
          if (v < huMin || v > huMax) continue;
        }
        if (paint) {
          if (cur === label || locked[cur]) continue;
          if (edKind === 'empty' && cur !== 0) continue;
          if (edMask) {
            if (edMask[idx] !== edLabel) continue;
            if (cur !== 0 && !op.overwrite && !(insideSameMap && cur === edLabel)) continue;
          } else if (cur !== 0 && !op.overwrite) continue;
          labels[idx] = label;
        } else {
          if (cur === 0 || locked[cur]) continue;
          if (!op.eraseAll && cur !== label) continue;
          if (edMask && !insideSameMap && edMask[idx] !== edLabel) continue;
          labels[idx] = 0;
        }
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Stamp along the segment from `from` (exclusive) to `to` (inclusive) so that consecutive stamps
 * overlap (step ≤ ½ min(radius, smallest spacing)).
 */
export function strokeSegment(t: BrushTarget, op: BrushOp, from: Vec3, to: Vec3): number {
  const minS = Math.min(t.spacing[0], t.spacing[1], t.spacing[2]);
  const step = Math.max(0.5 * Math.min(Math.max(op.radiusMm, minS * 0.5), minS), 0.05);
  const d = [(to[0] - from[0]) * t.spacing[0], (to[1] - from[1]) * t.spacing[1], (to[2] - from[2]) * t.spacing[2]];
  const dist = Math.hypot(d[0], d[1], d[2]);
  const n = Math.max(1, Math.ceil(dist / step));
  let changed = 0;
  for (let s = 1; s <= n; s++) {
    const f = s / n;
    changed += stamp(t, op, [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f, from[2] + (to[2] - from[2]) * f]);
  }
  return changed;
}
