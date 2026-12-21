import type { Vec3 } from '@/core/geometry/mat';
import { type ViewAxes, computeViewAxes, displayToContinuousIjk, ijkToDisplay } from '@/core/geometry/view';
import {
  type Mat2h,
  type ViewTransformState,
  apply2h,
  displayToScreenMatrix,
  pixelsPerMm,
  screenToDisplayMatrix,
} from '@/core/geometry/viewTransform';
import type { ViewType } from '@/core/geometry/view';
import { extractSlice } from '@/core/imaging/slice';
import type { Volume } from '@/core/imaging/volume';
import { type ColormapId, colormapLut } from '@/core/rendering/colormaps';
import { SliceRenderer } from '@/core/rendering/sliceRenderer';
import type { Box3 } from '@/core/segmentation/brush';
import { type SegmentationMeta, hexToRgb } from '@/core/segmentation/model';
import { labelMapRegistry } from '@/core/segmentation/registry';

export interface ViewportRenderState {
  volume: Volume | null;
  view: ViewType;
  cursor: Vec3 | null;
  window: { width: number; level: number };
  colormap: ColormapId;
  inverted: boolean;
  transform: ViewTransformState;
  segmentations: SegmentationMeta[];
  crosshairVisible: boolean;
  active: boolean;
}

interface LabelCache {
  buffer: Uint8Array;
  key: string;
  paletteKey: string;
}

/** Palette: per label RGBA, alpha = opacity × global opacity × visibility. */
export function buildPalette(m: SegmentationMeta): Uint8Array {
  const p = new Uint8Array(256 * 4);
  if (!m.visible) return p;
  for (const s of m.segments) {
    if (!s.visible) continue;
    if (m.showOnlyActive && s.id !== m.activeSegmentId) continue;
    const [r, g, b] = hexToRgb(s.color);
    p[s.id * 4] = r;
    p[s.id * 4 + 1] = g;
    p[s.id * 4 + 2] = b;
    p[s.id * 4 + 3] = Math.round(Math.max(0, Math.min(1, s.opacity * m.opacity)) * 255);
  }
  return p;
}

function paletteKey(m: SegmentationMeta): string {
  return JSON.stringify([m.visible, m.opacity, m.showOnlyActive, m.showOnlyActive ? m.activeSegmentId : 0, m.segments.map((s) => [s.id, s.color, s.opacity, s.visible])]);
}

/**
 * Owns the WebGL renderer and overlay canvas of one viewport, caches extracted slices and redraws
 * on demand (requestAnimationFrame). React pushes state via `setState`; brush strokes notify
 * label changes directly via `labelsChanged`.
 */
export class ViewportController {
  readonly renderer: SliceRenderer;
  private readonly overlay: CanvasRenderingContext2D;
  private state: ViewportRenderState | null = null;
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;
  private frame = 0;
  axes: ViewAxes | null = null;
  slice = 0;

