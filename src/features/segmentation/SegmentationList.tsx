import { Copy, Eye, EyeOff, FileDown, FileUp, Lock, LockOpen, Plus, Trash2, Eraser as EraserIcon, Target } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tip } from '@/components/ui/tooltip';
import { isHexColor, type SegmentationMeta } from '@/core/segmentation/model';
import { segmentationsOfVolume, useSegStore } from '@/stores/segmentation';
import { useStudyStore } from '@/stores/studies';
import { cn } from '@/utils/cn';
import { goToSegmentCentre } from '@/features/viewer/navigation';
import { allTemplates, clearSegmentVoxels, createSegmentation, deleteSegmentation, duplicateSegmentation, removeSegment } from './service';

function InlineName({ value, onCommit, className, testId }: { value: string; onCommit: (v: string) => void; className?: string; testId?: string }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  if (editing) {
    return (
      <input
        autoFocus
        aria-label="Name"
        className={cn('min-w-0 flex-1 rounded border border-primary bg-background px-1 text-xs outline-none', className)}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            if (text.trim()) onCommit(text.trim());
            setEditing(false);
          } else if (e.key === 'Escape') setEditing(false);
        }}
        onBlur={() => {
          if (text.trim() && text.trim() !== value) onCommit(text.trim());
          setEditing(false);
        }}
        onClick={(e) => e.stopPropagation()}
      />
    );
  }
  return (
    <span
      data-testid={testId}
      className={cn('min-w-0 flex-1 truncate', className)}
      title="Double-click to rename"
      onDoubleClick={(e) => {
        e.stopPropagation();
        setText(value);
        setEditing(true);
      }}
    >
      {value}
    </span>
  );
}

