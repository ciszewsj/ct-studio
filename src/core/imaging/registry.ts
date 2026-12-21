import type { Volume } from './volume';

/** Image volumes live here (never in React state). Stores reference them by id. */
const volumes = new Map<string, Volume>();

export const volumeRegistry = {
  get: (id: string | null | undefined): Volume | undefined => (id ? volumes.get(id) : undefined),
  add: (v: Volume): void => {
    volumes.set(v.id, v);
  },
  remove: (id: string): void => {
    volumes.delete(id);
  },
  totalBytes: (): number => {
    let n = 0;
    for (const v of volumes.values()) n += v.data.byteLength;
    return n;
  },
};
