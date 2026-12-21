import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { idbStorage } from '@/core/storage/idb';
import type { SegmentTemplate } from '@/core/segmentation/templates';

export type CoordinateSystem = 'LPS' | 'RAS';

interface SettingsState {
  /** Overrides of default key bindings: action id → combo ('' = unbound). */
  shortcuts: Record<string, string>;
  coordinateSystem: CoordinateSystem;
  showPatientInfo: boolean;
  historyBudgetMB: number;
  templates: SegmentTemplate[];
  defaultTemplateId: string;
  /** Names/colours given to label values of case masks. */
  caseTemplateId: string;
  /** Keep open images + segmentations in this browser to restore them after a reload. */
  keepWorkspace: boolean;
  setShortcut: (action: string, combo: string | null) => void;
  resetShortcuts: () => void;
  set: (patch: Partial<Pick<SettingsState, 'coordinateSystem' | 'showPatientInfo' | 'historyBudgetMB' | 'defaultTemplateId' | 'caseTemplateId' | 'keepWorkspace'>>) => void;
  addTemplate: (t: SegmentTemplate) => void;
  removeTemplate: (id: string) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      shortcuts: {},
      coordinateSystem: 'LPS',
      showPatientInfo: true,
      historyBudgetMB: 512,
      templates: [],
      defaultTemplateId: 'builtin-adrenal',
      caseTemplateId: 'builtin-adrenal-glands',
      keepWorkspace: true,
      setShortcut: (action, combo) =>
        set((s) => {
          const next = { ...s.shortcuts };
          if (combo === null) delete next[action];
          else next[action] = combo;
          return { shortcuts: next };
        }),
      resetShortcuts: () => set({ shortcuts: {} }),
      set: (patch) => set(patch),
      addTemplate: (t) => set((s) => ({ templates: [...s.templates.filter((x) => x.id !== t.id), t] })),
      removeTemplate: (id) => set((s) => ({ templates: s.templates.filter((x) => x.id !== id) })),
    }),
    {
      name: 'settings',
      version: 1,
      storage: createJSONStorage(() => idbStorage),
      partialize: (s) => ({
        shortcuts: s.shortcuts,
        coordinateSystem: s.coordinateSystem,
        showPatientInfo: s.showPatientInfo,
        historyBudgetMB: s.historyBudgetMB,
        templates: s.templates,
        defaultTemplateId: s.defaultTemplateId,
        caseTemplateId: s.caseTemplateId,
        keepWorkspace: s.keepWorkspace,
      }),
    },
  ),
);
