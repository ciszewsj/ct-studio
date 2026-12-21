/**
 * Synthetic CT phantom with known geometry and HU values for the end-to-end tests.
 * World space is LPS; identity direction means i → patient left, j → posterior, k → superior.
 */
import type { ImageGeometry } from '../src/core/geometry/geometry';
import { writeNifti } from '../src/core/imaging/nifti/write';
import { makeDicomSeries } from '../src/tests/synthetic';

export const PHANTOM_GEOMETRY: ImageGeometry = {
  dims: [96, 96, 48],
  spacing: [0.8, 0.8, 2.5],
  origin: [-38, -38, 0],
  direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
};

export const HU = { air: -1000, body: 40, lesion: 100, bone: 700 } as const;
/** Lesion centre (voxel) and radius (mm). */
export const LESION = { ijk: [66, 48, 24] as const, radiusMm: 6 };

export function phantomHU(i: number, j: number, k: number): number {
  const g = PHANTOM_GEOMETRY;
  const x = (i - 47.5) * g.spacing[0];
  const y = (j - 47.5) * g.spacing[1];
  if ((x / 36) ** 2 + (y / 32) ** 2 > 1) return HU.air;
  const lx = (i - LESION.ijk[0]) * g.spacing[0];
  const ly = (j - LESION.ijk[1]) * g.spacing[1];
  const lz = (k - LESION.ijk[2]) * g.spacing[2];
  if (lx * lx + ly * ly + lz * lz <= LESION.radiusMm ** 2) return HU.lesion;
  if (x * x + (y - 22) ** 2 <= 36) return HU.bone; // "vertebra", posterior
  return HU.body;
}

export function phantomVolume(): Int16Array {
  const [nx, ny, nz] = PHANTOM_GEOMETRY.dims;
  const out = new Int16Array(nx * ny * nz);
  let p = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out[p++] = phantomHU(i, j, k);
  return out;
}

export function phantomNifti(): Buffer {
  return Buffer.from(writeNifti({ data: phantomVolume(), geometry: PHANTOM_GEOMETRY, description: 'CT Studio e2e phantom', gzip: true }));
}

/** Smaller DICOM series (RescaleIntercept −1024, unsigned storage) for the DICOM import path. */
export const DICOM_GEOMETRY: ImageGeometry = { dims: [48, 40, 12], spacing: [0.9, 0.9, 3], origin: [-20, -18, 50], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };

export function phantomDicomFiles(): { name: string; mimeType: string; buffer: Buffer }[] {
  const [nx, ny, nz] = DICOM_GEOMETRY.dims;
  const hu = new Int16Array(nx * ny * nz);
  let p = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) hu[p++] = ((i - 24) / 20) ** 2 + ((j - 20) / 16) ** 2 <= 1 ? 50 : -1000;
  return makeDicomSeries(DICOM_GEOMETRY, hu, { rescaleSlope: 1, rescaleIntercept: -1024, signed: false }).map((f) => ({
    name: f.name,
    mimeType: 'application/dicom',
    buffer: Buffer.from(f.bytes),
  }));
}