  private imageBuffer: Float32Array | null = null;
  private imageKey = '';
  private lutKey = '';
  private readonly labelCaches = new Map<string, LabelCache>();
  private readonly dirtyLabels = new Set<string>();
  pointer: { x: number; y: number } | null = null;
  brushRadiusMm: number | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly overlayCanvas: HTMLCanvasElement,
  ) {
    this.renderer = new SliceRenderer(canvas);
    this.overlay = overlayCanvas.getContext('2d')!;
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.renderer.dispose();
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    this.dpr = dpr;
    this.request();
  }

  get size(): { width: number; height: number } {
    return { width: this.cssW, height: this.cssH };
  }

  setState(s: ViewportRenderState): void {
    const prev = this.state;
    this.state = s;
    if (!s.volume) {
      this.axes = null;
    } else if (!prev || prev.volume !== s.volume || prev.view !== s.view || !this.axes) {
      this.axes = computeViewAxes(s.volume.geometry, s.view);
      this.imageKey = '';
      this.labelCaches.clear();
    }
    if (this.axes && s.cursor) this.slice = Math.max(0, Math.min(this.axes.sliceCount - 1, s.cursor[this.axes.normalAxis]));
    this.request();
  }

  /** A label map changed; re-upload only if the changed box intersects this view's slice. */
  labelsChanged(segId: string, box: Box3 | null): void {
    if (!this.axes) return;
    if (box) {
      const n = this.axes.normalAxis;
      if (this.slice < box.min[n] || this.slice > box.max[n]) return;
    }
    this.dirtyLabels.add(segId);
    this.request();
  }

  setPointer(p: { x: number; y: number } | null, brushRadiusMm: number | null): void {
    this.pointer = p;
    this.brushRadiusMm = brushRadiusMm;
    this.drawOverlay();
  }

  request(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  /** Render synchronously (used by tests/screenshots). */
  flush(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.draw();
  }

  /** PNG of the rendered image + segmentation overlay (no crosshair/brush cursor, no HTML text). */
  async snapshotPng(): Promise<Blob | null> {
    this.flush();
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(this.canvas, 0, 0);
    return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/png'));
  }

  private frameInfo() {
    const a = this.axes!;
    return { width: a.width, height: a.height, pixelSpacing: a.pixelSpacing };
  }

  displayToScreen(): Mat2h | null {
    if (!this.axes || !this.state) return null;
    return displayToScreenMatrix({ width: this.cssW, height: this.cssH }, this.frameInfo(), this.state.transform);
  }

  screenToDisplay(): Mat2h | null {
    if (!this.axes || !this.state) return null;
    return screenToDisplayMatrix({ width: this.cssW, height: this.cssH }, this.frameInfo(), this.state.transform);
  }

  pxPerMm(): number {
    if (!this.axes || !this.state) return 1;
    return pixelsPerMm({ width: this.cssW, height: this.cssH }, this.frameInfo(), this.state.transform);
  }

  /** Continuous voxel coordinates under a CSS-pixel point on the current slice. */
  continuousIjkAt(x: number, y: number): Vec3 | null {
    const m = this.screenToDisplay();
    if (!m || !this.axes) return null;
    const [dx, dy] = apply2h(m, x, y);
    return displayToContinuousIjk(this.axes, dx, dy, this.slice);
  }

  /** Integer voxel under a CSS-pixel point, or null outside the image. */
  voxelAt(x: number, y: number): Vec3 | null {
    const m = this.screenToDisplay();
    const a = this.axes;
    if (!m || !a) return null;
    const [dx, dy] = apply2h(m, x, y);
    const px = Math.floor(dx);
    const py = Math.floor(dy);
    if (px < 0 || py < 0 || px >= a.width || py >= a.height) return null;
    const ijk: Vec3 = [0, 0, 0];
    ijk[a.uAxis] = a.uFlip ? a.width - 1 - px : px;
    ijk[a.vAxis] = a.vFlip ? a.height - 1 - py : py;
    ijk[a.normalAxis] = this.slice;
    return ijk;
  }

  private draw(): void {
    const s = this.state;
    const a = this.axes;
    const w = Math.round(this.cssW * this.dpr);
    const h = Math.round(this.cssH * this.dpr);
    if (this.overlayCanvas.width !== w || this.overlayCanvas.height !== h) {
      this.overlayCanvas.width = w;
      this.overlayCanvas.height = h;
    }
    if (!s || !s.volume || !a) {
      this.renderer.draw({
        canvasWidth: w,
        canvasHeight: h,
        screenToPixel: [1, 0, -1e9, 0, 1, -1e9, 0, 0, 1],
        imageWidth: 1,
        imageHeight: 1,
        imageData: new Float32Array(1),
        low: 0,
        high: 1,
        invert: false,
        lut: null,
        layers: [],
      });
      this.imageKey = '';
      this.drawOverlay();
      return;
    }
    const vol = s.volume;
    const dims = vol.geometry.dims;
    // image slice
    let imageData: Float32Array | null = null;
    const key = `${vol.id}|${a.normalAxis}|${this.slice}`;
    if (key !== this.imageKey) {
      if (!this.imageBuffer || this.imageBuffer.length !== a.width * a.height) this.imageBuffer = new Float32Array(a.width * a.height);
      extractSlice(vol.data, dims, a, this.slice, this.imageBuffer);
      imageData = this.imageBuffer;
      this.imageKey = key;
    }
    let lut: Uint8Array | null = null;
    if (s.colormap !== this.lutKey) {
      lut = colormapLut(s.colormap);
      this.lutKey = s.colormap;
    }
    // label layers
    const layers = [];
    const present = new Set<string>();
    for (const m of s.segmentations) {
      const labels = labelMapRegistry.get(m.id);
      if (!labels || labels.length !== vol.data.length) continue;
      present.add(m.id);
      let c = this.labelCaches.get(m.id);
      let data: Uint8Array | null = null;
      let palette: Uint8Array | null = null;
      const lkey = `${a.normalAxis}|${this.slice}`;
      if (!c || c.buffer.length !== a.width * a.height) {
        c = { buffer: new Uint8Array(a.width * a.height), key: '', paletteKey: '' };
        this.labelCaches.set(m.id, c);
      }
      if (c.key !== lkey || this.dirtyLabels.has(m.id) || imageData) {
        extractSlice(labels, dims, a, this.slice, c.buffer);
        data = c.buffer;
        c.key = lkey;
      }
      const pk = paletteKey(m);
      if (pk !== c.paletteKey || data) {
        palette = buildPalette(m);
        c.paletteKey = pk;
      }
      layers.push({
        key: m.id,
        data,
        palette,
        outline: m.outline,
        thickness: m.outlineThickness * this.dpr,
        outlineAlpha: Math.max(0.15, m.opacity),
      });
    }
    for (const k of this.labelCaches.keys()) if (!present.has(k)) this.labelCaches.delete(k);
    this.dirtyLabels.clear();

    const m2s = screenToDisplayMatrix({ width: this.cssW, height: this.cssH }, this.frameInfo(), s.transform);
    // device px → css px → display
    const sd: Mat2h = [m2s[0] / this.dpr, m2s[1] / this.dpr, m2s[2], m2s[3] / this.dpr, m2s[4] / this.dpr, m2s[5], 0, 0, 1];
    this.renderer.draw({
      canvasWidth: w,
      canvasHeight: h,
      screenToPixel: sd,
      imageWidth: a.width,
      imageHeight: a.height,
      imageData,
      low: s.window.level - s.window.width / 2,
      high: s.window.level + s.window.width / 2,
      invert: s.inverted,
      lut,
      layers,
    });
    this.drawOverlay();
  }

  drawOverlay(): void {
    const ctx = this.overlay;
    const s = this.state;
    const a = this.axes;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
    if (!s || !a || !s.volume) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const d2s = this.displayToScreen()!;
    // image border
    const corners = [apply2h(d2s, 0, 0), apply2h(d2s, a.width, 0), apply2h(d2s, a.width, a.height), apply2h(d2s, 0, a.height)];
    ctx.strokeStyle = 'rgba(148,163,184,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
    // crosshair
    if (s.crosshairVisible && s.cursor) {
      const d = ijkToDisplay(a, s.cursor);
      const cx = d.x + 0.5;
      const cy = d.y + 0.5;
      const gap = 8;
      const [px, py] = apply2h(d2s, cx, cy);
      const h0 = apply2h(d2s, 0, cy);
      const h1 = apply2h(d2s, a.width, cy);
      const v0 = apply2h(d2s, cx, 0);
      const v1 = apply2h(d2s, cx, a.height);
      ctx.strokeStyle = 'rgba(250,204,21,0.75)';
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      const seg = (x0: number, y0: number, x1: number, y1: number) => {
        // draw from (x0,y0) to (x1,y1) leaving a gap around the cursor
        const len = Math.hypot(x1 - x0, y1 - y0) || 1;
        const ux = (x1 - x0) / len;
        const uy = (y1 - y0) / len;
        const t = (px - x0) * ux + (py - y0) * uy;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + ux * Math.max(0, t - gap), y0 + uy * Math.max(0, t - gap));
        ctx.moveTo(x0 + ux * Math.min(len, t + gap), y0 + uy * Math.min(len, t + gap));
        ctx.lineTo(x1, y1);
        ctx.stroke();
      };
      seg(h0[0], h0[1], h1[0], h1[1]);
      seg(v0[0], v0[1], v1[0], v1[1]);
    }
    // brush preview
    if (this.pointer && this.brushRadiusMm !== null) {
      const r = this.brushRadiusMm * this.pxPerMm();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, Math.max(1, r), 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, Math.max(1, r) + 1, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
