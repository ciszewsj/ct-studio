export type FileKind = 'nifti' | 'nrrd' | 'dicom' | 'json' | 'unknown';

/** Classify by name first, then by magic bytes from the first ≥ 352 bytes of the file. */
export function classifyFile(name: string, head: Uint8Array): FileKind {
  const lower = name.toLowerCase();
  if (lower.endsWith('.nii') || lower.endsWith('.nii.gz')) return 'nifti';
  if (lower.endsWith('.nrrd') || lower.endsWith('.nhdr')) return 'nrrd';
  if (lower.endsWith('.json')) return 'json';
  if (head.length >= 4 && head[0] === 0x4e && head[1] === 0x52 && head[2] === 0x52 && head[3] === 0x44) return 'nrrd'; // "NRRD"
  if (head.length >= 348) {
    const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
    if (v.getInt32(0, true) === 348 || v.getInt32(0, false) === 348) {
      const m = String.fromCharCode(head[344], head[345], head[346]);
      if (m === 'n+1' || m === 'ni1') return 'nifti';
    }
    if (v.getInt32(0, true) === 540 || v.getInt32(0, false) === 540) return 'nifti';
  }
  if (head.length >= 132 && head[128] === 0x44 && head[129] === 0x49 && head[130] === 0x43 && head[131] === 0x4d) return 'dicom';
  if (lower.endsWith('.gz')) return 'nifti'; // gzip'd file of unknown kind: try NIfTI
  if (lower.endsWith('.dcm') || lower.endsWith('.ima') || !lower.includes('.')) return 'dicom';
  // raw DICOM data set without preamble starts with group 0x0008 or 0x0002
  if (head.length >= 2 && (head[0] | (head[1] << 8)) === 0x0008) return 'dicom';
  return 'unknown';
}

export function stripImageExtension(name: string): string {
  return name.replace(/\.seg\.nrrd$/i, '').replace(/\.nii\.gz$/i, '').replace(/\.(nii|nrrd|nhdr|dcm|gz)$/i, '');
}
