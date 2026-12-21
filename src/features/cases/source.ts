import { fileTree, joinPath, readFile, writeFile } from '@/core/desktop/api';

/**
 * Access to a dataset folder. With the File System Access API (Chromium browsers) the folder is
 * opened read-write and results are saved next to the data; otherwise (file input / drop
 * without handles) it is read-only and results are downloaded instead.
 */

type PermissionMode = { mode: 'read' | 'readwrite' };
interface PermissionedHandle {
  queryPermission?: (d: PermissionMode) => Promise<PermissionState>;
  requestPermission?: (d: PermissionMode) => Promise<PermissionState>;
}

export interface DatasetSource {
  name: string;
  /** Folder handle, when the browser gave one (kept to reopen the folder after a reload). */
  handle?: FileSystemDirectoryHandle;
  /** Absolute folder path (CT Studio desktop). */
  serverRoot?: string;
  writable: boolean;
  /** Relative file paths ("case/file.nii.gz"). */
  paths: string[];
  getFile(path: string): Promise<File>;
  /** Write (create/replace) a file. Throws when the source is read-only. */
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
}

const SKIP_DIRS = /^(\.|__MACOSX$|node_modules$)/;

async function walk(dir: FileSystemDirectoryHandle, prefix: string, depth: number, out: Map<string, FileSystemFileHandle>): Promise<void> {
  for await (const entry of dir.values()) {
    if (entry.kind === 'file') out.set(prefix + entry.name, entry as FileSystemFileHandle);
    else if (depth > 0 && !SKIP_DIRS.test(entry.name)) await walk(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`, depth - 1, out);
  }
}

/** Ask for write access (needs a user gesture). Returns true when granted. */
export async function ensureWritePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as unknown as PermissionedHandle;
  try {
    if ((await h.queryPermission?.({ mode: 'readwrite' })) === 'granted') return true;
    return (await h.requestPermission?.({ mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
}

export async function sourceFromDirectoryHandle(root: FileSystemDirectoryHandle, writable: boolean): Promise<DatasetSource> {
  const files = new Map<string, FileSystemFileHandle>();
  await walk(root, '', 3, files);
  const dirOf = async (path: string, create: boolean): Promise<{ dir: FileSystemDirectoryHandle; name: string }> => {
    const parts = path.split('/');
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create });
    return { dir, name: parts[parts.length - 1] };
  };
  const src: DatasetSource = {
    name: root.name,
    handle: root,
    writable,
    paths: [...files.keys()],
    async getFile(path) {
      const h = files.get(path) ?? (await (async () => {
        const { dir, name } = await dirOf(path, false);
        return dir.getFileHandle(name);
      })());
      return h.getFile();
    },
    async writeFile(path, data) {
      if (!src.writable) throw new Error('The folder was opened read-only.');
      const { dir, name } = await dirOf(path, true);
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(typeof data === 'string' ? data : (data as Uint8Array<ArrayBuffer>));
      await w.close();
      files.set(path, fh);
      if (!src.paths.includes(path)) src.paths.push(path);
    },
  };
  return src;
}

/** Files from <input webkitdirectory> or a drop: paths relative to the chosen folder. */
/** A folder of this computer through CT Studio desktop: read-write, no permission prompts. */
export async function sourceFromServer(root: string): Promise<DatasetSource> {
  const t = await fileTree(root, 3);
  const paths = t.files.map((f) => f.path).filter((p) => !p.split('/').some((s) => SKIP_DIRS.test(s)));
  const known = new Set(paths);
  return {
    name: t.name,
    serverRoot: t.root,
    writable: true,
    paths,
    getFile: (path) => readFile(joinPath(t.root, path)),
    async writeFile(path, data) {
      await writeFile(joinPath(t.root, path), data, { overwrite: true, mkdirs: true });
      if (!known.has(path)) {
        known.add(path);
        paths.push(path);
      }
    },
  };
}

export function sourceFromFiles(files: File[]): DatasetSource {
  const rel = (f: File) => (f.webkitRelativePath || f.name).replace(/\\/g, '/');
  const all = files.map((f) => ({ f, p: rel(f) }));
  // strip the common first segment (the folder that was picked/dropped)
  const first = all[0]?.p.split('/')[0] ?? '';
  const common = all.length && all.every((x) => x.p.split('/').length > 1 && x.p.split('/')[0] === first);
  const map = new Map(all.map((x) => [common ? x.p.slice(first.length + 1) : x.p, x.f]));
  return {
    name: common ? first : 'dataset',
    writable: false,
    paths: [...map.keys()],
    async getFile(path) {
      const f = map.get(path);
      if (!f) throw new Error(`${path} not found`);
      return f;
    },
    async writeFile() {
      throw new Error('The folder was opened read-only.');
    },
  };
}

interface PickerWindow {
  showDirectoryPicker?: (o?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>;
}

export function canOpenWritable(): boolean {
  return typeof (window as unknown as PickerWindow).showDirectoryPicker === 'function';
}

/** Let the user pick a folder read-write. Returns null when cancelled. */
export async function pickDirectoryWritable(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await (window as unknown as PickerWindow).showDirectoryPicker!({ mode: 'readwrite', id: 'ct-studio-dataset' })) ?? null;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}

/** Directory handle of a dropped folder (Chromium), if available. */
export async function directoryHandleFromDrop(dt: DataTransfer): Promise<FileSystemDirectoryHandle | null> {
  const items = Array.from(dt.items).filter((i) => i.kind === 'file');
  if (items.length !== 1) return null;
  const item = items[0] as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
  if (!item.getAsFileSystemHandle) return null;
  try {
    const h = await item.getAsFileSystemHandle();
    return h && h.kind === 'directory' ? (h as FileSystemDirectoryHandle) : null;
  } catch {
    return null;
  }
}
