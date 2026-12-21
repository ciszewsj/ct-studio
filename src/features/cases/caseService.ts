import { createStore, get as idbGet, set as idbSet } from 'idb-keyval';
import { toast } from 'sonner';
import { confirmChoice } from '@/components/confirm';
import { volumeRegistry } from '@/core/imaging/registry';
import type { ExportFile } from '@/core/segmentation/exportSeg';
import { type LabelStat, unionOfStats } from '@/core/segmentation/labelStats';
import { labelMapRegistry } from '@/core/segmentation/registry';
import { applySparse } from '@/core/segmentation/sparse';
import { notifyLabelsChanged } from '@/features/viewer/renderBus';
import { allTemplates, createSegmentation, importSegmentationFile, syncHistoryStore } from '@/features/segmentation/service';
import { closeVolume, loadImageFile } from '@/features/study-browser/importService';
import { focusOnRegion, goToSegmentation } from '@/features/viewer/focus';
import { useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { downloadBytes, pickFiles } from '@/utils/download';
import { errorMessage } from '@/utils/format';
import { runWorkerTask } from '@/workers/client';
import { type CaseReview, type CaseStatus, emptyReview, parseReviewFile, reviewsToCsv, serializeReviewFile } from './review';
import { correctedPathFor, groupCaseFiles, looksLikeCaseDataset, REVIEW_CSV, REVIEW_JSON } from './scan';
import { type DatasetSource, canOpenWritable, ensureWritePermission, pickDirectoryWritable, sourceFromDirectoryHandle, sourceFromFiles, sourceFromServer } from './source';
import { addRecent, isDesktop, joinPath, reveal, statPath } from '@/core/desktop/api';
import { browse } from '@/features/desktop/FileBrowserDialog';
import { showInFolderAction } from '@/features/desktop/files';
import { applyView, captureView, type ViewSnapshot } from '@/features/session/viewState';
import { useViewerStore } from '@/stores/viewer';
import { type CaseDraft, type SegDisplay, clearSession, deleteDraft, draftCaseIds, loadDraft, loadSession, saveDraft, saveSession } from './session';
import { type CaseItem, matchesFilter, useCaseStore } from './store';
import { dimsFromHeaderPrefix, HEADER_PREFIX_BYTES } from '@/core/imaging/headerDims';
import { itkSnapWorkspace, serializeItkSnapLabels } from '@/core/segmentation/itksnap';
import type { TemplateSegment } from '@/core/segmentation/templates';
import { labelsFromItkSnapText, segmentsToItkSnapLabels } from '@/features/segmentation/itksnapIO';

let source: DatasetSource | null = null;
let current: { caseId: string; volumeId: string; segId: string | null; stats: LabelStat[] } | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
/** Mask display to apply to the next case opened (carried over from the previous case / session). */
let carriedDisplay: SegDisplay | undefined;

const reviewStore = typeof indexedDB !== 'undefined' ? createStore('ct-studio-reviews', 'reviews') : undefined;

export function isCaseMode(): boolean {
  return source !== null;
}

/** Segmentation id of the case that is open (the mask being reviewed). */
export function currentCaseSegmentation(): string | null {
  return current?.segId ?? null;
}

export const DEFAULT_CASE_TEMPLATE = 'builtin-adrenal-glands';
export const ITKSNAP_LABELS = 'itksnap_labels.txt';

/** Template for case masks; falls back to the default when the chosen one no longer exists. */
function templateId(): string {
  const id = useSettingsStore.getState().caseTemplateId;
  return allTemplates().some((t) => t.id === id) ? id : DEFAULT_CASE_TEMPLATE;
}

/** Label names/colours used for case masks: the template, overridden by a label file in the dataset. */
function caseLabels(): TemplateSegment[] {
  const t = allTemplates().find((x) => x.id === templateId());
  const m = new Map<number, TemplateSegment>();
  for (const s of t?.segments ?? []) m.set(s.id, s);
  for (const s of datasetLabels?.segments ?? []) m.set(s.id, s);
  return [...m.values()].sort((a, b) => a.id - b.id);
}

function labelNames(): Record<string, string> {
  return Object.fromEntries(caseLabels().map((s) => [String(s.id), s.name]));
}

/** Label file found at the dataset root (ITK-SNAP label description), if any. */
let datasetLabels: { file: string; segments: TemplateSegment[] } | null = null;

export function datasetLabelFile(): string | null {
  return datasetLabels?.file ?? null;
}

async function findDatasetLabels(src: DatasetSource): Promise<{ file: string; segments: TemplateSegment[] } | null> {
  const candidates = src.paths
    .filter((p) => !p.includes('/') && /\.(txt|label)$/i.test(p))
    .sort((a, b) => Number(b === ITKSNAP_LABELS) - Number(a === ITKSNAP_LABELS));
  for (const p of candidates) {
    try {
      const f = await src.getFile(p);
      if (f.size > 512 * 1024) continue;
      const segs = labelsFromItkSnapText(p, await f.text());
      if (segs?.length) return { file: p, segments: segs };
    } catch {
      // unreadable: ignore
    }
  }
  return null;
}

function volumesFrom(stats: LabelStat[]): Record<string, number> {
  return Object.fromEntries(stats.map((s) => [String(s.label), Math.round((s.volumeMm3 / 1000) * 1000) / 1000]));
}

// ------------------------------------------------------------------ dataset

/** "Open case folder…": read-write where the browser allows it, read-only otherwise. */
export async function openDatasetDialog(): Promise<void> {
  if (!(await leaveCurrentCase())) return;
  try {
    if (isDesktop()) {
      const r = await browse({ mode: 'folder', title: 'Open case folder', purpose: 'cases', description: 'One subfolder per case with an image (e.g. image.nii.gz) and optionally a mask (mask.nii.gz).' });
      if (r) await loadDataset(await sourceFromServer(r[0]));
    } else if (canOpenWritable()) {
      const h = await pickDirectoryWritable();
      if (h) await loadDataset(await sourceFromDirectoryHandle(h, true));
    } else {
      const files = await pickFiles({ directory: true });
      if (files.length) await openDatasetFromFiles(files);
    }
  } catch (e) {
    toast.error(`Could not open the folder: ${errorMessage(e)}`);
  }
}

/** A dropped folder: becomes a case dataset if it looks like one. Returns false otherwise. */
export async function tryOpenDatasetFromHandle(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const probe = await sourceFromDirectoryHandle(handle, false);
  if (!looksLikeCaseDataset(probe.paths)) return false;
  if (!(await leaveCurrentCase())) return true;
  const writable = await ensureWritePermission(handle);
  await loadDataset(writable ? await sourceFromDirectoryHandle(handle, true) : probe);
  return true;
}

/** CT Studio desktop: open a case folder by its path (recent folders, file browser). */
export async function openDatasetPath(path: string): Promise<void> {
  if (!(await leaveCurrentCase())) return;
  try {
    await loadDataset(await sourceFromServer(path));
  } catch (e) {
    toast.error(`Could not open ${path}: ${errorMessage(e)}`);
  }
}

export async function openDatasetFromFiles(files: File[]): Promise<void> {
  if (!(await leaveCurrentCase())) return;
  await loadDataset(sourceFromFiles(files));
}

export function filesLookLikeDataset(files: File[]): boolean {
  const src = sourceFromFiles(files);
  return looksLikeCaseDataset(src.paths);
}

async function loadDataset(src: DatasetSource, opts: { resumeCaseId?: string | null; view?: CaseSessionView } = {}): Promise<void> {
  const scanned = groupCaseFiles(src.paths);
  if (!scanned.length) {
    toast.error('No cases found. Expected one folder per case containing an image (e.g. image.nii.gz) and optionally a mask (mask.nii.gz).');
    return;
  }
  closeCurrentCase();
  let reviews = new Map<string, CaseReview>();
  try {
    if (src.paths.includes(REVIEW_JSON)) reviews = parseReviewFile(await (await src.getFile(REVIEW_JSON)).text());
    else if (!src.writable && reviewStore) {
      const saved = await idbGet<string>(`review:${src.name}`, reviewStore);
      if (saved) reviews = parseReviewFile(saved);
    }
  } catch (e) {
    toast.warning(`Review file could not be read (${errorMessage(e)}); starting a new review.`);
  }
  datasetLabels = await findDatasetLabels(src);
  const drafts = new Set(await draftCaseIds(src.name));
  const cases: CaseItem[] = scanned.map((c) => ({
    ...c,
    review: reviews.get(c.id) ?? { ...emptyReview(c.id), savedFile: c.corrected },
    hasDraft: drafts.has(c.id),
  }));
  const session = await loadSession();
  const sameDataset = session?.datasetName === src.name;
  carriedDisplay = sameDataset ? session?.segDisplay : carriedDisplay;
  source = src;
  useCaseStore.getState().setDataset({ name: src.name, writable: src.writable }, cases);
  const nMasks = cases.filter((c) => c.mask).length;
  const nDone = cases.filter((c) => c.review.status !== 'todo').length;
  toast.success(`${src.name}: ${cases.length} cases, ${nMasks} with a mask, ${nDone} reviewed.`, {
    description: src.writable ? undefined : 'Opened read-only: corrected masks and the review are downloaded instead of saved in the folder.',
    duration: src.writable ? 3500 : 8000,
  });
  if (src.serverRoot) void addRecent({ path: src.serverRoot, kind: 'dataset', name: src.name, detail: `${cases.length} cases · ${nDone} reviewed` });
  for (const c of cases) for (const w of c.warnings) toast.warning(`${c.name}: ${w}`);
  const resumeId = opts.resumeCaseId ?? (sameDataset ? session?.lastCaseId : null);
  const first = cases.find((c) => c.id === resumeId) ?? cases.find((c) => c.review.status === 'todo') ?? cases[0];
  useCaseStore.getState().setResumable(null);
  await saveSession({ datasetName: src.name, handle: src.handle, serverRoot: src.serverRoot, writable: src.writable, lastCaseId: first.id });
  if (drafts.size) toast.info(`${drafts.size} case(s) have unsaved edits kept in this browser; they come back when you open those cases.`, { duration: 6000 });
  const view = opts.view ?? (sameDataset && session?.view?.caseId === first.id ? session.view : undefined);
  await openCase(first.id, { skipGuard: true, view: view?.snapshot });
}

export async function closeDataset(): Promise<void> {
  if (!(await leaveCurrentCase())) return;
  flushReviews();
  closeCurrentCase();
  source = null;
  carriedDisplay = undefined;
  useCaseStore.getState().close();
  await clearSession();
}

// ------------------------------------------------------------------ cases

function closeCurrentCase(): void {
  if (current) {
    if (volumeRegistry.get(current.volumeId)) closeVolume(current.volumeId);
    current = null;
    syncHistoryStore();
  }
  useCaseStore.getState().setCurrent(null, null);
}

/** Unsaved-changes guard. Resolves true when it is fine to leave the current case. */
export async function leaveCurrentCase(): Promise<boolean> {
  if (!current?.segId) return true;
  const meta = useSegStore.getState().segmentations[current.segId];
  if (!meta?.dirty) return true;
  const c = useCaseStore.getState().cases.find((x) => x.id === current!.caseId);
  const choice = await confirmChoice(
    `Unsaved changes in ${c?.name ?? 'this case'}`,
    [
      { id: 'cancel', label: 'Stay', variant: 'ghost' },
      { id: 'discard', label: 'Discard changes', variant: 'outline' },
      { id: 'save', label: 'Save mask', variant: 'default' },
    ],
    'The edited mask has not been saved.',
  );
  if (choice === 'save') return saveCurrentCase();
  if (choice === 'discard' && current) await discardDraft(current.caseId);
  return choice === 'discard';
}

export interface OpenCaseOptions {
  skipGuard?: boolean;
  /** 'auto': corrected mask if present, else the original. */
  mask?: 'auto' | 'original';
  /** Put the crosshair / zoom back here instead of focusing on the mask (after a reload). */
  view?: ViewSnapshot;
}

type CaseSessionView = { caseId: string; snapshot: ViewSnapshot };

export async function openCase(id: string, opts: OpenCaseOptions = {}): Promise<boolean> {
  const st = useCaseStore.getState();
  const c = st.cases.find((x) => x.id === id);
  if (!c || !source || st.loadingId) return false;
  if (!opts.skipGuard && !(await leaveCurrentCase())) return false;
  st.setLoading(id);
  try {
    carriedDisplay = captureSegDisplay(current?.segId) ?? carriedDisplay;
    closeCurrentCase();
    const info = await loadImageFile(await source.getFile(c.image), { name: c.name, quiet: true, remember: false });
    if (!info) return false;
    current = { caseId: id, volumeId: info.id, segId: null, stats: [] };
    const which = opts.mask === 'original' ? (c.mask ? 'original' : 'none') : c.corrected ? 'corrected' : c.mask ? 'original' : 'none';
    if (which !== 'none') {
      const path = which === 'corrected' ? c.corrected! : c.mask!;
      const res = await importSegmentationFile(await source.getFile(path), info.id, {
        templateId: templateId(),
        labels: datasetLabels?.segments,
        name: which === 'corrected' ? 'Mask (corrected)' : 'Mask',
        quiet: true,
      });
      if (res?.ids.length) {
        current.segId = res.ids[0];
        current.stats = res.stats;
        useCaseStore.getState().setCurrentStats(res.stats);
      }
    }
    if (!current.segId) current.segId = createSegmentation(info.id, templateId(), 'Mask');
    if (current.segId && carriedDisplay) applySegDisplay(current.segId, carriedDisplay);
    st.setCurrent(id, which);
    void saveSession({ datasetName: source.name, lastCaseId: id, segDisplay: carriedDisplay });
    const restored = c.hasDraft && current.segId ? await restoreDraft(c, current.segId, info.id) : false;
    if (opts.view && applyView(info.id, opts.view)) return true;
    if (restored) {
      await focusCurrentMask();
      return true;
    }
    const u = unionOfStats(current.stats, volumeRegistry.get(info.id)?.geometry.spacing);
    if (u) focusOnRegion(info.id, u);
    else if (which !== 'none') toast.info(`${c.name}: the mask is empty.`);
    return true;
  } catch (e) {
    toast.error(`Could not open ${c.name}: ${errorMessage(e)}`);
    return false;
  } finally {
    useCaseStore.getState().setLoading(null);
  }
}

/** Cases in the list order that pass the current filter (the open case always included). */
function navigableCases(): CaseItem[] {
  const st = useCaseStore.getState();
  return st.cases.filter((c) => c.id === st.currentId || matchesFilter(c.review.status, st.filter));
}

export async function nextCase(delta: 1 | -1): Promise<void> {
  const list = navigableCases();
  const cur = useCaseStore.getState().currentId;
  const i = list.findIndex((c) => c.id === cur);
  const target = list[i + delta];
  if (!target) {
    toast.info(delta > 0 ? 'This is the last case in the list.' : 'This is the first case in the list.');
    return;
  }
  await openCase(target.id);
}

/** Crosshair + zoom on the mask (all labels, or one label). Uses the current voxels. */
export async function focusCurrentMask(label?: number): Promise<void> {
  if (!current?.segId) return;
  const r = await goToSegmentation(current.segId, label);
  if (!r) return;
  current.stats = r.stats;
  useCaseStore.getState().setCurrentStats(r.stats);
  if (!r.found) toast.info(label ? 'This segment has no voxels.' : 'The mask is empty.');
}

// ------------------------------------------------------------------ saving

/** Save the open case's mask (all labels, uint8, reference geometry). Returns true on success. */
export async function saveCurrentCase(): Promise<boolean> {
  if (!current?.segId || !source) return false;
  const st = useCaseStore.getState();
  const c = st.cases.find((x) => x.id === current!.caseId);
  const meta = useSegStore.getState().segmentations[current.segId];
  const vol = volumeRegistry.get(current.volumeId);
  const labels = labelMapRegistry.get(current.segId);
  if (!c || !meta || !vol || !labels) return false;
  const t = toast.loading(`Saving ${c.name}…`);
  try {
    const [files, stats] = await Promise.all([
      runWorkerTask<ExportFile[]>({
        type: 'exportSegmentation',
        request: {
          baseName: 'mask_corrected',
          labels,
          segments: meta.segments,
          segmentIds: meta.segments.map((s) => s.id),
          geometry: vol.geometry,
          referenceSource: vol.source,
          referenceName: c.name,
          format: 'nii.gz',
          mode: 'multilabel',
          sidecar: false,
        },
      }),
      runWorkerTask<LabelStat[]>({ type: 'labelStats', labels, dims: vol.geometry.dims, spacing: vol.geometry.spacing }),
    ]);
    const bytes = files[0].bytes;
    const path = correctedPathFor(c);
    let where: string;
    if (source.writable) {
      await source.writeFile(path, bytes);
      where = path;
      st.updateCase(c.id, { corrected: path });
    } else {
      where = `${c.name}_mask_corrected.nii.gz`;
      downloadBytes(where, bytes);
    }
    const wasModified = meta.dirty || st.currentMask === 'corrected';
    current.stats = stats;
    st.setCurrentStats(stats);
    st.updateReview(c.id, {
      savedFile: where,
      volumesCm3: volumesFrom(stats),
      status: wasModified && (c.review.status === 'todo' || c.review.status === 'ok') ? 'corrected' : c.review.status,
    });
    useSegStore.getState().update(meta.id, { dirty: false, name: 'Mask (corrected)' });
    useCaseStore.getState().setCurrent(c.id, 'corrected');
    persistReviews(true);
    await discardDraft(c.id);
    toast.success(`Saved ${where}`, {
      id: t,
      description: source.writable ? 'The original mask was not modified.' : 'Downloaded (folder opened read-only).',
      action: source.serverRoot ? showInFolderAction(joinPath(source.serverRoot, path)) : undefined,
    });
    return true;
  } catch (e) {
    toast.error(`Saving failed: ${errorMessage(e)}`, { id: t });
    return false;
  }
}

// ------------------------------------------------------------------ review

export function setCaseStatus(id: string, status: CaseStatus): void {
  const st = useCaseStore.getState();
  const c = st.cases.find((x) => x.id === id);
  if (!c) return;
  const patch: Partial<CaseReview> = { status };
  if (current?.caseId === id && current.stats.length && !c.review.volumesCm3) patch.volumesCm3 = volumesFrom(current.stats);
  st.updateReview(id, patch);
  persistReviews(true);
}

export function setCaseComment(id: string, comment: string): void {
  useCaseStore.getState().updateReview(id, { comment });
  persistReviews(false);
}

/** "Mask OK" and open the next case. */
export async function markOkAndNext(): Promise<void> {
  const id = useCaseStore.getState().currentId;
  if (!id) return;
  setCaseStatus(id, 'ok');
  await nextCase(1);
}

function reviewPayload(): { json: string; csv: string } | null {
  const st = useCaseStore.getState();
  if (!st.dataset) return null;
  const reviews = st.cases.map((c) => c.review);
  return { json: serializeReviewFile(st.dataset.name, labelNames(), reviews), csv: reviewsToCsv(reviews, labelNames()) };
}

async function writeReviews(): Promise<void> {
  const p = reviewPayload();
  if (!p || !source) return;
  try {
    if (source.writable) {
      await source.writeFile(REVIEW_JSON, p.json);
      await source.writeFile(REVIEW_CSV, p.csv);
    } else if (reviewStore) {
      await idbSet(`review:${source.name}`, p.json, reviewStore);
    }
  } catch (e) {
    toast.error(`Review could not be saved: ${errorMessage(e)}`);
  }
}

/** Debounced save of the review (immediately when `now`). */
export function persistReviews(now: boolean): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void writeReviews();
  }, now ? 0 : 600);
}

