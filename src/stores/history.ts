import { create } from 'zustand';
import type { HistorySummary } from '@/core/segmentation/history';

interface HistoryState {
  entries: HistorySummary[];
  position: number;
  canUndo: boolean;
  canRedo: boolean;
  totalBytes: number;
  set: (s: Omit<HistoryState, 'set'>) => void;
}

/** UI mirror of the HistoryManager (the diffs themselves stay outside React). */
export const useHistoryStore = create<HistoryState>()((set) => ({
  entries: [],
  position: 0,
  canUndo: false,
  canRedo: false,
  totalBytes: 0,
  set: (s) => set(s),
}));
