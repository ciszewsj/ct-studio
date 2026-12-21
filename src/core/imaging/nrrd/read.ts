import { gunzipSync } from 'fflate';
import { geometryFromAffine } from '../../geometry/geometry';
import { type Mat4, affineFrom, fromColumns3, type Vec3 } from '../../geometry/mat';
import { type DecodedImage, type RawArray, swapBytes } from '../decoded';

export interface NrrdHeader {
  fields: Record<string, string>;
  keyValues: Record<string, string>;
}

export interface NrrdReadResult extends DecodedImage {
  header: NrrdHeader;
  type: string;
  space: string;
  /** For 4D files with a leading non-spatial axis (e.g. Slicer layered segmentations): number of components. */
  components: number;
  /** All component volumes when components > 1 (component c = `layers[c]`). */
  layers?: RawArray[];
}

const TYPE_ALIASES: Record<string, string> = {
  'signed char': 'int8', int8: 'int8', int8_t: 'int8',
  uchar: 'uint8', 'unsigned char': 'uint8', uint8: 'uint8', uint8_t: 'uint8',
  short: 'int16', 'short int': 'int16', 'signed short': 'int16', 'signed short int': 'int16', int16: 'int16', int16_t: 'int16',
  ushort: 'uint16', 'unsigned short': 'uint16', 'unsigned short int': 'uint16', uint16: 'uint16', uint16_t: 'uint16',
  int: 'int32', 'signed int': 'int32', int32: 'int32', int32_t: 'int32',
  uint: 'uint32', 'unsigned int': 'uint32', uint32: 'uint32', uint32_t: 'uint32',
  float: 'float32', double: 'float64',
};

const BYTES: Record<string, number> = { int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, float64: 8 };

/** Map NRRD `space` to the sign flips that convert its coordinates into LPS. */
const SPACE_TO_LPS: Record<string, Vec3> = {
  'left-posterior-superior': [1, 1, 1],
  lps: [1, 1, 1],
  'right-anterior-superior': [-1, -1, 1],
  ras: [-1, -1, 1],
  'left-anterior-superior': [1, -1, 1],
  las: [1, -1, 1],
  'scanner-xyz': [1, 1, 1],
  '3d-right-handed': [1, 1, 1],
};

function makeArray(type: string, buffer: ArrayBuffer, count: number, offsetElements = 0): RawArray {
  const off = offsetElements * BYTES[type];
  switch (type) {
    case 'int8':
      return new Int8Array(buffer, off, count);
    case 'uint8':
      return new Uint8Array(buffer, off, count);
    case 'int16':
      return new Int16Array(buffer, off, count);
    case 'uint16':
      return new Uint16Array(buffer, off, count);
    case 'int32':
      return new Int32Array(buffer, off, count);
    case 'uint32':
      return new Uint32Array(buffer, off, count);
    case 'float32':
      return new Float32Array(buffer, off, count);
    case 'float64':
      return new Float64Array(buffer, off, count);
    default:
      throw new Error(`Unsupported NRRD type "${type}"`);
  }
}

function parseVector(s: string): number[] | null {
  const t = s.trim();
  if (t === 'none') return null;
  const m = t.match(/^\((.*)\)$/);
  if (!m) throw new Error(`Bad NRRD vector "${s}"`);
  return m[1].split(',').map((x) => Number(x.trim()));
}

function parseVectorList(s: string): (number[] | null)[] {
  const out: (number[] | null)[] = [];
  const re = /\([^)]*\)|none/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(parseVector(m[0]));
  return out;
}

