import { Maximize2, Minimize2, RotateCw, FlipHorizontal2, RefreshCcw, LocateFixed, Target } from 'lucide-react';
import { centerViews, findSectionCentre } from './navigation';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ijkToWorld, lpsToRas } from '@/core/geometry/geometry';
import type { Vec3 } from '@/core/geometry/mat';
import { type ViewType, VIEW_TYPES, computeViewAxes, markerForDisplayDirection } from '@/core/geometry/view';
import { applyDir2h, screenToDisplayMatrix } from '@/core/geometry/viewTransform';
import { volumeRegistry } from '@/core/imaging/registry';
import { useHoverStore } from '@/stores/hover';
import { usePresetStore } from '@/stores/presets';
import { useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { useViewerStore } from '@/stores/viewer';
import { formatNumber } from '@/utils/format';
import { getViewportController } from './Viewport';

const VIEW_LABEL: Record<ViewType, string> = { axial: 'Axial', coronal: 'Coronal', sagittal: 'Sagittal' };

function fmt3(v: Vec3, d = 1): string {
  return v.map((x) => formatNumber(Math.round(x * 10 ** d) / 10 ** d, d)).join(', ');
}

function SliceIndicator({ vpId, slice, count, normalAxis }: { vpId: string; slice: number; count: number; normalAxis: number }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const go = () => {
    const n = Number(text);
    const vid = useStudyStore.getState().activeVolumeId;
    if (vid && Number.isInteger(n) && n >= 1 && n <= count) {
      const cur = useViewerStore.getState().cursors[vid];
      if (cur) {
        const next = [...cur] as Vec3;
        next[normalAxis] = n - 1;
        useViewerStore.getState().setCursor(vid, next);
      }
    }
    setEditing(false);
  };
  if (editing) {
    return (
      <input
        autoFocus
        aria-label="Go to slice"
        className="pointer-events-auto w-14 rounded border border-primary bg-black/80 px-1 text-[11px] text-white outline-none"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') go();
          if (e.key === 'Escape') setEditing(false);
        }}
        onBlur={go}
      />
    );
  }
  return (
    <button
      type="button"
      data-testid={`slice-indicator-${vpId}`}
      title="Click to go to a slice number"
      className="pointer-events-auto rounded px-0.5 hover:bg-white/10"
      onClick={() => {
        setText(String(slice + 1));
        setEditing(true);
      }}
    >
      Slice {slice + 1} / {count}
    </button>
  );
}

