export interface Segment {
  /** Label value in the label map (1–255). */
  id: number;
  name: string;
  /** #rrggbb */
  color: string;
  /** 0–1 */
  opacity: number;
  visible: boolean;
  locked: boolean;
}

export interface SegmentationDisplay {
  visible: boolean;
  /** Global opacity multiplier, 0–1. */
  opacity: number;
  outline: boolean;
  /** Outline thickness in screen pixels. */
  outlineThickness: number;
  showOnlyActive: boolean;
}

export interface SegmentationMeta extends SegmentationDisplay {
  id: string;
  name: string;
  volumeId: string;
  segments: Segment[];
  activeSegmentId: number | null;
  locked: boolean;
  /** Unsaved voxel or metadata changes. */
  dirty: boolean;
  /** Incremented on every voxel change (drives redraws). */
  version: number;
  source?: { fileName: string; format: 'nifti' | 'nrrd' };
}

export const MAX_LABEL = 255;

/** 20 distinct colours for automatically created segments. */
export const DEFAULT_SEGMENT_COLORS = [
  '#22c55e', '#3b82f6', '#ef4444', '#f97316', '#a855f7', '#14b8a6', '#eab308', '#ec4899',
  '#84cc16', '#06b6d4', '#f43f5e', '#8b5cf6', '#10b981', '#f59e0b', '#6366f1', '#d946ef',
  '#0ea5e9', '#65a30d', '#dc2626', '#7c3aed',
];

export function defaultColor(id: number): string {
  return DEFAULT_SEGMENT_COLORS[(id - 1) % DEFAULT_SEGMENT_COLORS.length];
}

export function makeSegment(id: number, partial: Partial<Segment> = {}): Segment {
  return {
    id,
    name: partial.name ?? `Segment ${id}`,
    color: partial.color ?? defaultColor(id),
    opacity: partial.opacity ?? 0.5,
    visible: partial.visible ?? true,
    locked: partial.locked ?? false,
  };
}

export function nextFreeLabel(segments: Segment[]): number | null {
  const used = new Set(segments.map((s) => s.id));
  for (let v = 1; v <= MAX_LABEL; v++) if (!used.has(v)) return v;
  return null;
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return [128, 128, 128];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

export function isHexColor(s: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(s);
}

/** Per-label lock flags (index = label value). Locked segmentation → every label locked. */
export function lockTable(meta: Pick<SegmentationMeta, 'segments' | 'locked'>): Uint8Array {
  const t = new Uint8Array(256);
  if (meta.locked) {
    t.fill(1);
    return t;
  }
  for (const s of meta.segments) if (s.locked) t[s.id] = 1;
  return t;
}

/** Count voxels per label (index = label value). */
export function labelHistogram(labels: Uint8Array): Uint32Array {
  const h = new Uint32Array(256);
  for (let i = 0; i < labels.length; i++) h[labels[i]]++;
  return h;
}
