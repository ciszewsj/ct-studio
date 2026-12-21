/**
 * What survives a page reload in case mode (IndexedDB, this browser only):
 *  - the open dataset (its folder handle, when the browser provides one) and the last case,
 *  - how the case mask was displayed,
 *  - drafts of unsaved mask edits, stored sparsely (voxel index + label value).
 */
import { createStore, del, get, keys, set } from 'idb-keyval';
import type { Segment } from '@/core/segmentation/model';
import type { ViewSnapshot } from '@/features/session/viewState';

const store = typeof indexedDB !== 'undefined' ? createStore('ct-studio-session', 'session') : undefined;

export interface SegDisplay {
  visible: boolean;
  opacity: number;
  outline: boolean;
  outlineThickness: number;
  showOnlyActive: boolean;
  segments: Record<number, { visible: boolean; opacity: number }>;
}

export interface CaseSession {
  datasetName: string;
  /** Folder handle (Chromium); absent when the folder was opened through a file input. */
  handle?: FileSystemDirectoryHandle;
  writable: boolean;
  lastCaseId: string | null;
  /** Absolute folder path (CT Studio desktop): reopened without any prompt. */
  serverRoot?: string;
  segDisplay?: SegDisplay;
  /** Where the user was looking in the last case (restored after a reload). */
  view?: { caseId: string; snapshot: ViewSnapshot };
  updatedAt: string;
}

const SESSION_KEY = 'case-session';

export async function loadSession(): Promise<CaseSession | null> {
  if (!store) return null;
  try {
    return (await get<CaseSession>(SESSION_KEY, store)) ?? null;
  } catch {
    return null;
  }
}

/** Merge into the stored session (a different dataset replaces it). */
let sessionQueue: Promise<void> = Promise.resolve();

/** Writes are queued: each one reads the result of the previous, so no field is lost. */
export function saveSession(patch: Partial<CaseSession> & { datasetName: string }): Promise<void> {
  sessionQueue = sessionQueue.then(() => writeSession(patch));
  return sessionQueue;
}

async function writeSession(patch: Partial<CaseSession> & { datasetName: string }): Promise<void> {
  if (!store) return;
  try {
    const cur = await loadSession();
    const base: CaseSession = cur && cur.datasetName === patch.datasetName ? cur : { datasetName: patch.datasetName, writable: false, lastCaseId: null, updatedAt: '' };
    await set(SESSION_KEY, { ...base, ...patch, updatedAt: new Date().toISOString() }, store);
  } catch {
    // a failed session write must never break editing
  }
}

export function clearSession(): Promise<void> {
  sessionQueue = sessionQueue.then(() => (store ? del(SESSION_KEY, store).catch(() => undefined) : undefined));
  return sessionQueue;
}

// ------------------------------------------------------------------ drafts

export interface CaseDraft {
  dataset: string;
  caseId: string;
  dims: [number, number, number];
  /** Mask the edits were made on. */
  base: 'original' | 'corrected' | 'none';
  segments: Segment[];
  /** Linear indices of non-zero voxels and their label values. */
  indices: Uint32Array;
  values: Uint8Array;
  savedAt: string;
}

const draftKey = (dataset: string, caseId: string) => `draft:${dataset}:${caseId}`;

export async function saveDraft(d: CaseDraft): Promise<void> {
  if (store) await set(draftKey(d.dataset, d.caseId), d, store);
}

export async function loadDraft(dataset: string, caseId: string): Promise<CaseDraft | null> {
  if (!store) return null;
  try {
    return (await get<CaseDraft>(draftKey(dataset, caseId), store)) ?? null;
  } catch {
    return null;
  }
}

export async function deleteDraft(dataset: string, caseId: string): Promise<void> {
  if (store) await del(draftKey(dataset, caseId), store).catch(() => undefined);
}

export async function draftCaseIds(dataset: string): Promise<string[]> {
  if (!store) return [];
  const prefix = `draft:${dataset}:`;
  try {
    return (await keys(store)).map(String).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  } catch {
    return [];
  }
}
