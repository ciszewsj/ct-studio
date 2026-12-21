/// <reference lib="webworker" />
import { zipSync } from 'fflate';
import { buildDicomVolume } from '../core/imaging/dicom/build';
import { parseDicomDataSet } from '../core/imaging/dicom/parse';
import { type ByteSource, makeSeriesThumbnail, scanDicomSources } from '../core/imaging/dicom/scan';
import { computeSeriesGeometry } from '../core/imaging/dicom/series';
import { exportVolumeNifti } from '../core/imaging/exportVolume';
import { classifyFile } from '../core/imaging/formats';
import { computeHistogram } from '../core/imaging/histogram';
import { decodeImageVolume } from '../core/imaging/loadImage';
import { exportSegmentation } from '../core/segmentation/exportSeg';
import { computeLabelStats } from '../core/segmentation/labelStats';
import { sparseEncode } from '../core/segmentation/sparse';
import { decodeSegmentationFile } from '../core/segmentation/loadSeg';
import type { DicomScanResult, SegmentationPayload, Thumbnail, VolumePayload, WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);
const progress = (done: number, total: number, message?: string) => post({ type: 'progress', done, total, message });

function fileSource(f: File): ByteSource {
  return { name: f.webkitRelativePath || f.name, size: f.size, read: async (s, e) => new Uint8Array(await f.slice(s, e).arrayBuffer()) };
}

async function head(f: File): Promise<Uint8Array> {
  return new Uint8Array(await f.slice(0, 352).arrayBuffer());
}

async function handle(req: WorkerRequest): Promise<{ result: unknown; transfer: Transferable[] }> {
  switch (req.type) {
    case 'loadImageFile': {
      const kind = classifyFile(req.file.name, await head(req.file));
      if (kind !== 'nifti' && kind !== 'nrrd') throw new Error(`${req.file.name}: not a NIfTI or NRRD image.`);
      progress(0, 3, 'Reading file');
      const buf = await req.file.arrayBuffer();
      progress(1, 3, 'Decoding');
      const v = decodeImageVolume(req.file.name, buf, kind);
      progress(3, 3);
      const payload: VolumePayload = { ...v };
      return { result: payload, transfer: [v.data.buffer, v.histogram.counts.buffer] };
    }
    case 'scanDicom': {
      const sources = req.files.map(fileSource);
      const out = await scanDicomSources(sources, (d, t) => progress(d, t, 'Scanning files'));
      const thumbnails: Record<string, Thumbnail> = {};
      const transfer: Transferable[] = [];
      for (const st of out.studies) {
        for (const se of st.series) {
          if (!se.loadable) continue;
          try {
            const t = await makeSeriesThumbnail(se.instances, (m) => sources[m.fileIndex].read(0, sources[m.fileIndex].size));
            thumbnails[se.key] = t;
            transfer.push(t.rgba.buffer);
          } catch (e) {
            se.loadable = false;
            se.reason = e instanceof Error ? e.message : String(e);
          }
        }
      }
      const result: DicomScanResult = { studies: out.studies, thumbnails, skipped: out.skipped };
      return { result, transfer };
    }
    case 'loadDicomSeries': {
      // req.files[i] corresponds to req.instances[i]; remap fileIndex locally
      const instances = req.instances.map((m, i) => ({ ...m, fileIndex: i }));
      const geo = computeSeriesGeometry(instances);
      const total = geo.ordered.length;
      const vol = await buildDicomVolume(
        geo.ordered,
        geo.geometry,
        async (m) => {
          const bytes = new Uint8Array(await req.files[m.fileIndex].arrayBuffer());
          const ds = parseDicomDataSet(bytes);
          if (!ds) throw new Error(`${m.fileName}: not a DICOM file`);
          return ds;
        },
        (d) => {
          if (d % 8 === 0 || d === total) progress(d, total, 'Decoding slices');
        },
      );
      const first = geo.ordered[0];
      const hist = computeHistogram(vol.data, vol.range, vol.integral);
      const payload: VolumePayload = {
        name: req.name,
        geometry: geo.geometry,
        data: vol.data,
        range: vol.range,
        integral: vol.integral,
        histogram: hist,
        warnings: geo.warnings,
        source: {
          kind: 'dicom',
          studyInstanceUID: first.studyInstanceUID,
          seriesInstanceUID: first.seriesInstanceUID,
          seriesDescription: first.seriesDescription,
          modality: first.modality,
          patientName: first.patientName,
          patientId: first.patientId,
          studyDate: first.studyDate,
          sliceCount: geo.ordered.length,
          transferSyntaxUID: first.transferSyntaxUID,
        },
        modality: first.modality || 'OT',
        unit: first.modality === 'CT' ? 'HU' : 'value',
        suggestedWindow: first.windowCenter !== null && first.windowWidth !== null && first.windowWidth > 1 ? { level: first.windowCenter, width: first.windowWidth } : undefined,
      };
      return { result: payload, transfer: [vol.data.buffer, hist.counts.buffer] };
    }
    case 'loadSegmentationFile': {
      const kind = classifyFile(req.file.name, await head(req.file));
      if (kind !== 'nifti' && kind !== 'nrrd') throw new Error(`${req.file.name}: segmentations must be NIfTI or NRRD.`);
      progress(0, 2, 'Reading segmentation');
      const seg = decodeSegmentationFile(req.file.name, await req.file.arrayBuffer(), kind, req.reference);
      progress(2, 2);
      const payload: SegmentationPayload = {
        ...seg,
        layers: seg.layers.map((l) => ({ ...l, stats: computeLabelStats(l.labels, req.reference.dims, req.reference.spacing) })),
      };
      return { result: payload, transfer: seg.layers.map((l) => l.labels.buffer) };
    }
    case 'exportSegmentation': {
      const files = exportSegmentation(req.request);
      return { result: files, transfer: files.map((f) => f.bytes.buffer) };
    }
    case 'exportVolume': {
      const bytes = exportVolumeNifti({ data: req.data, geometry: req.geometry, source: req.source, name: req.name }, req.gzip);
      return { result: bytes, transfer: [bytes.buffer] };
    }
    case 'sparseLabels': {
      const sp = sparseEncode(req.labels);
      return { result: sp, transfer: [sp.indices.buffer, sp.values.buffer] };
    }
    case 'labelStats':
      return { result: computeLabelStats(req.labels, req.dims, req.spacing), transfer: [] };
    case 'zip': {
      const entries: Record<string, Uint8Array> = {};
      for (const f of req.files) entries[f.name] = f.bytes;
      const z = zipSync(entries, { level: 0 }); // members are already compressed
      return { result: z, transfer: [z.buffer] };
    }
  }
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  try {
    const { result, transfer } = await handle(ev.data);
    post({ type: 'result', result }, transfer);
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    post({ type: 'error', message: err.message, name: err.name });
  }
};
