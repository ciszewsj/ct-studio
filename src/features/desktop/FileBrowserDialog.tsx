import { ArrowUp, Clock, Download, File as FileIcon, FileImage, Folder, FolderCheck, HardDrive, Home, Monitor, RefreshCw, FileText, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { confirmChoice } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { type DirEntry, type DirListing, baseName, joinPath, listDir, removeRecent, useDesktopStore } from '@/core/desktop/api';
import { cn } from '@/utils/cn';
import { formatBytes } from '@/utils/format';

export interface BrowseOptions {
  mode: 'folder' | 'files' | 'save';
  title: string;
  /** Remembers the last folder per purpose (e.g. 'cases', 'images', 'export'). */
  purpose: string;
  start?: string;
  /** Files mode: which files can be chosen (others are hidden). */
  accept?: RegExp;
  multiple?: boolean;
  /** Save mode: suggested file name. */
  fileName?: string;
  confirmLabel?: string;
  description?: string;
}

interface Req extends BrowseOptions {
  resolve: (paths: string[] | null) => void;
}

const useBrowseStore = create<{ req: Req | null }>()(() => ({ req: null }));

const lastKey = (purpose: string) => `ct-studio:browse:${purpose}`;

/** Show the file browser of CT Studio desktop. Resolves with absolute paths, or null when cancelled. */
export function browse(opts: BrowseOptions): Promise<string[] | null> {
  return new Promise((resolve) => {
    useBrowseStore.getState().req?.resolve(null);
    useBrowseStore.setState({ req: { ...opts, resolve } });
  });
}

export function rememberFolder(purpose: string, dir: string): void {
  try {
    localStorage.setItem(lastKey(purpose), dir);
  } catch {
    /* private mode */
  }
}

export function lastFolder(purpose: string): string | null {
  try {
    return localStorage.getItem(lastKey(purpose));
  } catch {
    return null;
  }
}

export const IMAGE_FILE_RE = /\.(nii|nii\.gz|nrrd|nhdr|dcm|ima)$/i;

export function FileBrowserHost() {
  const req = useBrowseStore((s) => s.req);
  const finish = (paths: string[] | null) => {
    req?.resolve(paths);
    useBrowseStore.setState({ req: null });
  };
  return (
    <Dialog open={req !== null} onOpenChange={(o) => !o && finish(null)}>
      {req ? (
        <DialogContent title={req.title} description={req.description} className="h-[min(86vh,720px)] w-[min(96vw,1000px)]" data-testid="file-browser">
          <Browser req={req} onDone={finish} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function placeIcon(name: string, drive?: boolean) {
  if (drive) return <HardDrive className="size-3.5" />;
  if (name === 'Home') return <Home className="size-3.5" />;
  if (name === 'Desktop') return <Monitor className="size-3.5" />;
  if (name === 'Downloads') return <Download className="size-3.5" />;
  return <Folder className="size-3.5" />;
}

function Browser({ req, onDone }: { req: Req; onDone: (paths: string[] | null) => void }) {
  const info = useDesktopStore((s) => s.info);
  const recent = useDesktopStore((s) => s.recent);
  const [listing, setListing] = useState<DirListing | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [fileName, setFileName] = useState(req.fileName ?? '');
  const listRef = useRef<HTMLDivElement>(null);

  const go = useCallback(async (dir: string) => {
    setLoading(true);
    setError(null);
    try {
      const l = await listDir(dir);
      setListing(l);
      setPathInput(l.path);
      setSelected([]);
      setAnchor(null);
      setFilter('');
      listRef.current?.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPathInput(dir);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const start = req.start ?? lastFolder(req.purpose) ?? info?.places.find((p) => p.name === 'Downloads')?.path ?? info?.home ?? '';
    if (start) void go(start);
  }, [req, info, go]);

  const visible = useMemo(() => {
    if (!listing) return [];
    const f = filter.trim().toLowerCase();
    return listing.entries.filter((e) => (e.dir || req.mode !== 'folder') && (e.dir || req.mode === 'save' || !req.accept || req.accept.test(e.name)) && (!f || e.name.toLowerCase().includes(f)));
  }, [listing, filter, req.mode, req.accept]);

  const cwd = listing?.path ?? '';
  const selEntries = visible.filter((e) => selected.includes(e.name));
  const selDir = selEntries.length === 1 && selEntries[0].dir ? selEntries[0] : null;
  const selFiles = selEntries.filter((e) => !e.dir);

  const confirm = async () => {
    if (!listing) return;
    if (req.mode === 'folder') {
      const dir = selDir ? joinPath(cwd, selDir.name) : cwd;
      rememberFolder(req.purpose, selDir ? cwd : listing.parent ?? cwd);
      onDone([dir]);
    } else if (req.mode === 'files') {
      if (selDir && !selFiles.length) return void go(joinPath(cwd, selDir.name));
      if (!selFiles.length) return;
      rememberFolder(req.purpose, cwd);
      onDone(selFiles.map((e) => joinPath(cwd, e.name)));
    } else {
      const name = fileName.trim();
      if (!name || /[\\/:*?"<>|]/.test(name)) return;
      if (listing.entries.some((e) => !e.dir && e.name.toLowerCase() === name.toLowerCase())) {
        const c = await confirmChoice(`Replace ${name}?`, [
          { id: 'cancel', label: 'Cancel', variant: 'ghost' },
          { id: 'ok', label: 'Replace', variant: 'destructive' },
        ], `A file with this name already exists in ${baseName(cwd)}.`);
        if (c !== 'ok') return;
      }
      rememberFolder(req.purpose, cwd);
      onDone([joinPath(cwd, name)]);
    }
  };

  const clickRow = (e: DirEntry, i: number, ev: React.MouseEvent) => {
    if (req.mode === 'save' && !e.dir) setFileName(e.name);
    if (req.multiple && !e.dir && (ev.ctrlKey || ev.metaKey)) {
      setSelected((s) => (s.includes(e.name) ? s.filter((x) => x !== e.name) : [...s.filter((x) => !visible.find((v) => v.name === x)?.dir), e.name]));
      setAnchor(i);
    } else if (req.multiple && !e.dir && ev.shiftKey && anchor !== null) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
      setSelected(visible.slice(a, b + 1).filter((x) => !x.dir).map((x) => x.name));
    } else {
      setSelected([e.name]);
      setAnchor(i);
    }
  };

  const openRow = (e: DirEntry) => {
    if (e.dir) void go(joinPath(cwd, e.name));
    else if (req.mode === 'files') {
      rememberFolder(req.purpose, cwd);
      onDone([joinPath(cwd, e.name)]);
    } else if (req.mode === 'save') {
      setFileName(e.name);
    }
  };

  const onKey = (ev: React.KeyboardEvent) => {
    const inInput = (ev.target as HTMLElement).tagName === 'INPUT';
    const i = visible.findIndex((e) => e.name === selected[selected.length - 1]);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const n = Math.max(0, Math.min(visible.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)));
      if (visible[n]) {
        setSelected([visible[n].name]);
        setAnchor(n);
        listRef.current?.querySelector(`[data-index="${n}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    } else if (ev.key === 'Enter' && !inInput) {
      ev.preventDefault();
      const e = visible[i];
      if (e?.dir && req.mode !== 'folder') void go(joinPath(cwd, e.name));
      else if (e?.dir && req.mode === 'folder' && ev.ctrlKey) void confirm();
      else if (e?.dir) void go(joinPath(cwd, e.name));
      else void confirm();
    } else if (ev.key === 'Backspace' && !inInput && listing?.parent) {
      ev.preventDefault();
      void go(listing.parent);
    }
  };

  const confirmLabel =
    req.confirmLabel ??
    (req.mode === 'folder' ? (selDir ? `Open “${selDir.name}”` : 'Open this folder') : req.mode === 'files' ? (selFiles.length > 1 ? `Open ${selFiles.length} files` : 'Open') : 'Save');
  const datasetRecent = recent.filter((r) => (req.mode === 'folder' ? r.kind === 'dataset' : r.kind === 'file'));
  const fmtDate = (ms: number) => new Date(ms).toLocaleString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="-mx-4 -my-3 flex h-full min-h-0 flex-col" onKeyDown={onKey}>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-52 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border p-2 text-xs">
          {datasetRecent.length ? (
            <div>
              <div className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Recent</div>
              {datasetRecent.map((r) => (
                <div key={r.path} className="group flex items-center">
                  <button className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-accent" title={r.path} onClick={() => (req.mode === 'folder' ? onDone([r.path]) : void go(r.path))} data-testid="browse-recent">
                    <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{r.name}</span>
                      {r.detail ? <span className="block truncate text-[10px] text-muted-foreground">{r.detail}</span> : null}
                    </span>
                  </button>
                  <button className="invisible rounded p-0.5 text-muted-foreground hover:text-foreground group-hover:visible" title="Remove from the list" onClick={() => void removeRecent(r.path)}>
                    <X className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div>
            <div className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">This computer</div>
            {info?.places.map((p) => (
              <button key={p.path} className={cn('flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-accent', cwd === p.path && 'bg-accent')} title={p.path} onClick={() => void go(p.path)}>
                {placeIcon(p.name, p.drive)}
                <span className="truncate">{p.name}</span>
              </button>
            ))}
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-1 border-b border-border p-2">
            <Button size="icon-sm" variant="ghost" disabled={!listing?.parent} onClick={() => listing?.parent && void go(listing.parent)} title="Up (Backspace)" aria-label="Up">
              <ArrowUp />
            </Button>
            <Input
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  void go(pathInput.trim().replace(/^"|"$/g, ''));
                }
              }}
              className="h-7 flex-1 font-mono text-[11px]"
              aria-label="Folder path"
              data-testid="browse-path"
              spellCheck={false}
            />
            <Button size="icon-sm" variant="ghost" onClick={() => cwd && void go(cwd)} title="Refresh" aria-label="Refresh">
              <RefreshCw className={cn(loading && 'animate-spin')} />
            </Button>
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter…" className="h-7 w-40 text-[11px]" aria-label="Filter" data-testid="browse-filter" />
          </div>
          {req.mode === 'folder' && listing?.caseFolders ? (
            <div className="flex items-center gap-2 border-b border-border bg-sky-500/10 px-3 py-1.5 text-[11px] text-sky-200" data-testid="browse-case-hint">
              <FolderCheck className="size-3.5" /> {listing.caseFolders} folder(s) here contain images — this looks like a case folder.
              <Button size="xs" className="ml-auto" onClick={() => onDone([cwd])} data-testid="browse-open-here">
                Open {baseName(cwd)}
              </Button>
            </div>
          ) : null}
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1 text-xs" tabIndex={0} data-testid="browse-list">
            {error ? <p className="p-3 text-destructive">{error}</p> : null}
            {!error && listing && !visible.length ? <p className="p-3 text-muted-foreground">{filter ? 'Nothing matches the filter.' : req.mode === 'folder' ? 'No subfolders.' : 'No matching files here.'}</p> : null}
            {visible.map((e, i) => {
              const sel = selected.includes(e.name);
              const img = !e.dir && IMAGE_FILE_RE.test(e.name);
              return (
                <div
                  key={e.name}
                  data-index={i}
                  role="option"
                  aria-selected={sel}
                  className={cn('grid cursor-default grid-cols-[18px_1fr_120px_130px] items-center gap-2 rounded px-2 py-1 select-none', sel ? 'bg-primary/25' : 'hover:bg-accent/60')}
                  onClick={(ev) => clickRow(e, i, ev)}
                  onDoubleClick={() => openRow(e)}
                  data-testid="browse-row"
                >
                  {e.dir ? <Folder className={cn('size-4', e.images ? 'text-sky-400' : 'text-amber-300/80')} /> : img ? <FileImage className="size-4 text-emerald-300/80" /> : /\.(txt|csv|json)$/i.test(e.name) ? <FileText className="size-4 text-muted-foreground" /> : <FileIcon className="size-4 text-muted-foreground" />}
                  <span className="truncate" title={e.name}>
                    {e.name}
                  </span>
                  <span className="truncate text-right text-[10px] text-muted-foreground">{e.dir ? (e.images ? `${e.images} image file(s)` : '') : formatBytes(e.size)}</span>
                  <span className="text-right text-[10px] tabular-nums text-muted-foreground">{fmtDate(e.mtime)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-border px-3 py-2">
        {req.mode === 'save' ? (
          <label className="flex flex-1 items-center gap-2 text-xs">
            File name
            <Input value={fileName} onChange={(e) => setFileName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void confirm()} className="h-7 flex-1" aria-label="File name" data-testid="browse-filename" autoFocus />
          </label>
        ) : (
          <span className="flex-1 truncate text-[11px] text-muted-foreground">
            {req.mode === 'files' ? (selFiles.length ? `${selFiles.length} selected` : req.multiple ? 'Select files (Ctrl / Shift for several), double-click to open' : 'Double-click a file to open it') : 'Double-click to go into a folder; Enter opens, Backspace goes up'}
          </span>
        )}
        <Button variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
        <Button onClick={() => void confirm()} disabled={!listing || (req.mode === 'files' && !selFiles.length && !selDir) || (req.mode === 'save' && !fileName.trim())} data-testid="browse-confirm">
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
