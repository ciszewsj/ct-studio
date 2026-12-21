/**
 * Work outside case mode (images opened with Open / drag & drop) survives a page reload.
 *
 * Kept in IndexedDB of this browser, on this computer only:
 *  - the opened image files (the browser keeps its own copy of each File),
 *  - every segmentation of those images: names, colours, display, unsaved state and the voxels
 *    (stored sparsely: index + label of non-zero voxels),
 *  - the active image and where the user was looking (crosshair, zoom, pan).
 *
 * After a reload everything is loaded back automatically. Closing an image deletes its copy;
 * Settings → "Restore open images after a reload" turns this off and deletes everything.
 */
import { createStore, del, entries, get, set } from 'idb-keyval';
import { toast } from 'sonner';
import type { DicomInstanceMeta } from '@/core/imaging/dicom/parse';
import { volumeRegistry } from '@/core/imaging/registry';
import { allocate } from '@/core/imaging/volume';
import type { SegmentationMeta } from '@/core/segmentation/model';
import { labelMapRegistry } from '@/core/segmentation/registry';
import { applySparse } from '@/core/segmentation/sparse';
import { registerVolume } from '@/features/study-browser/importService';
import { notifyLabelsChanged } from '@/features/viewer/renderBus';
import { useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { useViewerStore } from '@/stores/viewer';
import { errorMessage, formatBytes } from '@/utils/format';
import { uid } from '@/utils/id';
import { runWorkerTask } from '@/workers/client';
import type { VolumePayload } from '@/workers/protocol';
import { applyView, captureView, hydrated, type ViewSnapshot } from './viewState';
import { dirName } from '@/core/desktop/api';
import { readFiles, volumeFolders } from '@/features/desktop/files';

const store = typeof indexedDB !== 'undefined' ? createStore('ct-studio-workspace', 'workspace') : undefined;

/** Files above this total are not copied (the image still opens, it is just not restored). */
const MAX_KEPT_BYTES = 6 * 1024 ** 3;

/** `paths` (CT Studio desktop): the files are read again from the computer, no copy is kept. */
export type VolumeSource =
  | { kind: 'image'; name: string; files: [File] | []; paths?: string[] }
  | { kind: 'dicom'; name: string; files: File[]; instances: DicomInstanceMeta[]; paths?: string[] };

interface StoredVolume {
  key: string;
  source: VolumeSource;
  bytes: number;
  addedAt: number;
}

interface StoredSegMeta {
  meta: Omit<SegmentationMeta, 'volumeId' | 'version'>;
  volumeKey: string;
  order: number;
}

interface StoredSegVoxels {
  dims: [number, number, number];
  indices: Uint32Array;
  values: Uint8Array;
}

interface WorkspaceState {
  activeKey: string | null;
  views: Record<string, ViewSnapshot>;
  savedAt: string;
}

/** volume id (this page) → stable key of its stored copy */
const keyOf = new Map<string, string>();
/** segmentation id → version / meta object last written */
const writtenVersion = new Map<string, number>();
const writtenMeta = new Map<string, SegmentationMeta>();
let restoring = false;
let segTimer: ReturnType<typeof setTimeout> | null = null;
let viewTimer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> | null = null;
let views: Record<string, ViewSnapshot> = {};

const enabled = () => !!store && useSettingsStore.getState().keepWorkspace;

async function keptBytes(): Promise<number> {
  if (!store) return 0;
  let n = 0;
  for (const [k, v] of await entries<string, StoredVolume>(store)) if (String(k).startsWith('vol:')) n += v.bytes ?? 0;
  return n;
}

/** Called when an image was opened outside case mode. */
export async function rememberVolume(volumeId: string, source: VolumeSource): Promise<void> {
  if (!enabled() || restoring) return;
  const key = uid('ws');
  keyOf.set(volumeId, key);
  if (source.paths?.length) source = { ...source, files: [] } as VolumeSource;
  const bytes = source.files.reduce((s, f) => s + f.size, 0);
  try {
    if ((await keptBytes()) + bytes > MAX_KEPT_BYTES) {
      keyOf.delete(volumeId);
      toast.info(`${source.name} (${formatBytes(bytes)}) is not kept for a reload: the browser copy limit (${formatBytes(MAX_KEPT_BYTES)}) would be exceeded.`);
      return;
    }
    await set(`vol:${key}`, { key, source, bytes, addedAt: Date.now() } satisfies StoredVolume, store);
    void navigator.storage?.persist?.().catch(() => false);
    if (!volumeRegistry.get(volumeId)) await forgetKey(key); // closed while it was being written
    else scheduleViewWrite();
  } catch (e) {
    keyOf.delete(volumeId);
    toast.warning(`${source.name} will not be restored after a reload: ${errorMessage(e)}`);
  }
}

async function forgetKey(key: string): Promise<void> {
  if (!store) return;
  await del(`vol:${key}`, store).catch(() => undefined);
  for (const [k, v] of await entries<string, StoredSegMeta>(store).catch(() => [] as [string, StoredSegMeta][])) {
    const id = String(k);
    if (id.startsWith('segmeta:') && v.volumeKey === key) {
      await del(id, store).catch(() => undefined);
      await del(`segvox:${id.slice(8)}`, store).catch(() => undefined);
    }
  }
  delete views[key];
}

// ------------------------------------------------------------------ segmentations

function scheduleSegWrite(delay = 1200): void {
  if (segTimer) clearTimeout(segTimer);
  segTimer = setTimeout(() => {
    segTimer = null;
    void writeSegmentations();
  }, delay);
}

async function writeSegmentations(): Promise<void> {
  if (!store || restoring) return;
  if (writing) {
    scheduleSegWrite(300);
    return;
  }
  writing = (async () => {
    const st = useSegStore.getState();
    const live = new Set<string>();
    for (const [order, id] of st.order.entries()) {
      const m = st.segmentations[id];
      const key = m && keyOf.get(m.volumeId);
      if (!m || !key) continue;
      live.add(id);
      const vol = volumeRegistry.get(m.volumeId);
      const labels = labelMapRegistry.get(id);
      if (!vol || !labels) continue;
      try {
        if (writtenVersion.get(id) !== m.version) {
          const copy = labels.slice();
          const version = m.version;
          const sp = await runWorkerTask<{ indices: Uint32Array; values: Uint8Array }>({ type: 'sparseLabels', labels: copy }, { transfer: [copy.buffer] });
          if (!useSegStore.getState().segmentations[id]) continue;
          await set(`segvox:${id}`, { dims: [...vol.geometry.dims] as [number, number, number], indices: sp.indices, values: sp.values } satisfies StoredSegVoxels, store);
          writtenVersion.set(id, version);
        }
        const cur = useSegStore.getState().segmentations[id];
        if (cur && writtenMeta.get(id) !== cur) {
          const { volumeId: _v, version: _n, ...meta } = cur;
          void _v;
          void _n;
          await set(`segmeta:${id}`, { meta, volumeKey: key, order } satisfies StoredSegMeta, store);
          writtenMeta.set(id, cur);
        }
      } catch {
        // best effort: the unsaved-changes warning still protects the work
      }
    }
    for (const id of [...writtenVersion.keys(), ...writtenMeta.keys()]) {
      if (live.has(id)) continue;
      writtenVersion.delete(id);
      writtenMeta.delete(id);
      await del(`segmeta:${id}`, store).catch(() => undefined);
      await del(`segvox:${id}`, store).catch(() => undefined);
    }
  })();
  try {
    await writing;
  } finally {
    writing = null;
  }
}

// ------------------------------------------------------------------ view

function scheduleViewWrite(): void {
  if (viewTimer) clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    viewTimer = null;
    void writeState();
  }, 800);
}

