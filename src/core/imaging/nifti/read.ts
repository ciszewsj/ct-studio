import { gunzipSync } from 'fflate';
import * as nifti from 'nifti-reader-js';
import { type GeometryFromAffineResult, LPS_FROM_RAS, geometryFromAffine } from '../../geometry/geometry';
import { type Mat4, affineFrom, linearPart, maxAbsDiff, mul3, translationPart } from '../../geometry/mat';
import { type DecodedImage, type RawArray, swapBytes } from '../decoded';
import type { NiftiGeometryHeader } from '../volume';
import { quaternToRotation } from './qform';

export const NIFTI_DT = {
  UINT8: 2,
  INT16: 4,
  INT32: 8,
  FLOAT32: 16,
  FLOAT64: 64,
  INT8: 256,
  UINT16: 512,
  UINT32: 768,
} as const;

export const NIFTI_INTENT_LABEL = 1002;
/** NIfTI extension code used for CT Studio JSON metadata (NIFTI_ECODE_COMMENT). */
export const CT_STUDIO_ECODE = 6;

export interface NiftiReadResult extends DecodedImage {
  header: NiftiGeometryHeader;
  datatype: number;
  intentCode: number;
  description: string;
  /** Parsed CT Studio JSON metadata from a header extension, if present. */
  ctStudioMeta?: unknown;
}

export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function maybeGunzip(buffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(buffer);
  if (!isGzip(bytes)) return buffer;
  const out = gunzipSync(bytes);
  return out.byteOffset === 0 && out.byteLength === out.buffer.byteLength
    ? (out.buffer as ArrayBuffer)
    : (out.slice().buffer as ArrayBuffer);
}

function typedArrayFor(datatype: number, buffer: ArrayBuffer, count: number): RawArray {
  switch (datatype) {
    case NIFTI_DT.UINT8:
      return new Uint8Array(buffer, 0, count);
    case NIFTI_DT.INT8:
      return new Int8Array(buffer, 0, count);
    case NIFTI_DT.INT16:
      return new Int16Array(buffer, 0, count);
    case NIFTI_DT.UINT16:
      return new Uint16Array(buffer, 0, count);
    case NIFTI_DT.INT32:
      return new Int32Array(buffer, 0, count);
    case NIFTI_DT.UINT32:
      return new Uint32Array(buffer, 0, count);
    case NIFTI_DT.FLOAT32:
      return new Float32Array(buffer, 0, count);
    case NIFTI_DT.FLOAT64:
      return new Float64Array(buffer, 0, count);
    default:
      throw new Error(`Unsupported NIfTI datatype code ${datatype}`);
  }
}

function bytesPerVoxel(datatype: number): number {
  switch (datatype) {
    case NIFTI_DT.UINT8:
    case NIFTI_DT.INT8:
      return 1;
    case NIFTI_DT.INT16:
    case NIFTI_DT.UINT16:
      return 2;
    case NIFTI_DT.INT32:
    case NIFTI_DT.UINT32:
    case NIFTI_DT.FLOAT32:
      return 4;
    case NIFTI_DT.FLOAT64:
      return 8;
    default:
      throw new Error(`Unsupported NIfTI datatype code ${datatype}`);
  }
}

function spatialUnitScale(xyztUnits: number): number {
  switch (xyztUnits & 7) {
    case 1:
      return 1000; // metre
    case 3:
      return 0.001; // micron
    default:
      return 1; // mm or unknown
  }
}

/** Voxel → RAS affine from qform parameters (NIfTI method 2). */
export function qformAffine(h: NiftiGeometryHeader): Mat4 {
  const r = quaternToRotation(h.quatern_b, h.quatern_c, h.quatern_d);
  const qfac = h.pixdim[0] < 0 ? -1 : 1;
  const dx = Math.abs(h.pixdim[1]) || 1;
  const dy = Math.abs(h.pixdim[2]) || 1;
  const dz = (Math.abs(h.pixdim[3]) || 1) * qfac;
  const lin = mul3(r, [dx, 0, 0, 0, dy, 0, 0, 0, dz]);
  return affineFrom(lin, [h.qoffset_x, h.qoffset_y, h.qoffset_z]);
}

export function sformAffine(h: NiftiGeometryHeader): Mat4 {
  return [...h.srow_x, ...h.srow_y, ...h.srow_z, 0, 0, 0, 1];
}

