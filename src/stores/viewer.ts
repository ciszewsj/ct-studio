import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { idbStorage } from '@/core/storage/idb';
import type { Vec3 } from '@/core/geometry/mat';
import type { ViewType } from '@/core/geometry/view';
import { DEFAULT_VIEW_TRANSFORM, type ViewTransformState } from '@/core/geometry/viewTransform';
import type { ColormapId } from '@/core/rendering/colormaps';
import { type WindowPreset, type WindowValues, presetWindow } from '@/features/windowing/presets';

export type ToolId = 'crosshair' | 'windowing' | 'pan' | 'zoom' | 'brush' | 'eraser';
export type LayoutId = 'single' | 'two' | 'three';

export interface ViewportState {
  id: string;
  view: ViewType;
  window: WindowValues;
  presetId: string | null;
  colormap: ColormapId;
  inverted: boolean;
  transform: ViewTransformState;
}

export const LAYOUT_VIEWPORTS: Record<LayoutId, number> = { single: 1, two: 2, three: 3 };

interface ViewerState {
  layout: LayoutId;
  viewports: ViewportState[];
  activeViewportId: string;
  maximizedId: string | null;
  windowSync: boolean;
  crosshairVisible: boolean;
  /** Cursor voxel (integer ijk) per volume id. */
  cursors: Record<string, Vec3>;
  activeTool: ToolId;
  /**
   * Unit of the volume the current display settings were made for (e.g. 'HU'), or null before
   * the first volume. A new volume with the same unit keeps window, preset, colour map and view
   * orientation; another unit gets the default preset.
   */
  displayUnit: string | null;

  setDisplayUnit: (u: string | null) => void;
  /** Zoom 1 and no pan in every view; rotation and flips kept. */
  resetPanZoom: () => void;
  setLayout: (l: LayoutId) => void;
  setViewportView: (id: string, view: ViewType) => void;
  setActiveViewport: (id: string) => void;
  toggleMaximize: (id?: string) => void;
  setWindow: (id: string, w: WindowValues, presetId?: string | null) => void;
  applyPreset: (p: WindowPreset, range: [number, number], viewportId?: string) => void;
  setColormap: (id: string, c: ColormapId) => void;
  setInverted: (id: string, v: boolean) => void;
  setTransform: (id: string, t: ViewTransformState) => void;
  resetView: (id?: string) => void;
  rotate: (id: string, quarterTurns: number) => void;
  flip: (id: string, axis: 'h' | 'v') => void;
  setCursor: (volumeId: string, ijk: Vec3) => void;
  setTool: (t: ToolId) => void;
  setWindowSync: (v: boolean) => void;
  toggleCrosshair: () => void;
}

const vp = (id: string, view: ViewType): ViewportState => ({
  id,
  view,
  window: { width: 400, level: 40 },
  presetId: null,
  colormap: 'grayscale',
  inverted: false,
  transform: { ...DEFAULT_VIEW_TRANSFORM },
});

export const useViewerStore = create<ViewerState>()(
  persist(
(set, get) => {
  const mapTargets = (id: string, fn: (v: ViewportState) => ViewportState) =>
    set((s) => ({ viewports: s.viewports.map((v) => (s.windowSync || v.id === id ? fn(v) : v)) }));
  const mapOne = (id: string, fn: (v: ViewportState) => ViewportState) =>
    set((s) => ({ viewports: s.viewports.map((v) => (v.id === id ? fn(v) : v)) }));
  return {
    layout: 'three',
    viewports: [vp('vp0', 'axial'), vp('vp1', 'coronal'), vp('vp2', 'sagittal')],
    activeViewportId: 'vp0',
    maximizedId: null,
    windowSync: true,
    crosshairVisible: true,
    cursors: {},
    activeTool: 'crosshair',
    displayUnit: null,

    setDisplayUnit: (displayUnit) => set({ displayUnit }),
    resetPanZoom: () => set((s) => ({ viewports: s.viewports.map((v) => ({ ...v, transform: { ...v.transform, zoom: 1, panX: 0, panY: 0 } })) })),
    setLayout: (layout) => set({ layout, maximizedId: null }),
    setViewportView: (id, view) => mapOne(id, (v) => ({ ...v, view, transform: { ...DEFAULT_VIEW_TRANSFORM } })),
    setActiveViewport: (id) => set({ activeViewportId: id }),
    toggleMaximize: (id) => {
      const target = id ?? get().activeViewportId;
      set((s) => ({ maximizedId: s.maximizedId ? null : target, activeViewportId: target }));
    },
    setWindow: (id, w, presetId = null) => mapTargets(id, (v) => ({ ...v, window: { ...w }, presetId })),
    applyPreset: (p, range, viewportId) => {
      const id = viewportId ?? get().activeViewportId;
      mapTargets(id, (v) => ({ ...v, window: presetWindow(p, range), presetId: p.id, colormap: p.colorMap, inverted: p.inverted }));
    },
    setColormap: (id, colormap) => mapTargets(id, (v) => ({ ...v, colormap })),
    setInverted: (id, inverted) => mapTargets(id, (v) => ({ ...v, inverted })),
    setTransform: (id, transform) => mapOne(id, (v) => ({ ...v, transform })),
    resetView: (id) =>
      set((s) => ({ viewports: s.viewports.map((v) => (!id || v.id === id ? { ...v, transform: { ...DEFAULT_VIEW_TRANSFORM } } : v)) })),
    rotate: (id, q) => mapOne(id, (v) => ({ ...v, transform: { ...v.transform, rotation: (((v.transform.rotation + q) % 4) + 4) % 4 } })),
    flip: (id, axis) =>
      mapOne(id, (v) => ({ ...v, transform: { ...v.transform, flipH: axis === 'h' ? !v.transform.flipH : v.transform.flipH, flipV: axis === 'v' ? !v.transform.flipV : v.transform.flipV } })),
    setCursor: (volumeId, ijk) => set((s) => ({ cursors: { ...s.cursors, [volumeId]: ijk } })),
    setTool: (activeTool) => set({ activeTool }),
    setWindowSync: (windowSync) => {
      set({ windowSync });
      if (windowSync) {
        const s = get();
        const src = s.viewports.find((v) => v.id === s.activeViewportId) ?? s.viewports[0];
        set({ viewports: s.viewports.map((v) => ({ ...v, window: { ...src.window }, presetId: src.presetId, colormap: src.colormap, inverted: src.inverted })) });
      }
    },
    toggleCrosshair: () => set((s) => ({ crosshairVisible: !s.crosshairVisible })),
  };
},
    {
      // display settings survive a reload; cursors, pan/zoom and the active tool do not
      name: 'ct-studio:viewer',
      version: 1,
      storage: createJSONStorage(() => idbStorage),
      partialize: (s) => ({
        layout: s.layout,
        windowSync: s.windowSync,
        crosshairVisible: s.crosshairVisible,
        displayUnit: s.displayUnit,
        viewports: s.viewports.map((v) => ({ ...v, transform: { ...DEFAULT_VIEW_TRANSFORM, rotation: v.transform.rotation, flipH: v.transform.flipH, flipV: v.transform.flipV } })),
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<ViewerState>;
        const viewports = Array.isArray(p.viewports) && p.viewports.length === current.viewports.length
          ? p.viewports.map((v, i) => ({ ...current.viewports[i], ...v, id: current.viewports[i].id, transform: { ...DEFAULT_VIEW_TRANSFORM, ...v.transform } }))
          : current.viewports;
        return { ...current, ...p, viewports, cursors: current.cursors, activeTool: current.activeTool, maximizedId: null };
      },
    },
  ),
);