function flushReviews(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
    void writeReviews();
  }
}

export function downloadReview(): void {
  const p = reviewPayload();
  if (!p) return;
  downloadBytes(REVIEW_CSV, p.csv, 'text/csv');
  downloadBytes(REVIEW_JSON, p.json, 'application/json');
}

/** Replace the current mask with the original file (unsaved edits are discarded after confirmation). */
export async function revertToOriginal(): Promise<void> {
  const st = useCaseStore.getState();
  const c = st.cases.find((x) => x.id === st.currentId);
  if (!c?.mask) return;
  const choice = await confirmChoice(
    `Load the original mask of ${c.name}?`,
    [
      { id: 'cancel', label: 'Cancel', variant: 'ghost' },
      { id: 'ok', label: 'Load original', variant: 'default' },
    ],
    'Unsaved edits are discarded. A saved mask_corrected.nii.gz stays on disk until you save again.',
  );
  if (choice === 'ok') {
    await discardDraft(c.id);
    await openCase(c.id, { mask: 'original', skipGuard: true });
  }
}

export function currentCaseVolumeId(): string | null {
  return current?.volumeId ?? null;
}

/** Keep the volume list in sync if the user closes the case volume by hand. */
useStudyStore.subscribe((s) => {
  if (current && !s.volumes.some((v) => v.id === current!.volumeId)) {
    current = null;
    useCaseStore.getState().setCurrent(null, null);
  }
});

