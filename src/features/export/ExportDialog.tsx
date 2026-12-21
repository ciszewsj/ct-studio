import { Download, Image as ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { SegExportFormat, SegExportMode } from '@/core/segmentation/exportSeg';
import { getViewportController } from '@/features/viewer/Viewport';
import { segmentationsOfVolume, useSegStore } from '@/stores/segmentation';
import { useStudyStore } from '@/stores/studies';
import { useViewerStore } from '@/stores/viewer';
import { downloadBytes } from '@/utils/download';
import { defaultBaseName, exportActiveVolume, exportSegmentationToDisk, lastExportOptions } from './exportService';

async function exportActiveViewPng() {
  const vs = useViewerStore.getState();
  const ctrl = getViewportController(vs.activeViewportId);
  if (!ctrl) return;
  const blob = await ctrl.snapshotPng();
  if (!blob) {
    toast.error('Could not capture the view.');
    return;
  }
  const vp = vs.viewports.find((v) => v.id === vs.activeViewportId)!;
  downloadBytes(`ct-studio_${vp.view}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
}

export function ExportDialog({ open, onOpenChange, initialSegId }: { open: boolean; onOpenChange: (o: boolean) => void; initialSegId?: string | null }) {
  const volumeId = useStudyStore((s) => s.activeVolumeId);
  const segs = useSegStore(useShallow((s) => segmentationsOfVolume(s, volumeId)));
  const activeSegId = useSegStore((s) => (volumeId ? s.activeByVolume[volumeId] : null));
  const [segId, setSegId] = useState<string | null>(null);
  const [format, setFormat] = useState<SegExportFormat>('nii.gz');
  const [mode, setMode] = useState<SegExportMode>('multilabel');
  const [sidecar, setSidecar] = useState(true);
  const [itksnapLabels, setItksnapLabels] = useState(false);
  const [zip, setZip] = useState(true);
  const [baseName, setBaseName] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const id = initialSegId ?? activeSegId ?? segs[0]?.id ?? null;
    setSegId(id);
    const last = lastExportOptions();
    setFormat(last.format);
    setMode(last.mode);
    setSidecar(last.sidecar);
    setItksnapLabels(!!last.itksnapLabels);
    setZip(last.zip);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const meta = segs.find((m) => m.id === segId);
  useEffect(() => {
    if (!meta) return;
    setSelected(new Set(meta.segments.map((s) => s.id)));
    setBaseName(defaultBaseName(meta.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segId]);

  const ext = format === 'seg.nrrd' ? 'seg.nrrd' : format;
  const fileCount = mode === 'binary' ? selected.size : 1;
  const run = async () => {
    if (!meta) return;
    setBusy(true);
    const ok = await exportSegmentationToDisk(meta.id, { format, mode, sidecar, itksnapLabels, zip, baseName: baseName.trim() || 'segmentation', segmentIds: [...selected].sort((a, b) => a - b) });
    setBusy(false);
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Export" description="Files are written on this computer only. Exported label maps use exactly the geometry of the reference image." className="w-[min(94vw,560px)]">
        {!volumeId ? (
          <p className="text-xs text-muted-foreground">Load a volume first.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <section className="flex flex-col gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Segmentation</h3>
              {segs.length === 0 ? (
                <p className="text-xs text-muted-foreground">This volume has no segmentation.</p>
              ) : (
                <>
                  <div className="grid grid-cols-[6rem_1fr] items-center gap-2">
                    <Label>Segmentation</Label>
                    <Select ariaLabel="Segmentation to export" value={segId ?? undefined} onValueChange={setSegId} options={segs.map((m) => ({ value: m.id, label: m.name }))} />
                    <Label>Format</Label>
                    <Select
                      ariaLabel="Export format"
                      value={format}
                      onValueChange={(v) => setFormat(v as SegExportFormat)}
                      options={[
                        { value: 'nii.gz', label: 'NIfTI compressed (.nii.gz)' },
                        { value: 'nii', label: 'NIfTI (.nii)' },
                        { value: 'seg.nrrd', label: '3D Slicer segmentation (.seg.nrrd)' },
                      ]}
                    />
                    <Label>Layout</Label>
                    <Select
                      ariaLabel="Export layout"
                      value={mode}
                      onValueChange={(v) => setMode(v as SegExportMode)}
                      options={[
                        { value: 'multilabel', label: 'One multi-label file (value = segment #)' },
                        { value: 'binary', label: 'One binary mask (0/1) per segment' },
                      ]}
                    />
                    <Label htmlFor="export-base">File name</Label>
                    <Input id="export-base" value={baseName} onChange={(e) => setBaseName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
                  </div>
                  {meta ? (
                    <div className="flex flex-col gap-1 rounded-md border border-border p-2">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>Segments ({selected.size}/{meta.segments.length})</span>
                        <span className="flex gap-1">
                          <Button size="xs" variant="ghost" onClick={() => setSelected(new Set(meta.segments.map((s) => s.id)))}>
                            All
                          </Button>
                          <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>
                            None
                          </Button>
                        </span>
                      </div>
                      <div className="grid max-h-40 grid-cols-2 gap-x-3 gap-y-0.5 overflow-auto">
                        {meta.segments.map((s) => (
                          <label key={s.id} className="flex items-center gap-1.5 text-xs">
                            <input
                              type="checkbox"
                              className="accent-sky-400"
                              checked={selected.has(s.id)}
                              onChange={(e) => {
                                const n = new Set(selected);
                                if (e.target.checked) n.add(s.id);
                                else n.delete(s.id);
                                setSelected(n);
                              }}
                            />
                            <span className="inline-block size-2.5 rounded-sm" style={{ background: s.color }} />
                            <span className="truncate">{s.name}</span>
                            <span className="ml-auto text-[10px] text-muted-foreground">#{s.id}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    <label className="flex items-center gap-2 text-xs">
                      <Switch checked={sidecar} onCheckedChange={setSidecar} aria-label="Write JSON sidecar" /> JSON with names and colours
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <Switch checked={itksnapLabels} onCheckedChange={setItksnapLabels} aria-label="Write ITK-SNAP label file" /> ITK-SNAP label file (.txt)
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <Switch checked={zip} onCheckedChange={setZip} aria-label="Bundle as ZIP" /> Bundle multiple files as ZIP
                    </label>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Output: {fileCount} × .{ext}
                    {sidecar ? ' + .json' : ''}
                    {itksnapLabels ? ' + ITK-SNAP labels .txt' : ''}
                    {fileCount + (sidecar ? 1 : 0) + (itksnapLabels ? 1 : 0) > 1 && zip ? ' in one .zip' : ''}. Labels are written as uint8 with the reference image's grid, spacing, origin and direction
                    {format !== 'seg.nrrd' ? ' (qform and sform both set)' : ''}.
                  </p>
                </>
              )}
            </section>
            <section className="flex flex-col gap-2 border-t border-border pt-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Other</h3>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => exportActiveVolume(true)}>
                  <Download /> Image volume (.nii.gz)
                </Button>
                <Button size="sm" variant="outline" onClick={exportActiveViewPng}>
                  <ImageIcon /> Active view as PNG
                </Button>
              </div>
              <p className="text-[10px] text-muted-foreground">The PNG contains the image and segmentation overlay as displayed (without text annotations).</p>
            </section>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={run} disabled={!meta || selected.size === 0 || busy} data-testid="export-run">
            <Download /> {busy ? 'Exporting…' : 'Export segmentation'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
