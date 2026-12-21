import { Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ijkToWorld, lpsToRas } from '@/core/geometry/geometry';
import { computeViewAxes } from '@/core/geometry/view';
import { volumeRegistry } from '@/core/imaging/registry';
import { labelMapRegistry } from '@/core/segmentation/registry';
import { useHistoryStore } from '@/stores/history';
import { useHoverStore } from '@/stores/hover';
import { useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { useToolStore } from '@/stores/tools';
import { useViewerStore } from '@/stores/viewer';
import { formatBytes, formatNumber } from '@/utils/format';

function useMemoryReadout() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  const data = volumeRegistry.totalBytes() + labelMapRegistry.totalBytes() + useHistoryStore.getState().totalBytes;
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  return { data, heap };
}

function Item({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <span className="flex items-center gap-1 whitespace-nowrap" data-testid={testId}>
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums text-foreground/90">{children}</span>
    </span>
  );
}

export function StatusBar() {
  const hover = useHoverStore();
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const info = useStudyStore((s) => s.volumes.find((v) => v.id === s.activeVolumeId));
  const tasks = useStudyStore((s) => s.tasks);
  const cursor = useViewerStore((s) => (volumeId ? s.cursors[volumeId] : undefined));
  const vp = useViewerStore((s) => s.viewports.find((v) => v.id === s.activeViewportId)!);
  const tool = useViewerStore((s) => s.activeTool);
  const brush = useToolStore((s) => s.brush);
  const coord = useSettingsStore((s) => s.coordinateSystem);
  const seg = useSegStore(
    useShallow((s) => {
      const id = volumeId ? s.activeByVolume[volumeId] : null;
      const m = id ? s.segmentations[id] : undefined;
      const sg = m?.segments.find((x) => x.id === m.activeSegmentId);
      return m ? { name: sg?.name ?? '—', color: sg?.color ?? '#777', id: sg?.id } : null;
    }),
  );
  const mem = useMemoryReadout();

  const ijk = hover.ijk ?? cursor ?? null;
  const world = hover.world ?? (info && cursor ? ijkToWorld(info.geometry, cursor) : null);
  const shownWorld = world ? (coord === 'RAS' ? lpsToRas(world) : world) : null;
  let value = hover.value;
  if (!hover.ijk && cursor) {
    const vol = volumeRegistry.get(volumeId);
    if (vol) value = vol.data[cursor[0] + vol.geometry.dims[0] * (cursor[1] + vol.geometry.dims[1] * cursor[2])];
  }
  const axes = info ? computeViewAxes(info.geometry, vp.view) : null;

  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 overflow-hidden border-t border-border bg-card px-3 text-[11px]" data-testid="status-bar">
      {info ? (
        <>
          <Item label="Voxel" testId="status-voxel">
            {ijk ? ijk.join(', ') : '—'}
          </Item>
          <Item label={`${coord} mm`}>{shownWorld ? shownWorld.map((v) => formatNumber(v, 1)).join(', ') : '—'}</Item>
          <Item label={info.unit === 'HU' ? 'HU' : 'Value'} testId="status-value">
            {value !== null && value !== undefined ? formatNumber(value, 1) : '—'}
          </Item>
          {axes && cursor ? (
            <Item label="Slice">
              {cursor[axes.normalAxis] + 1}/{axes.sliceCount} ({vp.view})
            </Item>
          ) : null}
        </>
      ) : (
        <span className="text-muted-foreground">No volume loaded — drop files anywhere or use Open.</span>
      )}
      {seg ? (
        <span className="flex items-center gap-1 whitespace-nowrap">
          <span className="text-muted-foreground">Segment</span>
          <span className="inline-block size-2 rounded-sm" style={{ background: seg.color }} />
          <span>
            {seg.name}
            {seg.id !== undefined ? ` (#${seg.id})` : ''}
          </span>
        </span>
      ) : null}
      {tool === 'brush' || tool === 'eraser' ? (
        <Item label={tool === 'brush' ? 'Brush' : 'Eraser'}>
          {formatNumber(brush.diameterMm, 1)} mm {brush.shape.toUpperCase()}
          {brush.intensityRange.enabled ? ` · ${brush.intensityRange.min}…${brush.intensityRange.max} HU` : ''}
        </Item>
      ) : null}
      <div className="flex-1" />
      {tasks.map((t) => (
        <span key={t.id} className="flex items-center gap-1.5 whitespace-nowrap text-primary" data-testid="task">
          <Loader2 className="size-3 animate-spin" />
          {t.label}
          {t.total > 1 ? (
            <span className="flex items-center gap-1">
              <span className="relative h-1.5 w-24 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuemin={0} aria-valuemax={t.total} aria-valuenow={t.done} aria-label={t.label}>
                <span className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width]" style={{ width: `${Math.min(100, (t.done / t.total) * 100)}%` }} />
              </span>
              <span className="tabular-nums">{Math.round((t.done / t.total) * 100)}%</span>
            </span>
          ) : null}
          {t.message ? <span className="text-muted-foreground">{t.message}</span> : null}
          <button type="button" aria-label={`Cancel ${t.label}`} className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={t.cancel}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <Item label="Memory" testId="memory">
        {formatBytes(mem.data)}
        {mem.heap ? ` · heap ${formatBytes(mem.heap.usedJSHeapSize)}` : ''}
      </Item>
      <span className="text-muted-foreground">Offline · local only</span>
    </footer>
  );
}