async function writeState(): Promise<void> {
  if (!store || restoring || !keyOf.size) return;
  for (const [vid, key] of keyOf) if (volumeRegistry.get(vid)) views[key] = captureView(vid);
  const active = useStudyStore.getState().activeVolumeId;
  const state: WorkspaceState = { activeKey: (active && keyOf.get(active)) ?? null, views, savedAt: new Date().toISOString() };
  await set('state', state, store).catch(() => undefined);
}

/** Write pending changes now (page is being hidden / reloaded). */
export function flushWorkspace(): void {
  if (segTimer) {
    clearTimeout(segTimer);
    segTimer = null;
    void writeSegmentations();
  }
  if (viewTimer) {
    clearTimeout(viewTimer);
    viewTimer = null;
    void writeState();
  }
}

/** True while edits are waiting to be written to the browser storage. */
export function workspaceWritePending(): boolean {
  return !!segTimer || !!writing;
}

// ------------------------------------------------------------------ restore

/** At start-up: load the images and segmentations that were open before the reload. */
export async function restoreWorkspace(): Promise<void> {
  if (!store) return;
  await hydrated(useSettingsStore);
  if (!useSettingsStore.getState().keepWorkspace) return;
  const all = await entries<string, unknown>(store).catch(() => [] as [string, unknown][]);
  const vols = all.filter(([k]) => String(k).startsWith('vol:')).map(([, v]) => v as StoredVolume).sort((a, b) => a.addedAt - b.addedAt);
  if (!vols.length) return;
  const state = all.find(([k]) => k === 'state')?.[1] as WorkspaceState | undefined;
  views = state?.views ?? {};
  const metas = all.filter(([k]) => String(k).startsWith('segmeta:')).map(([k, v]) => ({ id: String(k).slice(8), ...(v as StoredSegMeta) })).sort((a, b) => a.order - b.order);
  restoring = true;
  const t = toast.loading(`Restoring ${vols.length} image(s) open before the reload…`);
  const idOf = new Map<string, string>();
  const failed: string[] = [];
  let nSeg = 0;
  let nDirty = 0;
  try {
    for (const v of vols) {
      try {
        const s = v.source;
        const files = s.paths?.length ? await readFiles(s.paths, `Reading ${s.name}`) : s.files;
        const p = await runWorkerTask<VolumePayload>(s.kind === 'image' ? { type: 'loadImageFile', file: files[0] } : { type: 'loadDicomSeries', files, instances: s.instances, name: s.name });
        p.name = s.name;
        const info = registerVolume(p, { quiet: true });
        if (s.paths?.[0]) volumeFolders.set(info.id, dirName(s.paths[0]));
        idOf.set(v.key, info.id);
        keyOf.set(info.id, v.key);
      } catch (e) {
        failed.push(`${v.source.name}: ${errorMessage(e)}`);
        await forgetKey(v.key);
      }
    }
    for (const m of metas) {
      const volumeId = idOf.get(m.volumeKey);
      const vol = volumeId && volumeRegistry.get(volumeId);
      const vox = await get<StoredSegVoxels>(`segvox:${m.id}`, store).catch(() => undefined);
      if (!volumeId || !vol || !vox || vox.dims.some((n, a) => n !== vol.geometry.dims[a])) {
        await del(`segmeta:${m.id}`, store).catch(() => undefined);
        await del(`segvox:${m.id}`, store).catch(() => undefined);
        continue;
      }
      const labels = allocate(Uint8Array, vol.data.length, 'segmentation');
      applySparse(labels, vox.indices, vox.values);
      labelMapRegistry.set(m.id, labels);
      const meta: SegmentationMeta = { ...m.meta, id: m.id, volumeId, version: 0 };
      useSegStore.getState().add(meta, true);
      useSegStore.getState().touch(m.id);
      const after = useSegStore.getState().segmentations[m.id];
      writtenVersion.set(m.id, after.version);
      writtenMeta.set(m.id, after);
      notifyLabelsChanged(m.id, null);
      nSeg++;
      if (meta.dirty) nDirty++;
    }
    const active = (state?.activeKey && idOf.get(state.activeKey)) ?? [...idOf.values()].at(-1) ?? null;
    if (active) useStudyStore.getState().setActiveVolume(active);
    for (const [key, id] of idOf) if (id !== active) applyView(id, views[key]);
    if (active && state?.activeKey) applyView(active, views[state.activeKey]);
    if (idOf.size)
      toast.success(`Restored ${idOf.size} image(s)${nSeg ? ` and ${nSeg} segmentation(s)` : ''} from before the reload.`, {
        id: t,
        description: nDirty ? `${nDirty} segmentation(s) have unsaved changes: export them (Ctrl+E) to keep them as files.` : undefined,
      });
    else toast.dismiss(t);
    if (failed.length) toast.warning(`Could not restore ${failed.length} image(s)`, { description: failed.join('\n') });
  } finally {
    restoring = false;
  }
}