function pixdimAffine(h: NiftiGeometryHeader): Mat4 {
  return [Math.abs(h.pixdim[1]) || 1, 0, 0, 0, 0, Math.abs(h.pixdim[2]) || 1, 0, 0, 0, 0, Math.abs(h.pixdim[3]) || 1, 0, 0, 0, 0, 1];
}

function rasToLpsAffine(a: Mat4, unitScale: number): Mat4 {
  const lin = mul3(LPS_FROM_RAS, linearPart(a)).map((v) => v * unitScale);
  const t = translationPart(a);
  return affineFrom(lin, [-t[0] * unitScale, -t[1] * unitScale, t[2] * unitScale]);
}

/**
 * Choose the transform the way NiBabel's `get_best_affine` does (sform, then qform, then pixdim),
 * except that a sheared/non-orthogonal sform falls back to the qform (ITK behaviour), because
 * the image model only supports orthonormal directions.
 */
export function resolveNiftiGeometry(
  h: NiftiGeometryHeader,
  dims: [number, number, number],
): GeometryFromAffineResult & { used: NiftiGeometryHeader['used']; warnings: string[] } {
  const warnings: string[] = [];
  const unit = spatialUnitScale(h.xyzt_units);
  if ((h.xyzt_units & 7) === 1 || (h.xyzt_units & 7) === 3) {
    warnings.push(`Spatial units were ${(h.xyzt_units & 7) === 1 ? 'metres' : 'microns'}; converted to mm.`);
  }
  const fromSform = h.sform_code > 0 ? geometryFromAffine(rasToLpsAffine(sformAffine(h), unit), dims) : null;
  const fromQform = h.qform_code > 0 ? geometryFromAffine(rasToLpsAffine(qformAffine(h), unit), dims) : null;

  if (fromSform && !fromSform.orthonormalized) {
    if (fromQform) {
      const dOrigin = maxAbsDiff(fromSform.geometry.origin, fromQform.geometry.origin);
      const dDir = maxAbsDiff(fromSform.geometry.direction, fromQform.geometry.direction);
      if (dOrigin > 1e-3 || dDir > 1e-4) {
        warnings.push(
          `sform and qform disagree (origin Δ ${dOrigin.toFixed(4)} mm, direction Δ ${dDir.toExponential(2)}); sform used.`,
        );
      }
    }
    return { ...fromSform, used: 'sform', warnings };
  }
  if (fromQform) {
    if (fromSform) warnings.push(`sform is not orthogonal (shear ${fromSform.shear.toExponential(2)}); qform used.`);
    return { ...fromQform, used: 'qform', warnings };
  }
  if (fromSform) {
    warnings.push(`sform is not orthogonal (shear ${fromSform.shear.toExponential(2)}) and no qform; directions orthonormalised.`);
    return { ...fromSform, used: 'sform', warnings };
  }
  warnings.push('No qform/sform in header; geometry built from pixdim (RAS axes, origin 0).');
  return { ...geometryFromAffine(rasToLpsAffine(pixdimAffine(h), unit), dims), used: 'pixdim', warnings };
}

function readGeometryHeader(raw: DataView, version: 1 | 2, le: boolean): NiftiGeometryHeader {
  if (version === 1) {
    const f = (o: number) => raw.getFloat32(o, le);
    return {
      version,
      pixdim: Array.from({ length: 8 }, (_, i) => f(76 + i * 4)),
      qform_code: raw.getInt16(252, le),
      sform_code: raw.getInt16(254, le),
      quatern_b: f(256),
      quatern_c: f(260),
      quatern_d: f(264),
      qoffset_x: f(268),
      qoffset_y: f(272),
      qoffset_z: f(276),
      srow_x: [f(280), f(284), f(288), f(292)],
      srow_y: [f(296), f(300), f(304), f(308)],
      srow_z: [f(312), f(316), f(320), f(324)],
      xyzt_units: raw.getUint8(123),
      used: 'sform',
    };
  }
  const d = (o: number) => raw.getFloat64(o, le);
  return {
    version,
    pixdim: Array.from({ length: 8 }, (_, i) => d(104 + i * 8)),
    qform_code: raw.getInt32(344, le),
    sform_code: raw.getInt32(348, le),
    quatern_b: d(352),
    quatern_c: d(360),
    quatern_d: d(368),
    qoffset_x: d(376),
    qoffset_y: d(384),
    qoffset_z: d(392),
    srow_x: [d(400), d(408), d(416), d(424)],
    srow_y: [d(432), d(440), d(448), d(456)],
    srow_z: [d(464), d(472), d(480), d(488)],
    xyzt_units: raw.getInt32(500, le),
    used: 'sform',
  };
}

