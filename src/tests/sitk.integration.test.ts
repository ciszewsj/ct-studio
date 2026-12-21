/**
 * Independent validation against SimpleITK (ITK/GDCM) and NiBabel.
 *
 * 1. SimpleITK writes fixtures (NIfTI, NRRD, DICOM series; oblique, RAS-ordered, left-handed,
 *    float) and reports how *it* reads them back. CT Studio's readers must agree on geometry
 *    (LPS) and on every voxel value.
 * 2. CT Studio exports segmentations / volumes for those references; SimpleITK and NiBabel check
 *    that the exports share the reference geometry exactly and contain the expected labels.
 *
 * Skipped automatically when Python with SimpleITK, NiBabel and NumPy is not available.
 * Run alone: npm run test:sitk
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareGeometry, type ImageGeometry } from '../core/geometry/geometry';
import { buildDicomVolume } from '../core/imaging/dicom/build';
import { type DicomInstanceMeta, parseDicomDataSet, parseDicomHeader } from '../core/imaging/dicom/parse';
import { computeSeriesGeometry, groupDicomInstances } from '../core/imaging/dicom/series';
import { exportVolumeNifti } from '../core/imaging/exportVolume';
import { decodeImageVolume } from '../core/imaging/loadImage';
import type { IntensityArray, VolumeSource } from '../core/imaging/volume';
import { exportSegmentation, type SegExportFormat, type SegExportMode } from '../core/segmentation/exportSeg';
import { decodeSegmentationFile } from '../core/segmentation/loadSeg';
import { makeSegment } from '../core/segmentation/model';

const SCRIPTS = join(__dirname, '..', '..', 'scripts', 'sitk');

function findPython(): string | null {
  for (const cmd of [process.env.CT_STUDIO_PYTHON, 'python', 'python3', 'py'].filter(Boolean) as string[]) {
    const r = spawnSync(cmd, ['-c', 'import SimpleITK, nibabel, numpy'], { encoding: 'utf-8' });
    if (r.status === 0) return cmd;
  }
  return null;
}

const PYTHON = findPython();

interface Fixture {
  name: string;
  kind: 'nifti' | 'nrrd' | 'dicom';
  path: string;
  raw: string;
  size: number[];
  spacing: number[];
  origin: number[];
  direction: number[];
  pixelType: string;
}

interface Loaded {
  geometry: ImageGeometry;
  data: IntensityArray;
  source: VolumeSource;
  name: string;
}

function py(args: string[]): string {
  const r = spawnSync(PYTHON!, args, { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`python ${args.join(' ')} failed:\n${r.stderr}`);
  return r.stdout;
}

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

async function loadFixture(f: Fixture): Promise<Loaded> {
  if (f.kind !== 'dicom') {
    const v = decodeImageVolume(f.path, toArrayBuffer(readFileSync(f.path)), f.kind);
    return { geometry: v.geometry, data: v.data, source: v.source, name: v.name };
  }
  const files = readdirSync(f.path).map((n) => ({ name: n, bytes: new Uint8Array(readFileSync(join(f.path, n))) }));
  const metas = files.map((x, i) => parseDicomHeader(x.bytes, i, x.name)).filter((m): m is DicomInstanceMeta => !!m);
  const studies = groupDicomInstances(metas);
  expect(studies).toHaveLength(1);
  const series = studies[0].series[0];
  expect(series.loadable, series.reason).toBe(true);
  const geo = computeSeriesGeometry(series.instances);
  expect(geo.warnings).toEqual([]);
  const vol = await buildDicomVolume(geo.ordered, geo.geometry, async (m) => parseDicomDataSet(files[m.fileIndex].bytes)!);
  return {
    geometry: geo.geometry,
    data: vol.data,
    source: {
      kind: 'dicom',
      studyInstanceUID: studies[0].studyInstanceUID,
      seriesInstanceUID: series.seriesInstanceUID,
      seriesDescription: series.seriesDescription,
      modality: series.modality,
      patientName: '',
      patientId: '',
      studyDate: '',
      sliceCount: series.instances.length,
      transferSyntaxUID: series.instances[0].transferSyntaxUID,
    },
    name: f.name,
  };
}

/** Label pattern shared with validate_exports.py. */
function labelPattern(dims: [number, number, number]): Uint8Array {
  const [nx, ny, nz] = dims;
  const out = new Uint8Array(nx * ny * nz);
  let p = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out[p++] = (Math.floor(i / 3) + Math.floor(j / 4) + k) % 7;
  return out;
}

const SEGMENTS = [1, 2, 3, 4, 5, 6].map((id) => makeSegment(id, { name: `Class ${id}` }));

