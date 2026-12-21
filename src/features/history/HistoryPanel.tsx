import { Redo2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useHistoryStore } from '@/stores/history';
import { useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { cn } from '@/utils/cn';
import { formatBytes } from '@/utils/format';
import { jumpToHistory, redo, undo } from '@/features/segmentation/service';

export function HistoryPanel() {
  const { entries, position, canUndo, canRedo, totalBytes } = useHistoryStore();
  const segs = useSegStore((s) => s.segmentations);
  const budget = useSettingsStore((s) => s.historyBudgetMB);
  return (
    <div className="flex flex-col gap-2 p-3" data-testid="history-panel">
      <div className="flex items-center gap-1">
        <Button size="sm" variant="secondary" disabled={!canUndo} onClick={undo}>
          <Undo2 /> Undo
        </Button>
        <Button size="sm" variant="secondary" disabled={!canRedo} onClick={redo}>
          <Redo2 /> Redo
        </Button>
        <span className="ml-auto text-[10px] text-muted-foreground" title="Memory used by stored differences">
          {formatBytes(totalBytes)} / {budget} MB
        </span>
      </div>
      <ol className="flex flex-col text-xs">
        <li>
          <button type="button" className={cn('w-full rounded px-2 py-1 text-left', position === 0 ? 'bg-primary/20 text-foreground' : 'text-muted-foreground hover:bg-accent')} onClick={() => jumpToHistory(0)}>
            Initial state
          </button>
        </li>
        {entries.map((e, i) => {
          const applied = i < position;
          const current = i === position - 1;
          return (
            <li key={e.id} data-testid="history-entry">
              <button
                type="button"
                className={cn('flex w-full flex-col rounded px-2 py-1 text-left', current ? 'bg-primary/20' : 'hover:bg-accent', applied ? '' : 'text-muted-foreground line-through decoration-muted-foreground/50')}
                onClick={() => jumpToHistory(i + 1)}
              >
                <span className="truncate">{e.label}</span>
                <span className="text-[10px] text-muted-foreground">
                  {new Date(e.timestamp).toLocaleTimeString()} · {segs[e.segmentationId]?.name ?? 'deleted'} · {e.voxels.toLocaleString()} voxels · {formatBytes(e.bytes)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {entries.length === 0 ? <p className="text-[11px] text-muted-foreground">Edits appear here. Each brush stroke is one step; click a step to go back to it.</p> : null}
      <p className="text-[10px] text-muted-foreground">History stores only changed voxels. When it exceeds the memory budget (Settings), the oldest steps are dropped.</p>
    </div>
  );
}