// ------------------------------------------------------------------ display carried between cases

function captureSegDisplay(segId: string | null | undefined): SegDisplay | undefined {
  const m = segId ? useSegStore.getState().segmentations[segId] : undefined;
  if (!m) return undefined;
  return {
    visible: m.visible,
    opacity: m.opacity,
    outline: m.outline,
    outlineThickness: m.outlineThickness,
    showOnlyActive: m.showOnlyActive,
    segments: Object.fromEntries(m.segments.map((s) => [s.id, { visible: s.visible, opacity: s.opacity }])),
  };
}

function applySegDisplay(segId: string, d: SegDisplay): void {
  const st = useSegStore.getState();
  const m = st.segmentations[segId];
  if (!m) return;
  st.update(segId, { visible: d.visible, opacity: d.opacity, outline: d.outline, outlineThickness: d.outlineThickness, showOnlyActive: d.showOnlyActive });
  st.setSegments(segId, m.segments.map((s) => (d.segments[s.id] ? { ...s, ...d.segments[s.id] } : s)), false);
}

// ------------------------------------------------------------------ drafts (unsaved edits survive a reload)

let draftTimer: ReturnType<typeof setTimeout> | null = null;
let draftBusy = false;
let draftedVersion = -1;
/** Bumped on save/discard so that a draft being written is dropped. */
let draftEpoch = 0;
let displayTimer: ReturnType<typeof setTimeout> | null = null;

