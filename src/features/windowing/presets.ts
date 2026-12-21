import type { ColormapId } from '@/core/rendering/colormaps';
import { COLORMAPS } from '@/core/rendering/colormaps';

export interface WindowPreset {
  id: string;
  name: string;
  windowWidth: number;
  windowLevel: number;
  colorMap: ColormapId;
  inverted: boolean;
  shortcut?: string;
  favorite: boolean;
  isDefault: boolean;
  /** 'full-range': width/level are computed from the volume's min/max when applied. */
  auto?: 'full-range';
}

export interface WindowValues {
  width: number;
  level: number;
}

export const MIN_WINDOW_WIDTH = 1;

export function minMaxFromWindow(w: WindowValues): { min: number; max: number } {
  return { min: w.level - w.width / 2, max: w.level + w.width / 2 };
}

export function windowFromMinMax(min: number, max: number): WindowValues {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return { width: Math.max(MIN_WINDOW_WIDTH, hi - lo), level: (hi + lo) / 2 };
}

export function presetWindow(p: WindowPreset, range: [number, number]): WindowValues {
  if (p.auto === 'full-range') return windowFromMinMax(range[0], range[1]);
  return { width: p.windowWidth, level: p.windowLevel };
}

const base = { colorMap: 'grayscale' as ColormapId, inverted: false, favorite: false, isDefault: false };

/** Factory presets (configurable starting values, see REQUIREMENTS WIN-01). */
export const FACTORY_PRESETS: WindowPreset[] = [
  { ...base, id: 'f-soft-tissue', name: 'Soft Tissue', windowLevel: 40, windowWidth: 400, shortcut: 'Shift+1', favorite: true, isDefault: true },
  { ...base, id: 'f-abdomen', name: 'Abdomen', windowLevel: 50, windowWidth: 350, shortcut: 'Shift+2', favorite: true },
  { ...base, id: 'f-liver', name: 'Liver', windowLevel: 60, windowWidth: 150, shortcut: 'Shift+3' },
  { ...base, id: 'f-adrenal', name: 'Adrenal', windowLevel: 40, windowWidth: 200, shortcut: 'Shift+4', favorite: true },
  { ...base, id: 'f-kidney', name: 'Kidney', windowLevel: 50, windowWidth: 300, shortcut: 'Shift+5' },
  { ...base, id: 'f-lung', name: 'Lung', windowLevel: -600, windowWidth: 1500, shortcut: 'Shift+6', favorite: true },
  { ...base, id: 'f-bone', name: 'Bone', windowLevel: 500, windowWidth: 2000, shortcut: 'Shift+7', favorite: true },
  { ...base, id: 'f-brain', name: 'Brain', windowLevel: 40, windowWidth: 80, shortcut: 'Shift+8' },
  { ...base, id: 'f-fat', name: 'Fat', windowLevel: -100, windowWidth: 200, shortcut: 'Shift+9' },
  { ...base, id: 'f-muscle', name: 'Muscle', windowLevel: 50, windowWidth: 250 },
  { ...base, id: 'f-full-range', name: 'Full Range', windowLevel: 0, windowWidth: 4096, auto: 'full-range' },
];

export function newPresetId(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Exactly one default: the given id, or keep the current one. */
export function setDefaultPreset(list: WindowPreset[], id: string): WindowPreset[] {
  return list.map((p) => ({ ...p, isDefault: p.id === id }));
}

export function duplicatePreset(list: WindowPreset[], id: string): WindowPreset[] {
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) return list;
  const src = list[i];
  let name = `${src.name} copy`;
  for (let n = 2; list.some((p) => p.name === name); n++) name = `${src.name} copy ${n}`;
  const copy: WindowPreset = { ...src, id: newPresetId(), name, isDefault: false, shortcut: undefined };
  return [...list.slice(0, i + 1), copy, ...list.slice(i + 1)];
}

export function removePreset(list: WindowPreset[], id: string): WindowPreset[] {
  const removed = list.find((p) => p.id === id);
  const rest = list.filter((p) => p.id !== id);
  if (removed?.isDefault && rest.length) rest[0] = { ...rest[0], isDefault: true };
  return rest;
}

