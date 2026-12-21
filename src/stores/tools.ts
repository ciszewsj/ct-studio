import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { idbStorage } from '@/core/storage/idb';

export type EditableAreaSetting =
  | { kind: 'everywhere' }
  | { kind: 'empty' }
  | { kind: 'inside'; segmentationId: string; segmentId: number };

export interface BrushSettings {
  diameterMm: number;
  shape: '2d' | '3d';
  overwrite: boolean;
  eraseAll: boolean;
  editable: EditableAreaSetting;
  intensityRange: { enabled: boolean; min: number; max: number };
}

export const BRUSH_LIMITS = { min: 0.5, max: 100 };

interface ToolState {
  brush: BrushSettings;
  setBrush: (patch: Partial<BrushSettings>) => void;
  stepBrushSize: (direction: 1 | -1) => void;
}

/** Brush size steps: 0.5 mm below 5 mm, 1 mm below 20 mm, then 5 mm. */
export function nextBrushSize(d: number, direction: 1 | -1): number {
  const step = (x: number) => (x < 5 ? 0.5 : x < 20 ? 1 : 5);
  const v = direction > 0 ? d + step(d) : d - step(d - 1e-9);
  return Math.min(BRUSH_LIMITS.max, Math.max(BRUSH_LIMITS.min, Math.round(v * 2) / 2));
}

export const useToolStore = create<ToolState>()(
  persist(
    (set) => ({
      brush: {
        diameterMm: 5,
        shape: '2d',
        overwrite: false,
        eraseAll: false,
        editable: { kind: 'everywhere' },
        intensityRange: { enabled: false, min: -20, max: 100 },
      },
      setBrush: (patch) => set((s) => ({ brush: { ...s.brush, ...patch } })),
      stepBrushSize: (direction) => set((s) => ({ brush: { ...s.brush, diameterMm: nextBrushSize(s.brush.diameterMm, direction) } })),
    }),
    {
      name: 'tool-settings',
      version: 1,
      storage: createJSONStorage(() => idbStorage),
      partialize: (s) => ({ brush: { ...s.brush, editable: s.brush.editable.kind === 'inside' ? { kind: 'everywhere' } : s.brush.editable } }),
    },
  ),
);
