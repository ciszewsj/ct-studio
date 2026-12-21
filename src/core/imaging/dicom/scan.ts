import { TAG, type DicomInstanceMeta, extractInstanceMeta, parseDicomDataSet } from './parse';
import { decodeStoredPixels } from './pixels';
import { computeSeriesGeometry, groupDicomInstances, type DicomStudyEntry } from './series';

/** Abstract random-access file, so scanning works with browser Files and Node buffers alike. */
export interface ByteSource {
  name: string;
  size: number;
  read(start: number, end: number): Promise<Uint8Array>;
}

const HEADER_PROBE = 64 * 1024;

/** Parse header metadata, reading only the first 64 KiB when that suffices. */
export async function readDicomHeader(src: ByteSource, index: number): Promise<DicomInstanceMeta | null> {
  const partial = src.size > HEADER_PROBE;
  if (partial) {
    try {
      const head = await src.read(0, HEADER_PROBE);
      const ds = parseDicomDataSet(head, true);
      if (ds === null) return null;
      if (ds.elements[TAG.PixelData]) return extractInstanceMeta(ds, index, src.name);
      // pixel data not reached inside the probe → fall through to full read
    } catch {
      // header longer than the probe → full read
    }
  }
  const all = await src.read(0, src.size);
  const ds = parseDicomDataSet(all, true);
  return ds ? extractInstanceMeta(ds, index, src.name) : null;
}

export interface ScanOutcome {
  studies: DicomStudyEntry[];
  skipped: { name: string; reason: string }[];
}

export async function scanDicomSources(
  sources: ByteSource[],
  onProgress?: (done: number, total: number) => void,
  concurrency = 8,
): Promise<ScanOutcome> {
  const metas: DicomInstanceMeta[] = [];
  const skipped: { name: string; reason: string }[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= sources.length) return;
      try {
        const m = await readDicomHeader(sources[i], i);
        if (m) metas.push(m);
        else skipped.push({ name: sources[i].name, reason: 'Not a DICOM image file' });
      } catch (e) {
        skipped.push({ name: sources[i].name, reason: e instanceof Error ? e.message : String(e) });
      }
      done++;
      if (onProgress && (done % 16 === 0 || done === sources.length)) onProgress(done, sources.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, sources.length) }, worker));
  return { studies: groupDicomInstances(metas), skipped };
}

/**
 * Small RGBA preview of the middle slice of a series (soft-tissue window unless the file suggests one).
 */
export async function makeSeriesThumbnail(
  instances: DicomInstanceMeta[],
  readFile: (m: DicomInstanceMeta) => Promise<Uint8Array>,
  maxSize = 96,
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const { ordered } = computeSeriesGeometry(instances);
  const m = ordered[Math.floor(ordered.length / 2)];
  const ds = parseDicomDataSet(await readFile(m));
  if (!ds) throw new Error('Unreadable DICOM');
  const px = decodeStoredPixels(ds, m);
  const level = m.windowCenter ?? 40;
  const width = m.windowWidth && m.windowWidth > 1 ? m.windowWidth : 400;
  const lo = level - width / 2;
  const scale = Math.max(m.columns, m.rows) / maxSize;
  const w = Math.max(1, Math.round(m.columns / scale));
  const h = Math.max(1, Math.round(m.rows / scale));
  const rgba = new Uint8ClampedArray(w * h * 4);
  const invert = m.photometricInterpretation === 'MONOCHROME1';
  for (let y = 0; y < h; y++) {
    const sy = Math.min(m.rows - 1, Math.floor((y + 0.5) * scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(m.columns - 1, Math.floor((x + 0.5) * scale));
      const hu = px[sy * m.columns + sx] * m.rescaleSlope + m.rescaleIntercept;
      let g = ((hu - lo) / width) * 255;
      if (invert) g = 255 - g;
      const o = (y * w + x) * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = g;
      rgba[o + 3] = 255;
    }
  }
  return { width: w, height: h, rgba };
}
