import { create } from 'zustand';
import type { DicomSeriesEntry } from '@/core/imaging/dicom/series';
import type { VolumeInfo } from '@/core/imaging/volume';

export interface SeriesItem extends DicomSeriesEntry {
  /** Files aligned with `instances` (same order). */
  files: File[];
  thumbnailUrl?: string;
}

export interface StudyItem {
  studyInstanceUID: string;
  patientName: string;
  patientId: string;
  studyDate: string;
  studyDescription: string;
  series: SeriesItem[];
}

export interface Task {
  id: string;
  label: string;
  done: number;
  total: number;
  message?: string;
  cancel: () => void;
}

interface StudiesState {
  studies: StudyItem[];
  volumes: VolumeInfo[];
  activeVolumeId: string | null;
  tasks: Task[];
  mergeStudies: (incoming: StudyItem[]) => void;
  removeStudy: (studyUID: string) => void;
  addVolume: (v: VolumeInfo) => void;
  removeVolume: (id: string) => void;
  renameVolume: (id: string, name: string) => void;
  setActiveVolume: (id: string | null) => void;
  startTask: (t: Task) => void;
  updateTask: (id: string, done: number, total: number, message?: string) => void;
  endTask: (id: string) => void;
}

export const useStudyStore = create<StudiesState>()((set) => ({
  studies: [],
  volumes: [],
  activeVolumeId: null,
  tasks: [],
  mergeStudies: (incoming) =>
    set((s) => {
      const out = s.studies.map((st) => ({ ...st, series: st.series.slice() }));
      for (const st of incoming) {
        const existing = out.find((x) => x.studyInstanceUID === st.studyInstanceUID);
        if (!existing) {
          out.push(st);
          continue;
        }
        for (const se of st.series) {
          const i = existing.series.findIndex((x) => x.key === se.key);
          if (i >= 0) existing.series[i] = se;
          else existing.series.push(se);
        }
        existing.series.sort((a, b) => a.seriesNumber - b.seriesNumber);
      }
      return { studies: out };
    }),
  removeStudy: (uid) =>
    set((s) => {
      for (const st of s.studies) if (st.studyInstanceUID === uid) for (const se of st.series) if (se.thumbnailUrl) URL.revokeObjectURL(se.thumbnailUrl);
      return { studies: s.studies.filter((st) => st.studyInstanceUID !== uid) };
    }),
  addVolume: (v) => set((s) => ({ volumes: [...s.volumes, v], activeVolumeId: v.id })),
  removeVolume: (id) =>
    set((s) => {
      const volumes = s.volumes.filter((v) => v.id !== id);
      return { volumes, activeVolumeId: s.activeVolumeId === id ? (volumes.at(-1)?.id ?? null) : s.activeVolumeId };
    }),
  renameVolume: (id, name) => set((s) => ({ volumes: s.volumes.map((v) => (v.id === id ? { ...v, name } : v)) })),
  setActiveVolume: (activeVolumeId) => set({ activeVolumeId }),
  startTask: (t) => set((s) => ({ tasks: [...s.tasks, t] })),
  updateTask: (id, done, total, message) => set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, done, total, message: message ?? t.message } : t)) })),
  endTask: (id) => set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),
}));
