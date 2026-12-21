import type { Vec3 } from '@/core/geometry/mat';
import { volumeRegistry } from '@/core/imaging/registry';
import { useViewerStore } from '@/stores/viewer';

/** Where the user was looking: crosshair voxel and the zoom / pan of every view. */
export interface ViewSnapshot {
  cursor?: Vec3;
  transforms: Record<string, { zoom: number; panX: number; panY: number }>;
}

export function captureView(volumeId: string): ViewSnapshot {
  const s = useViewerStore.getState();
  return {
    cursor: s.cursors[volumeId] ? ([...s.cursors[volumeId]] as Vec3) : undefined,
    transforms: Object.fromEntries(s.viewports.map((v) => [v.id, { zoom: v.transform.zoom, panX: v.transform.panX, panY: v.transform.panY }])),
  };
}

/** Put the crosshair and the views back (rotation / flips are kept as they are). */
export function applyView(volumeId: string, v: ViewSnapshot | undefined): boolean {
  const vol = volumeRegistry.get(volumeId);
  if (!v || !vol) return false;
  const s = useViewerStore.getState();
  if (v.cursor) {
    const d = vol.geometry.dims;
    s.setCursor(volumeId, v.cursor.map((x, a) => Math.max(0, Math.min(d[a] - 1, Math.round(x)))) as Vec3);
  }
  for (const vp of s.viewports) {
    const t = v.transforms[vp.id];
    if (t && Number.isFinite(t.zoom) && t.zoom > 0) s.setTransform(vp.id, { ...vp.transform, zoom: t.zoom, panX: t.panX, panY: t.panY });
  }
  return true;
}

/** Resolves once a persisted zustand store has loaded its saved state. */
export function hydrated(store: { persist: { hasHydrated: () => boolean; onFinishHydration: (fn: () => void) => () => void } }): Promise<void> {
  if (store.persist.hasHydrated()) return Promise.resolve();
  return new Promise((res) => {
    const un = store.persist.onFinishHydration(() => {
      un();
      res();
    });
  });
}
