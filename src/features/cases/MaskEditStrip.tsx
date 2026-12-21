import { Brush, Crosshair, Eraser, Eye, EyeOff, Target } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { findSectionCentre } from '@/features/viewer/navigation';
import { useSegStore } from '@/stores/segmentation';
import { BRUSH_LIMITS, useToolStore } from '@/stores/tools';
import { useViewerStore } from '@/stores/viewer';
import { cn } from '@/utils/cn';

/**
 * Everything needed to correct a case mask without leaving the Case tab: which label to paint,
 * brush / eraser and their size, how the mask is shown.
 */
export function MaskEditStrip({ segId, k }: { segId: string; k: (id: string) => string }) {
  const seg = useSegStore(
    useShallow((s) => {
      const m = s.segmentations[segId];
      return m ? { segments: m.segments, active: m.activeSegmentId, opacity: m.opacity, outline: m.outline, visible: m.visible } : null;
    }),
  );
  const tool = useViewerStore((s) => s.activeTool);
  const size = useToolStore((s) => s.brush.diameterMm);
  const shape = useToolStore((s) => s.brush.shape);
  if (!seg) return null;
  const st = useSegStore.getState();
  const setTool = useViewerStore.getState().setTool;
  const sliderMax = 30;

  return (
    <section className="flex flex-col gap-2" data-testid="mask-edit">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Edit mask</h3>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Label to paint">
        {seg.segments.map((s, i) => {
          const on = seg.active === s.id;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              title={`Paint label ${s.id} (${k(`segment.select.${i + 1}`)})`}
              onClick={() => st.setActiveSegment(segId, s.id)}
              data-testid={`edit-label-${s.id}`}
              className={cn('flex min-w-0 flex-1 items-center gap-1.5 rounded-md border px-2 py-1 text-left text-[11px]', on ? 'border-primary bg-primary/15' : 'border-border hover:bg-accent')}
            >
              <span className="inline-block size-3 shrink-0 rounded-sm" style={{ background: s.color, opacity: s.visible ? 1 : 0.35 }} />
              <span className="truncate">
                {s.id}. {s.name}
              </span>
              <span className="ml-auto text-[10px] text-muted-foreground">{k(`segment.select.${i + 1}`)}</span>
            </button>
          );
        })}
      </div>
      <div className="flex gap-1">
        {(
          [
            { id: 'crosshair', label: 'Navigate', icon: Crosshair, key: 'tool.crosshair' },
            { id: 'brush', label: 'Brush', icon: Brush, key: 'tool.brush' },
            { id: 'eraser', label: 'Eraser', icon: Eraser, key: 'tool.eraser' },
          ] as const
        ).map((t) => (
          <Button key={t.id} size="sm" variant={tool === t.id ? 'default' : 'secondary'} className="flex-1" onClick={() => setTool(t.id)} title={`${t.label} (${k(t.key)})`} data-testid={`edit-tool-${t.id}`}>
            <t.icon /> {t.label}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-[3.2rem_1fr_3.4rem] items-center gap-2 text-[11px]">
        <span className="text-muted-foreground">Size</span>
        <Slider aria-label="Brush size" min={BRUSH_LIMITS.min} max={sliderMax} step={0.5} value={[Math.min(size, sliderMax)]} onValueChange={([v]) => useToolStore.getState().setBrush({ diameterMm: v })} />
        <span className="text-right tabular-nums">
          {size} mm
        </span>
        <span className="text-muted-foreground">Shape</span>
        <div className="col-span-2 flex items-center gap-1">
          {(['2d', '3d'] as const).map((sh) => (
            <Button key={sh} size="xs" variant={shape === sh ? 'default' : 'secondary'} onClick={() => useToolStore.getState().setBrush({ shape: sh })}>
              {sh === '2d' ? '2D disc' : '3D sphere'}
            </Button>
          ))}
          <span className="ml-auto text-[10px] text-muted-foreground">
            {k('brush.smaller')} / {k('brush.larger')} size
          </span>
        </div>
        <span className="text-muted-foreground">Opacity</span>
        <Slider aria-label="Mask opacity" min={0} max={1} step={0.05} value={[seg.opacity]} onValueChange={([v]) => st.update(segId, { opacity: v })} />
        <span className="text-right tabular-nums">{Math.round(seg.opacity * 100)}%</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        <label className="flex items-center gap-1.5">
          <Switch checked={seg.outline} onCheckedChange={(c) => st.update(segId, { outline: c })} aria-label="Outline only" /> Outline <span className="text-[10px] text-muted-foreground">{k('seg.toggleOutline')}</span>
        </label>
        <button type="button" className="flex items-center gap-1 hover:text-foreground" onClick={() => st.update(segId, { visible: !seg.visible })} data-testid="edit-mask-visible">
          {seg.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5 text-amber-300" />} {seg.visible ? 'Mask shown' : 'Mask hidden'} <span className="text-[10px] text-muted-foreground">{k('seg.toggleVisibility')}</span>
        </button>
        <button type="button" className="ml-auto flex items-center gap-1 text-primary hover:underline" onClick={() => findSectionCentre()} title="Centre of the mask on the slice of the active view">
          <Target className="size-3.5" /> Find centre <span className="text-[10px] text-muted-foreground">{k('view.gotoMask')}</span>
        </button>
      </div>
    </section>
  );
}
