import { ArrowDown, ArrowUp, Copy, Download, Pencil, Play, Plus, RotateCcw, Star, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Tip } from '@/components/ui/tooltip';
import { volumeRegistry } from '@/core/imaging/registry';
import { colormapCss } from '@/core/rendering/colormaps';
import { prettyCombo } from '@/features/settings/keys';
import { usePresetStore } from '@/stores/presets';
import { useStudyStore } from '@/stores/studies';
import { useViewerStore } from '@/stores/viewer';
import { cn } from '@/utils/cn';
import { downloadBytes, pickFiles } from '@/utils/download';
import { errorMessage } from '@/utils/format';
import { type PresetDraft, PresetEditorDialog, draftFromPreset } from './PresetEditorDialog';
import { exportPresets, minMaxFromWindow, parsePresetFile } from './presets';

export function PresetManagerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const presets = usePresetStore((s) => s.presets);
  const store = usePresetStore.getState();
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const range: [number, number] = volumeRegistry.get(volumeId)?.range ?? [-1024, 3071];
  const [editor, setEditor] = useState<PresetDraft | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const newFromCurrent = () => {
    const vs = useViewerStore.getState();
    const v = vs.viewports.find((x) => x.id === vs.activeViewportId)!;
    setEditor({ name: 'New preset', window: { ...v.window }, colorMap: v.colormap, inverted: v.inverted, favorite: true, isDefault: false });
  };

  const importJson = async () => {
    const [f] = await pickFiles({ accept: '.json,application/json' });
    if (!f) return;
    try {
      const list = parsePresetFile(await f.text());
      store.importPresets(list, 'merge');
      toast.success(`Imported ${list.length} preset(s) from ${f.name} (same names replaced).`);
    } catch (e) {
      toast.error(`Import failed: ${errorMessage(e)}`);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent title="Window presets" description="Saved locally in this browser. Order here is the order in menus." className="w-[min(96vw,820px)]">
          <div className="mb-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={newFromCurrent}>
              <Plus /> New from current window
            </Button>
            <Button size="sm" variant="outline" onClick={importJson}>
              <Upload /> Import JSON
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadBytes('ct-studio-window-presets.json', exportPresets(presets), 'application/json')}>
              <Download /> Export JSON
            </Button>
            <div className="flex-1" />
            {confirmReset ? (
              <span className="flex items-center gap-1 text-[11px]">
                Replace all presets with factory defaults?
                <Button
                  size="xs"
                  variant="destructive"
                  onClick={() => {
                    store.resetFactory();
                    setConfirmReset(false);
                    toast.success('Factory presets restored.');
                  }}
                >
                  Restore
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setConfirmReset(false)}>
                  Cancel
                </Button>
              </span>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setConfirmReset(true)}>
                <RotateCcw /> Factory presets
              </Button>
            )}
          </div>
          <table className="w-full border-separate border-spacing-0 text-xs" data-testid="preset-table">
            <thead className="text-[10px] uppercase tracking-wider text-muted-foreground">
              <tr className="[&>th]:border-b [&>th]:border-border [&>th]:px-1.5 [&>th]:py-1 [&>th]:text-left">
                <th className="w-6" />
                <th>Name</th>
                <th className="text-right">WL</th>
                <th className="text-right">WW</th>
                <th className="text-right">Min HU</th>
                <th className="text-right">Max HU</th>
                <th>Map</th>
                <th>Key</th>
                <th>Default</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {presets.map((p, i) => {
                const mm = minMaxFromWindow({ width: p.windowWidth, level: p.windowLevel });
                return (
                  <tr key={p.id} className="hover:bg-accent/40 [&>td]:border-b [&>td]:border-border/50 [&>td]:px-1.5 [&>td]:py-1">
                    <td>
                      <button type="button" aria-label={p.favorite ? 'Unfavourite' : 'Favourite'} onClick={() => store.toggleFavorite(p.id)}>
                        <Star className={cn('size-3.5', p.favorite ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground')} />
                      </button>
                    </td>
                    <td className="font-medium">
                      {p.name}
                      {p.inverted ? <span className="ml-1 text-[10px] text-muted-foreground">(inv)</span> : null}
                    </td>
                    {p.auto ? (
                      <td colSpan={4} className="text-center text-muted-foreground">
                        auto (volume min … max)
                      </td>
                    ) : (
                      <>
                        <td className="text-right tabular-nums">{p.windowLevel}</td>
                        <td className="text-right tabular-nums">{p.windowWidth}</td>
                        <td className="text-right tabular-nums text-muted-foreground">{mm.min}</td>
                        <td className="text-right tabular-nums text-muted-foreground">{mm.max}</td>
                      </>
                    )}
                    <td>
                      <span className="inline-block h-2.5 w-8 rounded-sm align-middle" style={{ background: colormapCss(p.colorMap) }} />
                    </td>
                    <td className="font-mono text-[10px]">{prettyCombo(p.shortcut)}</td>
                    <td>
                      <input type="radio" aria-label={`Default preset ${p.name}`} name="default-preset" checked={p.isDefault} onChange={() => store.setDefault(p.id)} className="accent-sky-400" />
                    </td>
                    <td>
                      <div className="flex justify-end gap-0.5">
                        <Tip content="Apply to the active view">
                          <Button size="icon-xs" variant="ghost" aria-label={`Apply ${p.name}`} onClick={() => useViewerStore.getState().applyPreset(p, range)}>
                            <Play />
                          </Button>
                        </Tip>
                        <Tip content="Edit">
                          <Button size="icon-xs" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditor(draftFromPreset(p, range))}>
                            <Pencil />
                          </Button>
                        </Tip>
                        <Tip content="Duplicate">
                          <Button size="icon-xs" variant="ghost" aria-label={`Duplicate ${p.name}`} onClick={() => store.duplicate(p.id)}>
                            <Copy />
                          </Button>
                        </Tip>
                        <Button size="icon-xs" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => store.move(p.id, i - 1)}>
                          <ArrowUp />
                        </Button>
                        <Button size="icon-xs" variant="ghost" aria-label="Move down" disabled={i === presets.length - 1} onClick={() => store.move(p.id, i + 1)}>
                          <ArrowDown />
                        </Button>
                        <Tip content="Delete">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`Delete ${p.name}`}
                            disabled={presets.length <= 1}
                            onClick={() => {
                              store.remove(p.id);
                              toast(`Preset "${p.name}" deleted.`, { action: { label: 'Undo', onClick: () => store.importPresets([p], 'merge') } });
                            }}
                          >
                            <Trash2 />
                          </Button>
                        </Tip>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DialogContent>
      </Dialog>
      <PresetEditorDialog open={editor !== null} onOpenChange={(o) => !o && setEditor(null)} initial={editor} />
    </>
  );
}