function readCtStudioExtension(buffer: ArrayBuffer, version: 1 | 2, le: boolean, voxOffset: number): unknown {
  const hdrSize = version === 1 ? 348 : 540;
  if (buffer.byteLength < hdrSize + 4) return undefined;
  const view = new DataView(buffer);
  if (view.getUint8(hdrSize) === 0) return undefined;
  let p = hdrSize + 4;
  while (p + 8 <= voxOffset && p + 8 <= buffer.byteLength) {
    const esize = view.getInt32(p, le);
    const ecode = view.getInt32(p + 4, le);
    if (esize < 8 || p + esize > buffer.byteLength) break;
    if (ecode === CT_STUDIO_ECODE) {
      const text = new TextDecoder().decode(new Uint8Array(buffer, p + 8, esize - 8)).replace(/\0+$/, '');
      try {
        const obj = JSON.parse(text);
        if (obj && typeof obj === 'object' && 'ctStudio' in obj) return (obj as { ctStudio: unknown }).ctStudio;
      } catch {
        /* not our extension */
      }
    }
    p += esize;
  }
  return undefined;
}

/**
 * Read a NIfTI-1/NIfTI-2 file (optionally gzip-compressed). Only the first 3D volume of
 * 4D+ images is returned.
 */
export function readNifti(input: ArrayBuffer): NiftiReadResult {
  const buffer = maybeGunzip(input);
  if (!nifti.isNIFTI(buffer)) throw new Error('Not a NIfTI file (bad header).');
  const hdr = nifti.readHeader(buffer);
  if (!hdr) throw new Error('Could not read NIfTI header.');
  const version: 1 | 2 = nifti.isNIFTI2(buffer) ? 2 : 1;
  const le = hdr.littleEndian;
  const warnings: string[] = [];
  const ndim = hdr.dims[0];
  if (ndim < 1 || ndim > 7) throw new Error(`Invalid NIfTI dim[0] = ${ndim}`);
  const dims: [number, number, number] = [
    ndim >= 1 ? hdr.dims[1] : 1,
    ndim >= 2 ? hdr.dims[2] : 1,
    ndim >= 3 ? hdr.dims[3] : 1,
  ];
  if (dims.some((d) => !(d > 0))) throw new Error(`Invalid NIfTI dimensions ${dims.join('×')}`);
  let extra = 1;
  for (let i = 4; i <= ndim; i++) extra *= Math.max(1, hdr.dims[i]);
  if (extra > 1) warnings.push(`Image has ${ndim} dimensions (${extra} volumes); only the first 3D volume is loaded.`);

  const geomHeader = readGeometryHeader(new DataView(buffer), version, le);
  const resolved = resolveNiftiGeometry(geomHeader, dims);
  geomHeader.used = resolved.used;
  warnings.push(...resolved.warnings);

  const datatype = hdr.datatypeCode;
  const bpv = bytesPerVoxel(datatype);
  const count = dims[0] * dims[1] * dims[2];
  const voxOffset = Math.max(Number(hdr.vox_offset), version === 1 ? 352 : 544);
  if (voxOffset + count * bpv > buffer.byteLength) {
    throw new Error(`NIfTI file is truncated: expected ${count * bpv} bytes of image data after offset ${voxOffset}.`);
  }
  const bytes = new Uint8Array(buffer.slice(voxOffset, voxOffset + count * bpv));
  if (!le) swapBytes(bytes, bpv);
  const data = typedArrayFor(datatype, bytes.buffer, count);

  let slope = hdr.scl_slope;
  let inter = hdr.scl_inter;
  if (!Number.isFinite(slope) || slope === 0) {
    slope = 1;
    inter = 0;
  }
  if (!Number.isFinite(inter)) inter = 0;

  return {
    geometry: resolved.geometry,
    data,
    slope,
    inter,
    warnings,
    header: geomHeader,
    datatype,
    intentCode: hdr.intent_code,
    description: hdr.description ?? '',
    ctStudioMeta: readCtStudioExtension(buffer, version, le, voxOffset),
  };
}
