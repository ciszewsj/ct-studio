import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { idbStorage } from '@/core/storage/idb';
import {
  type WindowPreset,
  assignShortcut,
  duplicatePreset,
  factoryPresets,
  mergePresets,
  movePreset,
  newPresetId,
  removePreset,
  setDefaultPreset,
} from '@/features/windowing/presets';

interface PresetState {
  presets: WindowPreset[];
  hydrated: boolean;
  create: (p: Omit<WindowPreset, 'id' | 'isDefault'> & { isDefault?: boolean }) => string;
  update: (id: string, patch: Partial<Omit<WindowPreset, 'id'>>) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  move: (id: string, to: number) => void;
  toggleFavorite: (id: string) => void;
  setDefault: (id: string) => void;
  setShortcut: (id: string, shortcut: string | undefined) => void;
  importPresets: (list: WindowPreset[], mode: 'merge' | 'replace') => void;
  resetFactory: () => void;
}

export const usePresetStore = create<PresetState>()(
  persist(
    (set) => ({
      presets: factoryPresets(),
      hydrated: false,
      create: (p) => {
        const id = newPresetId();
        set((s) => {
          let list = [...s.presets, { ...p, id, isDefault: false }];
          if (p.shortcut) list = assignShortcut(list, id, p.shortcut);
          if (p.isDefault) list = setDefaultPreset(list, id);
          return { presets: list };
        });
        return id;
      },
      update: (id, patch) =>
        set((s) => {
          let list = s.presets.map((p) => (p.id === id ? { ...p, ...patch, id } : p));
          if ('shortcut' in patch) list = assignShortcut(list, id, patch.shortcut);
          if (patch.isDefault) list = setDefaultPreset(list, id);
          return { presets: list };
        }),
      duplicate: (id) => set((s) => ({ presets: duplicatePreset(s.presets, id) })),
      remove: (id) => set((s) => ({ presets: removePreset(s.presets, id) })),
      move: (id, to) => set((s) => ({ presets: movePreset(s.presets, id, to) })),
      toggleFavorite: (id) => set((s) => ({ presets: s.presets.map((p) => (p.id === id ? { ...p, favorite: !p.favorite } : p)) })),
      setDefault: (id) => set((s) => ({ presets: setDefaultPreset(s.presets, id) })),
      setShortcut: (id, shortcut) => set((s) => ({ presets: assignShortcut(s.presets, id, shortcut) })),
      importPresets: (list, mode) => set((s) => ({ presets: mergePresets(s.presets, list, mode) })),
      resetFactory: () => set({ presets: factoryPresets() }),
    }),
    {
      name: 'window-presets',
      version: 1,
      storage: createJSONStorage(() => idbStorage),
      partialize: (s) => ({ presets: s.presets }),
      onRehydrateStorage: () => () => usePresetStore.setState({ hydrated: true }),
    },
  ),
);

export function defaultPreset(presets: WindowPreset[]): WindowPreset | undefined {
  return presets.find((p) => p.isDefault) ?? presets[0];
}
