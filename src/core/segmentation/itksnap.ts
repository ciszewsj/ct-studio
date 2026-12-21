/**
 * ITK-SNAP interoperability:
 *  - Label Description File (.txt; Segmentation → Import/Export Label Descriptions),
 *  - workspace (.itksnap XML registry; File → Open Workspace) with main image, segmentation and
 *    label table, in the layout written by ITK-SNAP 4.4 (`itksnap-wt`).
 *
 * Only type imports, so the module also runs directly under Node (scripts/itksnap/).
 */

export interface ItkSnapLabel {
  id: number;
  name: string;
  /** #rrggbb */
  color: string;
  /** 0..1 */
  opacity: number;
  visible: boolean;
  meshVisible: boolean;
}

const HEADER = `################################################
# ITK-SnAP Label Description File
# File format:
# IDX   -R-  -G-  -B-  -A--  VIS MSH  LABEL
# Fields:
#    IDX:   Zero-based index
#    -R-:   Red color component (0..255)
#    -G-:   Green color component (0..255)
#    -B-:   Blue color component (0..255)
#    -A-:   Label transparency (0.00 .. 1.00)
#    VIS:   Label visibility (0 or 1)
#    IDX:   Label mesh visibility (0 or 1)
#  LABEL:   Label description
################################################`;

const LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([0-9.eE+-]+)\s+([01])\s+([01])\s+"(.*)"\s*$/;

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
const rgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [255, 0, 0];
};

/** True when the text contains at least one label line in ITK-SNAP's format. */
export function isItkSnapLabelFile(text: string): boolean {
  return text.split(/\r?\n/).some((l) => !l.trimStart().startsWith('#') && LINE.test(l));
}

/** Parse a label description file. Label 0 ("Clear Label") is skipped. Throws when nothing is found. */
export function parseItkSnapLabels(text: string): ItkSnapLabel[] {
  const out = new Map<number, ItkSnapLabel>();
  for (const line of text.split(/\r?\n/)) {
    if (line.trimStart().startsWith('#') || !line.trim()) continue;
    const m = LINE.exec(line);
    if (!m) continue;
    const id = Number(m[1]);
    if (id < 1 || id > 255) continue;
    const opacity = Math.max(0, Math.min(1, Number(m[5])));
    out.set(id, {
      id,
      name: m[8].trim() || `Label ${id}`,
      color: `#${hex2(Number(m[2]))}${hex2(Number(m[3]))}${hex2(Number(m[4]))}`,
      opacity: Number.isFinite(opacity) ? opacity : 1,
      visible: m[6] === '1',
      meshVisible: m[7] === '1',
    });
  }
  if (!out.size) throw new Error('No ITK-SNAP label lines found (expected lines like: 1 255 0 0 1 1 1 "Label 1").');
  return [...out.values()].sort((a, b) => a.id - b.id);
}

function fmtAlpha(a: number): string {
  const r = Math.round(a * 100) / 100;
  return String(r);
}

/** Write a label description file (with the "Clear Label" line, as ITK-SNAP does). */
export function serializeItkSnapLabels(labels: ItkSnapLabel[]): string {
  const row = (id: number, [r, g, b]: [number, number, number], a: string, vis: number, msh: number, name: string) =>
    `${String(id).padStart(5)} ${String(r).padStart(5)} ${String(g).padStart(4)} ${String(b).padStart(4)} ${a.padStart(8)} ${String(vis).padStart(2)} ${String(msh).padStart(2)}    "${name.replace(/"/g, "'")}"`;
  const lines = [HEADER, row(0, [0, 0, 0], '0', 0, 0, 'Clear Label')];
  for (const l of [...labels].sort((x, y) => x.id - y.id)) lines.push(row(l.id, rgb(l.color), fmtAlpha(l.opacity), l.visible ? 1 : 0, l.meshVisible ? 1 : 0, l.name));
  return lines.join('\n') + '\n';
}

const xmlAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface WorkspaceSpec {
  /**
   * Directory the workspace is (notionally) saved in. ITK-SNAP compares it with the workspace's
   * real location; when they differ, layer paths are resolved relative to the workspace file, so
   * the case folder can be moved or sent elsewhere.
   */
  saveLocation: string;
  /** Absolute path (same convention as saveLocation) of the main image. */
  image: string;
  imageDims: [number, number, number];
  /** Absolute path of the segmentation image, if any. */
  segmentation?: string;
  labels: ItkSnapLabel[];
}

