import type { ImageGeometry } from '../geometry/geometry';
import { stripImageExtension } from '../imaging/formats';
import { readNifti } from '../imaging/nifti/read';
import { readNrrd } from '../imaging/nrrd/read';
import { parseSlicerSegments } from '../imaging/nrrd/write';
import { toReferenceLabelMap } from './importSeg';
import { isHexColor } from './model';

export interface DecodedSegLayer {
  name: string;
  labels: Uint8Array;
  values: number[];
  segments?: { id: number; name: string; color: string; opacity?: number }[];
}

export interface DecodedSegmentation {
  layers: DecodedSegLayer[];
  warnings: string[];
  format: 'nifti' | 'nrrd';
}

function ctStudioSegments(meta: unknown): DecodedSegLayer['segments'] {
  if (!meta || typeof meta !== 'object') return undefined;
  const segs = (meta as { segments?: unknown }).segments;
  if (!Array.isArray(segs)) return undefined;
  return segs
    .map((s) => s as Record<string, unknown>)
    .filter((s) => Number.isInteger(Number(s.id)))
    .map((s) => ({
      id: Number(s.id),
      name: String(s.name ?? `Segment ${s.id}`),
      color: typeof s.color === 'string' && isHexColor(s.color) ? s.color : '#808080',
      opacity: typeof s.opacity === 'number' ? s.opacity : undefined,
    }));
}

/**
 * Decode a segmentation file onto the reference grid. NRRD files with several layers
 * (3D Slicer, overlapping segments) become several label maps.
 */
export function decodeSegmentationFile(fileName: string, buffer: ArrayBuffer, kind: 'nifti' | 'nrrd', reference: ImageGeometry): DecodedSegmentation {
  const base = stripImageExtension(fileName);
  if (kind === 'nifti') {
    const r = readNifti(buffer);
    const lm = toReferenceLabelMap(r.data, r.slope, r.inter, r.geometry, reference);
    return {
      layers: [{ name: base, labels: lm.labels, values: lm.values, segments: ctStudioSegments(r.ctStudioMeta) }],
      warnings: [...r.warnings, ...lm.warnings],
      format: 'nifti',
    };
  }
  const r = readNrrd(buffer);
  const slicer = parseSlicerSegments(r.header.keyValues);
  const raws = r.layers ?? [r.data];
  const warnings = [...r.warnings];
  const layers: DecodedSegLayer[] = raws.map((data, layerIdx) => {
    const lm = toReferenceLabelMap(data, 1, 0, r.geometry, reference);
    if (layerIdx === 0) warnings.push(...lm.warnings);
    const segs = slicer.filter((s) => (s.layer ?? 0) === layerIdx).map((s) => ({ id: s.labelValue, name: s.name, color: s.color }));
    return {
      name: raws.length > 1 ? `${base} (layer ${layerIdx + 1})` : base,
      labels: lm.labels,
      values: lm.values,
      segments: segs.length ? segs : undefined,
    };
  });
  return { layers, warnings, format: 'nrrd' };
}