export function ViewportOverlay({ vpId }: { vpId: string }) {
  const vp = useViewerStore((s) => s.viewports.find((v) => v.id === vpId)!);
  const maximized = useViewerStore((s) => s.maximizedId === vpId);
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const info = useStudyStore((s) => s.volumes.find((v) => v.id === volumeId));
  const cursor = useViewerStore((s) => (volumeId ? s.cursors[volumeId] : undefined));
  const hover = useHoverStore(useShallow((s) => (s.viewportId === vpId ? { ijk: s.ijk, world: s.world, value: s.value } : null)));
  const coord = useSettingsStore((s) => s.coordinateSystem);
  const presetName = usePresetStore((s) => s.presets.find((p) => p.id === vp.presetId)?.name);
  const activeSeg = useSegStore(
    useShallow((s) => {
      const id = volumeId ? s.activeByVolume[volumeId] : null;
      const m = id ? s.segmentations[id] : undefined;
      if (!m) return null;
      const seg = m.segments.find((x) => x.id === m.activeSegmentId);
      return { name: m.name, segment: seg?.name ?? '—', color: seg?.color ?? '#888', hidden: !m.visible };
    }),
  );
  const vs = useViewerStore.getState();

  if (!info) {
    return (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="text-[11px] text-muted-foreground/60">{VIEW_LABEL[vp.view]}</span>
      </div>
    );
  }
  const axes = computeViewAxes(info.geometry, vp.view);
  const slice = cursor ? cursor[axes.normalAxis] : 0;
  const ctrl = getViewportController(vpId);
  const size = ctrl?.size ?? { width: 1, height: 1 };
  const inv = screenToDisplayMatrix(size, { width: axes.width, height: axes.height, pixelSpacing: axes.pixelSpacing }, vp.transform);
  const marker = (sx: number, sy: number) => {
    const [dx, dy] = applyDir2h(inv, sx, sy);
    return markerForDisplayDirection(info.geometry, axes, dx, dy);
  };
  const shownIjk = hover?.ijk ?? cursor ?? null;
  const vol = volumeRegistry.get(volumeId);
  let shownValue: number | null = hover?.value ?? null;
  if (!hover?.ijk && cursor && vol) shownValue = vol.data[cursor[0] + vol.geometry.dims[0] * (cursor[1] + vol.geometry.dims[1] * cursor[2])];
  const worldLps = hover?.world ?? (cursor ? ijkToWorld(info.geometry, cursor) : null);
  const world = worldLps ? (coord === 'RAS' ? lpsToRas(worldLps) : worldLps) : null;
  const zoomPct = Math.round(vp.transform.zoom * 100);

  return (
    <div className="pointer-events-none absolute inset-0 select-none font-mono text-[11px] leading-4 text-slate-200 [text-shadow:0_0_3px_#000,0_0_2px_#000]">
      {/* top-left */}
      <div className="absolute left-2 top-1.5 flex flex-col items-start">
        <div className="pointer-events-auto flex items-center gap-1">
          <select
            aria-label="View orientation"
            data-testid={`view-select-${vpId}`}
            className="rounded bg-black/50 px-1 py-0.5 font-sans text-[11px] font-semibold text-primary outline-none hover:bg-black/80"
            value={vp.view}
            onChange={(e) => vs.setViewportView(vpId, e.target.value as ViewType)}
          >
            {VIEW_TYPES.map((v) => (
              <option key={v} value={v}>
                {VIEW_LABEL[v]}
              </option>
            ))}
          </select>
        </div>
        <SliceIndicator vpId={vpId} slice={slice} count={axes.sliceCount} normalAxis={axes.normalAxis} />
        <span className="text-slate-400">{info.name}</span>
      </div>
      {/* top-right */}
      <div className="absolute right-2 top-1.5 flex flex-col items-end">
        <div className="pointer-events-auto mb-0.5 flex gap-0.5 opacity-80 transition-opacity hover:opacity-100">
          <button type="button" title="Rotate 90°" className="rounded p-0.5 hover:bg-white/15" onClick={() => vs.rotate(vpId, 1)}>
            <RotateCw className="size-3.5" />
          </button>
          <button type="button" title="Flip horizontally" className="rounded p-0.5 hover:bg-white/15" onClick={() => vs.flip(vpId, 'h')}>
            <FlipHorizontal2 className="size-3.5" />
          </button>
          <button type="button" title="Centre this view on the crosshair (X centres all views)" aria-label="Centre view on crosshair" data-testid={`center-${vpId}`} className="rounded p-0.5 hover:bg-white/15" onClick={() => centerViews(vpId)}>
            <LocateFixed className="size-3.5" />
          </button>
          <button type="button" title="Find centre: centre of the mask on this slice; the view zooms to it, the other views follow (G)" aria-label="Find mask centre on this slice" data-testid={`find-centre-${vpId}`} className="rounded p-0.5 hover:bg-white/15" onClick={() => findSectionCentre(vpId)}>
            <Target className="size-3.5" />
          </button>
          <button type="button" title="Reset view (R)" className="rounded p-0.5 hover:bg-white/15" onClick={() => vs.resetView(vpId)}>
            <RefreshCcw className="size-3.5" />
          </button>
          <button type="button" title={maximized ? 'Restore layout (Space)' : 'Maximise (Space)'} className="rounded p-0.5 hover:bg-white/15" onClick={() => vs.toggleMaximize(vpId)}>
            {maximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>
        </div>
        <span data-testid={`window-readout-${vpId}`}>
          W {formatNumber(vp.window.width, 0)} L {formatNumber(vp.window.level, 0)}
        </span>
        {presetName ? <span className="text-slate-400">{presetName}</span> : null}
        <span className="text-slate-400">Zoom {zoomPct}%</span>
      </div>
      {/* bottom-left */}
      <div className="absolute bottom-1.5 left-2 flex flex-col" data-testid={`readout-${vpId}`}>
        {shownIjk ? <span>Voxel ({shownIjk.join(', ')})</span> : <span className="text-slate-500">outside image</span>}
        {world ? (
          <span>
            {coord} ({fmt3(world)}) mm
          </span>
        ) : null}
        {shownValue !== null ? (
          <span data-testid={`value-${vpId}`}>
            {info.unit === 'HU' ? 'HU' : 'Value'} {formatNumber(shownValue, 1)}
          </span>
        ) : null}
      </div>
      {/* bottom-right */}
      {activeSeg ? (
        <div className="absolute bottom-1.5 right-2 flex flex-col items-end">
          <span className={activeSeg.hidden ? 'text-slate-500 line-through' : ''}>{activeSeg.name}</span>
          <span className="flex items-center gap-1">
            <span className="inline-block size-2 rounded-sm" style={{ background: activeSeg.color }} />
            {activeSeg.segment}
          </span>
        </div>
      ) : null}
      {/* orientation markers */}
      <span className="absolute left-1/2 top-1 -translate-x-1/2 font-sans text-xs font-semibold text-amber-300/90">{marker(0, -1)}</span>
      <span className="absolute bottom-1 left-1/2 -translate-x-1/2 font-sans text-xs font-semibold text-amber-300/90">{marker(0, 1)}</span>
      <span className="absolute left-1 top-1/2 -translate-y-1/2 font-sans text-xs font-semibold text-amber-300/90">{marker(-1, 0)}</span>
      <span className="absolute right-1 top-1/2 -translate-y-1/2 font-sans text-xs font-semibold text-amber-300/90">{marker(1, 0)}</span>
    </div>
  );
}