async function discardDraft(caseId: string): Promise<void> {
  draftEpoch++;
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = null;
  if (source) await deleteDraft(source.name, caseId);
  useCaseStore.getState().updateCase(caseId, { hasDraft: false });
}

function scheduleDraft(): void {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    draftTimer = null;
    void writeDraft();
  }, 1200);
}

async function writeDraft(): Promise<void> {
  const cur = current;
  const src = source;
  if (!cur?.segId || !src) return;
  if (draftBusy) {
    scheduleDraft();
    return;
  }
  const meta = useSegStore.getState().segmentations[cur.segId];
  const labels = labelMapRegistry.get(cur.segId);
  const vol = volumeRegistry.get(cur.volumeId);
  if (!meta?.dirty || !labels || !vol) return;
  draftBusy = true;
  const epoch = draftEpoch;
  const version = meta.version;
  try {
    const copy = labels.slice();
    const sp = await runWorkerTask<{ indices: Uint32Array; values: Uint8Array }>({ type: 'sparseLabels', labels: copy }, { transfer: [copy.buffer] });
    const still = useSegStore.getState().segmentations[cur.segId];
    if (epoch !== draftEpoch || !still?.dirty || current?.caseId !== cur.caseId) return;
    const draft: CaseDraft = {
      dataset: src.name,
      caseId: cur.caseId,
      dims: [...vol.geometry.dims] as [number, number, number],
      base: useCaseStore.getState().currentMask ?? 'none',
      segments: still.segments,
      indices: sp.indices,
      values: sp.values,
      savedAt: new Date().toISOString(),
    };
    await saveDraft(draft);
    draftedVersion = version;
    useCaseStore.getState().updateCase(cur.caseId, { hasDraft: true });
  } catch {
    // drafts are best effort; the unsaved-changes guard still protects the edits
  } finally {
    draftBusy = false;
  }
}