function SegmentTable({ meta }: { meta: SegmentationMeta }) {
  const st = useSegStore.getState();
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  return (
    <div className="mt-1 flex flex-col" data-testid="segment-table">
      {meta.segments.map((s, idx) => {
        const active = s.id === meta.activeSegmentId;
        return (
          <div key={s.id}>
            <div
              data-testid="segment-row"
              data-active={active || undefined}
              className={cn('group flex h-7 items-center gap-1.5 rounded px-1.5 text-xs', active ? 'bg-primary/20 ring-1 ring-primary/50' : 'hover:bg-accent')}
              onClick={() => st.setActiveSegment(meta.id, s.id)}
            >
              <span className="w-3 text-right text-[10px] tabular-nums text-muted-foreground" title={idx < 9 ? `Key ${idx + 1}` : undefined}>
                {idx < 9 ? idx + 1 : ''}
              </span>
              <label className="relative size-4 shrink-0 cursor-pointer overflow-hidden rounded-sm ring-1 ring-white/20" style={{ background: s.color }} title="Colour" onClick={(e) => e.stopPropagation()}>
                <input
                  type="color"
                  aria-label={`Colour of ${s.name}`}
                  className="absolute inset-0 cursor-pointer opacity-0"
                  value={s.color}
                  onChange={(e) => isHexColor(e.target.value) && st.updateSegment(meta.id, s.id, { color: e.target.value })}
                />
              </label>
              <InlineName value={s.name} onCommit={(name) => st.updateSegment(meta.id, s.id, { name })} testId="segment-name" />
              <span className="text-[10px] tabular-nums text-muted-foreground" title="Label value in the exported file">
                #{s.id}
              </span>
              <input
                type="range"
                aria-label={`Opacity of ${s.name}`}
                title={`Opacity ${Math.round(s.opacity * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={s.opacity}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => st.updateSegment(meta.id, s.id, { opacity: Number(e.target.value) })}
                className="hidden h-1 w-12 accent-sky-400 group-hover:block"
              />
              <button type="button" aria-label={s.visible ? `Hide ${s.name}` : `Show ${s.name}`} className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={(e) => (e.stopPropagation(), st.updateSegment(meta.id, s.id, { visible: !s.visible }))}>
                {s.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
              </button>
              <button type="button" aria-label={s.locked ? `Unlock ${s.name}` : `Lock ${s.name}`} className={cn('rounded p-0.5 hover:text-foreground', s.locked ? 'text-amber-400' : 'text-muted-foreground')} onClick={(e) => (e.stopPropagation(), st.updateSegment(meta.id, s.id, { locked: !s.locked }))}>
                {s.locked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={`More for ${s.name}`} className="rounded px-1 text-muted-foreground hover:text-foreground" onClick={(e) => e.stopPropagation()}>
                    ⋯
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => void goToSegmentCentre(meta.id, s.id)} data-testid="segment-goto">
                    <Target /> Go to centre of this segment
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => clearSegmentVoxels(meta.id, s.id)}>
                    <EraserIcon /> Clear voxels (undoable)
                  </DropdownMenuItem>
                  <DropdownMenuItem className="text-destructive" onSelect={() => setConfirmDelete(s.id)}>
                    <Trash2 /> Delete segment…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {confirmDelete === s.id ? (
              <div className="ml-6 flex items-center gap-1 py-1 text-[10px]">
                <span className="text-amber-300">Delete "{s.name}" and its voxels?</span>
                <Button size="xs" variant="destructive" onClick={() => (removeSegment(meta.id, s.id), setConfirmDelete(null))}>
                  Delete
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(null)}>
                  Cancel
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
      <Button
        size="xs"
        variant="ghost"
        className="mt-0.5 justify-start text-muted-foreground"
        disabled={meta.segments.length >= 255}
        onClick={() => {
          const id = useSegStore.getState().addSegment(meta.id);
          if (id === null) toast.error('No free label value (max 255 segments).');
        }}
      >
        <Plus /> Add segment
      </Button>
    </div>
  );
}

export function SegmentationList({ onImport, onExport }: { onImport: () => void; onExport: (segId: string) => void }) {
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const list = useSegStore(useShallow((s) => segmentationsOfVolume(s, volumeId)));
  const activeId = useSegStore((s) => (volumeId ? s.activeByVolume[volumeId] : null));
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const st = useSegStore.getState();
  if (!volumeId) return <p className="px-3 text-[11px] text-muted-foreground">Load a volume to segment it.</p>;
  const templates = allTemplates();
  return (
    <div className="flex flex-col gap-1 px-2" data-testid="segmentation-list">
      <div className="flex gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="secondary" data-testid="new-segmentation">
              <Plus /> New
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>From class template</DropdownMenuLabel>
            {templates.map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => createSegmentation(volumeId, t.id)}>
                {t.name} <span className="ml-auto text-[10px] text-muted-foreground">{t.segments.length} classes</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => createSegmentation(volumeId, 'builtin-single', 'Segmentation')}>Empty (one segment)</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="xs" variant="ghost" onClick={onImport}>
          <FileUp /> Import
        </Button>
      </div>
      {list.length === 0 ? <p className="px-1 text-[11px] text-muted-foreground">No segmentation for this volume.</p> : null}
      {list.map((m) => {
        const active = m.id === activeId;
        return (
          <div key={m.id} className={cn('rounded-md border px-1.5 py-1', active ? 'border-primary/50 bg-card' : 'border-border/60 bg-card/40')} data-testid="segmentation-item">
            <div className="flex items-center gap-1 text-xs" onClick={() => st.setActive(volumeId, m.id)}>
              <input type="radio" aria-label={`Activate ${m.name}`} checked={active} readOnly className="accent-sky-400" />
              <InlineName value={m.name} onCommit={(name) => st.update(m.id, { name })} className="font-medium" />
              {m.dirty ? <span className="text-[10px] text-amber-400" title="Unsaved changes">●</span> : null}
              <button type="button" aria-label={m.visible ? 'Hide segmentation' : 'Show segmentation'} className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={(e) => (e.stopPropagation(), st.update(m.id, { visible: !m.visible }))}>
                {m.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
              </button>
              <button type="button" aria-label={m.locked ? 'Unlock segmentation' : 'Lock segmentation'} className={cn('rounded p-0.5 hover:text-foreground', m.locked ? 'text-amber-400' : 'text-muted-foreground')} onClick={(e) => (e.stopPropagation(), st.update(m.id, { locked: !m.locked }))}>
                {m.locked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
              </button>
              <Tip content="Duplicate">
                <button type="button" aria-label="Duplicate segmentation" className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={(e) => (e.stopPropagation(), duplicateSegmentation(m.id))}>
                  <Copy className="size-3.5" />
                </button>
              </Tip>
              <Tip content="Export…">
                <button type="button" aria-label="Export segmentation" className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={(e) => (e.stopPropagation(), onExport(m.id))}>
                  <FileDown className="size-3.5" />
                </button>
              </Tip>
              <Tip content="Delete">
                <button type="button" aria-label="Delete segmentation" className="rounded p-0.5 text-muted-foreground hover:text-destructive" onClick={(e) => (e.stopPropagation(), setConfirmDelete(m.id))}>
                  <Trash2 className="size-3.5" />
                </button>
              </Tip>
            </div>
            {confirmDelete === m.id ? (
              <div className="flex items-center gap-1 py-1 text-[10px]">
                <span className="text-amber-300">{m.dirty ? 'Unsaved changes will be lost. ' : ''}Delete "{m.name}"?</span>
                <Button size="xs" variant="destructive" onClick={() => (deleteSegmentation(m.id), setConfirmDelete(null))}>
                  Delete
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(null)}>
                  Cancel
                </Button>
              </div>
            ) : null}
            {active ? <SegmentTable meta={m} /> : null}
          </div>
        );
      })}
    </div>
  );
}
