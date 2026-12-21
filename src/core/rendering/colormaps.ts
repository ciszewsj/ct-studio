export type ColormapId = 'grayscale' | 'hot' | 'bone' | 'viridis' | 'rainbow';

export const COLORMAPS: { id: ColormapId; label: string }[] = [
  { id: 'grayscale', label: 'Grayscale' },
  { id: 'bone', label: 'Bone' },
  { id: 'hot', label: 'Hot iron' },
  { id: 'viridis', label: 'Viridis' },
  { id: 'rainbow', label: 'Rainbow' },
];

type Stop = [number, number, number, number]; // t, r, g, b (0–1)

const STOPS: Record<ColormapId, Stop[]> = {
  grayscale: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
  ],
  bone: [
    [0, 0, 0, 0],
    [0.375, 0.319, 0.319, 0.444],
    [0.75, 0.652, 0.777, 0.777],
    [1, 1, 1, 1],
  ],
  hot: [
    [0, 0, 0, 0],
    [0.375, 1, 0, 0],
    [0.75, 1, 1, 0],
    [1, 1, 1, 1],
  ],
  viridis: [
    [0, 0.267, 0.005, 0.329],
    [0.25, 0.229, 0.322, 0.546],
    [0.5, 0.128, 0.567, 0.551],
    [0.75, 0.369, 0.789, 0.383],
    [1, 0.993, 0.906, 0.144],
  ],
  rainbow: [
    [0, 0, 0, 0.5],
    [0.15, 0, 0, 1],
    [0.4, 0, 1, 1],
    [0.6, 1, 1, 0],
    [0.85, 1, 0, 0],
    [1, 0.5, 0, 0],
  ],
};

/** 256-entry RGBA lookup table. */
export function colormapLut(id: ColormapId): Uint8Array {
  const stops = STOPS[id] ?? STOPS.grayscale;
  const lut = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let s = 0;
    while (s < stops.length - 2 && t > stops[s + 1][0]) s++;
    const a = stops[s];
    const b = stops[s + 1];
    const f = b[0] === a[0] ? 0 : Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
    lut[i * 4] = Math.round((a[1] + (b[1] - a[1]) * f) * 255);
    lut[i * 4 + 1] = Math.round((a[2] + (b[2] - a[2]) * f) * 255);
    lut[i * 4 + 2] = Math.round((a[3] + (b[3] - a[3]) * f) * 255);
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

/** CSS gradient preview for UI. */
export function colormapCss(id: ColormapId): string {
  const stops = STOPS[id] ?? STOPS.grayscale;
  return `linear-gradient(to right, ${stops
    .map(([t, r, g, b]) => `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)}) ${Math.round(t * 100)}%`)
    .join(', ')})`;
}
