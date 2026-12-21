/** Sparse encoding of a label map (used off the main thread). */
export function sparseEncode(labels: Uint8Array): { indices: Uint32Array; values: Uint8Array } {
  let n = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i]) n++;
  const indices = new Uint32Array(n);
  const values = new Uint8Array(n);
  let p = 0;
  for (let i = 0; i < labels.length; i++) {
    const v = labels[i];
    if (v) {
      indices[p] = i;
      values[p++] = v;
    }
  }
  return { indices, values };
}

/** Write a sparse draft into a label map of the right size. */
export function applySparse(labels: Uint8Array, indices: Uint32Array, values: Uint8Array): void {
  labels.fill(0);
  for (let p = 0; p < indices.length; p++) labels[indices[p]] = values[p];
}