/**
 * Unsaved edits kept for the case just opened are put back automatically (a toast offers to
 * discard them). Returns true when they were restored.
 */
async function restoreDraft(c: CaseItem, segId: string, volumeId: string): Promise<boolean> {
  if (!source) return false;
  const d = await loadDraft(source.name, c.id);
  const vol = volumeRegistry.get(volumeId);
  const labels = labelMapRegistry.get(segId);
  if (!d || !vol || !labels) return false;
  if (d.dims.some((n, a) => n !== vol.geometry.dims[a]) || (d.indices.length && d.indices[d.indices.length - 1] >= labels.length)) {
    toast.warning(`${c.name}: the kept unsaved edits do not match this image and were ignored.`);
    await discardDraft(c.id);
    return false;
  }
  applySparse(labels, d.indices, d.values);
  const st = useSegStore.getState();
  st.setSegments(segId, d.segments.map((s) => ({ ...s })), true);
  st.touch(segId);
  draftedVersion = useSegStore.getState().segmentations[segId]?.version ?? -1;
  notifyLabelsChanged(segId, null);
  const when = new Date(d.savedAt).toLocaleString();
  toast.info(`${c.name}: unsaved edits restored`, {
    description: `Kept in this browser (${when}). Save the mask (Ctrl+S) to write them to the folder.`,
    duration: 10000,
    action: {
      label: 'Discard edits',
      onClick: () =>
        void (async () => {
          await discardDraft(c.id);
          if (current?.caseId === c.id && current.segId) useSegStore.getState().update(current.segId, { dirty: false });
          await openCase(c.id, { skipGuard: true });
        })(),
    },
  });
  return true;
}

