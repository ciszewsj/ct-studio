import { toIntensityArray } from './decoded';
import { stripImageExtension } from './formats';
import { computeHistogram } from './histogram';
import { readNifti } from './nifti/read';
import { readNrrd } from './nrrd/read';
import type { Histogram, IntensityArray, VolumeSource } from './volume';
import type { ImageGeometry } from '../geometry/geometry';

export interface DecodedVolume {
  name: string;
  geometry: ImageGeometry;
  data: IntensityArray;
  range: [number, number];
  integral: boolean;
  histogram: Histogram;
  warnings: string[];
  source: VolumeSource;
  modality: string;
  unit: string;
}

/** Decode a NIfTI or NRRD image file into an intensity volume (values assumed HU for CT). */
export function decodeImageVolume(fileName: string, buffer: ArrayBuffer, kind: 'nifti' | 'nrrd'): DecodedVolume {
  const name = stripImageExtension(fileName);
  if (kind === 'nifti') {
    const r = readNifti(buffer);
    const conv = toIntensityArray(r);
    return {
      name,
      geometry: r.geometry,
      data: conv.data,
      range: conv.range,
      integral: conv.integral,
      histogram: computeHistogram(conv.data, conv.range, conv.integral),
      warnings: r.warnings,
      source: { kind: 'nifti', fileName, header: r.header, datatype: r.datatype, description: r.description },
      modality: 'CT',
      unit: 'HU',
    };
  }
  const r = readNrrd(buffer);
  if (r.components > 1) r.warnings.push(`NRRD has ${r.components} components; only the first is shown.`);
  const conv = toIntensityArray(r);
  return {
    name,
    geometry: r.geometry,
    data: conv.data,
    range: conv.range,
    integral: conv.integral,
    histogram: computeHistogram(conv.data, conv.range, conv.integral),
    warnings: r.warnings,
    source: { kind: 'nrrd', fileName, space: r.space, type: r.type },
    modality: 'CT',
    unit: 'HU',
  };
}