export function movePreset(list: WindowPreset[], id: string, to: number): WindowPreset[] {
  const from = list.findIndex((p) => p.id === id);
  if (from < 0) return list;
  const target = Math.max(0, Math.min(list.length - 1, to));
  const out = list.slice();
  const [p] = out.splice(from, 1);
  out.splice(target, 0, p);
  return out;
}

/** Assign a shortcut to one preset, removing it from any other preset. */
export function assignShortcut(list: WindowPreset[], id: string, shortcut: string | undefined): WindowPreset[] {
  return list.map((p) => {
    if (p.id === id) return { ...p, shortcut };
    if (shortcut && p.shortcut === shortcut) return { ...p, shortcut: undefined };
    return p;
  });
}

export interface PresetFile {
  format: 'ct-studio-window-presets';
  version: 1;
  presets: WindowPreset[];
}

export function exportPresets(list: WindowPreset[]): string {
  const file: PresetFile = { format: 'ct-studio-window-presets', version: 1, presets: list };
  return JSON.stringify(file, null, 2);
}

const COLORMAP_IDS = new Set(COLORMAPS.map((c) => c.id));

/** Parse and validate a preset JSON file (CT Studio format or a bare array). */
export function parsePresetFile(text: string): WindowPreset[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  const arr = Array.isArray(raw) ? raw : (raw as Partial<PresetFile>)?.presets;
  if (!Array.isArray(arr)) throw new Error('No "presets" array found.');
  return arr.map((x, i) => {
    const o = x as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    if (!name) throw new Error(`Preset ${i + 1}: missing name.`);
    const auto = o.auto === 'full-range' ? 'full-range' : undefined;
    let width = Number(o.windowWidth);
    let level = Number(o.windowLevel);
    if ((!Number.isFinite(width) || !Number.isFinite(level)) && Number.isFinite(Number(o.minHU)) && Number.isFinite(Number(o.maxHU))) {
      const w = windowFromMinMax(Number(o.minHU), Number(o.maxHU));
      width = w.width;
      level = w.level;
    }
    if (!auto && (!Number.isFinite(width) || width < MIN_WINDOW_WIDTH || !Number.isFinite(level))) throw new Error(`Preset "${name}": invalid window width/level.`);
    const colorMap = typeof o.colorMap === 'string' && COLORMAP_IDS.has(o.colorMap as ColormapId) ? (o.colorMap as ColormapId) : 'grayscale';
    return {
      id: newPresetId(),
      name,
      windowWidth: Number.isFinite(width) ? width : 400,
      windowLevel: Number.isFinite(level) ? level : 40,
      colorMap,
      inverted: o.inverted === true,
      shortcut: typeof o.shortcut === 'string' && o.shortcut ? o.shortcut : undefined,
      favorite: o.favorite === true,
      isDefault: o.isDefault === true,
      auto,
    };
  });
}

/** Merge imported presets: replace presets with the same name, append the rest; keep one default. */
export function mergePresets(list: WindowPreset[], incoming: WindowPreset[], mode: 'merge' | 'replace'): WindowPreset[] {
  let out: WindowPreset[];
  if (mode === 'replace') out = incoming.slice();
  else {
    out = list.slice();
    for (const p of incoming) {
      const i = out.findIndex((q) => q.name === p.name);
      if (i >= 0) out[i] = { ...p, id: out[i].id };
      else out.push(p);
    }
  }
  // shortcuts unique (later wins), exactly one default
  const seen = new Map<string, number>();
  out.forEach((p, i) => {
    if (p.shortcut) {
      const prev = seen.get(p.shortcut);
      if (prev !== undefined) out[prev] = { ...out[prev], shortcut: undefined };
      seen.set(p.shortcut, i);
    }
  });
  const defaults = out.filter((p) => p.isDefault);
  if (defaults.length !== 1 && out.length) {
    const keep = defaults[defaults.length - 1]?.id ?? out[0].id;
    out = setDefaultPreset(out, keep);
  }
  return out;
}

export function factoryPresets(): WindowPreset[] {
  return FACTORY_PRESETS.map((p) => ({ ...p }));
}
