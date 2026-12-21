import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { volumeRegistry } from '@/core/imaging/registry';
import { COLORMAPS, type ColormapId, colormapCss } from '@/core/rendering/colormaps';
import { ShortcutInput } from '@/features/settings/ShortcutInput';
import { usePresetStore } from '@/stores/presets';
import { useStudyStore } from '@/stores/studies';
import { type ViewportState, useViewerStore } from '@/stores/viewer';
import { type WindowPreset, type WindowValues, presetWindow } from './presets';
import { WindowControls } from './WindowControls';

export interface PresetDraft {
  id?: string;
  name: string;
  window: WindowValues;
  colorMap: ColormapId;
  inverted: boolean;
  favorite: boolean;
  isDefault: boolean;
  shortcut?: string;
  auto?: 'full-range';
}

export function draftFromPreset(p: WindowPreset, range: [number, number]): PresetDraft {
  return { id: p.id, name: p.name, window: presetWindow(p, range), colorMap: p.colorMap, inverted: p.inverted, favorite: p.favorite, isDefault: p.isDefault, shortcut: p.shortcut, auto: p.auto };
}

/**
 * Create/edit a window preset with live preview on the active viewport (and all viewports when
 * window sync is on). Cancel restores the previous display.
 */
export function PresetEditorDialog({ open, onOpenChange, initial }: { open: boolean; onOpenChange: (o: boolean) => void; initial: PresetDraft | null }) {
  const [draft, setDraft] = useState<PresetDraft | null>(initial);
  const snapshot = useRef<ViewportState[] | null>(null);
  const saved = useRef(false);
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const vol = volumeRegistry.get(volumeId);
  const range: [number, number] = vol ? vol.range : [-1024, 3071];

  useEffect(() => {
    if (open) {
      setDraft(initial);
      snapshot.current = useViewerStore.getState().viewports.map((v) => ({ ...v }));
      saved.current = false;
    }
  }, [open, initial]);

  // live preview
  useEffect(() => {
    if (!open || !draft || !vol) return;
    const vs = useViewerStore.getState();
    const w = draft.auto === 'full-range' ? { width: Math.max(1, range[1] - range[0]), level: (range[0] + range[1]) / 2 } : draft.window;
    vs.setWindow(vs.activeViewportId, w, draft.id ?? null);
    vs.setColormap(vs.activeViewportId, draft.colorMap);
    vs.setInverted(vs.activeViewportId, draft.inverted);
  }, [draft, open, vol, range]);

  const close = (o: boolean) => {
    if (!o && !saved.current && snapshot.current) {
      useViewerStore.setState({ viewports: snapshot.current });
    }
    onOpenChange(o);
  };

  if (!draft) return null;
  const set = (patch: Partial<PresetDraft>) => setDraft({ ...draft, ...patch });

  const save = () => {
    const name = draft.name.trim();
    if (!name) {
      toast.error('Give the preset a name.');
      return;
    }
    const store = usePresetStore.getState();
    const fields = {
      name,
      windowWidth: Math.round(draft.window.width * 100) / 100,
      windowLevel: Math.round(draft.window.level * 100) / 100,
      colorMap: draft.colorMap,
      inverted: draft.inverted,
      favorite: draft.favorite,
      shortcut: draft.shortcut,
      auto: draft.auto,
    };
    let id = draft.id;
    if (id && store.presets.some((p) => p.id === id)) store.update(id, { ...fields, ...(draft.isDefault ? { isDefault: true } : {}) });
    else id = store.create({ ...fields, isDefault: draft.isDefault });
    const p = usePresetStore.getState().presets.find((x) => x.id === id);
    if (p) {
      const vs = useViewerStore.getState();
      vs.applyPreset(p, range, vs.activeViewportId);
    }
    saved.current = true;
    toast.success(`Preset "${name}" saved.`);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent title={draft.id ? 'Edit window preset' : 'New window preset'} description="Changes are previewed live on the active view. Cancel restores the previous display." className="w-[min(94vw,520px)]">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <Label htmlFor="preset-name">Name</Label>
            <Input id="preset-name" autoFocus value={draft.name} onChange={(e) => set({ name: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="preset-auto" checked={draft.auto === 'full-range'} onCheckedChange={(c) => set({ auto: c ? 'full-range' : undefined })} />
            <Label htmlFor="preset-auto">Full range (computed from each volume's min/max)</Label>
          </div>
          <WindowControls value={draft.window} onChange={(w) => set({ window: w })} range={range} histogram={vol?.histogram} disabled={draft.auto === 'full-range'} />
          <div className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <Label>Colour map</Label>
            <Select
              ariaLabel="Colour map"
              value={draft.colorMap}
              onValueChange={(v) => set({ colorMap: v as ColormapId })}
              options={COLORMAPS.map((c) => ({
                value: c.id,
                label: (
                  <span className="flex items-center gap-2">
                    <span className="inline-block h-2.5 w-10 rounded-sm" style={{ background: colormapCss(c.id) }} />
                    {c.label}
                  </span>
                ),
              }))}
            />
            <Label>Shortcut</Label>
            <ShortcutInput value={draft.shortcut} onChange={(s) => set({ shortcut: s })} ariaLabel="Preset shortcut" />
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-xs">
              <Switch checked={draft.inverted} onCheckedChange={(c) => set({ inverted: c })} /> Inverted
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch checked={draft.favorite} onCheckedChange={(c) => set({ favorite: c })} /> Favourite
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch checked={draft.isDefault} onCheckedChange={(c) => set({ isDefault: c })} /> Default for new volumes
            </label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button onClick={save}>Save preset</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
