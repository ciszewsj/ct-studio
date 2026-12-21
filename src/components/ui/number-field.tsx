import * as React from 'react';
import { cn } from '@/utils/cn';
import { Input } from './input';

/**
 * Numeric input that commits on Enter/blur, accepts typing of intermediate values ("-", "1.")
 * and supports ArrowUp/ArrowDown stepping (Shift = ×10).
 */
export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  precision,
  className,
  ariaLabel,
  disabled,
  suffix,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  suffix?: string;
}) {
  const fmt = React.useCallback((v: number) => (precision === undefined ? String(Math.round(v * 1000) / 1000) : v.toFixed(precision)), [precision]);
  const [text, setText] = React.useState(fmt(value));
  const focused = React.useRef(false);
  React.useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value, fmt]);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const commit = (t: string) => {
    const v = Number(t.replace(',', '.'));
    if (Number.isFinite(v)) {
      const c = clamp(v);
      onChange(c);
      setText(fmt(c));
    } else setText(fmt(value));
  };
  return (
    <div className={cn('relative', className)}>
      <Input
        aria-label={ariaLabel}
        disabled={disabled}
        value={text}
        inputMode="decimal"
        className={suffix ? 'pr-7' : undefined}
        onFocus={() => (focused.current = true)}
        onBlur={(e) => {
          focused.current = false;
          commit(e.target.value);
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
          else if (e.key === 'Escape') setText(fmt(value));
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const d = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            const c = clamp(value + d);
            onChange(c);
            setText(fmt(c));
          }
          e.stopPropagation();
        }}
      />
      {suffix ? <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">{suffix}</span> : null}
    </div>
  );
}
