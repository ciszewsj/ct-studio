import { ChevronLeft, ChevronRight, Download, FileOutput, FolderOpen, LocateFixed, RotateCcw, Save, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { volumeRegistry } from '@/core/imaging/registry';
import { checkSides } from '@/core/segmentation/sides';
import { allTemplates } from '@/features/segmentation/service';
import { effectiveBindings, prettyCombo } from '@/features/settings/keys';
import { useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { cn } from '@/utils/cn';
import { currentCaseSegmentation, currentCaseVolumeId, datasetLabelFile, datasetRoot, revealCurrentCase, writeItkSnapFiles, downloadReview, focusCurrentMask, markOkAndNext, nextCase, openDatasetDialog, revertToOriginal, saveCurrentCase, setCaseComment, setCaseStatus } from './caseService';
import { StatusIcon } from './CaseList';
import { MaskEditStrip } from './MaskEditStrip';
import { type CaseStatus, STATUS_LABEL } from './review';
import { reviewedCount, useCaseStore } from './store';

const STATUSES: CaseStatus[] = ['todo', 'ok', 'corrected', 'issue'];

export function CasePanel() {
  const dataset = useCaseStore((s) => s.dataset);
  const c = useCaseStore((s) => s.cases.find((x) => x.id === s.currentId));
  const cases = useCaseStore((s) => s.cases);
  const currentMask = useCaseStore((s) => s.currentMask);
  const loading = useCaseStore((s) => s.loadingId !== null);
  const stats = useCaseStore((s) => s.currentStats);
  const segId = currentCaseSegmentation();
  const seg = useSegStore(useShallow((s) => (segId && s.segmentations[segId] ? { dirty: s.segmentations[segId].dirty, segments: s.segmentations[segId].segments } : null)));
  const overrides = useSettingsStore((s) => s.shortcuts);
  const caseTemplateId = useSettingsStore((s) => s.caseTemplateId);
  const keys = effectiveBindings(overrides);
  const k = (id: string) => prettyCombo(keys.get(id));
  const [comment, setComment] = useState('');
  const [itkBusy, setItkBusy] = useState<string | null>(null);
  const sideCheck = useMemo(() => {
    const vid = currentCaseVolumeId();
    const vol = vid ? volumeRegistry.get(vid) : undefined;
    if (!vol || !seg) return null;
    return checkSides(vol.geometry, stats, new Map(seg.segments.map((s) => [s.id, s.name])));
  }, [stats, seg]);

  useEffect(() => {
    setComment(c?.review.comment ?? '');
    // reset only when another case is shown
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.id]);

  if (!dataset) {
    return (
      <div className="flex flex-col gap-3 p-3 text-xs" data-testid="case-panel">
        <p className="text-muted-foreground">
          Review many cases quickly: open a folder with one sub-folder per case, each holding an image (e.g. <code>image.nii.gz</code>) and a mask (<code>mask.nii.gz</code>).
        </p>
        <Button size="sm" onClick={() => void openDatasetDialog()}>
          <FolderOpen /> Open case folder…
        </Button>
      </div>
    );
  }

  const idx = cases.findIndex((x) => x.id === c?.id);
  const vol = (label: number) => {
    const s = stats.find((x) => x.label === label);
    return s ? s.volumeMm3 / 1000 : undefined;
  };
  return (
    <div className="flex flex-col gap-4 p-3" data-testid="case-panel">
      <section className="flex flex-col gap-2">
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="secondary" aria-label="Previous case" title={`Previous case (${k('case.prev')})`} disabled={loading || idx <= 0} onClick={() => void nextCase(-1)}>
            <ChevronLeft />
          </Button>
          <div className="min-w-0 flex-1 text-center">
            <div className="truncate font-mono text-sm font-semibold" data-testid="case-name">
              {c?.name ?? '—'}
            </div>
            <div className="text-[10px] text-muted-foreground">
              case {idx + 1} of {cases.length} · {reviewedCount(cases)} reviewed
            </div>
          </div>
          <Button size="icon-sm" variant="secondary" aria-label="Next case" title={`Next case (${k('case.next')})`} disabled={loading || idx >= cases.length - 1} onClick={() => void nextCase(1)}>
            <ChevronRight />
          </Button>
        </div>
        {c ? (
          <div className="rounded-md border border-border/70 px-2 py-1.5 text-[11px] text-muted-foreground" data-testid="case-mask-info">
            Showing:{' '}
            <span className={cn('font-medium', currentMask === 'corrected' ? 'text-sky-300' : 'text-foreground')}>
              {currentMask === 'corrected' ? 'corrected mask (mask_corrected.nii.gz)' : currentMask === 'original' ? `original mask (${c.mask?.split('/').pop()})` : 'no mask — new segmentation'}
            </span>
            {seg?.dirty ? <span className="ml-1 text-amber-300">· unsaved edits</span> : null}
          </div>
        ) : null}
      </section>

      {c ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Assessment</h3>
          <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Case status">
            {STATUSES.map((s) => (
              <Button
                key={s}
                size="sm"
                role="radio"
                aria-checked={c.review.status === s}
                variant={c.review.status === s ? 'default' : 'secondary'}
                className="justify-start"
                data-testid={`status-${s}`}
                onClick={() => setCaseStatus(c.id, s)}
              >
                <StatusIcon status={s} className={c.review.status === s ? 'text-primary-foreground' : ''} />
                {STATUS_LABEL[s]}
              </Button>
            ))}
          </div>
          <Label htmlFor="case-comment">Comment</Label>
          <textarea
            id="case-comment"
            data-testid="case-comment"
            rows={3}
            value={comment}
            placeholder="e.g. right gland: missing cranial limb on 2 slices"
            onChange={(e) => {
              setComment(e.target.value);
              setCaseComment(c.id, e.target.value);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="w-full resize-y rounded-md border border-input bg-background/60 px-2 py-1.5 text-xs outline-none focus:border-primary"
          />
          <Button size="sm" variant="outline" onClick={() => void markOkAndNext()} disabled={loading} data-testid="ok-next">
            Mask OK → next case <span className="ml-auto text-[10px] opacity-60">{k('case.okNext')}</span>
          </Button>
        </section>
      ) : null}

      {c && segId ? <MaskEditStrip segId={segId} k={k} /> : null}

      {c ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Mask</h3>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" onClick={() => void saveCurrentCase()} disabled={loading} data-testid="case-save">
              <Save /> Save mask <span className="text-[10px] opacity-60">{k('file.save')}</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void focusCurrentMask()} disabled={loading}>
              <LocateFixed /> Go to mask <span className="text-[10px] opacity-60">{k('view.gotoMaskAll')}</span>
            </Button>
            {c.mask && currentMask === 'corrected' ? (
              <Button size="sm" variant="ghost" onClick={() => void revertToOriginal()} disabled={loading}>
                <RotateCcw /> Load original
              </Button>
            ) : null}
            {datasetRoot() ? (
              <Button size="sm" variant="ghost" onClick={revealCurrentCase} title="Show the case files in the file manager" data-testid="case-reveal">
                <FolderOpen /> Show files
              </Button>
            ) : null}
          </div>
          {seg ? (
            <table className="w-full text-[11px]" data-testid="case-volumes">
              <tbody>
                {seg.segments.map((s) => (
                  <tr key={s.id} className="[&>td]:py-0.5">
                    <td className="w-4">
                      <span className="inline-block size-2.5 rounded-sm" style={{ background: s.color }} />
                    </td>
                    <td>
                      {s.id}. {s.name}
                    </td>
                    <td className="text-right tabular-nums text-muted-foreground">{vol(s.id) !== undefined ? `${vol(s.id)!.toFixed(2)} cm³` : 'empty'}</td>
                    <td className="w-14 text-right">
                      <button type="button" className="text-[10px] text-primary hover:underline" onClick={() => void focusCurrentMask(s.id)}>
                        go to
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {sideCheck ? (
            sideCheck.swapped ? (
              <div className="flex gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200" data-testid="side-warning" role="alert">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Sides look swapped: label {sideCheck.rightmost} is named as the left structure but lies {sideCheck.distanceMm.toFixed(0)} mm to the patient&apos;s right of label {sideCheck.leftmost}. Check the mask or the label names below.
                </span>
              </div>
            ) : (
              <p className="text-[10px] text-emerald-300/80" data-testid="side-ok">
                Left/right agree with the label names (centroids {sideCheck.distanceMm.toFixed(0)} mm apart).
              </p>
            )
          ) : null}
          <p className="text-[10px] text-muted-foreground">
            {dataset.writable
              ? 'Saved as <case>/mask_corrected.nii.gz (uint8, same geometry as the image). The original mask is never overwritten.'
              : 'Folder opened read-only: Save downloads <case>_mask_corrected.nii.gz.'}{' '}
            Volumes: as loaded; updated on Save and Go to mask.
          </p>
        </section>
      ) : null}

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <div className="flex flex-col gap-1">
          <Label>Label names for masks</Label>
          <Select
            ariaLabel="Label names for case masks"
            value={caseTemplateId}
            onValueChange={(v) => useSettingsStore.getState().set({ caseTemplateId: v })}
            options={allTemplates().map((t) => ({ value: t.id, label: t.name }))}
          />
        </div>
        <p className="text-[10px] text-muted-foreground">Applies to the next case opened. Label values are never changed, only their names and colours.</p>
        {datasetLabelFile() ? <p className="text-[10px] text-sky-300/80">Label names from {datasetLabelFile()} in the folder.</p> : null}
        <Button size="sm" variant="ghost" className="justify-start" onClick={downloadReview}>
          <Download /> Download review (CSV + JSON)
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="justify-start"
          data-testid="write-itksnap"
          disabled={itkBusy !== null}
          title="itksnap_labels.txt in the folder + <case>/<case>.itksnap for every case (image, corrected or original mask, label names and colours)"
          onClick={() =>
            void (async () => {
              setItkBusy('0');
              const r = await writeItkSnapFiles((d, t) => setItkBusy(`${d}/${t}`));
              setItkBusy(null);
              if (!r) return;
              if (r.skipped.length) toast.warning(`ITK-SNAP: ${r.skipped.length} case(s) skipped`, { description: r.skipped.slice(0, 5).join('\n') });
              toast.success(`ITK-SNAP files written: ${r.workspaces} workspaces + itksnap_labels.txt`, { description: 'Open <case>/<case>.itksnap in ITK-SNAP (File → Open Workspace, or double-click).' });
            })()
          }
        >
          <FileOutput /> {itkBusy ? `Writing ITK-SNAP files… ${itkBusy}` : 'Write ITK-SNAP files (labels + workspaces)'}
        </Button>
        <p className="text-[10px] text-muted-foreground">
          {dataset.writable ? 'The review is saved automatically to ct_studio_review.csv / .json in the folder.' : 'The review is kept in this browser; download it when you are done.'}
        </p>
      </section>
    </div>
  );
}