/** Write a pending draft now (the page is being hidden or reloaded). */
export function flushCaseDraft(): void {
  if (draftTimer) {
    clearTimeout(draftTimer);
    draftTimer = null;
    void writeDraft();
  }
  if (viewTimer) {
    clearTimeout(viewTimer);
    viewTimer = null;
    saveView();
  }
}

let viewTimer: ReturnType<typeof setTimeout> | null = null;

function saveView(): void {
  if (!current || !source) return;
  void saveSession({ datasetName: source.name, view: { caseId: current.caseId, snapshot: captureView(current.volumeId) } });
}

useViewerStore.subscribe((s, prev) => {
  if (!current || !source || (s.cursors === prev.cursors && s.viewports === prev.viewports)) return;
  if (viewTimer) clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    viewTimer = null;
    saveView();
  }, 700);
});

/** Show the open case in the file manager (CT Studio desktop). */
export function revealCurrentCase(): void {
  const st = useCaseStore.getState();
  const c = st.cases.find((x) => x.id === st.currentId);
  if (!c || !source?.serverRoot) return;
  void reveal(joinPath(source.serverRoot, c.corrected ?? c.mask ?? c.image)).catch((e) => toast.error(errorMessage(e)));
}

export function datasetRoot(): string | null {
  return source?.serverRoot ?? null;
}

