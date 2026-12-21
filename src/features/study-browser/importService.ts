import { confirmChoice } from '@/components/confirm';
import { toast } from 'sonner';
import { classifyFile, type FileKind } from '@/core/imaging/formats';
import { volumeRegistry } from '@/core/imaging/registry';
import type { Volume, VolumeInfo } from '@/core/imaging/volume';
import { deleteSegmentation } from '@/features/segmentation/service';
import { rememberVolume } from '@/features/session/workspace';
import { dirName, filePathOf } from '@/core/desktop/api';
import { volumeFolders } from '@/features/desktop/files';
import { defaultPreset, usePresetStore } from '@/stores/presets';
import { segmentationsOfVolume, useSegStore } from '@/stores/segmentation';
import { type SeriesItem, type StudyItem, useStudyStore } from '@/stores/studies';
import { useViewerStore } from '@/stores/viewer';
import { errorMessage, formatBytes } from '@/utils/format';
import { rgbaToObjectUrl } from '@/utils/download';
import { uid } from '@/utils/id';
import { isAbortError, runWorkerTask } from '@/workers/client';
import type { DicomScanResult, VolumePayload } from '@/workers/protocol';

async function kindOf(f: File): Promise<FileKind> {
  const head = new Uint8Array(await f.slice(0, 352).arrayBuffer());
  return classifyFile(f.name, head);
}

function startTask(label: string): { id: string; signal: AbortSignal; progress: (d: number, t: number, m?: string) => void; end: () => void } {
  const id = uid('task');
  const ctrl = new AbortController();
  useStudyStore.getState().startTask({ id, label, done: 0, total: 1, cancel: () => ctrl.abort() });
  return {
    id,
    signal: ctrl.signal,
    progress: (d, t, m) => useStudyStore.getState().updateTask(id, d, t, m),
    end: () => useStudyStore.getState().endTask(id),
  };
}

/**
 * Open any mix of files: NIfTI/NRRD files are loaded as volumes; everything else is scanned as DICOM
 * and listed by study/series. A single DICOM series found in the scan is loaded automatically.
 */
export async function openFiles(files: File[]): Promise<void> {
  if (!files.length) return;
  const images: File[] = [];
  const dicom: File[] = [];
  for (const f of files) {
    const k = await kindOf(f);
    if (k === 'nifti' || k === 'nrrd') images.push(f);
    else if (k === 'dicom' || k === 'unknown') {
      if (!/^(\.|thumbs\.db|desktop\.ini|dicomdir$)/i.test(f.name)) dicom.push(f);
    }
  }
  if (images.length > MANY_VOLUMES) {
    const choice = await confirmChoice(
      `Open ${images.length} volumes at once?`,
      [
        { id: 'cancel', label: 'Cancel', variant: 'ghost' },
        { id: 'first', label: `Open the first ${MANY_VOLUMES}`, variant: 'outline' },
        { id: 'all', label: `Open all ${images.length}`, variant: 'destructive' },
      ],
      'Every volume is kept in memory. To review many image + mask pairs one at a time, use Open → Case folder.',
    );
    if (choice === 'cancel') return;
    if (choice === 'first') images.length = MANY_VOLUMES;
  }
  for (const f of images) await loadImageFile(f);
  if (dicom.length) await scanDicom(dicom);
}

const MANY_VOLUMES = 6;

export interface LoadImageOptions {
  /** Display name (default: file name without extension). */
  name?: string;
  /** No success toast (warnings are still shown). */
  quiet?: boolean;
  /** Keep a copy for restoring after a reload (default true; case mode has its own session). */
  remember?: boolean;
}

/** Load a NIfTI/NRRD image as a new volume. Returns null if it failed or was cancelled. */
export async function loadImageFile(file: File, opts: LoadImageOptions = {}): Promise<VolumeInfo | null> {
  const t = startTask(`Loading ${opts.name ?? file.name}`);
  try {
    const p = await runWorkerTask<VolumePayload>({ type: 'loadImageFile', file }, { signal: t.signal, onProgress: t.progress });
    if (opts.name) p.name = opts.name;
    const info = registerVolume(p, opts);
    const path = filePathOf(file);
    if (path) volumeFolders.set(info.id, dirName(path));
    if (opts.remember !== false) void rememberVolume(info.id, { kind: 'image', name: p.name, files: [file], paths: path ? [path] : undefined });
    return info;
  } catch (e) {
    if (!isAbortError(e)) toast.error(`Could not open ${file.name}: ${errorMessage(e)}`);
    return null;
  } finally {
    t.end();
  }
}