/** Delete everything kept for restoring (Settings). */
export async function clearWorkspace(): Promise<void> {
  if (!store) return;
  for (const [k] of await entries(store).catch(() => [] as [IDBValidKey, unknown][])) await del(k, store).catch(() => undefined);
  keyOf.clear();
  writtenVersion.clear();
  writtenMeta.clear();
  views = {};
}

// ------------------------------------------------------------------ wiring

useSegStore.subscribe((s, prev) => {
  if (restoring || !keyOf.size || s.segmentations === prev.segmentations && s.order === prev.order) return;
  scheduleSegWrite();
});

useStudyStore.subscribe((s, prev) => {
  if (s.volumes !== prev.volumes) {
    const ids = new Set(s.volumes.map((v) => v.id));
    for (const [vid, key] of [...keyOf]) {
      if (ids.has(vid)) continue;
      keyOf.delete(vid);
      if (!restoring) void forgetKey(key).then(writeState);
    }
  }
  if (s.activeVolumeId !== prev.activeVolumeId && keyOf.size) scheduleViewWrite();
});

useViewerStore.subscribe((s, prev) => {
  if (restoring || !keyOf.size) return;
  if (s.cursors !== prev.cursors || s.viewports !== prev.viewports) scheduleViewWrite();
});

useSettingsStore.subscribe((s, prev) => {
  if (prev.keepWorkspace && !s.keepWorkspace) void clearWorkspace();
});
