import {
  Brush,
  ChevronDown,
  Contrast,
  Crosshair,
  Eraser,
  FileDown,
  FileUp,
  FolderOpen,
  FolderTree,
  Hand,
  LayoutGrid,
  LocateFixed,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Settings,
  SlidersHorizontal,
  Square,
  Columns2,
  Undo2,
  Upload,
  ZoomIn,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCaseStore } from '@/features/cases/store';
import { centerViews } from '@/features/viewer/navigation';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Tip } from '@/components/ui/tooltip';
import { volumeRegistry } from '@/core/imaging/registry';
import { effectiveBindings, prettyCombo } from '@/features/settings/keys';
import { redo, undo } from '@/features/segmentation/service';
import { useHistoryStore } from '@/stores/history';
import { usePresetStore } from '@/stores/presets';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { type LayoutId, type ToolId, useViewerStore } from '@/stores/viewer';

const TOOLS: { id: ToolId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'crosshair', label: 'Crosshair / navigate', icon: Crosshair },
  { id: 'windowing', label: 'Window / level (drag)', icon: Contrast },
  { id: 'pan', label: 'Pan', icon: Hand },
  { id: 'zoom', label: 'Zoom', icon: ZoomIn },
  { id: 'brush', label: 'Brush', icon: Brush },
  { id: 'eraser', label: 'Eraser', icon: Eraser },
];

const LAYOUTS: { id: LayoutId; label: string; icon: React.ComponentType<{ className?: string }>; action: string }[] = [
  { id: 'single', label: '1 view', icon: Square, action: 'view.layout1' },
  { id: 'two', label: '2 views', icon: Columns2, action: 'view.layout2' },
  { id: 'three', label: '3 views (MPR)', icon: LayoutGrid, action: 'view.layout3' },
];

export interface TopBarProps {
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onOpenCases: () => void;
  onImportSegmentation: () => void;
  onSave: () => void;
  onExport: () => void;
  onManagePresets: () => void;
  onSettings: () => void;
  leftOpen: boolean;
  rightOpen: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
}

