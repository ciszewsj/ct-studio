import * as dicomParser from 'dicom-parser';
import { Decoder as JpegLosslessDecoder } from 'jpeg-lossless-decoder-js';
import { swapBytes } from '../decoded';
import { type DicomInstanceMeta, SUPPORTED_TRANSFER_SYNTAXES, TAG, TS, transferSyntaxName } from './parse';

export type StoredPixels = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array;

/** Decode one PackBits-compressed RLE segment. */
function decodeRleSegment(src: Uint8Array, start: number, end: number, out: Uint8Array, outOffset: number, outStride: number, count: number): void {
  let p = start;
  let o = 0;
  while (p < end && o < count) {
    const n = (src[p++] << 24) >> 24; // signed byte
    if (n >= 0) {
      const len = n + 1;
      for (let i = 0; i < len && o < count; i++) out[outOffset + o++ * outStride] = src[p++];
    } else if (n > -128) {
      const len = -n + 1;
      const v = src[p++];
      for (let i = 0; i < len && o < count; i++) out[outOffset + o++ * outStride] = v;
    }
    // n === −128: no-op
  }
}

/**
 * DICOM RLE Lossless (PS3.5 Annex G) for 1 sample per pixel.
 * Returns little-endian bytes of the frame.
 */
export function decodeRle(frame: Uint8Array, rows: number, columns: number, bitsAllocated: number): Uint8Array {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const nSeg = view.getUint32(0, true);
  const bytesPerSample = bitsAllocated / 8;
  if (nSeg !== bytesPerSample) throw new Error(`RLE: expected ${bytesPerSample} segments, found ${nSeg}`);
  const offsets: number[] = [];
  for (let i = 0; i < nSeg; i++) offsets.push(view.getUint32(4 + i * 4, true));
  const n = rows * columns;
  const out = new Uint8Array(n * bytesPerSample);
  for (let s = 0; s < nSeg; s++) {
    const start = offsets[s];
    const end = s + 1 < nSeg ? offsets[s + 1] : frame.length;
    // segment 0 holds the most significant byte; little-endian output → byte index (bps − 1 − s)
    decodeRleSegment(frame, start, end, out, bytesPerSample - 1 - s, bytesPerSample, n);
  }
  return out;
}

function frameBytes(ds: dicomParser.DataSet): Uint8Array {
  const el = ds.elements[TAG.PixelData];
  if (!el) throw new Error('DICOM file has no Pixel Data element.');
  if (el.encapsulatedPixelData) {
    const frags = el.fragments ?? [];
    return dicomParser.readEncapsulatedPixelDataFromFragments(ds, el, 0, frags.length) as Uint8Array;
  }
  return new Uint8Array(ds.byteArray.buffer, ds.byteArray.byteOffset + el.dataOffset, el.length);
}

function typedFromBytes(bytes: Uint8Array, bitsAllocated: number, signed: boolean, count: number): StoredPixels {
  // copy to guarantee alignment
  const own = new Uint8Array(count * (bitsAllocated / 8));
  own.set(bytes.subarray(0, own.length));
  switch (bitsAllocated) {
    case 8:
      return signed ? new Int8Array(own.buffer) : own;
    case 16:
      return signed ? new Int16Array(own.buffer) : new Uint16Array(own.buffer);
    case 32:
      return signed ? new Int32Array(own.buffer) : new Uint32Array(own.buffer);
    default:
      throw new Error(`Unsupported BitsAllocated ${bitsAllocated}`);
  }
}

/**
 * Apply BitsStored / HighBit: mask unsigned values and sign-extend signed values
 * so that stored pixel values are exact before the modality rescale.
 */
export function normalizeStoredBits(px: StoredPixels, bitsAllocated: number, bitsStored: number, highBit: number, signed: boolean): void {
  if (bitsStored >= bitsAllocated && highBit === bitsAllocated - 1) return;
  const shift = highBit + 1 - bitsStored; // usually 0
  const mask = bitsStored >= 32 ? 0xffffffff : (1 << bitsStored) - 1;
  const signBit = 1 << (bitsStored - 1);
  for (let i = 0; i < px.length; i++) {
    let v = (px[i] >>> shift) & mask;
    if (signed && v & signBit) v -= 1 << bitsStored;
    px[i] = v;
  }
}

/** Decode the stored pixel values of a single-frame grayscale DICOM image. */
export function decodeStoredPixels(ds: dicomParser.DataSet, meta: DicomInstanceMeta): StoredPixels {
  const tsUid = meta.transferSyntaxUID;
  if (!SUPPORTED_TRANSFER_SYNTAXES.has(tsUid)) {
    throw new Error(
      `Transfer syntax ${transferSyntaxName(tsUid)} (${tsUid}) is not supported yet. Supported: uncompressed, deflate, RLE, JPEG Lossless. Convert with e.g. "gdcmconv --raw".`,
    );
  }
  if (meta.samplesPerPixel !== 1) throw new Error(`Only grayscale images are supported (SamplesPerPixel = ${meta.samplesPerPixel}).`);
  if (meta.numberOfFrames > 1) throw new Error('Multi-frame (enhanced) DICOM images are not supported yet.');
  const { rows, columns, bitsAllocated } = meta;
  const signed = meta.pixelRepresentation === 1;
  const n = rows * columns;
  let px: StoredPixels;
  const raw = frameBytes(ds);
  if (tsUid === TS.RLE) {
    px = typedFromBytes(decodeRle(raw, rows, columns, bitsAllocated), bitsAllocated, signed, n);
  } else if (tsUid === TS.JPEG_LOSSLESS_P14 || tsUid === TS.JPEG_LOSSLESS_SV1) {
    const decoder = new JpegLosslessDecoder();
    const decoded = decoder.decode(raw.buffer as ArrayBuffer, raw.byteOffset, raw.length, bitsAllocated <= 8 ? 1 : 2) as Uint8Array | Uint16Array;
    const bytes = new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
    px = typedFromBytes(bytes, bitsAllocated <= 8 ? 8 : 16, signed, n);
  } else {
    if (bitsAllocated === 1) throw new Error('1-bit images are not supported.');
    const bytes = new Uint8Array(raw.length);
    bytes.set(raw);
    if (tsUid === TS.EXPLICIT_BE) swapBytes(bytes, bitsAllocated / 8);
    if (bytes.length < n * (bitsAllocated / 8)) throw new Error('Pixel data is shorter than Rows × Columns.');
    px = typedFromBytes(bytes, bitsAllocated, signed, n);
  }
  normalizeStoredBits(px, bitsAllocated, meta.bitsStored, meta.highBit, signed);
  return px;
}
