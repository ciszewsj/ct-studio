import { toast } from 'sonner';
import { volumeRegistry } from '@/core/imaging/registry';
import type { ExportFile, SegExportFormat, SegExportMode } from '@/core/segmentation/exportSeg';
import { serializeItkSnapLabels } from '@/core/segmentation/itksnap';
import { labelMapRegistry } from '@/core/segmentation/registry';
import { isDesktop } from '@/core/desktop/api';
import { saveFileAs, saveFilesToFolder, volumeFolders } from '@/features/desktop/files';
import { segmentsToItkSnapLabels } from '@/features/segmentation/itksnapIO';
import { useSegStore } from '@/stores/segmentation';
import { useStudyStore } from '@/stores/studies';
import { downloadBytes } from '@/utils/download';
import { errorMessage } from '@/utils/format';
import { runWorkerTask } from '@/workers/client';

export interface SegExportOptions {
  format: SegExportFormat;
  mode: SegExportMode;
  segmentIds: number[];
  sidecar: boolean;
  /** Also write an ITK-SNAP label description file (<base>_itksnap_labels.txt). */
  itksnapLabels?: boolean;
  /** Bundle several files into one ZIP. */
  zip: boolean;
  baseName: string;
}

const LAST_KEY = 'ct-studio:last-export';

export function lastExportOptions(): Pick<SegExportOptions, 'format' | 'mode' | 'sidecar' | 'zip' | 'itksnapLabels'> {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? '');
    if (v && ['nii.gz', 'nii', 'seg.nrrd'].includes(v.format) && ['multilabel', 'binary'].includes(v.mode)) return { itksnapLabels: false, ...v };
  } catch {
    /* defaults */
  }
  return { format: 'nii.gz', mode: 'multilabel', sidecar: true, zip: true, itksnapLabels: false };
}

function rememberExport(o: SegExportOptions) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ format: o.format, mode: o.mode, sidecar: o.sidecar, zip: o.zip, itksnapLabels: !!o.itksnapLabels }));
  } catch {
    /* private mode */
  }
}

export function defaultBaseName(segId: string): string {
  const meta = useSegStore.getState().segmentations[segId];
  const vol = useStudyStore.getState().volumes.find((v) => v.id === meta?.volumeId);
  const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
  return clean(`${vol?.name ?? 'volume'}_${meta?.name ?? 'segmentation'}`);
}

export async function buildSegmentationFiles(segId: string, o: SegExportOptions): Promise<ExportFile[]> {
  const meta = useSegStore.getState().segmentations[segId];
  if (!meta) throw new Error('Segmentation not found.');
  const vol = volumeRegistry.get(meta.volumeId);
  const labels = labelMapRegistry.get(segId);
  if (!vol || !labels) throw new Error('The reference volume or label map is no longer in memory.');
  if (!o.segmentIds.length) throw new Error('Select at least one segment to export.');
  const files = await runWorkerTask<ExportFile[]>({
    type: 'exportSegmentation',
    request: {
      baseName: o.baseName,
      labels,
      segments: meta.segments,
      segmentIds: o.segmentIds,
      geometry: vol.geometry,
      referenceSource: vol.source,
      referenceName: vol.name,
      format: o.format,
      mode: o.mode,
      sidecar: o.sidecar,
    },
  });
  if (o.itksnapLabels) {
    const segs = meta.segments.filter((s) => o.segmentIds.includes(s.id));
    // binary masks hold value 1 per file; the label file then describes the multi-label numbering
    files.push({ name: `${o.baseName}_itksnap_labels.txt`, bytes: new TextEncoder().encode(serializeItkSnapLabels(segmentsToItkSnapLabels(segs))) });
  }
  return files;
}

async function zipFiles(files: ExportFile[]): Promise<Uint8Array> {
  return runWorkerTask<Uint8Array>({ type: 'zip', files }, { transfer: files.map((f) => f.bytes.buffer as ArrayBuffer) });
}

