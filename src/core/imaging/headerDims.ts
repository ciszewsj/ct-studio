/**
 * Image dimensions from the first bytes of a NIfTI-1/2 (.nii, .nii.gz) or NRRD file, without
 * decoding the voxels. Only depends on fflate, so it also runs under Node (scripts/).
 */
import { Gunzip } from 'fflate';

function gunzipPrefix(bytes: Uint8Array, want: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let n = 0;
  const g = new Gunzip((chunk) => {
    parts.push(chunk);
    n += chunk.length;
  });
  try {
    g.push(bytes, false);
  } catch {
    // truncated input: keep what was decoded
  }
  const out = new Uint8Array(Math.min(n, Math.max(want, n)));
  let p = 0;
  for (const c of parts) {
    out.set(c.subarray(0, out.length - p), p);
    p += c.length;
    if (p >= out.length) break;
  }
  return out;
}

/** Bytes worth reading from the start of a file to find its dimensions. */
export const HEADER_PREFIX_BYTES = 65536;

/** [nx, ny, nz] (missing trailing dimensions = 1), or null when the header is not recognised. */
export function dimsFromHeaderPrefix(prefix: Uint8Array): [number, number, number] | null {
  const head = prefix.length > 2 && prefix[0] === 0x1f && prefix[1] === 0x8b ? gunzipPrefix(prefix, 2048) : prefix;
  if (head.length >= 348) {
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    for (const le of [true, false]) {
      const size = dv.getInt32(0, le);
      if (size === 348) {
        const nd = dv.getInt16(40, le);
        if (nd < 1 || nd > 7) return null;
        const d = [1, 2, 3].map((i) => (i <= nd ? dv.getInt16(40 + 2 * i, le) : 1));
        return d.every((x) => x > 0) ? (d as [number, number, number]) : null;
      }
      if (size === 540 && head.length >= 540) {
        const nd = Number(dv.getBigInt64(16, le));
        if (nd < 1 || nd > 7) return null;
        const d = [1, 2, 3].map((i) => (i <= nd ? Number(dv.getBigInt64(16 + 8 * i, le)) : 1));
        return d.every((x) => x > 0) ? (d as [number, number, number]) : null;
      }
    }
  }
  const text = new TextDecoder('latin1').decode(head.subarray(0, Math.min(head.length, 8192)));
  if (text.startsWith('NRRD')) {
    const m = /^sizes:\s*([\d\s]+)$/m.exec(text);
    if (!m) return null;
    const s = m[1].trim().split(/\s+/).map(Number);
    const d = [s[0] ?? 1, s[1] ?? 1, s[2] ?? 1];
    return d.every((x) => x > 0) ? (d as [number, number, number]) : null;
  }
  return null;
}
