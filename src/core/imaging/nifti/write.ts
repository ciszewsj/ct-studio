import { gzipSync } from 'fflate';
import { type ImageGeometry, LPS_FROM_RAS, ijkToWorldMatrix } from '../../geometry/geometry';
import { linearPart, mul3, translationPart } from '../../geometry/mat';
import type { NiftiGeometryHeader } from '../volume';
import { CT_STUDIO_ECODE, NIFTI_DT } from './read';
import { rotationToQuatern } from './qform';

export type NiftiWritableArray = Uint8Array | Int16Array | Float32Array;

export interface NiftiWriteOptions {
  data: NiftiWritableArray;
  /** Geometry of the voxel grid (LPS). Used when `header` is not given. */
  geometry: ImageGeometry;
  /**
   * Original NIfTI geometry fields of the reference image. When given, they are copied verbatim so
   * that the output has exactly the reference qform/sform (recommended for segmentations).
   */
  header?: NiftiGeometryHeader;
  intentCode?: number;
  description?: string;
  /** JSON-serialisable metadata stored in a NIfTI header extension (ecode 6). */
  ctStudioMeta?: unknown;
  gzip?: boolean;
  /** fflate compression level (0–9). */
  level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

export interface NiftiGeometryFields {
  pixdim: number[];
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
}

/** NIfTI geometry fields (RAS) for an LPS geometry: consistent qform and sform, codes = 1 (scanner). */
export function niftiFieldsFromGeometry(g: ImageGeometry): NiftiGeometryFields {
  const aLps = ijkToWorldMatrix(g);
  const linRas = mul3(LPS_FROM_RAS, linearPart(aLps));
  const tLps = translationPart(aLps);
  const tRas = [-tLps[0], -tLps[1], tLps[2]];
  const rotRas = mul3(LPS_FROM_RAS, g.direction);
  const q = rotationToQuatern(rotRas);
  return {
    pixdim: [q.qfac, g.spacing[0], g.spacing[1], g.spacing[2], 0, 0, 0, 0],
    qform_code: 1,
    sform_code: 1,
    quatern_b: q.b,
    quatern_c: q.c,
    quatern_d: q.d,
    qoffset_x: tRas[0],
    qoffset_y: tRas[1],
    qoffset_z: tRas[2],
    srow_x: [linRas[0], linRas[1], linRas[2], tRas[0]],
    srow_y: [linRas[3], linRas[4], linRas[5], tRas[1]],
    srow_z: [linRas[6], linRas[7], linRas[8], tRas[2]],
    xyzt_units: 2, // mm
  };
}

function datatypeOf(data: NiftiWritableArray): { code: number; bitpix: number } {
  if (data instanceof Uint8Array) return { code: NIFTI_DT.UINT8, bitpix: 8 };
  if (data instanceof Int16Array) return { code: NIFTI_DT.INT16, bitpix: 16 };
  return { code: NIFTI_DT.FLOAT32, bitpix: 32 };
}

function encodeExtension(meta: unknown): Uint8Array {
  const json = JSON.stringify({ ctStudio: meta });
  const text = new TextEncoder().encode(json);
  const esize = Math.ceil((text.length + 8 + 1) / 16) * 16; // multiple of 16, NUL padded
  const out = new Uint8Array(esize);
  const view = new DataView(out.buffer);
  view.setInt32(0, esize, true);
  view.setInt32(4, CT_STUDIO_ECODE, true);
  out.set(text, 8);
  return out;
}

/**
 * Encode a 3D NIfTI-1 single file (.nii), little endian. Returns gzip-compressed bytes if `gzip`.
 */
export function writeNifti(opts: NiftiWriteOptions): Uint8Array {
  const g = opts.geometry;
  const n = g.dims[0] * g.dims[1] * g.dims[2];
  if (opts.data.length !== n) throw new Error(`writeNifti: data length ${opts.data.length} ≠ ${n} voxels`);
  const fields: NiftiGeometryFields = opts.header
    ? {
        pixdim: [...opts.header.pixdim],
        qform_code: opts.header.qform_code,
        sform_code: opts.header.sform_code,
        quatern_b: opts.header.quatern_b,
        quatern_c: opts.header.quatern_c,
        quatern_d: opts.header.quatern_d,
        qoffset_x: opts.header.qoffset_x,
        qoffset_y: opts.header.qoffset_y,
        qoffset_z: opts.header.qoffset_z,
        srow_x: [...opts.header.srow_x],
        srow_y: [...opts.header.srow_y],
        srow_z: [...opts.header.srow_z],
        xyzt_units: opts.header.xyzt_units,
      }
    : niftiFieldsFromGeometry(g);

  const ext = opts.ctStudioMeta !== undefined ? encodeExtension(opts.ctStudioMeta) : null;
  const voxOffset = 352 + (ext ? ext.length : 0);
  const dt = datatypeOf(opts.data);
  const dataBytes = n * (dt.bitpix / 8);
  const out = new Uint8Array(voxOffset + dataBytes);
  const v = new DataView(out.buffer);
  const le = true;

  v.setInt32(0, 348, le);
  // dim
  v.setInt16(40, 3, le);
  v.setInt16(42, g.dims[0], le);
  v.setInt16(44, g.dims[1], le);
  v.setInt16(46, g.dims[2], le);
  for (let i = 4; i <= 7; i++) v.setInt16(40 + i * 2, 1, le);
  v.setInt16(68, opts.intentCode ?? 0, le);
  v.setInt16(70, dt.code, le);
  v.setInt16(72, dt.bitpix, le);
  for (let i = 0; i < 8; i++) v.setFloat32(76 + i * 4, fields.pixdim[i] ?? 0, le);
  v.setFloat32(108, voxOffset, le);
  v.setFloat32(112, 1, le); // scl_slope
  v.setFloat32(116, 0, le); // scl_inter
  v.setUint8(123, fields.xyzt_units & 0xff);
  // cal_min / cal_max for label maps help viewers
  if (opts.data instanceof Uint8Array) {
    let max = 0;
    for (let i = 0; i < n; i++) if (opts.data[i] > max) max = opts.data[i];
    v.setFloat32(124, max, le);
    v.setFloat32(128, 0, le);
  }
  const descrip = new TextEncoder().encode((opts.description ?? 'CT Studio').slice(0, 79));
  out.set(descrip, 148);
  v.setInt16(252, fields.qform_code, le);
  v.setInt16(254, fields.sform_code, le);
  v.setFloat32(256, fields.quatern_b, le);
  v.setFloat32(260, fields.quatern_c, le);
  v.setFloat32(264, fields.quatern_d, le);
  v.setFloat32(268, fields.qoffset_x, le);
  v.setFloat32(272, fields.qoffset_y, le);
  v.setFloat32(276, fields.qoffset_z, le);
  for (let i = 0; i < 4; i++) {
    v.setFloat32(280 + i * 4, fields.srow_x[i], le);
    v.setFloat32(296 + i * 4, fields.srow_y[i], le);
    v.setFloat32(312 + i * 4, fields.srow_z[i], le);
  }
  out.set([0x6e, 0x2b, 0x31, 0x00], 344); // "n+1\0"
  // extension flag
  out[348] = ext ? 1 : 0;
  if (ext) out.set(ext, 352);
  // voxel data, little endian
  const src = new Uint8Array(opts.data.buffer, opts.data.byteOffset, dataBytes);
  out.set(src, voxOffset);
  return opts.gzip ? gzipSync(out, { level: opts.level ?? 6 }) : out;
}