describe.skipIf(!PYTHON)('independent validation with SimpleITK / NiBabel', () => {
  let dir = '';
  let fixtures: Fixture[] = [];
  const loaded = new Map<string, Loaded>();

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ct-studio-sitk-'));
    py([join(SCRIPTS, 'make_fixtures.py'), dir]);
    fixtures = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf-8')).fixtures;
    for (const f of fixtures) loaded.set(f.name, await loadFixture(f));
  }, 120_000);

  afterAll(() => {
    if (dir && !process.env.CT_STUDIO_KEEP_FIXTURES) rmSync(dir, { recursive: true, force: true });
  });

  it('SimpleITK wrote the expected fixtures', () => {
    expect(fixtures.map((f) => f.name).sort()).toEqual(['float_nifti', 'oblique_dicom', 'oblique_nifti', 'oblique_nifti2', 'oblique_nrrd', 'rasgrid_nifti', 'sagittal_nifti', 'sagittal_nrrd']);
  });

  for (const name of ['oblique_nifti', 'oblique_nifti2', 'oblique_nrrd', 'oblique_dicom', 'rasgrid_nifti', 'sagittal_nifti', 'sagittal_nrrd', 'float_nifti']) {
    it(`${name}: geometry and every voxel value equal SimpleITK's reading`, () => {
      const f = fixtures.find((x) => x.name === name)!;
      const v = loaded.get(name)!;
      const ref: ImageGeometry = {
        dims: f.size as [number, number, number],
        spacing: f.spacing as [number, number, number],
        origin: f.origin as [number, number, number],
        direction: f.direction as ImageGeometry['direction'],
      };
      const cmp = compareGeometry(v.geometry, ref, { origin: 1e-4, spacing: 1e-6, direction: 1e-6 });
      expect(cmp, JSON.stringify({ cmp, got: v.geometry, ref })).toMatchObject({ equal: true });
      const raw = readFileSync(join(dir, f.raw));
      const want = new Float64Array(toArrayBuffer(raw));
      expect(v.data.length).toBe(want.length);
      let mismatches = 0;
      for (let i = 0; i < want.length; i++) if (Math.abs(v.data[i] - want[i]) > 1e-6 * Math.max(1, Math.abs(want[i]))) mismatches++;
      expect(mismatches).toBe(0);
      if (f.pixelType.includes('16-bit signed')) expect(v.data).toBeInstanceOf(Int16Array);
      if (f.pixelType.includes('float')) expect(v.data).toBeInstanceOf(Float32Array);
    });
  }

  it('exports (NIfTI / seg.nrrd, multi-label / binary, image volume) are validated by SimpleITK and NiBabel', () => {
    const exports: { path: string; reference: Fixture; expected: Record<string, unknown> }[] = [];
    const add = (refName: string, format: SegExportFormat, mode: SegExportMode, ids: number[]) => {
      const f = fixtures.find((x) => x.name === refName)!;
      const v = loaded.get(refName)!;
      const files = exportSegmentation({
        baseName: `${refName}_${mode}`,
        labels: labelPattern(v.geometry.dims),
        segments: SEGMENTS,
        segmentIds: ids,
        geometry: v.geometry,
        referenceSource: v.source,
        referenceName: v.name,
        format,
        mode,
        sidecar: true,
      });
      for (const file of files) {
        const path = join(dir, file.name);
        writeFileSync(path, file.bytes);
        if (file.name.endsWith('.json')) continue;
        const m = /_(\d\d)_[^.]+\./.exec(file.name);
        exports.push({ path, reference: f, expected: mode === 'binary' ? { type: 'binary', id: Number(m![1]) } : { type: 'labels', ids } });
      }
    };
    add('oblique_nifti', 'nii.gz', 'multilabel', [1, 2, 3, 4, 5, 6]);
    add('oblique_nifti', 'nii', 'binary', [2, 5]);
    add('oblique_dicom', 'nii.gz', 'multilabel', [1, 3, 6]);
    add('oblique_dicom', 'seg.nrrd', 'multilabel', [1, 2, 3, 4, 5, 6]);
    add('rasgrid_nifti', 'nii.gz', 'multilabel', [1, 2, 3, 4, 5, 6]);
    add('sagittal_nifti', 'nii.gz', 'binary', [4]);
    add('sagittal_nrrd', 'seg.nrrd', 'multilabel', [1, 2, 3, 4, 5, 6]);
    add('float_nifti', 'nii.gz', 'multilabel', [1, 2, 3, 4, 5, 6]);
    // image volume exports (DICOM → NIfTI is the important one: new header from LPS geometry)
    for (const refName of ['oblique_dicom', 'sagittal_nrrd', 'oblique_nifti']) {
      const v = loaded.get(refName)!;
      const path = join(dir, `${refName}_volume.nii.gz`);
      writeFileSync(path, exportVolumeNifti({ data: v.data, geometry: v.geometry, source: v.source, name: v.name }, true));
      exports.push({ path, reference: fixtures.find((x) => x.name === refName)!, expected: { type: 'volume' } });
    }
    const manifest = join(dir, 'exports.json');
    writeFileSync(manifest, JSON.stringify({ exports }, null, 2));
    const out = JSON.parse(py([join(SCRIPTS, 'validate_exports.py'), manifest])) as { report: { file: string; check: string; ok: boolean; detail: string }[] };
    const failed = out.report.filter((r) => !r.ok);
    expect(out.report.length).toBeGreaterThan(exports.length * 5);
    expect(failed, JSON.stringify(failed, null, 2)).toEqual([]);
  });

  it('round trip: an exported segmentation re-imports onto the same voxels', () => {
    for (const refName of ['oblique_dicom', 'sagittal_nifti', 'rasgrid_nifti']) {
      const v = loaded.get(refName)!;
      const labels = labelPattern(v.geometry.dims);
      for (const format of ['nii.gz', 'seg.nrrd'] as const) {
        const [file] = exportSegmentation({
          baseName: 'rt',
          labels,
          segments: SEGMENTS,
          segmentIds: SEGMENTS.map((s) => s.id),
          geometry: v.geometry,
          referenceSource: v.source,
          referenceName: v.name,
          format,
          mode: 'multilabel',
          sidecar: false,
        });
        const back = decodeSegmentationFile(file.name, file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength) as ArrayBuffer, format === 'seg.nrrd' ? 'nrrd' : 'nifti', v.geometry);
        expect(back.warnings.filter((w) => /resampl/i.test(w))).toEqual([]);
        expect(back.layers).toHaveLength(1);
        expect(Buffer.from(back.layers[0].labels).equals(Buffer.from(labels))).toBe(true);
        expect(back.layers[0].segments?.map((s) => s.name)).toEqual(SEGMENTS.map((s) => s.name));
      }
    }
  });
});
