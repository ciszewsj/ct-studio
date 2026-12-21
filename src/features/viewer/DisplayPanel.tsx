import { FlipHorizontal2, FlipVertical2, RefreshCcw, RotateCcw, RotateCw, Save, Star } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { orientationCode, obliquityDegrees } from '@/core/geometry/orientation';
import { type ViewType, VIEW_TYPES } from '@/core/geometry/view';
import { volumeRegistry } from '@/core/imaging/registry';
import { COLORMAPS, type ColormapId, colormapCss } from '@/core/rendering/colormaps';
import { prettyCombo } from '@/features/settings/keys';
import { type PresetDraft, PresetEditorDialog } from '@/features/windowing/PresetEditorDialog';
import { WindowControls } from '@/features/windowing/WindowControls';
import { usePresetStore } from '@/stores/presets';
import { useStudyStore } from '@/stores/studies';
import { useViewerStore } from '@/stores/viewer';
import { cn } from '@/utils/cn';
import { formatBytes } from '@/utils/format';

const VIEW_LABEL: Record<ViewType, string> = { axial: 'Axial', coronal: 'Coronal', sagittal: 'Sagittal' };

export function DisplayPanel() {
  const vpId = useViewerStore((s) => s.activeViewportId);
  const vp = useViewerStore((s) => s.viewports.find((v) => v.id === s.activeViewportId)!);
  const sync = useViewerStore((s) => s.windowSync);
  const crosshair = useViewerStore((s) => s.crosshairVisible);
  const presets = usePresetStore((s) => s.presets);
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const info = useStudyStore((s) => s.volumes.find((v) => v.id === s.activeVolumeId));
  const vol = volumeRegistry.get(volumeId);
  const [editor, setEditor] = useState<PresetDraft | null>(null);
  const vs = useViewerStore.getState();
  const range: [number, number] = vol?.range ?? [-1024, 3071];
  const favorites = presets.filter((p) => p.favorite);

  return (
    <div className="flex flex-col gap-4 p-3" data-testid="display-panel">
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Window</h3>
          <span className="text-[10px] text-muted-foreground">{sync ? 'all views' : `${VIEW_LABEL[vp.view]} view`}</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {favorites.map((p) => (
            <Button key={p.id} size="xs" variant={vp.presetId === p.id ? 'default' : 'secondary'} title={p.shortcut ? `${p.name} (${prettyCombo(p.shortcut)})` : p.name} disabled={!vol} onClick={() => vs.applyPreset(p, range, vpId)}>
              {p.name}
            </Button>
          ))}
        </div>
        <Select
          ariaLabel="All window presets"
          placeholder="All presets…"
          value={vp.presetId ?? undefined}
          disabled={!vol}
          onValueChange={(id) => {
            const p = presets.find((x) => x.id === id);
            if (p) vs.applyPreset(p, range, vpId);
          }}
          options={presets.map((p) => ({ value: p.id, label: <span className="flex items-center gap-1.5">{p.favorite ? <Star className="size-3 fill-amber-400 text-amber-400" /> : <span className="w-3" />}{p.name}</span> }))}
        />
        <WindowControls value={vp.window} onChange={(w) => vs.setWindow(vpId, w, null)} range={range} histogram={vol?.histogram} disabled={!vol} />
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={sync} onCheckedChange={(c) => vs.setWindowSync(c)} aria-label="Synchronise window across views" />
            Same window in all views
          </label>
          <Button
            size="xs"
            variant="outline"
            disabled={!vol}
            onClick={() => setEditor({ name: 'New preset', window: { ...vp.window }, colorMap: vp.colormap, inverted: vp.inverted, favorite: true, isDefault: false })}
          >
            <Save /> Save as preset
          </Button>
        </div>
        <div className="grid grid-cols-[5rem_1fr] items-center gap-2">
          <Label>Colour map</Label>
          <Select
            ariaLabel="Colour map"
            value={vp.colormap}
            onValueChange={(v) => vs.setColormap(vpId, v as ColormapId)}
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
          <Label>Invert</Label>
          <Switch checked={vp.inverted} onCheckedChange={(c) => vs.setInverted(vpId, c)} aria-label="Invert grayscale" />
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">View</h3>
        <div className="grid grid-cols-[5rem_1fr] items-center gap-2">
          <Label>Orientation</Label>
          <div className="flex gap-1">
            {VIEW_TYPES.map((v) => (
              <Button key={v} size="xs" variant={vp.view === v ? 'default' : 'secondary'} onClick={() => vs.setViewportView(vpId, v)}>
                {VIEW_LABEL[v]}
              </Button>
            ))}
          </div>
          <Label>Transform</Label>
          <div className="flex gap-1">
            <Button size="icon-xs" variant="secondary" aria-label="Rotate left" title="Rotate 90° left" onClick={() => vs.rotate(vpId, -1)}>
              <RotateCcw />
            </Button>
            <Button size="icon-xs" variant="secondary" aria-label="Rotate right" title="Rotate 90° right" onClick={() => vs.rotate(vpId, 1)}>
              <RotateCw />
            </Button>
            <Button size="icon-xs" variant="secondary" aria-label="Flip horizontally" title="Flip horizontally" onClick={() => vs.flip(vpId, 'h')}>
              <FlipHorizontal2 />
            </Button>
            <Button size="icon-xs" variant="secondary" aria-label="Flip vertically" title="Flip vertically" onClick={() => vs.flip(vpId, 'v')}>
              <FlipVertical2 />
            </Button>
            <Button size="xs" variant="secondary" onClick={() => vs.resetView(vpId)}>
              <RefreshCcw /> Reset
            </Button>
          </div>
          <Label>Crosshair</Label>
          <Switch checked={crosshair} onCheckedChange={() => vs.toggleCrosshair()} aria-label="Show crosshair" />
        </div>
        <p className="text-[10px] leading-relaxed text-muted-foreground">
          Views show the volume's voxel grid in the nearest anatomical orientation (radiological convention: patient left on screen right). Rotations and flips change only the display.
        </p>
      </section>

      {info ? (
        <section className="flex flex-col gap-1" data-testid="volume-info">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Volume</h3>
          <dl className="grid grid-cols-[6rem_1fr] gap-x-2 gap-y-0.5 text-[11px]">
            <dt className="text-muted-foreground">Name</dt>
            <dd className="truncate">{info.name}</dd>
            <dt className="text-muted-foreground">Source</dt>
            <dd className="truncate">{info.source.kind === 'dicom' ? `DICOM ${info.source.modality}, ${info.source.sliceCount} slices` : 'fileName' in info.source ? info.source.fileName : info.source.kind}</dd>
            <dt className="text-muted-foreground">Dimensions</dt>
            <dd>{info.geometry.dims.join(' × ')}</dd>
            <dt className="text-muted-foreground">Spacing (mm)</dt>
            <dd>{info.geometry.spacing.map((s) => s.toFixed(4)).join(' × ')}</dd>
            <dt className="text-muted-foreground">Origin (LPS)</dt>
            <dd>{info.geometry.origin.map((s) => s.toFixed(3)).join(', ')}</dd>
            <dt className="text-muted-foreground">Orientation</dt>
            <dd>
              {orientationCode(info.geometry.direction)}
              {obliquityDegrees(info.geometry.direction) > 0.01 ? ` (oblique ${obliquityDegrees(info.geometry.direction).toFixed(2)}°)` : ''}
            </dd>
            <dt className="text-muted-foreground">Direction</dt>
            <dd className="font-mono text-[10px]">
              {[0, 1, 2].map((r) => (
                <div key={r}>{info.geometry.direction.slice(r * 3, r * 3 + 3).map((v) => (v >= 0 ? ' ' : '') + v.toFixed(4)).join(' ')}</div>
              ))}
            </dd>
            <dt className="text-muted-foreground">Values</dt>
            <dd>
              {info.range[0]} … {info.range[1]} {info.unit} ({info.dataType})
            </dd>
            <dt className="text-muted-foreground">Memory</dt>
            <dd>{formatBytes(info.byteLength)}</dd>
          </dl>
          {info.warnings.length ? (
            <ul className="mt-1 flex flex-col gap-1">
              {info.warnings.map((w, i) => (
                <li key={i} className={cn('rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200')}>
                  {w}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      <PresetEditorDialog open={editor !== null} onOpenChange={(o) => !o && setEditor(null)} initial={editor} />
    </div>
  );
}
