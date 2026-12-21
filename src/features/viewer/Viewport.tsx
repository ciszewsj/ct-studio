import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ijkToWorld, linearIndex } from '@/core/geometry/geometry';
import type { Vec3 } from '@/core/geometry/mat';
import { zoomAt } from '@/core/geometry/viewTransform';
import { volumeRegistry } from '@/core/imaging/registry';
import { useHoverStore } from '@/stores/hover';
import { segmentationsOfVolume, useSegStore } from '@/stores/segmentation';
import { useStudyStore } from '@/stores/studies';
import { useToolStore } from '@/stores/tools';
import { type ToolId, useViewerStore } from '@/stores/viewer';
import { cn } from '@/utils/cn';
import { onLabelsChanged } from './renderBus';
import { beginStroke, cancelStroke, continueStroke, endStroke } from './tools/brushTool';
import { ViewportController } from './ViewportController';
import { ViewportOverlay } from './ViewportOverlay';

interface DragState {
  tool: ToolId;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  pointerId: number;
}

const controllers = new Map<string, ViewportController>();

/** Access to live controllers (tests, PNG export, maximise). */
export function getViewportController(vpId: string): ViewportController | undefined {
  return controllers.get(vpId);
}

export function Viewport({ vpId, className }: { vpId: string; className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const ctrlRef = useRef<ViewportController | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const hoverFrame = useRef(0);
  const [glError, setGlError] = useState<string | null>(null);
  const [glEpoch, setGlEpoch] = useState(0);

  const vp = useViewerStore((s) => s.viewports.find((v) => v.id === vpId)!);
  const isActive = useViewerStore((s) => s.activeViewportId === vpId);
  const crosshairVisible = useViewerStore((s) => s.crosshairVisible);
  const activeTool = useViewerStore((s) => s.activeTool);
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const cursor = useViewerStore((s) => (volumeId ? s.cursors[volumeId] : undefined));
  const segs = useSegStore(useShallow((s) => segmentationsOfVolume(s, volumeId)));
  const brushDiameter = useToolStore((s) => s.brush.diameterMm);
  const volume = volumeRegistry.get(volumeId);

  // create controller
  useEffect(() => {
    const canvas = canvasRef.current!;
    const overlay = overlayRef.current!;
    let ctrl: ViewportController;
    try {
      ctrl = new ViewportController(canvas, overlay);
    } catch (e) {
      setGlError(e instanceof Error ? e.message : String(e));
      return;
    }
    setGlError(null);
    ctrlRef.current = ctrl;
    controllers.set(vpId, ctrl);
    const ro = new ResizeObserver(() => {
      const r = containerRef.current!.getBoundingClientRect();
      ctrl.resize(r.width, r.height, window.devicePixelRatio || 1);
    });
    ro.observe(containerRef.current!);
    const off = onLabelsChanged((id, box) => ctrl.labelsChanged(id, box));
    const lost = (e: Event) => {
      e.preventDefault();
      setGlError('The GPU context was lost. Restoring…');
    };
    const restored = () => setGlEpoch((n) => n + 1);
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    return () => {
      ro.disconnect();
      off();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      controllers.delete(vpId);
      ctrl.dispose();
      ctrlRef.current = null;
    };
  }, [vpId, glEpoch]);

  // push state
  useEffect(() => {
    ctrlRef.current?.setState({
      volume: volume ?? null,
      view: vp.view,
      cursor: cursor ?? null,
      window: vp.window,
      colormap: vp.colormap,
      inverted: vp.inverted,
      transform: vp.transform,
      segmentations: segs,
      crosshairVisible,
      active: isActive,
    });
  }, [volume, vp, cursor, segs, crosshairVisible, isActive, glEpoch]);

  // wheel (non-passive so we can preventDefault)
  useEffect(() => {
    const el = containerRef.current!;
    const onWheel = (e: WheelEvent) => {
      const ctrl = ctrlRef.current;
      const vid = useStudyStore.getState().activeVolumeId;
      if (!ctrl || !ctrl.axes || !vid) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const vs = useViewerStore.getState();
      const v = vs.viewports.find((q) => q.id === vpId)!;
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * 0.0015);
        vs.setTransform(vpId, zoomAt(ctrl.size, v.transform, x, y, factor));
        return;
      }
      const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      const step = (delta > 0 ? 1 : -1) * (e.shiftKey ? 5 : 1);
      const cur = vs.cursors[vid];
      if (!cur) return;
      const next: Vec3 = [...cur] as Vec3;
      const n = ctrl.axes.normalAxis;
      next[n] = Math.max(0, Math.min(ctrl.axes.sliceCount - 1, cur[n] + step));
      if (next[n] !== cur[n]) vs.setCursor(vid, next);
      vs.setActiveViewport(vpId);
      updateHover(x, y);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [vpId]);

  // brush preview radius follows settings/tool
  useEffect(() => {
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    const brushing = activeTool === 'brush' || activeTool === 'eraser';
    ctrl.setPointer(ctrl.pointer, brushing ? brushDiameter / 2 : null);
  }, [activeTool, brushDiameter]);

  const local = (e: React.PointerEvent | PointerEvent) => {
    const r = containerRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function updateHover(x: number, y: number) {
    cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = requestAnimationFrame(() => {
      const ctrl = ctrlRef.current;
      const vol = volumeRegistry.get(useStudyStore.getState().activeVolumeId);
      if (!ctrl || !vol) return;
      const ijk = ctrl.voxelAt(x, y);
      if (!ijk) {
        useHoverStore.getState().set({ viewportId: vpId, ijk: null, world: null, value: null });
        return;
      }
      const value = vol.data[linearIndex(vol.geometry.dims, ijk[0], ijk[1], ijk[2])];
      useHoverStore.getState().set({ viewportId: vpId, ijk, world: ijkToWorld(vol.geometry, ijk), value });
    });
  }

  function setCursorAt(x: number, y: number) {
    const ctrl = ctrlRef.current;
    const vid = useStudyStore.getState().activeVolumeId;
    if (!ctrl || !vid) return;
    const ijk = ctrl.voxelAt(x, y);
    if (ijk) useViewerStore.getState().setCursor(vid, ijk);
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const vs = useViewerStore.getState();
    if (!isActive) vs.setActiveViewport(vpId);
    const ctrl = ctrlRef.current;
    if (!ctrl || !ctrl.axes || dragRef.current) return;
    const { x, y } = local(e);
    const tool: ToolId = e.button === 1 ? 'pan' : e.button === 2 ? 'zoom' : vs.activeTool;
    if (e.button > 2) return;
    if (tool === 'brush' || tool === 'eraser') {
      const p = ctrl.continuousIjkAt(x, y);
      if (!p || !beginStroke(tool === 'brush' ? 'paint' : 'erase', p, ctrl.axes.normalAxis)) return;
    } else if (tool === 'crosshair') {
      setCursorAt(x, y);
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    dragRef.current = { tool, startX: x, startY: y, lastX: x, lastY: y, pointerId: e.pointerId };
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    const { x, y } = local(e);
    const brushing = activeTool === 'brush' || activeTool === 'eraser';
    ctrl.setPointer({ x, y }, brushing ? brushDiameter / 2 : null);
    updateHover(x, y);
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId || !ctrl.axes) return;
    const vs = useViewerStore.getState();
    const v = vs.viewports.find((q) => q.id === vpId)!;
    const dx = x - d.lastX;
    const dy = y - d.lastY;
    switch (d.tool) {
      case 'crosshair':
        setCursorAt(x, y);
        break;
      case 'brush':
      case 'eraser': {
        const p = ctrl.continuousIjkAt(x, y);
        if (p) continueStroke(p);
        break;
      }
      case 'windowing': {
        const vol = volumeRegistry.get(useStudyStore.getState().activeVolumeId);
        const span = vol ? Math.max(1, vol.range[1] - vol.range[0]) : 2000;
        const sens = Math.max(0.25, span / 1500);
        vs.setWindow(vpId, { width: Math.max(1, v.window.width + dx * sens), level: v.window.level + dy * sens }, null);
        break;
      }
      case 'pan':
        vs.setTransform(vpId, { ...v.transform, panX: v.transform.panX + dx, panY: v.transform.panY + dy });
        break;
      case 'zoom': {
        const factor = Math.exp(-dy * 0.01);
        vs.setTransform(vpId, zoomAt(ctrl.size, v.transform, d.startX, d.startY, factor));
        break;
      }
    }
    d.lastX = x;
    d.lastY = y;
  };

  const finishDrag = (e: React.PointerEvent, cancelled = false) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (d.tool === 'brush' || d.tool === 'eraser') {
      if (cancelled) cancelStroke();
      else endStroke();
    }
    dragRef.current = null;
    try {
      (e.target as Element).releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };

  const cursorClass =
    activeTool === 'brush' || activeTool === 'eraser'
      ? 'cursor-none'
      : activeTool === 'pan'
        ? 'cursor-grab'
        : activeTool === 'zoom'
          ? 'cursor-zoom-in'
          : activeTool === 'windowing'
            ? 'cursor-ns-resize'
            : 'cursor-crosshair';

  return (
    <div
      ref={containerRef}
      data-testid={`viewport-${vpId}`}
      data-view={vp.view}
      className={cn('relative h-full w-full overflow-hidden bg-black outline-1 -outline-offset-1', isActive ? 'outline outline-primary/70' : 'outline outline-border', className)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <canvas
        ref={overlayRef}
        data-testid={`viewport-overlay-${vpId}`}
        className={cn('absolute inset-0 h-full w-full touch-none', cursorClass)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishDrag(e)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onPointerLeave={() => {
          ctrlRef.current?.setPointer(null, null);
          useHoverStore.getState().set({ viewportId: null, ijk: null, world: null, value: null });
        }}
        onDoubleClick={() => {
          if (useViewerStore.getState().activeTool !== 'brush' && useViewerStore.getState().activeTool !== 'eraser') useViewerStore.getState().toggleMaximize(vpId);
        }}
      />
      {glError ? (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-destructive">{glError}</div>
      ) : (
        <ViewportOverlay vpId={vpId} />
      )}
    </div>
  );
}
