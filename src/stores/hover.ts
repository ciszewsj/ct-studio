import { create } from 'zustand';
import type { Vec3 } from '@/core/geometry/mat';

export interface HoverInfo {
  viewportId: string | null;
  ijk: Vec3 | null;
  world: Vec3 | null;
  value: number | null;
}

/** Pointer read-out, kept separate so frequent updates re-render only the overlays/status bar. */
export const useHoverStore = create<HoverInfo & { set: (h: HoverInfo) => void }>()((set) => ({
  viewportId: null,
  ijk: null,
  world: null,
  value: null,
  set: (h) => set(h),
}));
