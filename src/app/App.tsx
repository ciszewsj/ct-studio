import { useCallback, useEffect, useMemo, useState } from 'react';
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels';
import { Toaster, toast } from 'sonner';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { ConfirmHost } from '@/components/confirm';
import { TooltipProvider } from '@/components/ui/tooltip';
import { checkResumable, filesLookLikeDataset, flushCaseDraft, isCaseMode, openDatasetDialog, openDatasetFromFiles, openDatasetPath, saveCurrentCase, tryOpenDatasetFromHandle } from '@/features/cases/caseService';
import { fileTree, initDesktop, isDesktop, useDesktopStore } from '@/core/desktop/api';
import { FileBrowserHost, browse } from '@/features/desktop/FileBrowserDialog';
import { installDesktopFileHandling, readFolder } from '@/features/desktop/files';
import { looksLikeCaseDataset } from '@/features/cases/scan';
import { directoryHandleFromDrop } from '@/features/cases/source';
import { ExportDialog } from '@/features/export/ExportDialog';
import { quickSave } from '@/features/export/exportService';
import { labelsFromItkSnapText } from '@/features/segmentation/itksnapIO';
import { flushWorkspace, restoreWorkspace } from '@/features/session/workspace';
import { importSegmentationFile, segmentationsDirty } from '@/features/segmentation/service';
import { SettingsDialog } from '@/features/settings/SettingsDialog';
import { useShortcuts } from '@/features/settings/useShortcuts';
import { filesFromDataTransfer, openFiles } from '@/features/study-browser/importService';
import { ViewerArea } from '@/features/viewer/ViewerArea';
import { PresetManagerDialog } from '@/features/windowing/PresetManagerDialog';
import { useStudyStore } from '@/stores/studies';
import { pickFiles } from '@/utils/download';
import { LeftPanel } from './LeftPanel';
import { RightPanel } from './RightPanel';
import { StatusBar } from './StatusBar';
import { TopBar } from './TopBar';

const IMAGE_ACCEPT = '.nii,.gz,.nrrd,.dcm,.dicom,.ima,application/dicom';

async function openFilesDialog() {
  const files = await pickFiles({ multiple: true, accept: IMAGE_ACCEPT, title: 'Open image files' });
  if (files.length) await openFiles(files);
}

async function openFolderDialog() {
  if (isDesktop()) {
    const r = await browse({ mode: 'folder', title: 'Open DICOM folder (or case folder)', purpose: 'folder' });
    if (!r) return;
    const t = await fileTree(r[0], 3).catch(() => null);
    if (t && looksLikeCaseDataset(t.files.map((f) => f.path))) return openDatasetPath(r[0]);
    const files = await readFolder(r[0]);
    if (files.length) await openFiles(files);
    return;
  }
  const files = await pickFiles({ directory: true });
  if (!files.length) return;
  if (filesLookLikeDataset(files)) await openDatasetFromFiles(files);
  else await openFiles(files);
}

function save() {
  if (isCaseMode()) void saveCurrentCase();
  else void quickSave();
}

async function importSegmentationDialog() {
  const vid = useStudyStore.getState().activeVolumeId;
  if (!vid) {
    toast.info('Open an image first; segmentations are imported onto the active volume.');
    return;
  }
  const files = await pickFiles({ multiple: true, accept: '.nii,.gz,.nrrd,.json,.txt,.label,.itksnap', title: 'Import segmentation (mask + optional label file)' });
  const sidecar = files.find((f) => f.name.toLowerCase().endsWith('.json'));
  // ITK-SNAP label description / workspace chosen together with the mask: names and colours
  const labelFile = files.find((f) => /\.(txt|label|itksnap)$/i.test(f.name));
  let labels: ReturnType<typeof labelsFromItkSnapText> = null;
  if (labelFile) {
    labels = labelsFromItkSnapText(labelFile.name, await labelFile.text());
    if (!labels) toast.warning(`${labelFile.name}: not an ITK-SNAP label file; ignored.`);
  }
  for (const f of files) if (f !== sidecar && f !== labelFile) await importSegmentationFile(f, vid, { sidecar, labels: labels ?? undefined });
}

function DesktopLostBanner() {
  const lost = useDesktopStore((s) => s.lost);
  if (!lost) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[60] flex items-center justify-center gap-2 bg-amber-600 px-3 py-1.5 text-xs font-medium text-black" role="alert" data-testid="desktop-lost">
      CT Studio (the program) is not running: files cannot be opened or saved from this window. Start CT Studio again — unsaved edits are kept and come back.
    </div>
  );
}

function PwaUpdatePrompt() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true });
  useEffect(() => {
    if (!needRefresh) return;
    toast('A new version of CT Studio is available.', {
      duration: Infinity,
      description: 'Unsaved mask edits are kept in this browser and come back after the reload.',
      action: { label: 'Reload', onClick: () => updateServiceWorker(true) },
    });
  }, [needRefresh, updateServiceWorker]);
  return null;
}

