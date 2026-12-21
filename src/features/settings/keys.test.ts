import { describe, expect, it } from 'vitest';
import { ACTIONS, comboFromEvent, effectiveBindings, findConflicts } from './keys';

const ev = (code: string, key: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({
  code,
  key,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe('keyboard shortcuts', () => {
  it('normalises combos by physical key (layout independent, Shift+digit)', () => {
    expect(comboFromEvent(ev('KeyB', 'b'))).toBe('B');
    expect(comboFromEvent(ev('KeyZ', 'z', { ctrlKey: true }))).toBe('Ctrl+Z');
    expect(comboFromEvent(ev('KeyZ', 'z', { metaKey: true }))).toBe('Ctrl+Z');
    expect(comboFromEvent(ev('Digit7', '&', { shiftKey: true }))).toBe('Shift+7');
    expect(comboFromEvent(ev('BracketLeft', 'ś'))).toBe('[');
    expect(comboFromEvent(ev('Space', ' '))).toBe('Space');
    expect(comboFromEvent(ev('ShiftLeft', 'Shift', { shiftKey: true }))).toBeNull();
  });

  it('defaults cover the required shortcuts', () => {
    const b = effectiveBindings({});
    expect(b.get('tool.brush')).toBe('B');
    expect(b.get('tool.eraser')).toBe('E');
    expect(b.get('tool.windowing')).toBe('W');
    expect(b.get('tool.crosshair')).toBe('C');
    expect(b.get('seg.toggleVisibility')).toBe('H');
    expect(b.get('view.reset')).toBe('R');
    expect(b.get('view.maximize')).toBe('Space');
    expect(b.get('edit.undo')).toBe('Ctrl+Z');
    expect(b.get('edit.redo')).toBe('Ctrl+Y');
    expect(b.get('file.save')).toBe('Ctrl+S');
    expect(b.get('brush.smaller')).toBe('[');
    expect(b.get('brush.larger')).toBe(']');
    for (let i = 1; i <= 9; i++) expect(b.get(`segment.select.${i}`)).toBe(String(i));
  });

  it('default bindings have no internal conflicts', () => {
    expect(findConflicts(effectiveBindings({}), [])).toEqual(new Map());
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length);
  });

  it('overrides rebind or unbind, and conflicts with presets are reported', () => {
    const b = effectiveBindings({ 'tool.brush': 'Shift+1', 'tool.eraser': '' });
    expect(b.get('tool.brush')).toBe('Shift+1');
    expect(b.has('tool.eraser')).toBe(false);
    const c = findConflicts(b, [{ name: 'Soft Tissue', shortcut: 'Shift+1' }]);
    expect(c.get('Shift+1')).toEqual(['Brush', 'Preset "Soft Tissue"']);
  });
});