useSegStore.subscribe((s, prev) => {
  const segId = current?.segId;
  if (!segId || !source) return;
  const m = s.segmentations[segId];
  const pm = prev.segmentations[segId];
  if (!m || m === pm) return;
  if (m.dirty && m.version !== draftedVersion && m.version !== pm?.version) scheduleDraft();
  if (pm && (m.visible !== pm.visible || m.opacity !== pm.opacity || m.outline !== pm.outline || m.outlineThickness !== pm.outlineThickness || m.showOnlyActive !== pm.showOnlyActive || m.segments !== pm.segments)) {
    if (displayTimer) clearTimeout(displayTimer);
    displayTimer = setTimeout(() => {
      displayTimer = null;
      const d = captureSegDisplay(current?.segId);
      if (d && source) {
        carriedDisplay = d;
        void saveSession({ datasetName: source.name, segDisplay: d });
      }
    }, 800);
  }
});

// ------------------------------------------------------------------ resume after a reload

/** Called at start-up: offer to resume the last dataset. */
export async function checkResumable(): Promise<void> {
  const s = await loadSession();
  if (!s || source) return;
  const resume = { resumeCaseId: s.lastCaseId, view: s.view };
  // desktop: the folder is opened again directly
  if (s.serverRoot && isDesktop()) {
    try {
      if ((await statPath(s.serverRoot)).dir) {
        await loadDataset(await sourceFromServer(s.serverRoot), resume);
        return;
      }
    } catch {
      /* fall through to the resume card */
    }
  }
  // browser: no prompt needed when the permission is still granted ("Allow on every visit")
  const h = s.handle as unknown as { queryPermission?: (d: { mode: 'readwrite' | 'read' }) => Promise<PermissionState> } | undefined;
  if (h?.queryPermission) {
    try {
      const rw = (await h.queryPermission({ mode: 'readwrite' })) === 'granted';
      if (rw || (await h.queryPermission({ mode: 'read' })) === 'granted') {
        await loadDataset(await sourceFromDirectoryHandle(s.handle!, rw), resume);
        return;
      }
    } catch {
      /* ask with the resume card */
    }
  }
  useCaseStore.getState().setResumable({ datasetName: s.datasetName, lastCaseId: s.lastCaseId, hasHandle: !!s.handle });
}

