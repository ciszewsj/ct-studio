import { create } from 'zustand';
import { type Segment, type SegmentationMeta, makeSegment, nextFreeLabel } from '@/core/segmentation/model';

interface SegState {
  segmentations: Record<string, SegmentationMeta>;
  order: string[];
  activeByVolume: Record<string, string | null>;
  add: (meta: SegmentationMeta, makeActive?: boolean) => void;
  removeMeta: (id: string) => void;
  update: (id: string, patch: Partial<Omit<SegmentationMeta, 'id' | 'volumeId'>>) => void;
  setActive: (volumeId: string, segId: string | null) => void;
  setSegments: (id: string, segments: Segment[], dirty?: boolean) => void;
  updateSegment: (id: string, segmentId: number, patch: Partial<Omit<Segment, 'id'>>) => void;
  addSegment: (id: string, partial?: Partial<Segment>) => number | null;
  setActiveSegment: (id: string, segmentId: number | null) => void;
  /** Voxels changed: bump version, mark dirty. */
  touch: (id: string) => void;
  markSaved: (id: string) => void;
}

export const useSegStore = create<SegState>()((set, get) => ({
  segmentations: {},
  order: [],
  activeByVolume: {},
  add: (meta, makeActive = true) =>
    set((s) => ({
      segmentations: { ...s.segmentations, [meta.id]: meta },
      order: [...s.order, meta.id],
      activeByVolume: makeActive ? { ...s.activeByVolume, [meta.volumeId]: meta.id } : s.activeByVolume,
    })),
  removeMeta: (id) =>
    set((s) => {
      const meta = s.segmentations[id];
      if (!meta) return s;
      const rest = { ...s.segmentations };
      delete rest[id];
      const order = s.order.filter((x) => x !== id);
      const activeByVolume = { ...s.activeByVolume };
      if (activeByVolume[meta.volumeId] === id) activeByVolume[meta.volumeId] = order.filter((x) => rest[x].volumeId === meta.volumeId).at(-1) ?? null;
      return { segmentations: rest, order, activeByVolume };
    }),
  update: (id, patch) =>
    set((s) => (s.segmentations[id] ? { segmentations: { ...s.segmentations, [id]: { ...s.segmentations[id], ...patch } } } : s)),
  setActive: (volumeId, segId) => set((s) => ({ activeByVolume: { ...s.activeByVolume, [volumeId]: segId } })),
  setSegments: (id, segments, dirty = true) =>
    set((s) => {
      const m = s.segmentations[id];
      if (!m) return s;
      const active = segments.some((x) => x.id === m.activeSegmentId) ? m.activeSegmentId : (segments[0]?.id ?? null);
      return { segmentations: { ...s.segmentations, [id]: { ...m, segments, activeSegmentId: active, dirty: m.dirty || dirty } } };
    }),
  updateSegment: (id, segmentId, patch) => {
    const m = get().segmentations[id];
    if (!m) return;
    const metaOnly = Object.keys(patch).every((k) => k === 'visible' || k === 'opacity');
    get().setSegments(
      id,
      m.segments.map((x) => (x.id === segmentId ? { ...x, ...patch } : x)),
      !metaOnly,
    );
  },
  addSegment: (id, partial) => {
    const m = get().segmentations[id];
    if (!m) return null;
    const label = partial?.id ?? nextFreeLabel(m.segments);
    if (label === null || m.segments.some((x) => x.id === label)) return null;
    const seg = makeSegment(label, partial);
    const segments = [...m.segments, seg].sort((a, b) => a.id - b.id);
    set((s) => ({ segmentations: { ...s.segmentations, [id]: { ...m, segments, activeSegmentId: label, dirty: true } } }));
    return label;
  },
  setActiveSegment: (id, segmentId) => get().update(id, { activeSegmentId: segmentId }),
  touch: (id) =>
    set((s) => {
      const m = s.segmentations[id];
      return m ? { segmentations: { ...s.segmentations, [id]: { ...m, version: m.version + 1, dirty: true } } } : s;
    }),
  markSaved: (id) => get().update(id, { dirty: false }),
}));

export function segmentationsOfVolume(state: Pick<SegState, 'segmentations' | 'order'>, volumeId: string | null): SegmentationMeta[] {
  if (!volumeId) return [];
  return state.order.map((id) => state.segmentations[id]).filter((m) => m && m.volumeId === volumeId);
}
