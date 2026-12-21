import * as dicomParser from 'dicom-parser';
import { inflateSync } from 'fflate';

export const TS = {
  IMPLICIT_LE: '1.2.840.10008.1.2',
  EXPLICIT_LE: '1.2.840.10008.1.2.1',
  DEFLATED_LE: '1.2.840.10008.1.2.1.99',
  EXPLICIT_BE: '1.2.840.10008.1.2.2',
  RLE: '1.2.840.10008.1.2.5',
  JPEG_LOSSLESS_P14: '1.2.840.10008.1.2.4.57',
  JPEG_LOSSLESS_SV1: '1.2.840.10008.1.2.4.70',
} as const;

const TS_NAMES: Record<string, string> = {
  '1.2.840.10008.1.2.4.50': 'JPEG Baseline',
  '1.2.840.10008.1.2.4.51': 'JPEG Extended',
  '1.2.840.10008.1.2.4.80': 'JPEG-LS Lossless',
  '1.2.840.10008.1.2.4.81': 'JPEG-LS Near-lossless',
  '1.2.840.10008.1.2.4.90': 'JPEG 2000 Lossless',
  '1.2.840.10008.1.2.4.91': 'JPEG 2000',
  '1.2.840.10008.1.2.4.201': 'HTJ2K Lossless',
  '1.2.840.10008.1.2.4.202': 'HTJ2K Lossless RPCL',
  '1.2.840.10008.1.2.4.203': 'HTJ2K',
};

export const SUPPORTED_TRANSFER_SYNTAXES = new Set<string>(Object.values(TS));

export function transferSyntaxName(uid: string): string {
  return TS_NAMES[uid] ?? uid;
}

const SOP_DICOMDIR = '1.2.840.10008.1.3.10';

export const TAG = {
  TransferSyntaxUID: 'x00020010',
  MediaStorageSOPClassUID: 'x00020002',
  SOPClassUID: 'x00080016',
  SOPInstanceUID: 'x00080018',
  StudyDate: 'x00080020',
  Modality: 'x00080060',
  ImageType: 'x00080008',
  StudyDescription: 'x00081030',
  SeriesDescription: 'x0008103e',
  PatientName: 'x00100010',
  PatientID: 'x00100020',
  SliceThickness: 'x00180050',
  StudyInstanceUID: 'x0020000d',
  SeriesInstanceUID: 'x0020000e',
  SeriesNumber: 'x00200011',
  AcquisitionNumber: 'x00200012',
  InstanceNumber: 'x00200013',
  ImagePositionPatient: 'x00200032',
  ImageOrientationPatient: 'x00200037',
  TemporalPositionIdentifier: 'x00200100',
  SamplesPerPixel: 'x00280002',
  PhotometricInterpretation: 'x00280004',
  NumberOfFrames: 'x00280008',
  Rows: 'x00280010',
  Columns: 'x00280011',
  PixelSpacing: 'x00280030',
  BitsAllocated: 'x00280100',
  BitsStored: 'x00280101',
  HighBit: 'x00280102',
  PixelRepresentation: 'x00280103',
  WindowCenter: 'x00281050',
  WindowWidth: 'x00281051',
  RescaleIntercept: 'x00281052',
  RescaleSlope: 'x00281053',
  PixelData: 'x7fe00010',
} as const;

export interface DicomInstanceMeta {
  fileIndex: number;
  fileName: string;
  transferSyntaxUID: string;
  sopClassUID: string;
  sopInstanceUID: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  studyDate: string;
  studyDescription: string;
  seriesDescription: string;
  seriesNumber: number;
  modality: string;
  patientName: string;
  patientId: string;
  imageType: string;
  instanceNumber: number;
  acquisitionNumber: number;
  temporalPosition: number;
  rows: number;
  columns: number;
  /** [spacing between rows (along j), spacing between columns (along i)] — DICOM order. */
  pixelSpacing: [number, number] | null;
  imagePositionPatient: [number, number, number] | null;
  imageOrientationPatient: [number, number, number, number, number, number] | null;
  sliceThickness: number;
  rescaleSlope: number;
  rescaleIntercept: number;
  bitsAllocated: number;
  bitsStored: number;
  highBit: number;
  pixelRepresentation: number;
  photometricInterpretation: string;
  samplesPerPixel: number;
  numberOfFrames: number;
  windowCenter: number | null;
  windowWidth: number | null;
  hasPixelData: boolean;
}

function hasDicmPrefix(bytes: Uint8Array): boolean {
  return bytes.length >= 132 && bytes[128] === 0x44 && bytes[129] === 0x49 && bytes[130] === 0x43 && bytes[131] === 0x4d;
}

function inflater(arr: Uint8Array, position: number): Uint8Array {
  const inflated = inflateSync(arr.subarray(position));
  const out = new Uint8Array(position + inflated.length);
  out.set(arr.subarray(0, position), 0);
  out.set(inflated, position);
  return out;
}

/**
 * Parse a DICOM data set. Returns null for files that are not DICOM.
 * `untilPixelData` stops before (7FE0,0010) — use it for fast header scans.
 */
