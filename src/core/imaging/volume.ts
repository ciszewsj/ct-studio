import type { ImageGeometry } from '../geometry/geometry';

export type IntensityArray = Int16Array | Float32Array;

/** Raw qform/sform fields of a NIfTI header, kept so exports reproduce the geometry exactly. */
export interface NiftiGeometryHeader {
  version: 1 | 2;
  pixdim: number[]; // pixdim[0..7]
  qform_code: number;
  sform_code: number;
  quatern_b: number;
  quatern_c: number;
  quatern_d: number;
  qoffset_x: number;
  qoffset_y: number;
  qoffset_z: number;
  srow_x: number[];
  srow_y: number[];
  srow_z: number[];
  xyzt_units: number;
  /** Which transform was used to build the geometry. */
  used: 'sform' | 'qform' | 'pixdim';
}

export type VolumeSource =
  | { kind: 'nifti'; fileName: string; header: NiftiGeometryHeader; datatype: number; description: string }
  | { kind: 'nrrd'; fileName: string; space: string; type: string }
  | {
      kind: 'dicom';
      studyInstanceUID: string;
      seriesInstanceUID: string;
      seriesDescription: string;
      modality: string;
      patientName: string;
      patientId: string;
      studyDate: string;
      sliceCount: number;
      transferSyntaxUID: string;
    }
  | { kind: 'synthetic'; description: string };

export interface Histogram {
  /** Lower edge of the first bin. */
  min: number;
  /** Bin width in intensity units. */
  binWidth: number;
  counts: Uint32Array;
}

export interface VolumeInfo {
  id: string;
  name: string;
  geometry: ImageGeometry;
  range: [number, number];
  dataType: 'int16' | 'float32';
  /** Unit of intensities shown in the UI ("HU" for CT). */
  unit: string;
  modality: string;
  source: VolumeSource;
  /** Non-fatal issues found while reading (geometry fixes, spacing irregularities…). */
  warnings: string[];
  /** Window suggested by the file (DICOM WindowCenter/Width), if any. */
  suggestedWindow?: { width: number; level: number };
  byteLength: number;
}

export interface Volume extends VolumeInfo {
  data: IntensityArray;
  histogram: Histogram;
}

export function computeRange(data: ArrayLike<number>): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) return [0, 0];
  return [min, max];
}

/**
 * Store values as Int16 when they are all integers within the int16 range,
 * otherwise Float32.
 */
export function chooseStorage(min: number, max: number, integral: boolean): 'int16' | 'float32' {
  return integral && min >= -32768 && max <= 32767 ? 'int16' : 'float32';
}

/**
 * Allocate a typed array, converting allocation failures into a readable error.
 */
export function allocate<T extends Int16Array | Float32Array | Uint8Array | Uint16Array>(
  ctor: { new (n: number): T; BYTES_PER_ELEMENT: number },
  n: number,
  what: string,
): T {
  try {
    return new ctor(n);
  } catch (e) {
    const mb = ((n * ctor.BYTES_PER_ELEMENT) / 1024 / 1024).toFixed(0);
    throw new Error(`Not enough memory to allocate ${what} (${mb} MB). Close other volumes or browser tabs and try again. (${String(e)})`);
  }
}
