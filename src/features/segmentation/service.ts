import { toast } from 'sonner';
import { volumeRegistry } from '@/core/imaging/registry';
import { applyDiff, diffBounds, type LabelDiff } from '@/core/segmentation/changes';
import { HistoryManager, type HistoryEntry } from '@/core/segmentation/history';
import { type Segment, type SegmentationMeta, makeSegment, MAX_LABEL } from '@/core/segmentation/model';
import { labelMapRegistry } from '@/core/segmentation/registry';
import { BUILTIN_TEMPLATES, type SegmentTemplate } from '@/core/segmentation/templates';
import { segmentsFromSidecar } from '@/core/segmentation/exportSeg';
import { allocate } from '@/core/imaging/volume';
import { useHistoryStore } from '@/stores/history';
import { segmentationsOfVolume, useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { uid } from '@/utils/id';
import { errorMessage } from '@/utils/format';
import { notifyLabelsChanged } from '@/features/viewer/renderBus';
import { runWorkerTask, isAbortError } from '@/workers/client';
import type { SegmentationPayload } from '@/workers/protocol';
import type { LabelStat } from '@/core/segmentation/labelStats';

export const history = new HistoryManager(useSettingsStore.getState().historyBudgetMB * 1024 * 1024);

useSettingsStore.subscribe((s) => {
  const bytes = s.historyBudgetMB * 1024 * 1024;
  if (bytes !== history.budgetBytes) {
    history.setBudget(bytes);
    syncHistoryStore();
  }
});

export function syncHistoryStore(): void {
  useHistoryStore.getState().set({
    entries: history.summaries(),
    position: history.position,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    totalBytes: history.totalBytes,
  });
}

export function allTemplates(): SegmentTemplate[] {
  return [...BUILTIN_TEMPLATES, ...useSettingsStore.getState().templates];
}

function segmentsFromTemplate(t: SegmentTemplate | undefined): Segment[] {
  if (!t) return [makeSegment(1)];
  return t.segments.map((s) => makeSegment(s.id, { name: s.name, color: s.color, opacity: s.opacity }));
}

function uniqueName(volumeId: string, base: string): string {
  const names = new Set(segmentationsOfVolume(useSegStore.getState(), volumeId).map((m) => m.name));
  if (!names.has(base)) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
}

function baseMeta(volumeId: string, name: string, segments: Segment[]): SegmentationMeta {
  return {
    id: uid('seg'),
    name: uniqueName(volumeId, name),
    volumeId,
    segments,
    activeSegmentId: segments[0]?.id ?? null,
    locked: false,
    dirty: false,
    version: 0,
    visible: true,
    opacity: 1,
    outline: false,
    outlineThickness: 2,
    showOnlyActive: false,
  };
}

export function createSegmentation(volumeId: string, templateId?: string, name?: string): string | null {
  const vol = volumeRegistry.get(volumeId);
  if (!vol) return null;
  const tmpl = allTemplates().find((t) => t.id === (templateId ?? useSettingsStore.getState().defaultTemplateId));
  let labels: Uint8Array;
  try {
    labels = allocate(Uint8Array, vol.data.length, 'segmentation');
  } catch (e) {
    toast.error(errorMessage(e));
    return null;
  }
  // "Adrenal: 1 = left, …" → "Adrenal" (the part after a colon only explains the numbering)
  const meta = baseMeta(volumeId, name ?? (tmpl ? tmpl.name.split(':')[0].trim() : 'Segmentation'), segmentsFromTemplate(tmpl));
  labelMapRegistry.set(meta.id, labels);
  useSegStore.getState().add(meta);
  return meta.id;
}

export function duplicateSegmentation(id: string): string | null {
  const m = useSegStore.getState().segmentations[id];
  const labels = labelMapRegistry.get(id);
  if (!m || !labels) return null;
  let copy: Uint8Array;
  try {
    copy = labels.slice();
  } catch (e) {
    toast.error(`Not enough memory to duplicate: ${errorMessage(e)}`);
    return null;
  }
  const meta: SegmentationMeta = { ...baseMeta(m.volumeId, `${m.name} copy`, m.segments.map((s) => ({ ...s }))), opacity: m.opacity, outline: m.outline, outlineThickness: m.outlineThickness, dirty: true };
  labelMapRegistry.set(meta.id, copy);
  useSegStore.getState().add(meta);
  return meta.id;
}

export function deleteSegmentation(id: string): void {
  history.removeSegmentation(id);
  labelMapRegistry.remove(id);
  useSegStore.getState().removeMeta(id);
  syncHistoryStore();
  notifyLabelsChanged(id, null);
}

/** Remove a class: its voxels become background. Undoable. */
export function removeSegment(segId: string, segmentId: number): void {
  const m = useSegStore.getState().segmentations[segId];
  const labels = labelMapRegistry.get(segId);
  if (!m || !labels) return;
  const seg = m.segments.find((s) => s.id === segmentId);
  if (!seg) return;
  const diff = clearLabel(labels, segmentId);
  const after = m.segments.filter((s) => s.id !== segmentId);
  history.push({ label: `Delete segment "${seg.name}"`, segmentationId: segId, diff, segmentsBefore: m.segments, segmentsAfter: after });
  useSegStore.getState().setSegments(segId, after);
  if (diff) afterVoxelChange(segId, diff);
  syncHistoryStore();
}

/** Erase all voxels of a class (keeps the class). Undoable. */
export function clearSegmentVoxels(segId: string, segmentId: number): void {
  const m = useSegStore.getState().segmentations[segId];
  const labels = labelMapRegistry.get(segId);
  if (!m || !labels) return;
  const seg = m.segments.find((s) => s.id === segmentId);
  const diff = clearLabel(labels, segmentId);
  if (!diff) {
    toast.info('The segment is already empty.');
    return;
  }
  history.push({ label: `Clear segment "${seg?.name ?? segmentId}"`, segmentationId: segId, diff });
  afterVoxelChange(segId, diff);
  syncHistoryStore();
}

function clearLabel(labels: Uint8Array, label: number): LabelDiff | null {
  let count = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i] === label) count++;
  if (!count) return null;
  const indices = new Uint32Array(count);
  let n = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === label) {
      indices[n++] = i;
      labels[i] = 0;
    }
  }
  return { indices, before: new Uint8Array(count).fill(label), after: new Uint8Array(count) };
}