export function parseDicomDataSet(bytes: Uint8Array, untilPixelData = false): dicomParser.DataSet | null {
  const options: dicomParser.ParseDicomOptions = {
    inflater: inflater as unknown as dicomParser.ParseDicomOptions['inflater'],
  };
  if (untilPixelData) options.untilTag = TAG.PixelData;
  if (hasDicmPrefix(bytes)) {
    return dicomParser.parseDicom(bytes, options);
  }
  // Raw data set without preamble/meta header (old ACR-NEMA style exports): implicit VR LE.
  if (bytes.length < 8) return null;
  const group = bytes[0] | (bytes[1] << 8);
  if (group !== 0x0008 && group !== 0x0002) return null;
  try {
    const ds = dicomParser.parseDicom(bytes, { ...options, TransferSyntaxUID: TS.IMPLICIT_LE });
    if (!ds.elements[TAG.SOPClassUID] && !ds.elements[TAG.Rows]) return null;
    return ds;
  } catch {
    return null;
  }
}

function numbers(ds: dicomParser.DataSet, tag: string, count: number): number[] | null {
  if (!ds.elements[tag]) return null;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = ds.floatString(tag, i);
    if (v === undefined || !Number.isFinite(v)) return null;
    out.push(v);
  }
  return out;
}

function str(ds: dicomParser.DataSet, tag: string): string {
  try {
    return (ds.string(tag) ?? '').trim();
  } catch {
    return '';
  }
}

function int(ds: dicomParser.DataSet, tag: string, fallback: number): number {
  try {
    const v = ds.intString(tag);
    return v === undefined || !Number.isFinite(v) ? fallback : v;
  } catch {
    return fallback;
  }
}

function us(ds: dicomParser.DataSet, tag: string, fallback: number): number {
  const v = ds.uint16(tag);
  return v === undefined ? fallback : v;
}

function ds1(ds: dicomParser.DataSet, tag: string): number | null {
  if (!ds.elements[tag]) return null;
  const v = ds.floatString(tag, 0);
  return v === undefined || !Number.isFinite(v) ? null : v;
}

export function extractInstanceMeta(ds: dicomParser.DataSet, fileIndex: number, fileName: string): DicomInstanceMeta | null {
  const msClass = str(ds, TAG.MediaStorageSOPClassUID);
  if (msClass === SOP_DICOMDIR) return null;
  const iop = numbers(ds, TAG.ImageOrientationPatient, 6);
  const ipp = numbers(ds, TAG.ImagePositionPatient, 3);
  const ps = numbers(ds, TAG.PixelSpacing, 2);
  const slope = ds1(ds, TAG.RescaleSlope);
  const intercept = ds1(ds, TAG.RescaleIntercept);
  return {
    fileIndex,
    fileName,
    transferSyntaxUID: str(ds, TAG.TransferSyntaxUID) || TS.IMPLICIT_LE,
    sopClassUID: str(ds, TAG.SOPClassUID) || msClass,
    sopInstanceUID: str(ds, TAG.SOPInstanceUID),
    studyInstanceUID: str(ds, TAG.StudyInstanceUID) || 'unknown-study',
    seriesInstanceUID: str(ds, TAG.SeriesInstanceUID) || 'unknown-series',
    studyDate: str(ds, TAG.StudyDate),
    studyDescription: str(ds, TAG.StudyDescription),
    seriesDescription: str(ds, TAG.SeriesDescription),
    seriesNumber: int(ds, TAG.SeriesNumber, 0),
    modality: str(ds, TAG.Modality),
    patientName: str(ds, TAG.PatientName).replace(/\^/g, ' ').trim(),
    patientId: str(ds, TAG.PatientID),
    imageType: (() => {
      try {
        return (ds.string(TAG.ImageType) ?? '').trim();
      } catch {
        return '';
      }
    })(),
    instanceNumber: int(ds, TAG.InstanceNumber, 0),
    acquisitionNumber: int(ds, TAG.AcquisitionNumber, 0),
    temporalPosition: int(ds, TAG.TemporalPositionIdentifier, 0),
    rows: us(ds, TAG.Rows, 0),
    columns: us(ds, TAG.Columns, 0),
    pixelSpacing: ps && ps[0] > 0 && ps[1] > 0 ? [ps[0], ps[1]] : null,
    imagePositionPatient: ipp ? [ipp[0], ipp[1], ipp[2]] : null,
    imageOrientationPatient: iop ? [iop[0], iop[1], iop[2], iop[3], iop[4], iop[5]] : null,
    sliceThickness: ds1(ds, TAG.SliceThickness) ?? 0,
    rescaleSlope: slope === null || slope === 0 ? 1 : slope,
    rescaleIntercept: intercept ?? 0,
    bitsAllocated: us(ds, TAG.BitsAllocated, 16),
    bitsStored: us(ds, TAG.BitsStored, us(ds, TAG.BitsAllocated, 16)),
    highBit: us(ds, TAG.HighBit, us(ds, TAG.BitsStored, 16) - 1),
    pixelRepresentation: us(ds, TAG.PixelRepresentation, 0),
    photometricInterpretation: str(ds, TAG.PhotometricInterpretation) || 'MONOCHROME2',
    samplesPerPixel: us(ds, TAG.SamplesPerPixel, 1),
    numberOfFrames: int(ds, TAG.NumberOfFrames, 1),
    windowCenter: ds1(ds, TAG.WindowCenter),
    windowWidth: ds1(ds, TAG.WindowWidth),
    hasPixelData: !!ds.elements[TAG.PixelData] || !!ds.elements[TAG.Rows],
  };
}

/** Parse header-only metadata from the first bytes of a file. Returns null if not an image DICOM. */
export function parseDicomHeader(bytes: Uint8Array, fileIndex: number, fileName: string): DicomInstanceMeta | null {
  const ds = parseDicomDataSet(bytes, true);
  if (!ds) return null;
  return extractInstanceMeta(ds, fileIndex, fileName);
}
