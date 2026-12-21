/**
 * Add ITK-SNAP files to a case dataset (one folder per case with image + mask):
 *   <dataset>/itksnap_labels.txt          label description file (names, colours)
 *   <dataset>/<case>/<case>.itksnap       workspace: image + mask (mask_corrected if present) + labels
 *
 * Same code as CT Studio's "Write ITK-SNAP files" (src/core/segmentation/itksnap.ts). Existing
 * files are never overwritten, except workspaces/label files previously written by CT Studio.
 *
 *   node scripts/itksnap/write-dataset-files.mjs <dataset-dir> [--dry-run]
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = resolve(import.meta.dirname, '../../src');
const { itkSnapWorkspace, serializeItkSnapLabels, parseItkSnapLabels, isItkSnapLabelFile } = await import(pathToFileURL(join(here, 'core/segmentation/itksnap.ts')).href);
const { dimsFromHeaderPrefix, HEADER_PREFIX_BYTES } = await import(pathToFileURL(join(here, 'core/imaging/headerDims.ts')).href);
const { groupCaseFiles } = await import(pathToFileURL(join(here, 'features/cases/scan.ts')).href);

const [dirArg, ...flags] = process.argv.slice(2);
if (!dirArg) {
  console.error('usage: node scripts/itksnap/write-dataset-files.mjs <dataset-dir> [--dry-run]');
  process.exit(2);
}
const dry = flags.includes('--dry-run');
const root = resolve(dirArg);
const datasetName = basename(root);

// default labels = CT Studio template "Adrenal glands: 1 = left, 2 = right"
const DEFAULT_LABELS = [
  { id: 1, name: 'Left adrenal gland', color: '#22c55e', opacity: 0.5, visible: true, meshVisible: true },
  { id: 2, name: 'Right adrenal gland', color: '#3b82f6', opacity: 0.5, visible: true, meshVisible: true },
];

function list(dir, depth = 3) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (depth > 0) out.push(...list(p, depth - 1));
    } else out.push(p);
  }
  return out;
}

const paths = list(root).map((p) => relative(root, p).replace(/\\/g, '/'));
const cases = groupCaseFiles(paths);

// label file: reuse one that is already there
let labels = DEFAULT_LABELS;
let labelSource = 'default (1 = left, 2 = right adrenal gland)';
const rootTxt = paths.filter((p) => !p.includes('/') && /\.(txt|label)$/i.test(p));
for (const p of rootTxt.sort((a, b) => Number(b === 'itksnap_labels.txt') - Number(a === 'itksnap_labels.txt'))) {
  const t = readFileSync(join(root, p), 'utf-8');
  if (isItkSnapLabelFile(t)) {
    labels = parseItkSnapLabels(t);
    labelSource = p;
    break;
  }
}
const labelPath = join(root, 'itksnap_labels.txt');
const written = [];
const skipped = [];
if (!existsSync(labelPath)) {
  if (!dry) writeFileSync(labelPath, serializeItkSnapLabels(labels));
  written.push('itksnap_labels.txt');
}

function headerDims(file) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(HEADER_PREFIX_BYTES);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return dimsFromHeaderPrefix(new Uint8Array(buf.buffer, buf.byteOffset, n));
  } finally {
    closeSync(fd);
  }
}

for (const c of cases) {
  const target = c.id === '.' ? join(root, `${datasetName}.itksnap`) : join(root, c.id, `${c.name}.itksnap`);
  if (existsSync(target) && !readFileSync(target, 'utf-8').includes('Written by CT Studio')) {
    skipped.push(`${c.name}: a workspace not written by CT Studio already exists`);
    continue;
  }
  const dims = headerDims(join(root, c.image));
  if (!dims) {
    skipped.push(`${c.name}: image header not recognised`);
    continue;
  }
  const base = `/ct-studio-workspace/${datasetName}/${c.id}`;
  const file = (p) => p.split('/').pop();
  const seg = c.corrected ?? c.mask;
  const xml = itkSnapWorkspace({ saveLocation: base, image: `${base}/${file(c.image)}`, imageDims: dims, segmentation: seg ? `${base}/${file(seg)}` : undefined, labels });
  if (!dry) writeFileSync(target, xml);
  written.push(relative(root, target).replace(/\\/g, '/'));
}

console.log(JSON.stringify({ dataset: root, labels: labelSource, cases: cases.length, written: written.length, skipped, dryRun: dry }, null, 2));