/** Rename/recolour segments from a template (by label id); adds missing classes. */
export function applyTemplate(segId: string, templateId: string): void {
  const m = useSegStore.getState().segmentations[segId];
  const t = allTemplates().find((x) => x.id === templateId);
  if (!m || !t) return;
  const map = new Map(m.segments.map((s) => [s.id, s]));
  for (const ts of t.segments) {
    const prev = map.get(ts.id);
    map.set(ts.id, { ...(prev ?? makeSegment(ts.id)), name: ts.name, color: ts.color, opacity: ts.opacity });
  }
  useSegStore.getState().setSegments(segId, [...map.values()].sort((a, b) => a.id - b.id));
}

export function afterVoxelChange(segId: string, diff: LabelDiff | null): void {
  useSegStore.getState().touch(segId);
  const vol = volumeRegistry.get(useSegStore.getState().segmentations[segId]?.volumeId);
  notifyLabelsChanged(segId, diff && vol ? diffBounds(diff, vol.geometry.dims) : null);
}

function applyEntry(e: HistoryEntry, direction: 'undo' | 'redo'): void {
  const labels = labelMapRegistry.get(e.segmentationId);
  if (!labels) return;
  if (e.diff) applyDiff(labels, e.diff, direction);
  const segs = direction === 'undo' ? e.segmentsBefore : e.segmentsAfter;
  if (segs) useSegStore.getState().setSegments(e.segmentationId, segs);
  afterVoxelChange(e.segmentationId, e.diff);
}

export function undo(): void {
  const e = history.undo();
  if (!e) return;
  applyEntry(e, 'undo');
  syncHistoryStore();
}

export function redo(): void {
  const e = history.redo();
  if (!e) return;
  applyEntry(e, 'redo');
  syncHistoryStore();
}

export function jumpToHistory(position: number): void {
  const plan = history.planJump(position);
  for (const e of plan.undo) applyEntry(e, 'undo');
  for (const e of plan.redo) applyEntry(e, 'redo');
  syncHistoryStore();
}

export function toggleAllSegmentationsVisible(volumeId: string | null): void {
  const list = segmentationsOfVolume(useSegStore.getState(), volumeId);
  if (!list.length) return;
  const anyVisible = list.some((m) => m.visible);
  for (const m of list) useSegStore.getState().update(m.id, { visible: !anyVisible });
}

