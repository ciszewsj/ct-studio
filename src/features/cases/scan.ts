/**
 * Recognise a case dataset: one folder per case holding an image and (optionally) a mask, e.g.
 *
 *   dataset/P01_case/image.nii.gz
 *   dataset/P01_case/mask.nii.gz
 *
 * Paths are relative to the dataset root and use "/".
 */

export const CORRECTED_MASK_NAME = 'mask_corrected.nii.gz';
export const REVIEW_JSON = 'ct_studio_review.json';
export const REVIEW_CSV = 'ct_studio_review.csv';

export interface ScannedCase {
  /** Folder path relative to the dataset root (unique). */
  id: string;
  /** Folder name shown in the list. */
  name: string;
  /** Image file path. */
  image: string;
  /** Original mask path, if any. */
  mask?: string;
  /** Mask saved by CT Studio, if any. */
  corrected?: string;
  warnings: string[];
}

const VOLUME_EXT = /\.(nii|nii\.gz|nrrd)$/i;
const MASK_WORD = /(^|[_\-. ])(mask|masks|seg|segmentation|label|labels|labelmap)([_\-. ]|$)/i;

export function isVolumeFileName(name: string): boolean {
  return VOLUME_EXT.test(name);
}

export function isMaskFileName(name: string): boolean {
  return MASK_WORD.test(name.replace(VOLUME_EXT, ''));
}

/** Natural order: P2 < P10, case-insensitive. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function splitPath(p: string): { dir: string; file: string } {
  const i = p.lastIndexOf('/');
  return i < 0 ? { dir: '', file: p } : { dir: p.slice(0, i), file: p.slice(i + 1) };
}

/** Group file paths into cases (one per folder that contains at least one non-mask volume). */
export function groupCaseFiles(paths: string[]): ScannedCase[] {
  const byDir = new Map<string, string[]>();
  for (const p of paths) {
    const { dir, file } = splitPath(p);
    if (!isVolumeFileName(file) || file.startsWith('.')) continue;
    byDir.set(dir, [...(byDir.get(dir) ?? []), file]);
  }
  const cases: ScannedCase[] = [];
  for (const [dir, files] of byDir) {
    const corrected = files.find((f) => f.toLowerCase() === CORRECTED_MASK_NAME);
    const masks = files.filter((f) => f !== corrected && isMaskFileName(f)).sort(naturalCompare);
    const images = files.filter((f) => f !== corrected && !isMaskFileName(f)).sort(naturalCompare);
    if (!images.length) continue;
    const warnings: string[] = [];
    const image = images.find((f) => /^image\./i.test(f)) ?? images[0];
    if (images.length > 1) warnings.push(`Several images in the folder; using ${image}.`);
    const mask = masks.find((f) => /^mask\./i.test(f)) ?? masks[0];
    if (masks.length > 1) warnings.push(`Several masks in the folder; using ${mask}.`);
    const join = (f: string) => (dir ? `${dir}/${f}` : f);
    cases.push({
      id: dir || '.',
      name: dir ? splitPath(dir).file : '(root)',
      image: join(image),
      mask: mask ? join(mask) : undefined,
      corrected: corrected ? join(corrected) : undefined,
      warnings,
    });
  }
  return cases.sort((a, b) => naturalCompare(a.id, b.id));
}

/** A folder looks like a case dataset when at least two cases have a mask. */
export function looksLikeCaseDataset(paths: string[]): boolean {
  return groupCaseFiles(paths).filter((c) => c.mask || c.corrected).length >= 2;
}

/** Path of the corrected mask for a case. */
export function correctedPathFor(c: Pick<ScannedCase, 'id'>): string {
  return c.id === '.' ? CORRECTED_MASK_NAME : `${c.id}/${CORRECTED_MASK_NAME}`;
}
