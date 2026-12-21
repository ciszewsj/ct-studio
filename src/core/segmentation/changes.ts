/**
 * Copy-on-write change tracking for label maps.
 *
 * Before slab k (index axis 2) is written for the first time during an operation, a copy of it is
 * kept. `commit()` diffs the touched slabs against the current data and returns a sparse diff.
 */

export interface LabelDiff {
  indices: Uint32Array;
  before: Uint8Array;
  after: Uint8Array;
}

export function diffBytes(d: LabelDiff): number {
  return d.indices.byteLength + d.before.byteLength + d.after.byteLength;
}

export class SlabChangeTracker {
  private readonly saved = new Map<number, Uint8Array>();
  private readonly slab: number;

  constructor(
    readonly labels: Uint8Array,
    readonly dims: [number, number, number],
  ) {
    this.slab = dims[0] * dims[1];
  }

  /** Must be called before writing any voxel of slab k. */
  touch(k: number): void {
    if (!this.saved.has(k)) this.saved.set(k, this.labels.slice(k * this.slab, (k + 1) * this.slab));
  }

  touchRange(k0: number, k1: number): void {
    const a = Math.max(0, k0);
    const b = Math.min(this.dims[2] - 1, k1);
    for (let k = a; k <= b; k++) this.touch(k);
  }

  touchAll(): void {
    this.touchRange(0, this.dims[2] - 1);
  }

  get touchedSlabs(): number {
    return this.saved.size;
  }

  /** Restore every touched slab (cancel the operation). */
  rollback(): void {
    for (const [k, copy] of this.saved) this.labels.set(copy, k * this.slab);
    this.saved.clear();
  }

  commit(): LabelDiff | null {
    let count = 0;
    const keys = [...this.saved.keys()].sort((a, b) => a - b);
    for (const k of keys) {
      const copy = this.saved.get(k)!;
      const base = k * this.slab;
      for (let i = 0; i < copy.length; i++) if (copy[i] !== this.labels[base + i]) count++;
    }
    if (count === 0) {
      this.saved.clear();
      return null;
    }
    const indices = new Uint32Array(count);
    const before = new Uint8Array(count);
    const after = new Uint8Array(count);
    let n = 0;
    for (const k of keys) {
      const copy = this.saved.get(k)!;
      const base = k * this.slab;
      for (let i = 0; i < copy.length; i++) {
        const now = this.labels[base + i];
        if (copy[i] !== now) {
          indices[n] = base + i;
          before[n] = copy[i];
          after[n] = now;
          n++;
        }
      }
    }
    this.saved.clear();
    return { indices, before, after };
  }
}

export function applyDiff(labels: Uint8Array, d: LabelDiff, direction: 'undo' | 'redo'): void {
  const vals = direction === 'undo' ? d.before : d.after;
  const idx = d.indices;
  for (let n = 0; n < idx.length; n++) labels[idx[n]] = vals[n];
}

/** Bounding box (in index space) of the voxels in a diff. */
export function diffBounds(d: LabelDiff, dims: [number, number, number]): { min: [number, number, number]; max: [number, number, number] } | null {
  if (d.indices.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const nx = dims[0];
  const nxy = dims[0] * dims[1];
  for (let n = 0; n < d.indices.length; n++) {
    const idx = d.indices[n];
    const k = Math.floor(idx / nxy);
    const r = idx - k * nxy;
    const j = Math.floor(r / nx);
    const i = r - j * nx;
    if (i < min[0]) min[0] = i;
    if (j < min[1]) min[1] = j;
    if (k < min[2]) min[2] = k;
    if (i > max[0]) max[0] = i;
    if (j > max[1]) max[1] = j;
    if (k > max[2]) max[2] = k;
  }
  return { min, max };
}
