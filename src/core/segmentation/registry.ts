/** Label maps (Uint8Array per segmentation id), outside React state. */
const labelMaps = new Map<string, Uint8Array>();

export const labelMapRegistry = {
  get: (id: string | null | undefined): Uint8Array | undefined => (id ? labelMaps.get(id) : undefined),
  set: (id: string, labels: Uint8Array): void => {
    labelMaps.set(id, labels);
  },
  remove: (id: string): void => {
    labelMaps.delete(id);
  },
  totalBytes: (): number => {
    let n = 0;
    for (const l of labelMaps.values()) n += l.byteLength;
    return n;
  },
};