export function parseNrrdHeader(bytes: Uint8Array): { header: NrrdHeader; dataOffset: number } {
  // header ends at the first empty line
  let end = -1;
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 0x0a && bytes[i + 1] === 0x0a) {
      end = i + 2;
      break;
    }
    if (bytes[i] === 0x0a && bytes[i + 1] === 0x0d && bytes[i + 2] === 0x0a) {
      end = i + 3;
      break;
    }
  }
  if (end < 0) throw new Error('NRRD header terminator (blank line) not found.');
  const text = new TextDecoder('latin1').decode(bytes.subarray(0, end));
  const lines = text.split(/\r?\n/);
  if (!/^NRRD000\d/.test(lines[0])) throw new Error('Not a NRRD file (missing NRRD000X magic).');
  const fields: Record<string, string> = {};
  const keyValues: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    if (!line || line.startsWith('#')) continue;
    const kv = line.indexOf(':=');
    if (kv >= 0) {
      keyValues[line.slice(0, kv)] = line.slice(kv + 2);
      continue;
    }
    const c = line.indexOf(':');
    if (c < 0) continue;
    fields[line.slice(0, c).trim().toLowerCase()] = line.slice(c + 1).trim();
  }
  return { header: { fields, keyValues }, dataOffset: end };
}

export function readNrrd(input: ArrayBuffer): NrrdReadResult {
  const bytes = new Uint8Array(input);
  const { header, dataOffset } = parseNrrdHeader(bytes);
  const f = header.fields;
  const warnings: string[] = [];
  if (f['data file'] || f['datafile']) {
    throw new Error('Detached NRRD headers (.nhdr with "data file") are not supported; save as a single .nrrd file.');
  }
  const type = TYPE_ALIASES[(f.type ?? '').toLowerCase()];
  if (!type) throw new Error(`Unsupported NRRD type "${f.type}"`);
  const dimension = Number(f.dimension);
  const sizes = (f.sizes ?? '').split(/\s+/).filter(Boolean).map(Number);
  if (sizes.length !== dimension) throw new Error('NRRD "sizes" does not match "dimension".');
  const encoding = (f.encoding ?? 'raw').toLowerCase();
  const endian = (f.endian ?? 'little').toLowerCase();
  const space = (f.space ?? '').toLowerCase();
  const kinds = (f.kinds ?? '').split(/\s+/).filter(Boolean).map((k) => k.toLowerCase());

  // Identify spatial axes (those with a space direction, or the last three)
  let spaceDirections: (number[] | null)[] = f['space directions'] ? parseVectorList(f['space directions']) : [];
  let compAxis = -1;
  if (dimension === 4) {
    const idx = spaceDirections.findIndex((d) => d === null);
    compAxis = idx >= 0 ? idx : kinds.findIndex((k) => k !== 'domain' && k !== 'space');
    if (compAxis < 0) throw new Error('4D NRRD without a non-spatial axis is not supported.');
    if (compAxis !== 0) throw new Error('4D NRRD is supported only with the non-spatial axis first (e.g. Slicer segmentations).');
  } else if (dimension !== 3 && dimension !== 2) {
    throw new Error(`NRRD with dimension ${dimension} is not supported.`);
  }
  const spatialAxes = dimension === 4 ? [1, 2, 3] : dimension === 3 ? [0, 1, 2] : [0, 1];
  const dims: [number, number, number] = [sizes[spatialAxes[0]], sizes[spatialAxes[1]], spatialAxes[2] !== undefined ? sizes[spatialAxes[2]] : 1];
  const components = dimension === 4 ? sizes[0] : 1;

  // Geometry
  let affine: Mat4;
  const flips: Vec3 = SPACE_TO_LPS[space] ?? [1, 1, 1];
  if (space && !SPACE_TO_LPS[space]) warnings.push(`Unknown NRRD space "${f.space}"; treated as LPS.`);
  if (spaceDirections.length) {
    if (dimension === 4 && spaceDirections.length === 4) spaceDirections = spaceDirections.slice(1);
    const dirs = spaceDirections.filter((d): d is number[] => d !== null);
    while (dirs.length < 3) dirs.push(dirs.length === 0 ? [1, 0, 0] : dirs.length === 1 ? [0, 1, 0] : [0, 0, 1]);
    const cols = dirs.map((d) => [d[0] * flips[0], d[1] * flips[1], (d[2] ?? 0) * flips[2]] as Vec3);
    const origin = f['space origin'] ? parseVector(f['space origin']) ?? [0, 0, 0] : [0, 0, 0];
    affine = affineFrom(fromColumns3(cols[0], cols[1], cols[2]), [origin[0] * flips[0], origin[1] * flips[1], (origin[2] ?? 0) * flips[2]]);
  } else {
    const spacings = (f.spacings ?? '').split(/\s+/).filter(Boolean).map(Number);
    const sp = spatialAxes.map((a) => (Number.isFinite(spacings[a]) && spacings[a] > 0 ? spacings[a] : 1));
    while (sp.length < 3) sp.push(1);
    affine = [sp[0], 0, 0, 0, 0, sp[1], 0, 0, 0, 0, sp[2], 0, 0, 0, 0, 1];
    warnings.push('NRRD has no "space directions"; identity orientation assumed.');
  }
  const geo = geometryFromAffine(affine, dims);
  if (geo.orthonormalized) warnings.push(`Space directions are not orthogonal (shear ${geo.shear.toExponential(2)}); orthonormalised.`);

  // Data
  const count = dims[0] * dims[1] * dims[2] * components;
  const bpe = BYTES[type];
  let payload: Uint8Array;
  const lineSkip = Number(f['line skip'] ?? f.lineskip ?? 0);
  const byteSkip = Number(f['byte skip'] ?? f.byteskip ?? 0);
  let raw = bytes.subarray(dataOffset);
  if (lineSkip > 0) {
    let skipped = 0;
    let p = 0;
    while (skipped < lineSkip && p < raw.length) {
      if (raw[p] === 0x0a) skipped++;
      p++;
    }
    raw = raw.subarray(p);
  }
  if (encoding === 'raw') {
    payload = byteSkip === -1 ? raw.subarray(raw.length - count * bpe) : raw.subarray(byteSkip);
  } else if (encoding === 'gzip' || encoding === 'gz') {
    payload = gunzipSync(raw);
    if (byteSkip > 0) payload = payload.subarray(byteSkip);
    else if (byteSkip === -1) payload = payload.subarray(payload.length - count * bpe);
  } else if (encoding === 'ascii' || encoding === 'text' || encoding === 'txt') {
    const values = new TextDecoder().decode(raw).trim().split(/\s+/).map(Number);
    if (values.length < count) throw new Error('NRRD ascii data is truncated.');
    const arr = makeArray(type, new ArrayBuffer(count * bpe), count);
    for (let i = 0; i < count; i++) arr[i] = values[i];
    payload = new Uint8Array(arr.buffer);
  } else {
    throw new Error(`Unsupported NRRD encoding "${encoding}" (supported: raw, gzip, ascii).`);
  }
  if (payload.length < count * bpe) throw new Error(`NRRD data is truncated: ${payload.length} of ${count * bpe} bytes.`);
  const own = payload.slice(0, count * bpe);
  if (endian === 'big' && encoding !== 'ascii' && encoding !== 'text' && encoding !== 'txt') swapBytes(own, bpe);

  let data: RawArray;
  let layers: RawArray[] | undefined;
  if (components === 1) {
    data = makeArray(type, own.buffer, count);
  } else {
    // de-interleave component axis (fastest) into separate volumes
    const all = makeArray(type, own.buffer, count);
    const nvox = dims[0] * dims[1] * dims[2];
    layers = [];
    for (let c = 0; c < components; c++) {
      const layer = makeArray(type, new ArrayBuffer(nvox * bpe), nvox);
      for (let i = 0; i < nvox; i++) layer[i] = all[i * components + c];
      layers.push(layer);
    }
    data = layers[0];
  }

  return {
    geometry: geo.geometry,
    data,
    slope: 1,
    inter: 0,
    warnings,
    header,
    type,
    space: space || 'left-posterior-superior',
    components,
    layers,
  };
}
