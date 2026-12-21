import { Clock, FolderOpen, FolderTree, History, Upload, X } from 'lucide-react';
import { removeRecent, useDesktopStore } from '@/core/desktop/api';
import { forgetSession, openDatasetDialog, openDatasetPath, resumeSession } from '@/features/cases/caseService';
import { useCaseStore } from '@/features/cases/store';
import { useStudyStore } from '@/stores/studies';
import { LAYOUT_VIEWPORTS, useViewerStore } from '@/stores/viewer';
import { cn } from '@/utils/cn';
import { Viewport } from './Viewport';

export function ViewerArea({ onOpenFiles, onOpenFolder }: { onOpenFiles: () => void; onOpenFolder: () => void }) {
  const layout = useViewerStore((s) => s.layout);
  const maximizedId = useViewerStore((s) => s.maximizedId);
  const hasVolume = useStudyStore((s) => s.activeVolumeId !== null);
  const resumable = useCaseStore((s) => s.resumable);
  const caseLoading = useCaseStore((s) => s.loadingId !== null || s.dataset !== null);
  const desktop = useDesktopStore((s) => s.available);
  const allRecent = useDesktopStore((s) => s.recent);
  const recent = allRecent.filter((r) => r.kind === 'dataset');
  const count = LAYOUT_VIEWPORTS[layout];
  const ids = ['vp0', 'vp1', 'vp2'].slice(0, count);
  const visible = (id: string) => (maximizedId ? id === maximizedId : ids.includes(id));

  return (
    <div className="relative h-full w-full bg-black">
      <div
        className={cn(
          'grid h-full w-full gap-px bg-border',
          maximizedId || layout === 'single' ? 'grid-cols-1 grid-rows-1' : layout === 'two' ? 'grid-cols-2 grid-rows-1' : 'grid-cols-[2fr_1fr] grid-rows-2',
        )}
      >
        {['vp0', 'vp1', 'vp2'].map((id) =>
          visible(id) ? (
            <div key={id} className={cn('min-h-0 min-w-0', !maximizedId && layout === 'three' && id === 'vp0' ? 'row-span-2' : '')}>
              <Viewport vpId={id} />
            </div>
          ) : null,
        )}
      </div>
      {!hasVolume && !caseLoading ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-y-auto p-4">
          <div className="pointer-events-auto flex w-full max-w-lg flex-col gap-3 rounded-xl border border-dashed border-border bg-card/85 px-7 py-6 shadow-xl backdrop-blur" data-testid="start-screen">
            {resumable ? (
              <div className="flex w-full flex-col gap-2 rounded-lg border border-primary/60 bg-primary/10 p-3 text-left" data-testid="resume-card">
                <div className="flex items-start gap-2">
                  <History className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold">Continue where you left off</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {resumable.datasetName}
                      {resumable.lastCaseId ? ` · ${resumable.lastCaseId}` : ''}
                    </div>
                  </div>
                  <button type="button" aria-label="Forget this session" title="Forget this session" className="rounded p-0.5 text-muted-foreground hover:bg-accent" onClick={() => void forgetSession()}>
                    <X className="size-3.5" />
                  </button>
                </div>
                <button type="button" data-testid="resume-button" autoFocus onClick={() => void resumeSession()} className="inline-flex items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/85">
                  <FolderTree className="size-3.5" /> {resumable.hasHandle ? 'Resume review' : 'Open the folder again'}
                </button>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void openDatasetDialog()}
              data-testid="start-open-cases"
              className={cn(
                'flex items-center gap-3 rounded-lg px-4 py-3 text-left transition-colors',
                resumable ? 'border border-border hover:bg-accent' : 'bg-primary text-primary-foreground hover:bg-primary/85',
              )}
            >
              <FolderTree className="size-6 shrink-0" />
              <span>
                <span className="block text-sm font-semibold">Open case folder</span>
                <span className={cn('block text-[11px]', resumable ? 'text-muted-foreground' : 'text-primary-foreground/80')}>One subfolder per case with the image and its mask — review, correct, save next to the original.</span>
              </span>
            </button>
            {recent.length ? (
              <div className="flex flex-col gap-0.5" data-testid="recent-folders">
                <div className="px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Recent case folders</div>
                {recent.slice(0, 6).map((r) => (
                  <div key={r.path} className="group flex items-center rounded hover:bg-accent">
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left" title={r.path} onClick={() => void openDatasetPath(r.path)} data-testid="recent-folder">
                      <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{r.name}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {r.detail ? `${r.detail} · ` : ''}
                          {r.path}
                        </span>
                      </span>
                    </button>
                    <button type="button" className="invisible mr-1 rounded p-1 text-muted-foreground hover:text-foreground group-hover:visible" title="Remove from the list" aria-label="Remove from the list" onClick={() => void removeRecent(r.path)}>
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onOpenFiles} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent">
                <Upload className="size-3.5" /> Open image files
              </button>
              <button type="button" onClick={onOpenFolder} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent">
                <FolderOpen className="size-3.5" /> Open DICOM folder
              </button>
            </div>
            <div className="text-center text-[11px] leading-relaxed text-muted-foreground">
              …or drop NIfTI / NRRD files, a DICOM folder or a case folder anywhere. Everything stays on this computer.
            </div>
            <div className="text-center text-[10px] text-muted-foreground/70">
              {desktop ? 'CT Studio desktop: files are read and saved directly on this computer. ' : ''}Research use only — not for clinical diagnosis.
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
