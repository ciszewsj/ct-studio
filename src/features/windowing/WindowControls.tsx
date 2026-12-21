import { Label } from '@/components/ui/label';
import { NumberField } from '@/components/ui/number-field';
import { Slider } from '@/components/ui/slider';
import type { Histogram as HistogramData } from '@/core/imaging/volume';
import { Histogram } from './Histogram';
import { type WindowValues, MIN_WINDOW_WIDTH, minMaxFromWindow, windowFromMinMax } from './presets';

/**
 * Window editor with both parameterisations kept in sync:
 * WW = max − min, WL = (max + min) / 2. Optional histogram with draggable edges.
 */
export function WindowControls({
  value,
  onChange,
  range,
  histogram,
  disabled,
}: {
  value: WindowValues;
  onChange: (w: WindowValues) => void;
  /** Intensity range of the data (for slider limits). */
  range: [number, number];
  histogram?: HistogramData;
  disabled?: boolean;
}) {
  const { min, max } = minMaxFromWindow(value);
  const lo = Math.min(-1100, range[0], min);
  const hi = Math.max(3100, range[1], max);
  const maxWidth = Math.max(4000, hi - lo, value.width);
  const row = 'grid grid-cols-[3.5rem_1fr_5rem] items-center gap-2';
  return (
    <div className="flex flex-col gap-2">
      <div className={row}>
        <Label>Width</Label>
        <Slider disabled={disabled} aria-label="Window width" min={MIN_WINDOW_WIDTH} max={maxWidth} step={1} value={[value.width]} onValueChange={([w]) => onChange({ ...value, width: w })} />
        <NumberField disabled={disabled} ariaLabel="Window width value" value={value.width} min={MIN_WINDOW_WIDTH} onChange={(w) => onChange({ ...value, width: w })} />
      </div>
      <div className={row}>
        <Label>Level</Label>
        <Slider disabled={disabled} aria-label="Window level" min={lo} max={hi} step={1} value={[value.level]} onValueChange={([l]) => onChange({ ...value, level: l })} />
        <NumberField disabled={disabled} ariaLabel="Window level value" value={value.level} onChange={(l) => onChange({ ...value, level: l })} />
      </div>
      <div className="grid grid-cols-[3.5rem_1fr] items-center gap-2">
        <Label>Range</Label>
        <Slider
          disabled={disabled}
          aria-label="HU range"
          min={lo}
          max={hi}
          step={1}
          value={[min, max]}
          minStepsBetweenThumbs={1}
          onValueChange={([a, b]) => onChange(windowFromMinMax(a, b))}
        />
      </div>
      <div className="grid grid-cols-[3.5rem_1fr_3.5rem_1fr] items-center gap-2">
        <Label>Min HU</Label>
        <NumberField disabled={disabled} ariaLabel="Minimum HU value" value={min} max={max - MIN_WINDOW_WIDTH} onChange={(v) => onChange(windowFromMinMax(v, max))} />
        <Label className="text-right">Max HU</Label>
        <NumberField disabled={disabled} ariaLabel="Maximum HU value" value={max} min={min + MIN_WINDOW_WIDTH} onChange={(v) => onChange(windowFromMinMax(min, v))} />
      </div>
      <p className="text-[10px] text-muted-foreground">WW = max − min · WL = (max + min) / 2</p>
      {histogram ? <Histogram data={histogram} low={min} high={max} onChange={disabled ? undefined : (a, b) => onChange(windowFromMinMax(a, b))} /> : null}
    </div>
  );
}