interface LaunchParams {
  files: { getFile: () => Promise<File> }[];
}

export function App() {
  const leftRef = usePanelRef();
  const rightRef = usePanelRef();
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSegId, setExportSegId] = useState<string | null>(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  const openExport = useCallback((segId?: string) => {
    setExportSegId(segId ?? null);
    setExportOpen(true);
  }, []);

  const handlers = useMemo(() => ({ openFiles: openFilesDialog, save, exportDialog: () => openExport() }), [openExport]);
  useShortcuts(handlers);

  // offer to resume the last case folder after a reload
  useEffect(() => {
    void (async () => {
      if (await initDesktop()) installDesktopFileHandling();
      await checkResumable();
      await restoreWorkspace();
    })();
  }, []);

  // write pending drafts / view state as soon as the page is hidden or about to unload
  useEffect(() => {
    const flush = () => {
      flushCaseDraft();
      flushWorkspace();
    };
    const onVis = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // unsaved work guard
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushWorkspace();
      flushCaseDraft();
      if (segmentationsDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // files opened through the installed PWA ("Open with CT Studio")
  useEffect(() => {
    const lq = (window as unknown as { launchQueue?: { setConsumer: (cb: (p: LaunchParams) => void) => void } }).launchQueue;
    lq?.setConsumer(async (params) => {
      if (!params.files?.length) return;
      const files = await Promise.all(params.files.map((h) => h.getFile()));
      await openFiles(files);
    });
  }, []);

  const togglePanel = (which: 'left' | 'right') => {
    const ref = which === 'left' ? leftRef : rightRef;
    const p = ref.current;
    if (!p) return;
    if (p.isCollapsed()) p.expand();
    else p.collapse();
  };

  return (
    <TooltipProvider delayDuration={400}>
      <div
        className="flex h-full w-full flex-col bg-background text-foreground"
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer.types).includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          setDragging(false);
          // both must start synchronously, while the drop's data is still accessible
          const handleP = directoryHandleFromDrop(e.dataTransfer);
          const filesP = filesFromDataTransfer(e.dataTransfer);
          const handle = await handleP;
          if (handle && (await tryOpenDatasetFromHandle(handle))) return;
          const files = await filesP;
          if (!files.length) return;
          if (filesLookLikeDataset(files)) await openDatasetFromFiles(files);
          else await openFiles(files);
        }}
      >
        <TopBar
          onOpenFiles={openFilesDialog}
          onOpenFolder={openFolderDialog}
          onImportSegmentation={importSegmentationDialog}
          onOpenCases={() => void openDatasetDialog()}
          onSave={save}
          onExport={() => openExport()}
          onManagePresets={() => setPresetsOpen(true)}
          onSettings={() => setSettingsOpen(true)}
          leftOpen={leftOpen}
          rightOpen={rightOpen}
          onToggleLeft={() => togglePanel('left')}
          onToggleRight={() => togglePanel('right')}
        />
        <Group orientation="horizontal" className="min-h-0 flex-1">
          <Panel
            id="left"
            panelRef={leftRef}
            defaultSize={280}
            minSize={200}
            maxSize="40"
            collapsible
            collapsedSize={0}
            onResize={(s) => setLeftOpen(s.inPixels > 0)}
          >
            <LeftPanel onOpenFolder={openFolderDialog} onImportSegmentation={importSegmentationDialog} onExport={openExport} />
          </Panel>
          <Separator className="w-px bg-border transition-colors hover:bg-primary data-[separator=active]:bg-primary" />
          <Panel id="viewer" minSize={300}>
            <ViewerArea onOpenFiles={openFilesDialog} onOpenFolder={openFolderDialog} />
          </Panel>
          <Separator className="w-px bg-border transition-colors hover:bg-primary data-[separator=active]:bg-primary" />
          <Panel
            id="right"
            panelRef={rightRef}
            defaultSize={330}
            minSize={260}
            maxSize="45"
            collapsible
            collapsedSize={0}
            onResize={(s) => setRightOpen(s.inPixels > 0)}
          >
            <RightPanel />
          </Panel>
        </Group>
        <StatusBar />
        {dragging ? (
          <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-primary bg-primary/10 text-sm font-medium text-primary">
            Drop to open (NIfTI, NRRD, DICOM files or folders; a folder of cases opens the case review)
          </div>
        ) : null}
      </div>
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} initialSegId={exportSegId} />
      <PresetManagerDialog open={presetsOpen} onOpenChange={setPresetsOpen} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <ConfirmHost />
      <FileBrowserHost />
      <DesktopLostBanner />
      <PwaUpdatePrompt />
      {/* narrow, above the status bar, over the left panel: the views stay uncovered */}
      <Toaster theme="dark" position="bottom-left" richColors closeButton visibleToasts={4} offset={{ bottom: '30px', left: '6px' }} style={{ '--width': '268px' } as React.CSSProperties} toastOptions={{ className: 'text-xs' }} />
    </TooltipProvider>
  );
}
