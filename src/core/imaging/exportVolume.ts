import { writeNifti } from './nifti/write';
import type { Volume } from './volume';

/**
 * Encode an image volume as NIfTI-1 (int16 or float32, physical values, scl_slope = 1).
 * NIfTI sources keep their qform/sform verbatim; DICOM/NRRD sources get consistent qform+sform
 * computed from the LPS geometry — so the image and exported masks share identical geometry.
 */
export function exportVolumeNifti(volume: Pick<Volume, 'data' | 'geometry' | 'source' | 'name'>, gzip = true): Uint8Array {
  return writeNifti({
    data: volume.data,
    geometry: volume.geometry,
    header: volume.source.kind === 'nifti' ? volume.source.header : undefined,
    description: `CT Studio export of ${volume.name}`.slice(0, 79),
    gzip,
  });
}
