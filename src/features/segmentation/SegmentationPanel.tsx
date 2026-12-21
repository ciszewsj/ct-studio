import { Brush, Download, Eraser, Save, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NumberField } from '@/components/ui/number-field';
import { Select } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { BUILTIN_TEMPLATES } from '@/core/segmentation/templates';
import { prettyCombo } from '@/features/settings/keys';
import { segmentationsOfVolume, useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { BRUSH_LIMITS, useToolStore } from '@/stores/tools';
import { useViewerStore } from '@/stores/viewer';
import { downloadBytes, pickFiles } from '@/utils/download';
import { errorMessage } from '@/utils/format';
import { uid } from '@/utils/id';
import { allTemplates, applyTemplate } from './service';
import { segmentsToItkSnapLabels, templateFromFile } from './itksnapIO';
import { serializeItkSnapLabels } from '@/core/segmentation/itksnap';

function H({ children }: { children: React.ReactNode }) {
  return <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</h3>;
}

export function SegmentationPanel() {
  const tool = useViewerStore((s) => s.activeTool);
  const brush = useToolStore((s) => s.brush);
  const setBrush = useToolStore.getState().setBrush;
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const segs = useSegStore(useShallow((s) => segmentationsOfVolume(s, volumeId)));
  const activeId = useSegStore((s) => (volumeId ? s.activeByVolume[volumeId] : null));
  const active = segs.find((m) => m.id === activeId);
  const shortcuts = useSettingsStore((s) => s.shortcuts);
  const customTemplates = useSettingsStore((s) => s.templates);
  const key = (id: string, def: string) => prettyCombo(id in shortcuts ? shortcuts[id] : def);

  const editableValue =
    brush.editable.kind === 'inside' ? `inside:${brush.editable.segmentationId}:${brush.editable.segmentId}` : brush.editable.kind;
  const editableOptions = [
    { value: 'everywhere', label: 'Everywhere' },
    { value: 'empty', label: 'Empty voxels only' },
    ...segs.flatMap((m) => m.segments.map((s) => ({ value: `inside:${m.id}:${s.id}`, label: `Inside ${m.name} › ${s.name}` }))),
  ];

  const saveTemplate = () => {
    if (!active) return;
    const t = { id: uid('tmpl'), name: active.name, segments: active.segments.map((s) => ({ id: s.id, name: s.name, color: s.color, opacity: s.opacity })) };
    useSettingsStore.getState().addTemplate(t);
    toast.success(`Saved class template "${t.name}".`);
  };

  const importTemplate = async () => {
    const [f] = await pickFiles({ accept: '.json,application/json,.txt,.label,.itksnap' });
    if (!f) return;
    try {
      const t = templateFromFile(f.name, await f.text());
      useSettingsStore.getState().addTemplate({ ...t, id: uid('tmpl') });
      toast.success(`Imported class template "${t.name}" (${t.segments.length} classes).`);
    } catch (e) {
      toast.error(`Template import failed: ${errorMessage(e)}`);
    }
  };

  return (
    <div className="flex flex-col gap-4 p-3" data-testid="segmentation-panel">
      <section className="flex flex-col gap-2">
        <H>Tools</H>
        <div className="flex gap-1">
          <Button size="sm" variant={tool === 'brush' ? 'default' : 'secondary'} onClick={() => useViewerStore.getState().setTool('brush')} data-testid="tool-brush-panel">
            <Brush /> Brush <span className="text-[10px] opacity-60">{key('tool.brush', 'B')}</span>
          </Button>
          <Button size="sm" variant={tool === 'eraser' ? 'default' : 'secondary'} onClick={() => useViewerStore.getState().setTool('eraser')}>
            <Eraser /> Eraser <span className="text-[10px] opacity-60">{key('tool.eraser', 'E')}</span>
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-2" data-testid="brush-options">
        <H>Brush</H>
        <div className="grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-2">
          <Label>Size</Label>
          <Slider aria-label="Brush size" min={BRUSH_LIMITS.min} max={50} step={0.5} value={[Math.min(50, brush.diameterMm)]} onValueChange={([v]) => setBrush({ diameterMm: v })} />
          <NumberField ariaLabel="Brush size (mm)" value={brush.diameterMm} min={BRUSH_LIMITS.min} max={BRUSH_LIMITS.max} step={0.5} suffix="mm" onChange={(v) => setBrush({ diameterMm: v })} />
        </div>
        <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
          <Label>Shape</Label>
          <div className="flex gap-1">
            <Button size="xs" variant={brush.shape === '2d' ? 'default' : 'secondary'} onClick={() => setBrush({ shape: '2d' })}>
              2D disc
            </Button>
            <Button size="xs" variant={brush.shape === '3d' ? 'default' : 'secondary'} onClick={() => setBrush({ shape: '3d' })}>
              3D sphere
            </Button>
            <span className="self-center text-[10px] text-muted-foreground">{key('brush.toggleShape', 'Shift+B')}</span>
          </div>
          <Label>Editable</Label>
          <Select
            ariaLabel="Editable area"
            value={editableOptions.some((o) => o.value === editableValue) ? editableValue : 'everywhere'}
            onValueChange={(v) => {
              if (v === 'everywhere' || v === 'empty') setBrush({ editable: { kind: v } });
              else {
                const [, segmentationId, segmentId] = v.split(':');
                setBrush({ editable: { kind: 'inside', segmentationId, segmentId: Number(segmentId) } });
              }
            }}
            options={editableOptions}
          />
        </div>
        <label className="flex items-center gap-2 text-xs">
          <Switch checked={brush.overwrite} onCheckedChange={(c) => setBrush({ overwrite: c })} aria-label="Overwrite other segments" />
          Paint over other segments (locked ones stay protected)
        </label>
        <label className="flex items-center gap-2 text-xs">
          <Switch checked={brush.eraseAll} onCheckedChange={(c) => setBrush({ eraseAll: c })} aria-label="Eraser removes all segments" />
          Eraser removes all segments (not only the active one)
        </label>
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2">
          <label className="flex items-center gap-2 text-xs">
            <Switch
              checked={brush.intensityRange.enabled}
              onCheckedChange={(c) => setBrush({ intensityRange: { ...brush.intensityRange, enabled: c } })}
              aria-label="Restrict to HU range"
            />
            Restrict to HU range (Smart Brush)
          </label>
          <div className="grid grid-cols-[2.5rem_1fr_2.5rem_1fr] items-center gap-1.5">
            <Label>Min</Label>
            <NumberField ariaLabel="Brush minimum HU" disabled={!brush.intensityRange.enabled} value={brush.intensityRange.min} onChange={(v) => setBrush({ intensityRange: { ...brush.intensityRange, min: v } })} suffix="HU" />
            <Label>Max</Label>
            <NumberField ariaLabel="Brush maximum HU" disabled={!brush.intensityRange.enabled} value={brush.intensityRange.max} onChange={(v) => setBrush({ intensityRange: { ...brush.intensityRange, max: v } })} suffix="HU" />
          </div>
          <p className="text-[10px] text-muted-foreground">Only voxels whose intensity lies in the range are painted or erased.</p>
        </div>
        <p className="text-[10px] text-muted-foreground">
          Size is a physical diameter; anisotropic voxels are handled. {key('brush.smaller', '[')} / {key('brush.larger', ']')} change size.
        </p>
      </section>

      {active ? (
        <section className="flex flex-col gap-2" data-testid="seg-display-options">
          <H>Display — {active.name}</H>
          <div className="grid grid-cols-[4.5rem_1fr_2.5rem] items-center gap-2">
            <Label>Opacity</Label>
            <Slider aria-label="Segmentation opacity" min={0} max={1} step={0.05} value={[active.opacity]} onValueChange={([v]) => useSegStore.getState().update(active.id, { opacity: v })} />
            <span className="text-right text-[11px] tabular-nums">{Math.round(active.opacity * 100)}%</span>
            <Label>Outline</Label>
            <Switch checked={active.outline} onCheckedChange={(c) => useSegStore.getState().update(active.id, { outline: c })} aria-label="Outline only" />
            <span />
            <Label>Thickness</Label>
            <Slider aria-label="Outline thickness" min={1} max={6} step={1} disabled={!active.outline} value={[active.outlineThickness]} onValueChange={([v]) => useSegStore.getState().update(active.id, { outlineThickness: v })} />
            <span className="text-right text-[11px] tabular-nums">{active.outlineThickness}px</span>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={active.showOnlyActive} onCheckedChange={(c) => useSegStore.getState().update(active.id, { showOnlyActive: c })} aria-label="Show only the active segment" />
            Show only the active segment
          </label>
        </section>
      ) : null}

      <section className="flex flex-col gap-2">
        <H>Class templates</H>
        <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
          <Label>Default</Label>
          <Select
            ariaLabel="Default template"
            value={useSettingsStore.getState().defaultTemplateId}
            onValueChange={(v) => useSettingsStore.getState().set({ defaultTemplateId: v })}
            options={allTemplates().map((t) => ({ value: t.id, label: t.name }))}
          />
        </div>
        {active ? (
          <div className="flex flex-wrap gap-1">
            <Select ariaLabel="Apply template" placeholder="Apply names/colours from…" value={undefined} onValueChange={(v) => applyTemplate(active.id, v)} options={allTemplates().map((t) => ({ value: t.id, label: t.name }))} />
          </div>
        ) : null}
        <div className="flex flex-wrap gap-1">
          <Button size="xs" variant="secondary" disabled={!active} onClick={saveTemplate}>
            <Save /> Save classes as template
          </Button>
          <Button size="xs" variant="ghost" onClick={importTemplate}>
            <Upload /> Import
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!active}
            onClick={() =>
              active &&
              downloadBytes(
                `${active.name.replace(/[^\w-]+/g, '_')}_classes.json`,
                JSON.stringify({ name: active.name, segments: active.segments.map((s) => ({ id: s.id, name: s.name, color: s.color, opacity: s.opacity })) }, null, 2),
                'application/json',
              )
            }
          >
            <Download /> Export
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!active}
            title="ITK-SNAP Label Description File (Segmentation → Import Label Descriptions in ITK-SNAP)"
            onClick={() => active && downloadBytes(`${active.name.replace(/[^\w-]+/g, '_')}_itksnap_labels.txt`, serializeItkSnapLabels(segmentsToItkSnapLabels(active.segments)), 'text/plain')}
          >
            <Download /> ITK-SNAP labels
          </Button>
        </div>
        <p className="text-[10px] text-muted-foreground">Import accepts CT Studio templates (.json), ITK-SNAP label files (.txt) and ITK-SNAP workspaces (.itksnap).</p>
        {customTemplates.length ? (
          <ul className="flex flex-col gap-0.5">
            {customTemplates.map((t) => (
              <li key={t.id} className="flex items-center justify-between text-[11px]">
                <span>
                  {t.name} <span className="text-muted-foreground">({t.segments.length})</span>
                </span>
                <Button size="xs" variant="ghost" onClick={() => useSettingsStore.getState().removeTemplate(t.id)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[10px] text-muted-foreground">Built-in: {BUILTIN_TEMPLATES.map((t) => t.name).join(', ')}.</p>
        )}
      </section>
    </div>
  );
}
