import { X } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/utils/cn';
import { comboFromEvent, prettyCombo } from './keys';

/** Click, then press a key combination. Backspace/Delete clears, Escape cancels. */
export function ShortcutInput({ value, onChange, className, ariaLabel }: { value?: string; onChange: (combo: string | undefined) => void; className?: string; ariaLabel?: string }) {
  const [capturing, setCapturing] = useState(false);
  return (
    <div className={cn('flex items-center gap-1', className)}>
      <button
        type="button"
        aria-label={ariaLabel ?? 'Shortcut'}
        className={cn(
          'h-7 min-w-20 flex-1 rounded-md border px-2 text-left font-mono text-[11px] outline-none',
          capturing ? 'border-primary bg-primary/10 text-primary' : 'border-input bg-background/60 hover:border-primary/60',
        )}
        onClick={() => setCapturing(true)}
        onBlur={() => setCapturing(false)}
        onKeyDown={(e) => {
          if (!capturing) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') {
            setCapturing(false);
            return;
          }
          if (e.key === 'Backspace' || e.key === 'Delete') {
            onChange(undefined);
            setCapturing(false);
            return;
          }
          const c = comboFromEvent(e.nativeEvent);
          if (c) {
            onChange(c);
            setCapturing(false);
          }
        }}
      >
        {capturing ? 'Press keys…' : prettyCombo(value) || <span className="text-muted-foreground">none</span>}
      </button>
      {value ? (
        <button type="button" aria-label="Clear shortcut" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => onChange(undefined)}>
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  );
}
