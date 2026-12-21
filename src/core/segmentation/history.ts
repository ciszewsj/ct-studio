import { type LabelDiff, diffBytes } from './changes';
import type { Segment } from './model';

export interface HistoryEntry {
  id: number;
  label: string;
  segmentationId: string;
  timestamp: number;
  diff: LabelDiff | null;
  /** Segment list before/after, for operations that also change segment metadata. */
  segmentsBefore?: Segment[];
  segmentsAfter?: Segment[];
  bytes: number;
}

export interface HistorySummary {
  id: number;
  label: string;
  segmentationId: string;
  timestamp: number;
  voxels: number;
  bytes: number;
}

/**
 * Linear undo/redo history of label-map edits, stored as sparse diffs.
 * `cursor` = number of applied entries; entries[cursor..] are redoable.
 * Entries of different segmentations touch different label maps, so they commute: removing all
 * entries of a deleted segmentation keeps the rest consistent.
 */
export class HistoryManager {
  private entries: HistoryEntry[] = [];
  private cursor = 0;
  private nextId = 1;

  constructor(public budgetBytes = 512 * 1024 * 1024) {}

  get length(): number {
    return this.entries.length;
  }
  get position(): number {
    return this.cursor;
  }
  get canUndo(): boolean {
    return this.cursor > 0;
  }
  get canRedo(): boolean {
    return this.cursor < this.entries.length;
  }
  get totalBytes(): number {
    return this.entries.reduce((s, e) => s + e.bytes, 0);
  }

  push(e: Omit<HistoryEntry, 'id' | 'timestamp' | 'bytes'>): HistoryEntry {
    const segBytes = ((e.segmentsBefore?.length ?? 0) + (e.segmentsAfter?.length ?? 0)) * 96;
    const entry: HistoryEntry = { ...e, id: this.nextId++, timestamp: Date.now(), bytes: (e.diff ? diffBytes(e.diff) : 0) + segBytes };
    this.entries.length = this.cursor; // drop redo tail
    this.entries.push(entry);
    this.cursor = this.entries.length;
    this.evict();
    return entry;
  }

  /** Change the memory budget; drops the oldest steps if the new budget is exceeded. */
  setBudget(bytes: number): void {
    this.budgetBytes = bytes;
    this.evict();
  }

  private evict(): void {
    let total = this.totalBytes;
    while (total > this.budgetBytes && this.entries.length > 1 && this.cursor > 1) {
      const e = this.entries.shift()!;
      total -= e.bytes;
      this.cursor--;
    }
  }

  /** Entry to undo (caller applies it), or null. */
  undo(): HistoryEntry | null {
    if (!this.canUndo) return null;
    this.cursor--;
    return this.entries[this.cursor];
  }

  /** Entry to redo (caller applies it), or null. */
  redo(): HistoryEntry | null {
    if (!this.canRedo) return null;
    return this.entries[this.cursor++];
  }

  /**
   * Steps needed to reach `position` (number of applied entries):
   * returns entries to undo (in order) or to redo (in order).
   */
  planJump(position: number): { undo: HistoryEntry[]; redo: HistoryEntry[] } {
    const target = Math.max(0, Math.min(this.entries.length, position));
    const undo: HistoryEntry[] = [];
    const redo: HistoryEntry[] = [];
    if (target < this.cursor) for (let i = this.cursor - 1; i >= target; i--) undo.push(this.entries[i]);
    else for (let i = this.cursor; i < target; i++) redo.push(this.entries[i]);
    this.cursor = target;
    return { undo, redo };
  }

  removeSegmentation(segmentationId: string): void {
    const keep: HistoryEntry[] = [];
    let cursor = 0;
    this.entries.forEach((e, i) => {
      if (e.segmentationId === segmentationId) return;
      keep.push(e);
      if (i < this.cursor) cursor++;
    });
    this.entries = keep;
    this.cursor = cursor;
  }

  clear(): void {
    this.entries = [];
    this.cursor = 0;
  }

  summaries(): HistorySummary[] {
    return this.entries.map((e) => ({
      id: e.id,
      label: e.label,
      segmentationId: e.segmentationId,
      timestamp: e.timestamp,
      voxels: e.diff?.indices.length ?? 0,
      bytes: e.bytes,
    }));
  }
}
