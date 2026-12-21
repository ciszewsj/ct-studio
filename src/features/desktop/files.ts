/**
 * File handling in CT Studio desktop: the app's file browser instead of the browser's pickers,
 * and "Save as" into any folder (next to the image by default) instead of the downloads folder.
 */
import { toast } from 'sonner';
import { confirmChoice } from '@/components/confirm';
import { baseName, dirName, fileTree, joinPath, listDir, readFile, reveal, writeFile } from '@/core/desktop/api';
import { type PickOptions, setFileOverrides } from '@/utils/download';
import { errorMessage } from '@/utils/format';
import { browse } from './FileBrowserDialog';

/** Folder of every image opened from the computer (volume id → folder), to save next to it. */
export const volumeFolders = new Map<string, string>();

export function acceptToRegex(accept?: string): RegExp | undefined {
  const exts = (accept ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.startsWith('.'));
  if (!exts.length) return undefined;
  return new RegExp(`(${exts.map((e) => e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`, 'i');
}

/** Read files of the computer (6 at a time), with progress for large selections. */
export async function readFiles(paths: string[], label = 'Reading files'): Promise<File[]> {
  const out: File[] = new Array(paths.length);
  const t = paths.length > 24 ? toast.loading(`${label}… 0 / ${paths.length}`) : null;
  let next = 0;
  let done = 0;
  try {
    await Promise.all(
      Array.from({ length: Math.min(6, paths.length) }, async () => {
        while (next < paths.length) {
          const i = next++;
          out[i] = await readFile(paths[i]);
          done++;
          if (t !== null && done % 20 === 0) toast.loading(`${label}… ${done} / ${paths.length}`, { id: t });
        }
      }),
    );
  } finally {
    if (t !== null) toast.dismiss(t);
  }
  return out;
}

/** All files under a folder, with webkitRelativePath like a folder chosen in a file input. */
export async function readFolder(root: string): Promise<File[]> {
  const t = await fileTree(root, 8);
  if (t.files.length > 4000) {
    const c = await confirmChoice(`Read ${t.files.length} files?`, [
      { id: 'cancel', label: 'Cancel', variant: 'ghost' },
      { id: 'ok', label: 'Read them', variant: 'default' },
    ], `${t.name} contains many files; all of them are read to find the images.`);
    if (c !== 'ok') return [];
  }
  const files = await readFiles(t.files.map((f) => joinPath(t.root, f.path)), `Reading ${t.name}`);
  files.forEach((f, i) => Object.defineProperty(f, 'webkitRelativePath', { value: `${t.name}/${t.files[i].path}` }));
  return files;
}

async function pickDesktop(opts: PickOptions): Promise<File[]> {
  if (opts.directory) {
    const r = await browse({ mode: 'folder', title: opts.title ?? 'Open folder', purpose: 'folder' });
    return r ? readFolder(r[0]) : [];
  }
  const accept = acceptToRegex(opts.accept);
  const purpose = accept?.test('x.nii.gz') ? 'images' : 'other';
  const r = await browse({ mode: 'files', title: opts.title ?? (opts.multiple ? 'Open files' : 'Open file'), purpose, accept, multiple: opts.multiple });
  return r ? readFiles(r) : [];
}

const showAction = (p: string) => ({ label: 'Show in folder', onClick: () => void reveal(p).catch((e) => toast.error(errorMessage(e))) });

let queue: Promise<unknown> = Promise.resolve();

/** "Save as" dialog, then write. Calls are queued so several saves never overlap. */
export function saveFileAs(name: string, bytes: Uint8Array | string, opts: { start?: string; purpose?: string; title?: string } = {}): Promise<string | null> {
  const run = async () => {
    const r = await browse({ mode: 'save', title: opts.title ?? `Save ${name}`, purpose: opts.purpose ?? 'export', start: opts.start, fileName: name });
    if (!r) return null;
    try {
      await writeFile(r[0], bytes, { overwrite: true });
    } catch (e) {
      toast.error(`Could not save ${baseName(r[0])}: ${errorMessage(e)}`);
      return null;
    }
    toast.success(`Saved ${baseName(r[0])}`, { description: dirName(r[0]), action: showAction(r[0]) });
    return r[0];
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

/** Several files into one chosen folder (existing ones are replaced after confirmation). */
export async function saveFilesToFolder(files: { name: string; bytes: Uint8Array | string }[], opts: { start?: string; purpose?: string } = {}): Promise<string | null> {
  const r = await browse({ mode: 'folder', title: `Choose the folder for ${files.length} files`, purpose: opts.purpose ?? 'export', start: opts.start, confirmLabel: 'Save here' });
  if (!r) return null;
  const dir = r[0];
  const existing = new Set((await listDir(dir)).entries.filter((e) => !e.dir).map((e) => e.name.toLowerCase()));
  const clash = files.filter((f) => existing.has(f.name.toLowerCase()));
  if (clash.length) {
    const c = await confirmChoice(`Replace ${clash.length} file(s)?`, [
      { id: 'cancel', label: 'Cancel', variant: 'ghost' },
      { id: 'ok', label: 'Replace', variant: 'destructive' },
    ], clash.map((f) => f.name).join(', '));
    if (c !== 'ok') return null;
  }
  try {
    for (const f of files) await writeFile(joinPath(dir, f.name), f.bytes, { overwrite: true });
  } catch (e) {
    toast.error(`Saving failed: ${errorMessage(e)}`);
    return null;
  }
  toast.success(`Saved ${files.length} files`, { description: dir, action: showAction(joinPath(dir, files[0].name)) });
  return dir;
}

export function installDesktopFileHandling(): void {
  setFileOverrides((name, bytes) => void saveFileAs(name, bytes), pickDesktop);
}

export { showAction as showInFolderAction };
