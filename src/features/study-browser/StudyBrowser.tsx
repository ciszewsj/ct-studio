import { ChevronDown, ChevronRight, Database, Layers, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { orientationCode } from '@/core/geometry/orientation';
import { segmentationsOfVolume, useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { cn } from '@/utils/cn';
import { formatBytes, formatDicomDate } from '@/utils/format';
import { closeVolume, loadSeries } from './importService';

export function Section({ title, icon, children, actions, defaultOpen = true, testId }: { title: string; icon?: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; defaultOpen?: boolean; testId?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-border" data-testid={testId}>
      <div className="flex h-8 items-center gap-1 px-2">
        <button type="button" className="flex flex-1 items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)}>
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          {icon}
          {title}
        </button>
        {actions}
      </div>
      {open ? <div className="pb-2">{children}</div> : null}
    </section>
  );
}

export function StudyList() {
  const studies = useStudyStore((s) => s.studies);
  const showPatient = useSettingsStore((s) => s.showPatientInfo);
  if (!studies.length) return <p className="px-3 text-[11px] text-muted-foreground">No DICOM studies scanned. NIfTI/NRRD files open directly as volumes.</p>;
  return (
    <div className="flex flex-col gap-2 px-2">
      {studies.map((st) => (
        <div key={st.studyInstanceUID} className="rounded-md border border-border bg-card/50">
          <div className="flex items-start gap-1 border-b border-border/60 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium">{(showPatient && st.patientName) || st.studyDescription || 'Study'}</div>
              <div className="truncate text-[10px] text-muted-foreground">
                {formatDicomDate(st.studyDate)} {showPatient && st.patientId ? `· ${st.patientId}` : ''} {st.studyDescription && showPatient ? `· ${st.studyDescription}` : ''}
              </div>
            </div>
            <Tip content="Remove study from list">
              <Button size="icon-xs" variant="ghost" aria-label="Remove study" onClick={() => useStudyStore.getState().removeStudy(st.studyInstanceUID)}>
                <X />
              </Button>
            </Tip>
          </div>
          <div className="flex flex-col">
            {st.series.map((se) => (
              <button
                key={se.key}
                type="button"
                data-testid="series-item"
                disabled={!se.loadable}
                title={se.loadable ? 'Load this series' : se.reason}
                onClick={() => loadSeries(se)}
                className="flex items-center gap-2 px-2 py-1 text-left hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded bg-black">
                  {se.thumbnailUrl ? <img src={se.thumbnailUrl} alt="" className="max-h-full max-w-full" /> : <Layers className="size-4 text-muted-foreground" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11px] font-medium">
                    {se.seriesNumber ? `#${se.seriesNumber} ` : ''}
                    {se.seriesDescription || '(no description)'}
                  </div>
                  <div className="truncate text-[10px] text-muted-foreground">
                    {se.modality} · {se.instances.length} img · {se.columns}×{se.rows}
                  </div>
                  {!se.loadable ? <div className="truncate text-[10px] text-destructive">{se.reason}</div> : null}
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function VolumeList() {
  const volumes = useStudyStore((s) => s.volumes);
  const active = useStudyStore((s) => s.activeVolumeId);
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!volumes.length) return <p className="px-3 text-[11px] text-muted-foreground">No volume loaded.</p>;
  return (
    <div className="flex flex-col px-1">
      {volumes.map((v) => {
        const dirty = segmentationsOfVolume(useSegStore.getState(), v.id).some((m) => m.dirty);
        return (
          <div
            key={v.id}
            data-testid="volume-item"
            className={cn('group flex cursor-pointer items-start gap-2 rounded px-2 py-1.5', v.id === active ? 'bg-primary/15' : 'hover:bg-accent')}
            onClick={() => useStudyStore.getState().setActiveVolume(v.id)}
          >
            <Database className={cn('mt-0.5 size-3.5 shrink-0', v.id === active ? 'text-primary' : 'text-muted-foreground')} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium">{v.name}</div>
              <div className="truncate text-[10px] text-muted-foreground">
                {v.geometry.dims.join('×')} · {v.geometry.spacing.map((s) => s.toFixed(2)).join('×')} mm · {orientationCode(v.geometry.direction)} · {formatBytes(v.byteLength)}
              </div>
              {confirm === v.id ? (
                <div className="mt-1 flex items-center gap-1 text-[10px]" onClick={(e) => e.stopPropagation()}>
                  <span className="text-amber-300">{dirty ? 'Unsaved segmentations will be lost.' : 'Close this volume?'}</span>
                  <Button
                    size="xs"
                    variant="destructive"
                    onClick={() => {
                      closeVolume(v.id);
                      setConfirm(null);
                    }}
                  >
                    Close
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setConfirm(null)}>
                    Cancel
                  </Button>
                </div>
              ) : null}
            </div>
            <Tip content="Close volume (frees memory)">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Close ${v.name}`}
                className="opacity-0 group-hover:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirm(v.id);
                }}
              >
                <Trash2 />
              </Button>
            </Tip>
          </div>
        );
      })}
    </div>
  );
}
