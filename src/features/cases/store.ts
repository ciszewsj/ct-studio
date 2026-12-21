import { create } from 'zustand';
import type { LabelStat } from '@/core/segmentation/labelStats';
import type { CaseReview, CaseStatus } from './review';
import type { ScannedCase } from './scan';

export interface CaseItem extends ScannedCase {
  review: CaseReview;
  /** Unsaved mask edits kept in this browser (restored when the case is opened). */
  hasDraft?: boolean;
}

export type CaseFilter = 'all' | 'todo' | 'done' | 'issue';

interface CaseState {
  dataset: { name: string; writable: boolean } | null;
  cases: CaseItem[];
  currentId: string | null;
  /** Case being loaded. */
  loadingId: string | null;
  /** Which mask file is shown for the current case. */
  currentMask: 'original' | 'corrected' | 'none' | null;
  filter: CaseFilter;
  /** Label statistics of the open case (measured on open, save and "go to mask"). */
  currentStats: LabelStat[];
  setCurrentStats: (s: LabelStat[]) => void;
  setDataset: (d: CaseState['dataset'], cases: CaseItem[]) => void;
  close: () => void;
  setCurrent: (id: string | null, mask: CaseState['currentMask']) => void;
  setLoading: (id: string | null) => void;
  updateCase: (id: string, patch: Partial<Omit<CaseItem, 'id' | 'review'>>) => void;
  /** Session found after a reload, offered as "Resume". */
  resumable: { datasetName: string; lastCaseId: string | null; hasHandle: boolean } | null;
  setResumable: (r: CaseState['resumable']) => void;
  updateReview: (id: string, patch: Partial<Omit<CaseReview, 'case'>>) => void;
  setFilter: (f: CaseFilter) => void;
}

export const useCaseStore = create<CaseState>()((set) => ({
  dataset: null,
  cases: [],
  currentId: null,
  loadingId: null,
  currentMask: null,
  filter: 'all',
  currentStats: [],
  resumable: null,
  setResumable: (resumable) => set({ resumable }),
  setCurrentStats: (currentStats) => set({ currentStats }),
  setDataset: (dataset, cases) => set({ dataset, cases, currentId: null, loadingId: null, currentMask: null, filter: 'all' }),
  close: () => set({ dataset: null, cases: [], currentId: null, loadingId: null, currentMask: null }),
  setCurrent: (currentId, currentMask) => set({ currentId, currentMask, ...(currentId === null ? { currentStats: [] } : {}) }),
  setLoading: (loadingId) => set({ loadingId }),
  updateCase: (id, patch) => set((s) => ({ cases: s.cases.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
  updateReview: (id, patch) =>
    set((s) => ({ cases: s.cases.map((c) => (c.id === id ? { ...c, review: { ...c.review, ...patch, updatedAt: new Date().toISOString() } } : c)) })),
  setFilter: (filter) => set({ filter }),
}));

export function matchesFilter(status: CaseStatus, f: CaseFilter): boolean {
  if (f === 'all') return true;
  if (f === 'todo') return status === 'todo';
  if (f === 'issue') return status === 'issue';
  return status === 'ok' || status === 'corrected';
}

export function reviewedCount(cases: CaseItem[]): number {
  return cases.filter((c) => c.review.status !== 'todo').length;
}
