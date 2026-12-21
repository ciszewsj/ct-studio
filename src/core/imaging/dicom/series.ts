import type { ImageGeometry } from '../../geometry/geometry';
import { type Vec3, cross, dot, fromColumns3, norm, normalize, vsub } from '../../geometry/mat';
import { SUPPORTED_TRANSFER_SYNTAXES, type DicomInstanceMeta, transferSyntaxName } from './parse';

export interface DicomSeriesEntry {
  /** Unique key: SeriesInstanceUID plus a stack suffix when a series holds several stacks. */
  key: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  seriesNumber: number;
  seriesDescription: string;
  modality: string;
  rows: number;
  columns: number;
  /** Instances in this stack (unsorted). */
  instances: DicomInstanceMeta[];
  loadable: boolean;
  /** Why the series cannot be loaded, if not loadable. */
  reason?: string;
}

export interface DicomStudyEntry {
  studyInstanceUID: string;
  patientName: string;
  patientId: string;
  studyDate: string;
  studyDescription: string;
  series: DicomSeriesEntry[];
}

const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

function stackKey(m: DicomInstanceMeta): string {
  const iop = m.imageOrientationPatient ? m.imageOrientationPatient.map((v) => round(v, 3)).join(',') : 'noiop';
  return `${m.rows}x${m.columns}|${iop}`;
}

/** Group instances by study → series → geometric stack. */
export function groupDicomInstances(instances: DicomInstanceMeta[]): DicomStudyEntry[] {
  const studies = new Map<string, DicomStudyEntry>();
  const seriesMap = new Map<string, Map<string, DicomInstanceMeta[]>>();
  for (const m of instances) {
    let st = studies.get(m.studyInstanceUID);
    if (!st) {
      st = {
        studyInstanceUID: m.studyInstanceUID,
        patientName: m.patientName,
        patientId: m.patientId,
        studyDate: m.studyDate,
        studyDescription: m.studyDescription,
        series: [],
      };
      studies.set(m.studyInstanceUID, st);
    }
    const sk = `${m.studyInstanceUID}|${m.seriesInstanceUID}`;
    let stacks = seriesMap.get(sk);
    if (!stacks) {
      stacks = new Map();
      seriesMap.set(sk, stacks);
    }
    const k = stackKey(m);
    const list = stacks.get(k);
    if (list) list.push(m);
    else stacks.set(k, [m]);
  }
  for (const [sk, stacks] of seriesMap) {
    const [studyUID, seriesUID] = sk.split('|');
    const st = studies.get(studyUID)!;
    // largest stack first (localizers usually are small stacks inside the same series)
    const ordered = [...stacks.values()].sort((a, b) => b.length - a.length);
    ordered.forEach((list, idx) => {
      const first = list[0];
      const entry: DicomSeriesEntry = {
        key: ordered.length > 1 ? `${seriesUID}#${idx + 1}` : seriesUID,
        studyInstanceUID: studyUID,
        seriesInstanceUID: seriesUID,
        seriesNumber: first.seriesNumber,
        seriesDescription: first.seriesDescription + (ordered.length > 1 ? ` (stack ${idx + 1})` : ''),
        modality: first.modality,
        rows: first.rows,
        columns: first.columns,
        instances: list,
        loadable: true,
      };
      const why = whyNotLoadable(list);
      if (why) {
        entry.loadable = false;
        entry.reason = why;
      }
      st.series.push(entry);
    });
  }
  for (const st of studies.values()) st.series.sort((a, b) => a.seriesNumber - b.seriesNumber || a.key.localeCompare(b.key));
  return [...studies.values()].sort((a, b) => a.studyDate.localeCompare(b.studyDate));
}

function whyNotLoadable(list: DicomInstanceMeta[]): string | undefined {
  const m = list[0];
  if (!m.rows || !m.columns) return 'Not an image series (no Rows/Columns).';
  if (!m.hasPixelData) return 'No pixel data.';
  if (m.samplesPerPixel !== 1) return 'Colour images are not supported.';
  if (m.numberOfFrames > 1) return 'Multi-frame (enhanced) DICOM is not supported yet.';
  if (!SUPPORTED_TRANSFER_SYNTAXES.has(m.transferSyntaxUID)) return `Compressed transfer syntax not supported yet: ${transferSyntaxName(m.transferSyntaxUID)}.`;
  if (list.some((x) => !x.imagePositionPatient || !x.imageOrientationPatient)) return 'Missing ImagePositionPatient/ImageOrientationPatient.';
  return undefined;
}

export interface SeriesGeometryResult {
  geometry: ImageGeometry;
  /** Instances in slice order (k = 0 … N−1). */
  ordered: DicomInstanceMeta[];
  warnings: string[];
}