/** "Resume": reopen the stored folder (asks for permission again) and the last case. */
export async function resumeSession(): Promise<void> {
  const s = await loadSession();
  if (!s) return;
  if (!s.handle) {
    toast.info(`Pick the folder ${s.datasetName} again; the review continues at the last case.`);
    await openDatasetDialog();
    return;
  }
  try {
    const writable = await ensureWritePermission(s.handle);
    if (!writable) {
      const h = s.handle as unknown as { requestPermission?: (d: { mode: 'read' }) => Promise<PermissionState> };
      if ((await h.requestPermission?.({ mode: 'read' })) !== 'granted') {
        toast.error('Access to the folder was not granted.');
        return;
      }
    }
    await loadDataset(await sourceFromDirectoryHandle(s.handle, writable), { resumeCaseId: s.lastCaseId, view: s.view });
  } catch (e) {
    toast.error(`Could not reopen ${s.datasetName}: ${errorMessage(e)}. Open the folder again.`);
  }
}

export async function forgetSession(): Promise<void> {
  await clearSession();
  useCaseStore.getState().setResumable(null);
}

// ------------------------------------------------------------------ ITK-SNAP files

export interface ItkSnapWriteResult {
  workspaces: number;
  skipped: string[];
}

/**
 * Write ITK-SNAP files into the dataset folder: `itksnap_labels.txt` at the root and
 * `<case>/<case>.itksnap` (image + corrected mask if saved, else the original mask, with the label
 * table). The workspaces use a placeholder save location, so ITK-SNAP resolves the images next to
 * the workspace file — the folder can be moved or sent elsewhere.
 */
export async function writeItkSnapFiles(onProgress?: (done: number, total: number) => void): Promise<ItkSnapWriteResult | null> {
  const src = source;
  const st = useCaseStore.getState();
  if (!src || !st.dataset) return null;
  if (!src.writable) {
    downloadBytes(ITKSNAP_LABELS, serializeItkSnapLabels(segmentsToItkSnapLabels(caseLabels().map((s) => ({ ...s, visible: true })))), 'text/plain');
    toast.info('The folder is read-only: only the label file was downloaded. Open the folder in Chrome or Edge to write workspaces next to the cases.');
    return null;
  }
  const labels = segmentsToItkSnapLabels(caseLabels().map((s) => ({ ...s, visible: true })));
  if (!datasetLabels || datasetLabels.file === ITKSNAP_LABELS) await src.writeFile(ITKSNAP_LABELS, serializeItkSnapLabels(labels));
  const skipped: string[] = [];
  let n = 0;
  for (const [i, c] of st.cases.entries()) {
    onProgress?.(i, st.cases.length);
    try {
      const imgFile = await src.getFile(c.image);
      const dims = dimsFromHeaderPrefix(new Uint8Array(await imgFile.slice(0, HEADER_PREFIX_BYTES).arrayBuffer()));
      if (!dims) {
        skipped.push(`${c.name}: image header not recognised`);
        continue;
      }
      const base = `/ct-studio-workspace/${st.dataset.name}/${c.id}`.replace(/\/+/g, '/');
      const fileName = (p: string) => p.split('/').pop()!;
      const seg = c.corrected ?? c.mask;
      const xml = itkSnapWorkspace({
        saveLocation: base,
        image: `${base}/${fileName(c.image)}`,
        imageDims: dims,
        segmentation: seg ? `${base}/${fileName(seg)}` : undefined,
        labels,
      });
      await src.writeFile(c.id === '.' ? `${st.dataset.name}.itksnap` : `${c.id}/${c.name}.itksnap`, xml);
      n++;
    } catch (e) {
      skipped.push(`${c.name}: ${errorMessage(e)}`);
    }
  }
  onProgress?.(st.cases.length, st.cases.length);
  return { workspaces: n, skipped };
}
