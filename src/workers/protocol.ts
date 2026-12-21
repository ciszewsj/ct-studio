import type { ImageGeometry } from '../core/geometry/geometry';
import type { DicomInstanceMeta } from '../core/imaging/dicom/parse';
import type { DicomStudyEntry } from '../core/imaging/dicom/series';
import type { IntensityArray, VolumeSource } from '../core/imaging/volume';
import type { ExportFile, SegExportRequest } from '../core/segmentation/exportSeg';
import type { LabelStat } from '../core/segmentation/labelStats';
import type { Vec3 } from '../core/geometry/mat';

export interface VolumePayload {
  name: string;
  geometry: ImageGeometry;
  data: IntensityArray;
  range: [number, number];
  integral: boolean;
  histogram: { min: number; binWidth: number; counts: Uint32Array };
  warnings: string[];
  source: VolumeSource;
  modality: string;
  unit: string;
  suggestedWindow?: { width: number; level: number };
}

export interface Thumbnail {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

export interface DicomScanResult {
  studies: DicomStudyEntry[];
  thumbnails: Record<string, Thumbnail>;
  /** Files that were skipped (not DICOM / unreadable). */
  skipped: { name: string; reason: string }[];
}

export interface SegmentLayerPayload {
  labels: Uint8Array;
  values: number[];
  /** Segment metadata found in the file (NIfTI extension or Slicer keys). */
  segments?: { id: number; name: string; color: string; opacity?: number }[];
  name: string;
  /** Per-label count / volume / centroid / box on the reference grid. */
  stats: LabelStat[];
}

export interface SegmentationPayload {
  layers: SegmentLayerPayload[];
  warnings: string[];
  format: 'nifti' | 'nrrd';
}

export type WorkerRequest =
  | { type: 'loadImageFile'; file: File }
  | { type: 'scanDicom'; files: File[] }
  | { type: 'loadDicomSeries'; files: File[]; instances: DicomInstanceMeta[]; name: string }
  | { type: 'loadSegmentationFile'; file: File; reference: ImageGeometry }
  | { type: 'exportSegmentation'; request: SegExportRequest }
  | { type: 'exportVolume'; data: IntensityArray; geometry: ImageGeometry; source: VolumeSource; name: string; gzip: boolean }
  | { type: 'zip'; files: ExportFile[] }
  | { type: 'labelStats'; labels: Uint8Array; dims: [number, number, number]; spacing: Vec3 }
  | { type: 'sparseLabels'; labels: Uint8Array };

export type WorkerResponse =
  | { type: 'progress'; done: number; total: number; message?: string }
  | { type: 'result'; result: unknown }
  | { type: 'error'; message: string; name?: string };