/**
 * Sort a stack along the slice normal and derive its geometry.
 * Spacing along k = mean distance between consecutive slices; irregular spacing,
 * duplicate positions and gantry tilt are reported as warnings.
 */
export function computeSeriesGeometry(instances: DicomInstanceMeta[]): SeriesGeometryResult {
  const warnings: string[] = [];
  if (instances.length === 0) throw new Error('Empty series.');
  const first = instances[0];
  const iop = first.imageOrientationPatient;
  if (!iop) throw new Error('ImageOrientationPatient missing.');
  const row = normalize([iop[0], iop[1], iop[2]]);
  const colRaw: Vec3 = [iop[3], iop[4], iop[5]];
  // make column exactly orthogonal to row (IOP values are rounded in files)
  const colOrtho = normalize(vsub(colRaw, [row[0] * dot(row, colRaw), row[1] * dot(row, colRaw), row[2] * dot(row, colRaw)]));
  const normal = normalize(cross(row, colOrtho));
  const ps = first.pixelSpacing;
  if (!ps) warnings.push('PixelSpacing missing; 1 mm assumed.');
  const spacingI = ps ? ps[1] : 1; // column spacing (between columns) → along i
  const spacingJ = ps ? ps[0] : 1; // row spacing → along j

  const withPos = instances.map((m) => ({ m, s: dot(m.imagePositionPatient as Vec3, normal) }));
  withPos.sort((a, b) => a.s - b.s || a.m.instanceNumber - b.m.instanceNumber);

  // duplicates at the same position
  const ordered: typeof withPos = [];
  let duplicates = 0;
  for (const p of withPos) {
    const last = ordered[ordered.length - 1];
    if (last && Math.abs(p.s - last.s) < 1e-3) {
      duplicates++;
      continue;
    }
    ordered.push(p);
  }
  if (duplicates) warnings.push(`${duplicates} instance(s) share a slice position with another instance and were skipped (multiple acquisitions/phases in one series?).`);

  let spacingK = first.sliceThickness > 0 ? first.sliceThickness : 1;
  if (ordered.length > 1) {
    const diffs: number[] = [];
    for (let i = 1; i < ordered.length; i++) diffs.push(ordered[i].s - ordered[i - 1].s);
    spacingK = (ordered[ordered.length - 1].s - ordered[0].s) / (ordered.length - 1);
    const maxDev = Math.max(...diffs.map((d) => Math.abs(d - spacingK)));
    if (maxDev > Math.max(0.01, 0.01 * spacingK)) {
      warnings.push(
        `Non-uniform slice spacing: ${Math.min(...diffs).toFixed(3)}–${Math.max(...diffs).toFixed(3)} mm (mean ${spacingK.toFixed(3)} mm used). Missing slices? Geometry along the slice axis is approximate.`,
      );
    }
    // gantry tilt: in-plane displacement of positions
    const p0 = ordered[0].m.imagePositionPatient as Vec3;
    const pN = ordered[ordered.length - 1].m.imagePositionPatient as Vec3;
    const d = vsub(pN, p0);
    const along = dot(d, normal);
    const lateral = norm(vsub(d, [normal[0] * along, normal[1] * along, normal[2] * along]));
    if (lateral > 0.01 * Math.max(1, Math.abs(along)) && lateral > 0.05) {
      const angle = (Math.atan2(lateral, Math.abs(along)) * 180) / Math.PI;
      warnings.push(
        `Slice positions are sheared (gantry tilt ≈ ${angle.toFixed(2)}°). The volume is shown without tilt correction; world coordinates may be off by up to ${lateral.toFixed(1)} mm at the last slice.`,
      );
    }
  } else {
    warnings.push(`Single-slice series; slice spacing set to ${spacingK} mm (SliceThickness).`);
  }

  for (const p of ordered) {
    const m = p.m;
    if (m.rows !== first.rows || m.columns !== first.columns) throw new Error('Slices have different Rows/Columns.');
    if (m.pixelSpacing && ps && (Math.abs(m.pixelSpacing[0] - ps[0]) > 1e-4 || Math.abs(m.pixelSpacing[1] - ps[1]) > 1e-4)) {
      warnings.push('PixelSpacing varies between slices; the first value is used.');
      break;
    }
  }

  const geometry: ImageGeometry = {
    dims: [first.columns, first.rows, ordered.length],
    spacing: [spacingI, spacingJ, spacingK],
    origin: [...(ordered[0].m.imagePositionPatient as Vec3)] as Vec3,
    direction: fromColumns3(row, colOrtho, normal),
  };
  return { geometry, ordered: ordered.map((p) => p.m), warnings };
}