export interface ImportSegOptions {
  /** CT Studio sidecar JSON with names/colours. */
  sidecar?: File;
  /** Names/colours by label value; its classes are added even when absent from the file. */
  templateId?: string;
  /** Names/colours from a label file (e.g. ITK-SNAP .txt); classes are added like a template's. */
  labels?: { id: number; name: string; color: string; opacity?: number }[];
  /** Segmentation name (default: file name). */
  name?: string;
  /** No success toast. */
  quiet?: boolean;
}

export interface ImportSegResult {
  ids: string[];
  stats: LabelStat[];
}

/**
 * Import a NIfTI/NRRD segmentation onto the given volume. Names/colours come from (in increasing
 * precedence) a class template, a CT Studio sidecar JSON, and metadata inside the file.
 */
export async function importSegmentationFile(file: File, volumeId: string, opts: ImportSegOptions = {}): Promise<ImportSegResult | null> {
  const vol = volumeRegistry.get(volumeId);
  if (!vol) {
    toast.error('Open an image first; segmentations are imported onto the active volume.');
    return null;
  }
  const taskId = uid('task');
  const ctrl = new AbortController();
  const studies = useStudyStore.getState();
  studies.startTask({ id: taskId, label: `Importing ${file.name}`, done: 0, total: 1, cancel: () => ctrl.abort() });
  try {
    const res = await runWorkerTask<SegmentationPayload>(
      { type: 'loadSegmentationFile', file, reference: vol.geometry },
      { signal: ctrl.signal, onProgress: (d, t, msg) => useStudyStore.getState().updateTask(taskId, d, t, msg) },
    );
    let sidecarSegs: ReturnType<typeof segmentsFromSidecar> = null;
    if (opts.sidecar) {
      try {
        sidecarSegs = segmentsFromSidecar(JSON.parse(await opts.sidecar.text()));
      } catch {
        toast.warning(`${opts.sidecar.name}: not a valid CT Studio sidecar; ignored.`);
      }
    }
    const template = opts.templateId ? allTemplates().find((t) => t.id === opts.templateId) : undefined;
    const ids: string[] = [];
    for (const layer of res.layers) {
      const known = new Map<number, { name: string; color: string; opacity?: number }>();
      for (const s of template?.segments ?? []) known.set(s.id, s);
      for (const s of opts.labels ?? []) known.set(s.id, s);
      for (const s of sidecarSegs ?? []) known.set(s.id, s);
      for (const s of layer.segments ?? []) known.set(s.id, s);
      const fromTemplate = [...(template?.segments.map((s) => s.id) ?? []), ...(opts.labels?.map((s) => s.id) ?? [])];
      const ids0 = new Set<number>([...layer.values, ...fromTemplate, ...(layer.segments ?? []).map((s) => s.id), ...(sidecarSegs ?? []).map((s) => s.id)].filter((v) => v >= 1 && v <= MAX_LABEL));
      const segments = [...ids0].sort((a, b) => a - b).map((id) => {
        const k = known.get(id);
        return makeSegment(id, k ? { name: k.name, color: k.color, opacity: k.opacity ?? 0.5 } : { name: `Label ${id}` });
      });
      if (!segments.length) segments.push(makeSegment(1));
      const meta = baseMeta(volumeId, res.layers.length > 1 ? layer.name : (opts.name ?? layer.name), segments);
      meta.source = { fileName: file.name, format: res.format };
      labelMapRegistry.set(meta.id, layer.labels);
      useSegStore.getState().add(meta);
      ids.push(meta.id);
    }
    const n = res.layers.reduce((s, l) => s + l.values.length, 0);
    if (!opts.quiet) toast.success(`Imported ${file.name}: ${n} label value(s).`);
    for (const w of res.warnings) toast.warning(w, { duration: 10000 });
    return { ids, stats: res.layers.flatMap((l) => l.stats) };
  } catch (e) {
    if (!isAbortError(e)) toast.error(`Could not import ${file.name}: ${errorMessage(e)}`);
    return null;
  } finally {
    useStudyStore.getState().endTask(taskId);
  }
}

export function segmentationsDirty(): boolean {
  const s = useSegStore.getState();
  return s.order.some((id) => s.segmentations[id]?.dirty);
}
