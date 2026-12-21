import { describe, expect, it } from 'vitest';
import { writeNifti } from './nifti/write';
import { dimsFromHeaderPrefix } from './headerDims';

describe('dimensions from the file header', () => {
  const g = { dims: [70, 50, 30] as [number, number, number], spacing: [1, 1, 1] as [number, number, number], origin: [0, 0, 0] as [number, number, number], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  it('NIfTI-1 .nii and .nii.gz (only a prefix of the compressed file is read)', () => {
    let x = 12345;
    const data = new Int16Array(70 * 50 * 30).map(() => ((x = (x * 1103515245 + 12345) & 0x7fffffff) % 3000) - 1000);
    expect(dimsFromHeaderPrefix(writeNifti({ data, geometry: g }).subarray(0, 400))).toEqual([70, 50, 30]);
    const gz = writeNifti({ data, geometry: g, gzip: true });
    expect(gz.length).toBeGreaterThan(4 * 4096);
    expect(dimsFromHeaderPrefix(gz.subarray(0, 4096))).toEqual([70, 50, 30]);
  });
  it('NRRD and unknown data', () => {
    const nrrd = new TextEncoder().encode('NRRD0004\ntype: short\ndimension: 3\nsizes: 12 13 14\nencoding: raw\n\n');
    expect(dimsFromHeaderPrefix(nrrd)).toEqual([12, 13, 14]);
    expect(dimsFromHeaderPrefix(new Uint8Array(500))).toBeNull();
  });
});