interface SavePickerWindow {
  showSaveFilePicker?: (o: { suggestedName: string; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<{
    createWritable: () => Promise<{ write: (d: BufferSource) => Promise<void>; close: () => Promise<void> }>;
    name: string;
  }>;
}

/** Save with the File System Access API when available (user picks the place), else a download. */
async function saveBytes(name: string, bytes: Uint8Array, mime: string, start?: string): Promise<string | null> {
  if (isDesktop()) return saveFileAs(name, bytes, { start });
  const w = window as unknown as SavePickerWindow;
  if (w.showSaveFilePicker) {
    try {
      const ext = name.slice(name.indexOf('.'));
      const handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: 'CT Studio export', accept: { [mime]: [ext] } }] });
      const wr = await handle.createWritable();
      await wr.write(bytes as Uint8Array<ArrayBuffer>);
      await wr.close();
      return handle.name;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return null;
      // fall back to download (e.g. SecurityError in some contexts)
    }
  }
  downloadBytes(name, bytes, mime);
  return name;
}

/** Export one segmentation. Returns true when the user completed the save. */
export async function exportSegmentationToDisk(segId: string, o: SegExportOptions): Promise<boolean> {
  const id = toast.loading('Preparing export…');
  try {
    const files = await buildSegmentationFiles(segId, o);
    rememberExport(o);
    let saved: string | null;
    const start = volumeFolders.get(useSegStore.getState().segmentations[segId]?.volumeId ?? '');
    if (files.length > 1 && !o.zip && isDesktop()) {
      toast.dismiss(id);
      saved = await saveFilesToFolder(files, { start });
    } else if (files.length === 1) {
      toast.dismiss(id);
      saved = await saveBytes(files[0].name, files[0].bytes, 'application/octet-stream', start);
    } else if (o.zip) {
      const zip = await zipFiles(files);
      toast.dismiss(id);
      saved = await saveBytes(`${o.baseName}.zip`, zip, 'application/zip', start);
    } else {
      for (const f of files) downloadBytes(f.name, f.bytes, f.name.endsWith('.json') ? 'application/json' : 'application/octet-stream');
      saved = `${files.length} files`;
    }
    if (!saved) {
      toast.dismiss(id);
      return false;
    }
    const meta = useSegStore.getState().segmentations[segId];
    const allExported = meta && o.segmentIds.length === meta.segments.length;
    if (allExported) useSegStore.getState().markSaved(segId);
    if (isDesktop()) {
      if (!allExported) toast.info('Partial export — the segmentation is still marked as unsaved.');
    } else toast.success(`Saved ${saved}.`, { id, description: allExported ? undefined : 'Partial export — the segmentation is still marked as unsaved.' });
    return true;
  } catch (e) {
    toast.error(`Export failed: ${errorMessage(e)}`, { id });
    return false;
  }
}

/** Ctrl+S: the active segmentation, all segments, last-used format. */
export async function quickSave(): Promise<void> {
  const vid = useStudyStore.getState().activeVolumeId;
  const segId = vid ? useSegStore.getState().activeByVolume[vid] : null;
  const meta = segId ? useSegStore.getState().segmentations[segId] : null;
  if (!segId || !meta) {
    toast.info('No active segmentation to save.');
    return;
  }
  const last = lastExportOptions();
  await exportSegmentationToDisk(segId, { ...last, baseName: defaultBaseName(segId), segmentIds: meta.segments.map((s) => s.id) });
}

/** Export the active image volume as NIfTI (orientation preserved; NIfTI sources keep their header). */
export async function exportActiveVolume(gzip = true): Promise<void> {
  const vid = useStudyStore.getState().activeVolumeId;
  const vol = volumeRegistry.get(vid);
  if (!vol) {
    toast.info('No volume loaded.');
    return;
  }
  const id = toast.loading('Writing NIfTI…');
  try {
    const bytes = await runWorkerTask<Uint8Array>({ type: 'exportVolume', data: vol.data, geometry: vol.geometry, source: vol.source, name: vol.name, gzip });
    const name = `${vol.name.replace(/[\\/:*?"<>|\s]+/g, '_')}.${gzip ? 'nii.gz' : 'nii'}`;
    toast.dismiss(id);
    const saved = await saveBytes(name, bytes, 'application/octet-stream', volumeFolders.get(vol.id));
    if (saved && !isDesktop()) toast.success(`Saved ${saved}.`);
  } catch (e) {
    toast.error(`Export failed: ${errorMessage(e)}`, { id });
  }
}
