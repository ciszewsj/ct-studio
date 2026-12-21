import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NumberField } from '@/components/ui/number-field';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePresetStore } from '@/stores/presets';
import { useSettingsStore } from '@/stores/settings';
import { ACTIONS, effectiveBindings, findConflicts } from './keys';
import { ShortcutInput } from './ShortcutInput';

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const s = useSettingsStore();
  const presets = usePresetStore((p) => p.presets);
  const bindings = useMemo(() => effectiveBindings(s.shortcuts), [s.shortcuts]);
  const conflicts = useMemo(() => findConflicts(bindings, presets), [bindings, presets]);
  const groups = [...new Set(ACTIONS.map((a) => a.group))];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Settings" description="Stored locally in this browser." className="w-[min(96vw,680px)]">
        <Tabs defaultValue="general">
          <TabsList>
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="shortcuts">Keyboard shortcuts</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>
          <TabsContent value="general" className="pt-3">
            <div className="grid grid-cols-[12rem_1fr] items-center gap-3 text-xs">
              <Label>Coordinates shown in mm</Label>
              <Select
                ariaLabel="Coordinate system"
                value={s.coordinateSystem}
                onValueChange={(v) => s.set({ coordinateSystem: v as 'LPS' | 'RAS' })}
                options={[
                  { value: 'LPS', label: 'LPS (DICOM, ITK, 3D Slicer files)' },
                  { value: 'RAS', label: 'RAS (NIfTI, 3D Slicer UI)' },
                ]}
              />
              <Label>Restore open images after a reload</Label>
              <Switch checked={s.keepWorkspace} onCheckedChange={(c) => s.set({ keepWorkspace: c })} aria-label="Restore open images after a reload" title="Copies of the open images and their segmentations are kept in this browser (on this computer only) and loaded back after a reload. Turning this off deletes them." />
              <Label>Show patient name / ID</Label>
              <Switch checked={s.showPatientInfo} onCheckedChange={(c) => s.set({ showPatientInfo: c })} aria-label="Show patient information" />
              <Label>Undo memory budget</Label>
              <NumberField
                ariaLabel="Undo memory budget"
                value={s.historyBudgetMB}
                min={16}
                max={8192}
                step={64}
                suffix="MB"
                onChange={(v) => s.set({ historyBudgetMB: v })}
              />
            </div>
          </TabsContent>
          <TabsContent value="shortcuts" className="pt-3">
            {conflicts.size ? (
              <div className="mb-2 flex flex-col gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                {[...conflicts].map(([combo, who]) => (
                  <span key={combo} className="flex items-center gap-1">
                    <AlertTriangle className="size-3" /> <b className="font-mono">{combo}</b> is used by: {who.join(', ')}. Only the first one will run.
                  </span>
                ))}
              </div>
            ) : null}
            <div className="max-h-[55vh] overflow-auto pr-1">
              {groups.map((g) => (
                <div key={g} className="mb-3">
                  <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{g}</h4>
                  <div className="grid grid-cols-[1fr_12rem] items-center gap-x-3 gap-y-1">
                    {ACTIONS.filter((a) => a.group === g).map((a) => {
                      const combo = bindings.get(a.id);
                      const conflict = combo ? conflicts.has(combo) : false;
                      return (
                        <div key={a.id} className="contents">
                          <span className={conflict ? 'text-xs text-amber-300' : 'text-xs'}>{a.label}</span>
                          <ShortcutInput ariaLabel={`Shortcut for ${a.label}`} value={combo} onChange={(c) => s.setShortcut(a.id, c === a.defaultKey ? null : (c ?? ''))} />
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              <p className="text-[10px] text-muted-foreground">Window preset shortcuts are set in the preset manager. Mouse: wheel = slice, Ctrl+wheel = zoom, middle drag = pan, right drag = zoom.</p>
            </div>
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => s.resetShortcuts()}>
              <RotateCcw /> Restore default shortcuts
            </Button>
          </TabsContent>
          <TabsContent value="about" className="pt-3 text-xs leading-relaxed">
            <p className="font-semibold">CT Studio {__APP_VERSION__}</p>
            <p className="mt-1">
              A local, offline CT viewer and manual segmentation tool for research. All processing runs in this browser; no image, segmentation or setting is sent anywhere.
            </p>
            <p className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">
              Research use only. CT Studio is not a medical device and must not be used for clinical diagnosis or treatment decisions.
            </p>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