export async function scanDicom(files: File[]): Promise<void> {
  const t = startTask(`Scanning ${files.length} file(s)`);
  try {
    const r = await runWorkerTask<DicomScanResult>({ type: 'scanDicom', files }, { signal: t.signal, onProgress: t.progress });
    const studies: StudyItem[] = [];
    for (const st of r.studies) {
      const series: SeriesItem[] = [];
      for (const se of st.series) {
        const thumb = r.thumbnails[se.key];
        series.push({
          ...se,
          files: se.instances.map((m) => files[m.fileIndex]),
          thumbnailUrl: thumb ? await rgbaToObjectUrl(thumb.width, thumb.height, thumb.rgba) : undefined,
        });
      }
      studies.push({ ...st, series });
    }
    useStudyStore.getState().mergeStudies(studies);
    const nSeries = studies.reduce((s, st) => s + st.series.length, 0);
    if (!nSeries) {
      toast.error(r.skipped.length ? `No DICOM images found (${r.skipped.length} file(s) skipped).` : 'No DICOM images found.');
      return;
    }
    toast.success(`Found ${studies.length} study(ies), ${nSeries} series.${r.skipped.length ? ` ${r.skipped.length} non-image file(s) skipped.` : ''}`);
    const loadable = studies.flatMap((s) => s.series).filter((s) => s.loadable);
    if (loadable.length === 1) await loadSeries(loadable[0]);
  } catch (e) {
    if (!isAbortError(e)) toast.error(`DICOM scan failed: ${errorMessage(e)}`);
  } finally {
    t.end();
  }
}

export async function loadSeries(series: SeriesItem): Promise<void> {
  if (!series.loadable) {
    toast.error(series.reason ?? 'This series cannot be loaded.');
    return;
  }
  const name = [series.seriesNumber ? `#${series.seriesNumber}` : '', series.seriesDescription || series.modality || 'Series'].filter(Boolean).join(' ');
  const t = startTask(`Loading ${name} (${series.instances.length} slices)`);
  try {
    const p = await runWorkerTask<VolumePayload>(
      { type: 'loadDicomSeries', files: series.files, instances: series.instances, name },
      { signal: t.signal, onProgress: t.progress },
    );
    const info = registerVolume(p);
    const paths = series.files.map(filePathOf);
    if (paths[0]) volumeFolders.set(info.id, dirName(paths[0]));
    void rememberVolume(info.id, { kind: 'dicom', name: p.name, files: series.files, instances: series.instances, paths: paths.every(Boolean) ? (paths as string[]) : undefined });
  } catch (e) {
    if (!isAbortError(e)) toast.error(`Could not load series: ${errorMessage(e)}`);
  } finally {
    t.end();
  }
}

export function registerVolume(p: VolumePayload, opts: LoadImageOptions = {}): VolumeInfo {
  const id = uid('vol');
  const volume: Volume = {
    id,
    name: p.name,
    geometry: p.geometry,
    data: p.data,
    range: p.range,
    dataType: p.data instanceof Int16Array ? 'int16' : 'float32',
    unit: p.unit,
    modality: p.modality,
    source: p.source,
    warnings: p.warnings,
    suggestedWindow: p.suggestedWindow,
    byteLength: p.data.byteLength,
    histogram: p.histogram,
  };
  volumeRegistry.add(volume);
  const { data: _data, histogram: _h, ...info } = volume;
  void _data;
  void _h;
  useStudyStore.getState().addVolume(info);
  const g = p.geometry;
  useViewerStore.getState().setCursor(id, [Math.floor(g.dims[0] / 2), Math.floor(g.dims[1] / 2), Math.floor(g.dims[2] / 2)]);
  // keep the display (window, preset, colour map, rotation/flips) when the new volume has the same
  // unit as the one it was set up for, e.g. moving from one CT to the next
  const vs = useViewerStore.getState();
  const keepDisplay = vs.displayUnit !== null && vs.displayUnit === p.unit;
  if (keepDisplay) vs.resetPanZoom();
  else {
    const preset = defaultPreset(usePresetStore.getState().presets);
    if (preset) for (const v of vs.viewports) vs.applyPreset(preset, p.range, v.id);
    vs.resetView();
  }
  vs.setDisplayUnit(p.unit);
  if (!opts.quiet) toast.success(`Loaded ${p.name}: ${g.dims.join('×')}, ${g.spacing.map((s) => s.toFixed(2)).join('×')} mm, ${formatBytes(p.data.byteLength)}`);
  for (const w of p.warnings) toast.warning(w, { duration: 12000 });
  return info;
}

export function closeVolume(id: string): void {
  volumeFolders.delete(id);
  for (const m of segmentationsOfVolume(useSegStore.getState(), id)) deleteSegmentation(m.id);
  volumeRegistry.remove(id);
  useStudyStore.getState().removeVolume(id);
}

/** Collect files from a drag & drop, recursing into folders. */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const entries: FileSystemEntry[] = [];
  for (const item of Array.from(dt.items)) {
    const e = item.webkitGetAsEntry?.();
    if (e) entries.push(e);
  }
  if (!entries.length) return Array.from(dt.files);
  const out: File[] = [];
  const walk = async (e: FileSystemEntry, path: string): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name });
      out.push(f);
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c, `${path}${e.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}
