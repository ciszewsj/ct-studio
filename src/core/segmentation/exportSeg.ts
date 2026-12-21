import type { ImageGeometry } from '../geometry/geometry';
import { NIFTI_INTENT_LABEL } from '../imaging/nifti/read';
import { writeNifti } from '../imaging/nifti/write';
import { slicerSegmentationKeyValues, writeNrrd } from '../imaging/nrrd/write';
import type { NiftiGeometryHeader, VolumeSource } from '../imaging/volume';
import type { Segment } from './model';

export type SegExportFormat = 'nii.gz' | 'nii' | 'seg.nrrd';
export type SegExportMode = 'multilabel' | 'binary';

export interface SegExportRequest {
  baseName: string;
  labels: Uint8Array;
  segments: Segment[];
  /** Segment ids to include (others become background). */
  segmentIds: number[];
  geometry: ImageGeometry;
  referenceSource: VolumeSource;
  referenceName: string;
  format: SegExportFormat;
  mode: SegExportMode;
  sidecar: boolean;
}

export interface ExportFile {
  name: string;
  bytes: Uint8Array;
}

export interface SegmentationSidecar {
  format: 'ct-studio-segmentation';
  version: 1;
  generator: string;
  createdAt: string;
  reference: {
    name: string;
    dims: number[];
    spacing: number[];
    originLps: number[];
    directionLps: number[];
  };
  mode: SegExportMode;
  segments: { id: number; name: string; color: string; opacity: number; visible: boolean; locked: boolean; file?: string; valueInFile: number }[];
  note: string;
}

export function slugify(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase() || 'segment'
  );
}

function niftiHeaderOf(src: VolumeSource): NiftiGeometryHeader | undefined {
  return src.kind === 'nifti' ? src.header : undefined;
}

function encode(
  data: Uint8Array,
  req: SegExportRequest,
  segs: Segment[],
  valueMap: (s: Segment) => number,
): Uint8Array {
  const meta = {
    segments: segs.map((s) => ({ id: valueMap(s), name: s.name, color: s.color, opacity: s.opacity })),
  };
  if (req.format === 'seg.nrrd') {
    const kv = slicerSegmentationKeyValues(
      segs.map((s) => ({ labelValue: valueMap(s), name: s.name, color: s.color })),
      req.geometry.dims,
    );
    return writeNrrd({ data, geometry: req.geometry, gzip: true, keyValues: kv });
  }
  return writeNifti({
    data,
    geometry: req.geometry,
    header: niftiHeaderOf(req.referenceSource),
    intentCode: NIFTI_INTENT_LABEL,
    description: 'CT Studio segmentation',
    ctStudioMeta: meta,
    gzip: req.format === 'nii.gz',
  });
}

/**
 * Encode a segmentation for export. Multi-label: one file, original label values. Binary: one
 * file per segment with values 0/1. Geometry = reference image geometry (NIfTI references keep
 * their exact qform/sform).
 */
export function exportSegmentation(req: SegExportRequest): ExportFile[] {
  const include = new Set(req.segmentIds);
  const segs = req.segments.filter((s) => include.has(s.id));
  if (segs.length === 0) throw new Error('Select at least one segment to export.');
  const ext = req.format;
  const files: ExportFile[] = [];
  const sidecarSegs: SegmentationSidecar['segments'] = [];
  const n = req.labels.length;

  if (req.mode === 'multilabel') {
    const keep = new Uint8Array(256);
    for (const s of segs) keep[s.id] = 1;
    const out = new Uint8Array(n);
    const src = req.labels;
    for (let i = 0; i < n; i++) out[i] = keep[src[i]] ? src[i] : 0;
    const name = `${req.baseName}.${ext}`;
    files.push({ name, bytes: encode(out, req, segs, (s) => s.id) });
    for (const s of segs) sidecarSegs.push({ ...pick(s), file: name, valueInFile: s.id });
  } else {
    for (const s of segs) {
      const out = new Uint8Array(n);
      const src = req.labels;
      const id = s.id;
      for (let i = 0; i < n; i++) out[i] = src[i] === id ? 1 : 0;
      const name = `${req.baseName}_${String(id).padStart(2, '0')}_${slugify(s.name)}.${ext}`;
      files.push({ name, bytes: encode(out, req, [s], () => 1) });
      sidecarSegs.push({ ...pick(s), file: name, valueInFile: 1 });
    }
  }

  if (req.sidecar) {
    const g = req.geometry;
    const sidecar: SegmentationSidecar = {
      format: 'ct-studio-segmentation',
      version: 1,
      generator: 'CT Studio',
      createdAt: new Date().toISOString(),
      reference: {
        name: req.referenceName,
        dims: [...g.dims],
        spacing: [...g.spacing],
        originLps: [...g.origin],
        directionLps: [...g.direction],
      },
      mode: req.mode,
      segments: sidecarSegs,
      note: 'Research use only. Geometry identical to the reference image (LPS world coordinates as in SimpleITK).',
    };
    files.push({ name: `${req.baseName}.json`, bytes: new TextEncoder().encode(JSON.stringify(sidecar, null, 2)) });
  }
  return files;
}

function pick(s: Segment) {
  return { id: s.id, name: s.name, color: s.color, opacity: s.opacity, visible: s.visible, locked: s.locked };
}

/** Segment metadata from a CT Studio sidecar JSON (export sidecar). */
export function segmentsFromSidecar(raw: unknown): { id: number; name: string; color: string; opacity: number }[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<SegmentationSidecar> & { segments?: unknown };
  if (!Array.isArray(o.segments)) return null;
  return o.segments
    .map((s) => s as Record<string, unknown>)
    .filter((s) => Number.isInteger(Number(s.valueInFile ?? s.id)))
    .map((s) => ({
      id: Number(s.valueInFile ?? s.id),
      name: String(s.name ?? `Segment ${s.id}`),
      color: typeof s.color === 'string' ? s.color : '#808080',
      opacity: typeof s.opacity === 'number' ? s.opacity : 0.5,
    }));
}
