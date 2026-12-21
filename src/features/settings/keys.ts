/**
 * Keyboard combos are normalised strings like "Ctrl+Z", "Shift+1", "[", "Space", "B".
 * Letters/digits/brackets use `event.code` so they work on any keyboard layout and with Shift.
 */
export function comboFromEvent(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  let key: string;
  const code = e.code;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^Numpad\d$/.test(code)) key = code.slice(6);
  else if (code === 'BracketLeft') key = '[';
  else if (code === 'BracketRight') key = ']';
  else if (code === 'Space') key = 'Space';
  else if (code === 'Minus') key = '-';
  else if (code === 'Equal') key = '=';
  else if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  else if (/^F\d{1,2}$/.test(e.key) || ['Escape', 'Delete', 'Backspace', 'Tab', 'Enter', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key))
    key = e.key;
  else if (e.key.length === 1) key = e.key.toUpperCase();
  else return null;
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  return [...mods, key].join('+');
}

export interface ActionDef {
  id: string;
  label: string;
  group: 'Tools' | 'View' | 'Segmentation' | 'Edit' | 'File' | 'Cases';
  defaultKey: string;
}

export const ACTIONS: ActionDef[] = [
  { id: 'tool.crosshair', label: 'Crosshair tool', group: 'Tools', defaultKey: 'C' },
  { id: 'tool.windowing', label: 'Windowing tool', group: 'Tools', defaultKey: 'W' },
  { id: 'tool.pan', label: 'Pan tool', group: 'Tools', defaultKey: 'M' },
  { id: 'tool.zoom', label: 'Zoom tool', group: 'Tools', defaultKey: 'Z' },
  { id: 'tool.brush', label: 'Brush', group: 'Tools', defaultKey: 'B' },
  { id: 'tool.eraser', label: 'Eraser', group: 'Tools', defaultKey: 'E' },
  { id: 'brush.smaller', label: 'Brush size −', group: 'Tools', defaultKey: '[' },
  { id: 'brush.larger', label: 'Brush size +', group: 'Tools', defaultKey: ']' },
  { id: 'brush.toggleShape', label: 'Brush 2D / 3D', group: 'Tools', defaultKey: 'Shift+B' },
  { id: 'view.reset', label: 'Reset view', group: 'View', defaultKey: 'R' },
  { id: 'view.resetAll', label: 'Reset all views', group: 'View', defaultKey: 'Shift+R' },
  { id: 'view.maximize', label: 'Maximise / restore view', group: 'View', defaultKey: 'Space' },
  { id: 'view.center', label: 'Centre views on the crosshair', group: 'View', defaultKey: 'X' },
  { id: 'view.gotoMask', label: 'Find centre: centre of the mask on this slice (active view)', group: 'View', defaultKey: 'G' },
  { id: 'view.gotoMaskAll', label: 'Go to the whole mask (3D centre, all labels)', group: 'View', defaultKey: 'Shift+G' },
  { id: 'view.toggleCrosshair', label: 'Show / hide crosshair', group: 'View', defaultKey: 'Shift+C' },
  { id: 'view.invert', label: 'Invert grayscale', group: 'View', defaultKey: 'I' },
  { id: 'view.nextSlice', label: 'Next slice', group: 'View', defaultKey: 'ArrowUp' },
  { id: 'view.prevSlice', label: 'Previous slice', group: 'View', defaultKey: 'ArrowDown' },
  { id: 'view.layout1', label: 'Layout: 1 view', group: 'View', defaultKey: 'Alt+1' },
  { id: 'view.layout2', label: 'Layout: 2 views', group: 'View', defaultKey: 'Alt+2' },
  { id: 'view.layout3', label: 'Layout: 3 views (MPR)', group: 'View', defaultKey: 'Alt+3' },
  { id: 'seg.toggleVisibility', label: 'Show / hide segmentations', group: 'Segmentation', defaultKey: 'H' },
  { id: 'seg.toggleOutline', label: 'Fill / outline', group: 'Segmentation', defaultKey: 'O' },
  ...Array.from({ length: 9 }, (_, i) => ({
    id: `segment.select.${i + 1}`,
    label: `Select segment ${i + 1}`,
    group: 'Segmentation' as const,
    defaultKey: String(i + 1),
  })),
  { id: 'edit.undo', label: 'Undo', group: 'Edit', defaultKey: 'Ctrl+Z' },
  { id: 'edit.redo', label: 'Redo', group: 'Edit', defaultKey: 'Ctrl+Y' },
  { id: 'file.open', label: 'Open files', group: 'File', defaultKey: 'Ctrl+O' },
  { id: 'file.save', label: 'Save segmentation', group: 'File', defaultKey: 'Ctrl+S' },
  { id: 'file.export', label: 'Export…', group: 'File', defaultKey: 'Ctrl+E' },
  { id: 'case.next', label: 'Next case', group: 'Cases', defaultKey: 'N' },
  { id: 'case.prev', label: 'Previous case', group: 'Cases', defaultKey: 'Shift+N' },
  { id: 'case.okNext', label: 'Mask OK → next case', group: 'Cases', defaultKey: 'Ctrl+Enter' },
];

/** Effective bindings: defaults overridden by user settings ('' = unbound). */
export function effectiveBindings(overrides: Record<string, string>): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of ACTIONS) {
    const k = a.id in overrides ? overrides[a.id] : a.defaultKey;
    if (k) m.set(a.id, k);
  }
  return m;
}

/** combo → action ids that use it (for conflict detection). */
export function findConflicts(bindings: Map<string, string>, presetShortcuts: { name: string; shortcut?: string }[]): Map<string, string[]> {
  const byCombo = new Map<string, string[]>();
  for (const [id, combo] of bindings) byCombo.set(combo, [...(byCombo.get(combo) ?? []), ACTIONS.find((a) => a.id === id)?.label ?? id]);
  for (const p of presetShortcuts) if (p.shortcut) byCombo.set(p.shortcut, [...(byCombo.get(p.shortcut) ?? []), `Preset "${p.name}"`]);
  return new Map([...byCombo].filter(([, v]) => v.length > 1));
}

export function prettyCombo(c: string | undefined): string {
  if (!c) return '';
  return c.replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→');
}