export function TopBar(p: TopBarProps) {
  const inCase = useCaseStore((s) => s.currentId !== null);
  const tool = useViewerStore((s) => s.activeTool);
  const layout = useViewerStore((s) => s.layout);
  const activeVp = useViewerStore((s) => s.viewports.find((v) => v.id === s.activeViewportId)!);
  const sync = useViewerStore((s) => s.windowSync);
  const { canUndo, canRedo } = useHistoryStore();
  const presets = usePresetStore((s) => s.presets);
  const hasVolume = useStudyStore((s) => s.activeVolumeId !== null);
  const overrides = useSettingsStore((s) => s.shortcuts);
  const keys = effectiveBindings(overrides);
  const k = (id: string) => prettyCombo(keys.get(id));
  const vs = useViewerStore.getState();
  const range = (): [number, number] => volumeRegistry.get(useStudyStore.getState().activeVolumeId)?.range ?? [-1024, 3071];

  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-card px-2" data-testid="top-bar">
      <div className="mr-1 flex items-center gap-1.5 pr-1">
        <div className="flex size-6 items-center justify-center rounded bg-primary/20 text-[10px] font-bold text-primary">CT</div>
        <span className="hidden text-sm font-semibold tracking-tight lg:inline">CT Studio</span>
      </div>
      <Tip content={p.leftOpen ? 'Hide left panel' : 'Show left panel'}>
        <Button size="icon-sm" variant="toggle" active={p.leftOpen} aria-label="Toggle left panel" onClick={p.onToggleLeft}>
          <PanelLeft />
        </Button>
      </Tip>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" data-testid="open-menu">
            <FolderOpen /> Open <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={p.onOpenFiles} shortcut={k('file.open')}>
            <Upload /> Files (NIfTI, NRRD, DICOM)…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={p.onOpenFolder}>
            <FolderOpen /> DICOM folder…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={p.onOpenCases} data-testid="open-cases">
            <FolderTree /> Case folder (image + mask per case)…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Tip content="Import segmentation (NIfTI / NRRD / .seg.nrrd) onto the active volume">
        <Button size="sm" variant="ghost" disabled={!hasVolume} onClick={p.onImportSegmentation}>
          <FileUp /> <span className="hidden xl:inline">Import segmentation</span>
        </Button>
      </Tip>
      <Tip content={inCase ? `Save the case mask as mask_corrected.nii.gz (${k('file.save')})` : `Save active segmentation (${k('file.save')})`}>
        <Button size="sm" variant="ghost" disabled={!hasVolume} onClick={p.onSave} data-testid="save-button">
          <Save /> <span className="hidden xl:inline">Save</span>
        </Button>
      </Tip>
      <Tip content={`Export… (${k('file.export')})`}>
        <Button size="sm" variant="ghost" disabled={!hasVolume} onClick={p.onExport} data-testid="export-button">
          <FileDown /> <span className="hidden xl:inline">Export</span>
        </Button>
      </Tip>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <Tip content={`Undo (${k('edit.undo')})`}>
        <Button size="icon-sm" variant="ghost" aria-label="Undo" disabled={!canUndo} onClick={undo} data-testid="undo-button">
          <Undo2 />
        </Button>
      </Tip>
      <Tip content={`Redo (${k('edit.redo')})`}>
        <Button size="icon-sm" variant="ghost" aria-label="Redo" disabled={!canRedo} onClick={redo} data-testid="redo-button">
          <Redo2 />
        </Button>
      </Tip>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <div className="flex items-center gap-0.5" role="toolbar" aria-label="Tools">
        {TOOLS.map((t) => (
          <Tip key={t.id} content={`${t.label}${k(`tool.${t.id}`) ? ` (${k(`tool.${t.id}`)})` : ''}`}>
            <Button size="icon-sm" variant="toggle" active={tool === t.id} aria-label={t.label} aria-pressed={tool === t.id} data-testid={`tool-${t.id}`} onClick={() => vs.setTool(t.id)}>
              <t.icon />
            </Button>
          </Tip>
        ))}
      </div>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <Tip content={`Centre all views on the crosshair, zoom kept (${k('view.center')})`}>
        <Button size="sm" variant="ghost" disabled={!hasVolume} onClick={() => centerViews()} data-testid="center-button">
          <LocateFixed /> <span className="hidden lg:inline">Center</span>
        </Button>
      </Tip>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" data-testid="layout-menu">
            <LayoutGrid /> <span className="hidden lg:inline">Layout</span> <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {LAYOUTS.map((l) => (
            <DropdownMenuCheckboxItem key={l.id} checked={layout === l.id} onCheckedChange={() => vs.setLayout(l.id)} shortcut={k(l.action)}>
              <l.icon /> {l.label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => vs.toggleMaximize()} shortcut={k('view.maximize')}>
            Maximise / restore active view
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => vs.resetView()} shortcut={k('view.resetAll')}>
            Reset all views
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" data-testid="presets-menu">
            <SlidersHorizontal /> <span className="hidden lg:inline">Window presets</span> <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="min-w-56">
          <DropdownMenuLabel>{sync ? 'Apply to all views' : 'Apply to active view'}</DropdownMenuLabel>
          {presets.map((pr) => (
            <DropdownMenuCheckboxItem key={pr.id} checked={activeVp.presetId === pr.id} disabled={!hasVolume} onCheckedChange={() => vs.applyPreset(pr, range())} shortcut={prettyCombo(pr.shortcut)}>
              {pr.favorite ? '★ ' : ''}
              {pr.name}
              {pr.auto ? '' : <span className="ml-1 text-[10px] text-muted-foreground">{pr.windowLevel}/{pr.windowWidth}</span>}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={p.onManagePresets}>Manage presets…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="flex-1" />
      <span className="mr-2 hidden rounded border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-amber-300/90 md:inline" title="Not a medical device. Not for clinical diagnosis.">
        Research use only
      </span>
      <Tip content="Settings">
        <Button size="icon-sm" variant="ghost" aria-label="Settings" onClick={p.onSettings}>
          <Settings />
        </Button>
      </Tip>
      <Tip content={p.rightOpen ? 'Hide right panel' : 'Show right panel'}>
        <Button size="icon-sm" variant="toggle" active={p.rightOpen} aria-label="Toggle right panel" onClick={p.onToggleRight}>
          <PanelRight />
        </Button>
      </Tip>
    </header>
  );
}
