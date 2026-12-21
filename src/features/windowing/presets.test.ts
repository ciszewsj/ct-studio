import { describe, expect, it } from 'vitest';
import {
  FACTORY_PRESETS,
  assignShortcut,
  duplicatePreset,
  exportPresets,
  factoryPresets,
  mergePresets,
  minMaxFromWindow,
  movePreset,
  parsePresetFile,
  presetWindow,
  removePreset,
  setDefaultPreset,
  windowFromMinMax,
} from './presets';

describe('window presets', () => {
  it('factory presets match the specification table (min/max HU)', () => {
    const table: Record<string, [number, number, number, number]> = {
      'Soft Tissue': [40, 400, -160, 240],
      Abdomen: [50, 350, -125, 225],
      Liver: [60, 150, -15, 135],
      Adrenal: [40, 200, -60, 140],
      Kidney: [50, 300, -100, 200],
      Lung: [-600, 1500, -1350, 150],
      Bone: [500, 2000, -500, 1500],
      Brain: [40, 80, 0, 80],
      Fat: [-100, 200, -200, 0],
      Muscle: [50, 250, -75, 175],
    };
    for (const [name, [wl, ww, min, max]] of Object.entries(table)) {
      const p = FACTORY_PRESETS.find((x) => x.name === name)!;
      expect([p.windowLevel, p.windowWidth]).toEqual([wl, ww]);
      expect(minMaxFromWindow({ width: ww, level: wl })).toEqual({ min, max });
    }
    expect(FACTORY_PRESETS.filter((p) => p.isDefault).length).toBe(1);
  });

  it('WW = max − min, WL = (max + min) / 2 and back', () => {
    expect(windowFromMinMax(-60, 140)).toEqual({ width: 200, level: 40 });
    expect(windowFromMinMax(140, -60)).toEqual({ width: 200, level: 40 });
    expect(windowFromMinMax(5, 5).width).toBe(1);
  });

  it('Full Range uses the volume range', () => {
    const p = FACTORY_PRESETS.find((x) => x.auto === 'full-range')!;
    expect(presetWindow(p, [-1024, 3071])).toEqual({ width: 4095, level: 1023.5 });
  });

  it('duplicate, delete (default moves), reorder, default, shortcut uniqueness', () => {
    let l = factoryPresets();
    l = duplicatePreset(l, 'f-adrenal');
    const copy = l[4];
    expect(copy.name).toBe('Adrenal copy');
    expect(copy.shortcut).toBeUndefined();
    expect(copy.isDefault).toBe(false);
    l = removePreset(l, 'f-soft-tissue');
    expect(l.filter((p) => p.isDefault).map((p) => p.id)).toEqual(['f-abdomen']);
    l = movePreset(l, 'f-bone', 0);
    expect(l[0].id).toBe('f-bone');
    l = setDefaultPreset(l, 'f-liver');
    expect(l.filter((p) => p.isDefault).map((p) => p.id)).toEqual(['f-liver']);
    l = assignShortcut(l, copy.id, 'Shift+4');
    expect(l.find((p) => p.id === 'f-adrenal')!.shortcut).toBeUndefined();
    expect(l.find((p) => p.id === copy.id)!.shortcut).toBe('Shift+4');
  });

  it('JSON export → import round trip; merge replaces by name', () => {
    const l = factoryPresets();
    const parsed = parsePresetFile(exportPresets(l));
    expect(parsed.map((p) => [p.name, p.windowWidth, p.windowLevel, p.auto])).toEqual(l.map((p) => [p.name, p.windowWidth, p.windowLevel, p.auto]));
    const custom = parsePresetFile(JSON.stringify([{ name: 'Adrenal', minHU: -20, maxHU: 100 }, { name: 'Contrast', windowWidth: 600, windowLevel: 150, isDefault: true }]));
    const merged = mergePresets(l, custom, 'merge');
    expect(merged.find((p) => p.name === 'Adrenal')).toMatchObject({ windowWidth: 120, windowLevel: 40, id: 'f-adrenal' });
    expect(merged.at(-1)!.name).toBe('Contrast');
    expect(merged.filter((p) => p.isDefault).length).toBe(1);
  });

  it('rejects invalid files', () => {
    expect(() => parsePresetFile('nope')).toThrow(/JSON/);
    expect(() => parsePresetFile('{"presets":[{"name":"x","windowWidth":0,"windowLevel":1}]}')).toThrow(/invalid/);
  });
});
