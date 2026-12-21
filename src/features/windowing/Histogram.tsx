import { useEffect, useRef } from 'react';
import type { Histogram as HistogramData } from '@/core/imaging/volume';

/**
 * Intensity histogram (log counts) with the window [min, max] shaded. The two edges can be dragged
 * to change the window (calls onChange with new min/max).
 */
export function Histogram({
  data,
  low,
  high,
  onChange,
  height = 90,
}: {
  data: HistogramData;
  low: number;
  high: number;
  onChange?: (min: number, max: number) => void;
  height?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<'low' | 'high' | 'move' | null>(null);
  const start = useRef({ x: 0, low: 0, high: 0 });

  // display range: robust percentiles, extended to include the window
  const n = data.counts.length;
  const dataMin = data.min;
  const dataMax = data.min + n * data.binWidth;
  const viewMin = Math.min(dataMin, low);
  const viewMax = Math.max(dataMax, high);

  useEffect(() => {
    const c = canvasRef.current!;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    c.width = Math.round(w * dpr);
    c.height = Math.round(height * dpr);
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    const span = viewMax - viewMin || 1;
    const xOf = (v: number) => ((v - viewMin) / span) * w;
    // aggregate bins per pixel column
    const cols = new Float64Array(Math.max(1, Math.floor(w)));
    for (let i = 0; i < n; i++) {
      const x = Math.floor(xOf(data.min + (i + 0.5) * data.binWidth));
      if (x >= 0 && x < cols.length) cols[x] += data.counts[i];
    }
    let maxLog = 0;
    for (const v of cols) maxLog = Math.max(maxLog, Math.log1p(v));
    ctx.fillStyle = 'rgba(56,189,248,0.10)';
    const xl = xOf(low);
    const xh = xOf(high);
    ctx.fillRect(xl, 0, xh - xl, height);
    ctx.fillStyle = 'rgba(148,163,184,0.75)';
    for (let x = 0; x < cols.length; x++) {
      if (!cols[x]) continue;
      const h = (Math.log1p(cols[x]) / (maxLog || 1)) * (height - 4);
      ctx.fillRect(x, height - h, 1, h);
    }
    // window ramp
    ctx.strokeStyle = 'rgba(56,189,248,0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, height - 1);
    ctx.lineTo(xl, height - 1);
    ctx.lineTo(xh, 1);
    ctx.lineTo(w, 1);
    ctx.stroke();
    for (const x of [xl, xh]) {
      ctx.fillStyle = 'rgb(56,189,248)';
      ctx.fillRect(x - 1, 0, 2, height);
    }
  }, [data, low, high, height, n, viewMin, viewMax]);

  const valueAt = (clientX: number) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return viewMin + ((clientX - r.left) / r.width) * (viewMax - viewMin);
  };

  return (
    <canvas
      ref={canvasRef}
      data-testid="histogram"
      style={{ height }}
      className="w-full cursor-ew-resize touch-none rounded border border-border bg-black/40"
      onPointerDown={(e) => {
        if (!onChange) return;
        const v = valueAt(e.clientX);
        const c = canvasRef.current!;
        const pxPerUnit = c.getBoundingClientRect().width / (viewMax - viewMin);
        const dl = Math.abs(v - low) * pxPerUnit;
        const dh = Math.abs(v - high) * pxPerUnit;
        drag.current = dl < 8 && dl <= dh ? 'low' : dh < 8 ? 'high' : v > low && v < high ? 'move' : null;
        if (!drag.current) {
          // click outside: move nearest edge there
          drag.current = dl < dh ? 'low' : 'high';
          if (drag.current === 'low') onChange(Math.min(v, high - 1), high);
          else onChange(low, Math.max(v, low + 1));
        }
        start.current = { x: v, low, high };
        c.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag.current || !onChange) return;
        const v = valueAt(e.clientX);
        const s = start.current;
        if (drag.current === 'low') onChange(Math.min(v, s.high - 1), s.high);
        else if (drag.current === 'high') onChange(s.low, Math.max(v, s.low + 1));
        else {
          const d = v - s.x;
          onChange(s.low + d, s.high + d);
        }
      }}
      onPointerUp={() => (drag.current = null)}
    />
  );
}
