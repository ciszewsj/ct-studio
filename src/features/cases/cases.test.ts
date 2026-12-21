import { describe, expect, it } from 'vitest';
import { parseReviewFile, reviewsToCsv, serializeReviewFile } from './review';
import { correctedPathFor, groupCaseFiles, isMaskFileName, looksLikeCaseDataset } from './scan';

describe('case dataset scan', () => {
  it('one folder per case with image + mask; corrected masks recognised; natural order', () => {
    const paths = [
      'P10_s3/image.nii.gz',
      'P10_s3/mask.nii.gz',
      'P02_s2/image.nii.gz',
      'P02_s2/mask.nii.gz',
      'P02_s2/mask_corrected.nii.gz',
      'P03_s2/image.nii.gz',
      'notes.txt',
      'ct_studio_review.json',
      'P04/.hidden.nii',
    ];
    const cases = groupCaseFiles(paths);
    expect(cases.map((c) => c.name)).toEqual(['P02_s2', 'P03_s2', 'P10_s3']);
    expect(cases[0]).toMatchObject({ id: 'P02_s2', image: 'P02_s2/image.nii.gz', mask: 'P02_s2/mask.nii.gz', corrected: 'P02_s2/mask_corrected.nii.gz' });
    expect(cases[1].mask).toBeUndefined();
    expect(correctedPathFor(cases[2])).toBe('P10_s3/mask_corrected.nii.gz');
    expect(looksLikeCaseDataset(paths)).toBe(true);
    expect(looksLikeCaseDataset(['a/image.nii.gz', 'b/image.nii.gz'])).toBe(false);
  });

  it('mask names', () => {
    for (const n of ['mask.nii.gz', 'case_seg.nii.gz', 'labels.nrrd', 'Segmentation.seg.nrrd', 'lesion-label.nii', 'mask_corrected.nii.gz']) expect(isMaskFileName(n), n).toBe(true);
    for (const n of ['image.nii.gz', 'ct.nrrd', 'segmental_artery.nii', 'masked_ct.nii.gz']) expect(isMaskFileName(n), n).toBe(false);
  });

  it('several images: prefers image.*, reports it', () => {
    const [c] = groupCaseFiles(['x/ct_b.nii', 'x/image.nii.gz', 'x/mask.nii.gz']);
    expect(c.image).toBe('x/image.nii.gz');
    expect(c.warnings[0]).toMatch(/Several images/);
  });
});

describe('review file', () => {
  const reviews = [
    { case: 'P02', status: 'corrected' as const, comment: 'left gland, cranial "tail", 2 slices', savedFile: 'P02/mask_corrected.nii.gz', volumesCm3: { '1': 4.25, '2': 3.5 }, updatedAt: '2026-12-20T10:00:00Z' },
    { case: 'P03', status: 'ok' as const, comment: '' },
  ];
  it('JSON round trip', () => {
    const back = parseReviewFile(serializeReviewFile('paczka', { '1': 'Left adrenal gland' }, reviews));
    expect([...back.values()]).toEqual([{ ...reviews[0] }, { case: 'P03', status: 'ok', comment: '', savedFile: undefined, volumesCm3: undefined, updatedAt: undefined }]);
    expect(() => parseReviewFile('{"a":1}')).toThrow();
  });
  it('CSV: BOM, quoting, label columns', () => {
    const csv = reviewsToCsv(reviews, { '1': 'Left adrenal gland', '2': 'Right adrenal gland' });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('case,status,comment,saved_file,vol_cm3_1_left_adrenal_gland,vol_cm3_2_right_adrenal_gland,updated_at');
    expect(lines[1]).toBe('P02,corrected,"left gland, cranial ""tail"", 2 slices",P02/mask_corrected.nii.gz,4.250,3.500,2026-12-20T10:00:00Z');
    expect(lines[2]).toBe('P03,ok,,,,,');
  });
});