/** ITK-SNAP 4.x workspace XML (layout of files written by itksnap-wt 4.4). */
export function itkSnapWorkspace(w: WorkspaceSpec): string {
  const e = (ind: string, key: string, value: string) => `${ind}<entry key="${xmlAttr(key)}" value="${xmlAttr(value)}" />`;
  const labelElems = w.labels
    .filter((l) => l.id >= 1 && l.id <= 255)
    .sort((a, b) => a.id - b.id)
    .map((l, i) => {
      const [r, g, b] = rgb(l.color);
      const ind = '              ';
      return [
        `            <folder key="Element[${i}]" >`,
        e(ind, 'Alpha', String(Math.max(0, Math.min(255, Math.floor(l.opacity * 255))))),
        e(ind, 'Color', `${r} ${g} ${b}`),
        // ITK-SNAP 4.4 turns the label file's "VIS MSH" columns into Flags "MSH VIS" (checked with
        // itksnap-wt -labels-set); written the same way so both routes give identical workspaces
        e(ind, 'Flags', `${l.meshVisible ? 1 : 0} ${l.visible ? 1 : 0}`),
        e(ind, 'Index', String(l.id)),
        e(ind, 'Label', l.name),
        '            </folder>',
      ].join('\n');
    });
  const lines = [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    '<!--ITK-SNAP (itksnap.org) Project File',
    '',
    'This file can be moved/copied along with the images that it references',
    'as long as the relative location of the images to the project file is ',
    'the same. Do not modify the SaveLocation entry, or this will not work.',
    '',
    'Written by CT Studio.',
    '-->',
    '<!DOCTYPE registry [',
    '<!ELEMENT registry (entry*,folder*)>',
    '<!ELEMENT folder (entry*,folder*)>',
    '<!ELEMENT entry EMPTY>',
    '<!ATTLIST folder key CDATA #REQUIRED>',
    '<!ATTLIST entry key CDATA #REQUIRED>',
    '<!ATTLIST entry value CDATA #REQUIRED>',
    ']>',
    '<registry>',
    e('  ', 'SaveLocation', w.saveLocation),
    e('  ', 'Version', '20250909'),
    '  <folder key="Layers" >',
    '    <folder key="Layer[000]" >',
    e('      ', 'AbsolutePath', w.image),
    e('      ', 'Role', 'MainRole'),
    '      <folder key="ProjectMetaData" >',
    '        <folder key="Files" >',
    '          <folder key="Grey" >',
    e('            ', 'Dimensions', w.imageDims.join(' ')),
    '          </folder>',
    '        </folder>',
    '        <folder key="IRIS" >',
    '          <folder key="LabelTable" >',
    e('            ', 'NumberOfElements', String(labelElems.length)),
    ...labelElems,
    '          </folder>',
    '        </folder>',
    '      </folder>',
    '    </folder>',
  ];
  if (w.segmentation) {
    lines.push('    <folder key="Layer[001]" >', e('      ', 'AbsolutePath', w.segmentation), e('      ', 'Role', 'SegmentationRole'), '    </folder>');
  }
  lines.push('  </folder>', '</registry>');
  return lines.join('\n') + '\n';
}

/** Parse the label table out of an ITK-SNAP workspace (for importing names/colours). */
export function labelsFromWorkspace(xml: string): ItkSnapLabel[] {
  const out: ItkSnapLabel[] = [];
  const re = /<folder key="Element\[\d+\]"\s*>([\s\S]*?)<\/folder>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const get = (k: string) => new RegExp(`<entry key="${k}" value="([^"]*)"`).exec(m![1])?.[1];
    const id = Number(get('Index'));
    if (!(id >= 1 && id <= 255)) continue;
    const [r, g, b] = (get('Color') ?? '255 0 0').split(/\s+/).map(Number);
    const [msh, vis] = (get('Flags') ?? '1 1').split(/\s+/).map(Number);
    const name = (get('Label') ?? `Label ${id}`).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    out.push({ id, name, color: `#${hex2(r)}${hex2(g)}${hex2(b)}`, opacity: Number(get('Alpha') ?? 255) / 255, visible: vis !== 0, meshVisible: msh !== 0 });
  }
  return out.sort((a, b) => a.id - b.id);
}
