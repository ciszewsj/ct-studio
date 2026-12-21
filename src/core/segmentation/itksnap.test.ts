import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeNifti } from '../imaging/nifti/write';
import { type ItkSnapLabel, isItkSnapLabelFile, itkSnapWorkspace, labelsFromWorkspace, parseItkSnapLabels, serializeItkSnapLabels } from './itksnap';

const LABELS: ItkSnapLabel[] = [
  { id: 1, name: 'Left adrenal gland', color: '#22c55e', opacity: 0.5, visible: true, meshVisible: true },
  { id: 2, name: 'Right adrenal gland', color: '#3b82f6', opacity: 1, visible: true, meshVisible: false },
  { id: 7, name: 'Lesion "A" & co', color: '#ef4444', opacity: 0.25, visible: false, meshVisible: true },
];

describe('ITK-SNAP label description file', () => {
  it('round trip; clear label skipped; quotes replaced', () => {
    const txt = serializeItkSnapLabels(LABELS);
    expect(txt).toContain('# ITK-SnAP Label Description File');
    expect(txt).toMatch(/^\s+0\s+0\s+0\s+0\s+0\s+0\s+0\s+"Clear Label"$/m);
    expect(txt).toMatch(/^\s+1\s+34\s+197\s+94\s+0\.5\s+1\s+1\s+"Left adrenal gland"$/m);
    expect(isItkSnapLabelFile(txt)).toBe(true);
    const back = parseItkSnapLabels(txt);
    expect(back).toEqual(LABELS.map((l) => (l.id === 7 ? { ...l, name: "Lesion 'A' & co" } : l)));
  });

  it('reads files written by ITK-SNAP (tabs, extra spaces, CRLF)', () => {
    const txt = '################\r\n# ITK-SnAP Label Description File\r\n    0     0    0    0        0  0  0    "Clear Label"\r\n    1   255    0    0        1  1  1    "Label 1"\r\n\t2\t0\t255\t0\t0.75\t1\t0\t"nadnercze prawe"\r\n';
    expect(parseItkSnapLabels(txt)).toEqual([
      { id: 1, name: 'Label 1', color: '#ff0000', opacity: 1, visible: true, meshVisible: true },
      { id: 2, name: 'nadnercze prawe', color: '#00ff00', opacity: 0.75, visible: true, meshVisible: false },
    ]);
    expect(isItkSnapLabelFile('hello\nworld')).toBe(false);
    expect(() => parseItkSnapLabels('# only comments')).toThrow(/No ITK-SNAP label lines/);
  });
});

describe('ITK-SNAP workspace', () => {
  it('layout of ITK-SNAP 4.4 workspaces; label table round trip', () => {
    const xml = itkSnapWorkspace({ saveLocation: '/ct-studio-workspace/P02', image: '/ct-studio-workspace/P02/image.nii.gz', imageDims: [512, 512, 156], segmentation: '/ct-studio-workspace/P02/mask.nii.gz', labels: LABELS });
    expect(xml).toContain('<entry key="SaveLocation" value="/ct-studio-workspace/P02" />');
    expect(xml).toContain('<entry key="Role" value="MainRole" />');
    expect(xml).toContain('<entry key="Role" value="SegmentationRole" />');
    expect(xml).toContain('<entry key="Dimensions" value="512 512 156" />');
    expect(xml).toContain('<entry key="NumberOfElements" value="3" />');
    expect(xml).toContain('<entry key="Label" value="Lesion &quot;A&quot; &amp; co" />');
    expect(labelsFromWorkspace(xml)).toEqual(LABELS.map((l) => ({ ...l, opacity: Math.floor(l.opacity * 255) / 255 })));
    const noSeg = itkSnapWorkspace({ saveLocation: '/x', image: '/x/image.nii.gz', imageDims: [1, 2, 3], labels: [] });
    expect(noSeg).not.toContain('SegmentationRole');
  });
});

// Independent check with ITK-SNAP's own workspace tool, when installed
const WT = [process.env.ITKSNAP_WT, 'C:/Program Files/ITK-SNAP 4.4/bin/itksnap-wt.exe', '/usr/local/bin/itksnap-wt', '/usr/bin/itksnap-wt'].find((p) => p && existsSync(p));

describe.skipIf(!WT)('ITK-SNAP (itksnap-wt) reads the files', () => {
  it('workspace with a placeholder save location resolves next to the workspace; label table equals ITK-SNAP reading our .txt', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ct-studio-itksnap-'));
    try {
      const caseDir = join(dir, 'P01').replace(/\\/g, '/');
      mkdirSync(caseDir);
      const g = { dims: [6, 5, 4] as [number, number, number], spacing: [1, 1, 2] as [number, number, number], origin: [0, 0, 0] as [number, number, number], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
      writeFileSync(join(caseDir, 'image.nii.gz'), writeNifti({ data: new Int16Array(120).fill(40), geometry: g, gzip: true }));
      const m = new Uint8Array(120);
      m[7] = 1;
      m[50] = 2;
      writeFileSync(join(caseDir, 'mask.nii.gz'), writeNifti({ data: m, geometry: g, gzip: true }));
      writeFileSync(join(dir, 'labels.txt'), serializeItkSnapLabels(LABELS));
      const ph = '/ct-studio-workspace/P01';
      writeFileSync(join(caseDir, 'P01.itksnap'), itkSnapWorkspace({ saveLocation: ph, image: `${ph}/image.nii.gz`, imageDims: g.dims, segmentation: `${ph}/mask.nii.gz`, labels: LABELS }));

      const list = spawnSync(WT!, ['-i', join(caseDir, 'P01.itksnap'), '-layers-list'], { encoding: 'utf-8' });
      const out = list.stdout + list.stderr;
      expect(out).toContain(`${caseDir}/image.nii.gz`);
      expect(out).toContain(`${caseDir}/mask.nii.gz`);

      // ITK-SNAP converts our label file into a workspace; its label table must equal ours
      const ref = join(caseDir, 'ref.itksnap');
      const conv = spawnSync(WT!, ['-layers-set-main', join(caseDir, 'image.nii.gz'), '-labels-set', join(dir, 'labels.txt'), '-o', ref], { encoding: 'utf-8' });
      expect(conv.status, conv.stderr).toBe(0);
      const fromItk = labelsFromWorkspace(readFileSync(ref, 'utf-8').replace(/&apos;/g, "'"));
      const ours = labelsFromWorkspace(readFileSync(join(caseDir, 'P01.itksnap'), 'utf-8'));
      expect(ours).toEqual(fromItk.map((l) => (l.id === 7 ? { ...l, name: 'Lesion "A" & co' } : l)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
