import { CheckCircle2, Circle, Loader2, PencilLine, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Tip } from '@/components/ui/tooltip';
import { cn } from '@/utils/cn';
import { closeDataset, openCase } from './caseService';
import type { CaseStatus } from './review';
import { STATUS_LABEL } from './review';
import { type CaseFilter, matchesFilter, reviewedCount, useCaseStore } from './store';

export function StatusIcon({ status, className }: { status: CaseStatus; className?: string }) {
  const c = cn('size-3.5 shrink-0', className);
  if (status === 'ok') return <CheckCircle2 className={cn(c, 'text-emerald-400')} aria-label={STATUS_LABEL.ok} />;
  if (status === 'corrected') return <PencilLine className={cn(c, 'text-sky-400')} aria-label={STATUS_LABEL.corrected} />;
  if (status === 'issue') return <TriangleAlert className={cn(c, 'text-amber-400')} aria-label={STATUS_LABEL.issue} />;
  return <Circle className={cn(c, 'text-muted-foreground/60')} aria-label={STATUS_LABEL.todo} />;
}

export function CaseList() {
  const dataset = useCaseStore((s) => s.dataset);
  const cases = useCaseStore((s) => s.cases);
  const currentId = useCaseStore((s) => s.currentId);
  const loadingId = useCaseStore((s) => s.loadingId);
  const filter = useCaseStore((s) => s.filter);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [currentId]);

  if (!dataset) return null;
  const done = reviewedCount(cases);
  const shown = cases.filter((c) => c.id === currentId || matchesFilter(c.review.status, filter));
  return (
    <div className="flex flex-col gap-1.5 px-2" data-testid="case-list">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium" title={dataset.name}>
            {dataset.name}
          </div>
          <div className="text-[10px] text-muted-foreground">
            <span data-testid="case-progress">
              {done}/{cases.length} reviewed
            </span>
            {dataset.writable ? '' : ' · read-only'}
          </div>
        </div>
        <Tip content="Close the case folder">
          <Button size="icon-xs" variant="ghost" aria-label="Close case folder" onClick={() => void closeDataset()}>
            <X />
          </Button>
        </Tip>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-secondary">
        <div className="h-full bg-emerald-500/80 transition-[width]" style={{ width: `${(done / Math.max(1, cases.length)) * 100}%` }} />
      </div>
      <Select
        ariaLabel="Filter cases"
        value={filter}
        onValueChange={(v) => useCaseStore.getState().setFilter(v as CaseFilter)}
        options={[
          { value: 'all', label: `All cases (${cases.length})` },
          { value: 'todo', label: `To review (${cases.filter((c) => c.review.status === 'todo').length})` },
          { value: 'done', label: `Done (${cases.filter((c) => c.review.status === 'ok' || c.review.status === 'corrected').length})` },
          { value: 'issue', label: `Problems (${cases.filter((c) => c.review.status === 'issue').length})` },
        ]}
      />
      <div ref={listRef} className="flex max-h-[42vh] flex-col overflow-y-auto rounded-md border border-border/60">
        {shown.map((c) => {
          const cur = c.id === currentId;
          return (
            <button
              key={c.id}
              type="button"
              data-testid="case-item"
              data-current={cur || undefined}
              data-status={c.review.status}
              disabled={loadingId !== null}
              onClick={() => void openCase(c.id)}
              title={[c.review.comment, c.corrected ? 'Corrected mask saved' : '', c.mask ? '' : 'No mask'].filter(Boolean).join(' · ') || c.name}
              className={cn(
                'flex h-7 shrink-0 items-center gap-1.5 px-2 text-left text-[11px] disabled:cursor-wait',
                cur ? 'bg-primary/20 text-foreground' : 'text-foreground/85 hover:bg-accent',
              )}
            >
              {loadingId === c.id ? <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" /> : <StatusIcon status={c.review.status} />}
              <span className="min-w-0 flex-1 truncate font-mono">{c.name}</span>
              {c.hasDraft ? (
                <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[9px] text-amber-300" title="Unsaved edits kept in this browser" data-testid="case-draft">
                  draft
                </span>
              ) : null}
              {c.review.comment ? <span className="size-1.5 shrink-0 rounded-full bg-amber-300/80" aria-label="has comment" /> : null}
              {!c.mask && !c.corrected ? <span className="text-[9px] text-muted-foreground">no mask</span> : null}
            </button>
          );
        })}
        {shown.length === 0 ? <p className="p-2 text-[11px] text-muted-foreground">No case matches the filter.</p> : null}
      </div>
    </div>
  );
}
