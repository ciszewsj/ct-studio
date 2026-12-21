/**
 * CT Studio desktop: when the app runs from the CT Studio program (desktop/ct-studio.cjs), a local
 * server on 127.0.0.1 gives it direct access to files: folders open by path, no permission
 * prompts after a reload, files saved where the user chooses. In a plain browser none of this is
 * available and the browser's own file pickers are used.
 */
import { create } from 'zustand';

export interface Place {
  name: string;
  path: string;
  drive?: boolean;
}

export interface RecentEntry {
  path: string;
  kind: 'dataset' | 'file';
  name: string;
  detail?: string;
  at: string;
}

export interface DesktopInfo {
  version: string;
  platform: string;
  sep: string;
  home: string;
  places: Place[];
  recent: RecentEntry[];
  dataDir: string;
}

export interface DirEntry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
  /** For folders: number of image files directly inside. */
  images?: number;
}

export interface DirListing {
  path: string;
  parent: string | null;
  caseFolders: number;
  entries: DirEntry[];
}

interface DesktopState {
  available: boolean;
  info: DesktopInfo | null;
  recent: RecentEntry[];
  /** The program was closed (or restarted): file access is gone until the window is reopened. */
  lost: boolean;
}

export const useDesktopStore = create<DesktopState>()(() => ({ available: false, info: null, recent: [], lost: false }));

const TOKEN_KEY = 'ct-studio:desktop-token';

function token(): string | null {
  if (typeof location === 'undefined') return null;
  const t = new URLSearchParams(location.search).get('ct-token');
  if (t) {
    try {
      sessionStorage.setItem(TOKEN_KEY, t);
    } catch {
      /* private mode */
    }
    return t;
  }
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function isDesktop(): boolean {
  return useDesktopStore.getState().available;
}

export class DesktopError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const t = token();
  if (!t) throw new DesktopError('Not running in CT Studio desktop.', 0);
  let r: Response;
  try {
    r = await fetch(path, { ...init, headers: { 'x-ct-token': t, ...(init.headers ?? {}) }, cache: 'no-store' });
  } catch {
    useDesktopStore.setState({ lost: true });
    throw new DesktopError('CT Studio desktop is not running. Start CT Studio again.', 0);
  }
  if (r.status === 401) useDesktopStore.setState({ lost: true });
  if (!r.ok) {
    let body: Record<string, unknown> | undefined;
    try {
      body = await r.json();
    } catch {
      /* not JSON */
    }
    throw new DesktopError(String(body?.error ?? `${r.status} ${r.statusText}`), r.status, body);
  }
  return r;
}

const q = (p: Record<string, string | number | boolean | undefined>) =>
  new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => [k, v === true ? '1' : String(v)])).toString();

async function getJson<T>(path: string): Promise<T> {
  return (await call(path)).json() as Promise<T>;
}

let pingTimer: ReturnType<typeof setInterval> | null = null;

/** At start-up: detect the desktop program. */
export async function initDesktop(): Promise<boolean> {
  if (!token()) return false;
  try {
    const info = await getJson<DesktopInfo>('/api/info');
    useDesktopStore.setState({ available: true, info, recent: info.recent, lost: false });
    const ping = () => void call('/api/ping', { method: 'POST' }).catch(() => undefined);
    ping();
    if (!pingTimer) pingTimer = setInterval(ping, 15000);
    return true;
  } catch {
    return false;
  }
}

export const listDir = (path: string) => getJson<DirListing>(`/api/list?${q({ path })}`);
export const statPath = (path: string) => getJson<{ exists: boolean; dir?: boolean; size?: number; mtime?: number }>(`/api/stat?${q({ path })}`);
export const fileTree = (root: string, depth = 3) => getJson<{ root: string; name: string; files: { path: string; size: number }[] }>(`/api/tree?${q({ root, depth })}`);

/** A file of the computer as a File; `ctPath` remembers where it came from. */
export async function readFile(path: string): Promise<File> {
  const r = await call(`/api/file?${q({ path })}`);
  const f = new File([await r.blob()], baseName(path), { lastModified: Date.parse(r.headers.get('last-modified') ?? '') || Date.now() });
  Object.defineProperty(f, 'ctPath', { value: path });
  return f;
}

export function filePathOf(f: File): string | undefined {
  return (f as File & { ctPath?: string }).ctPath;
}

export async function writeFile(path: string, data: Uint8Array | string | Blob, opts: { overwrite?: boolean; mkdirs?: boolean } = {}): Promise<{ path: string; size: number }> {
  const body = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const r = await call(`/api/file?${q({ path, overwrite: opts.overwrite, mkdirs: opts.mkdirs })}`, { method: 'PUT', body: body as BodyInit });
  return r.json();
}

export const reveal = (path: string) => call('/api/reveal', { method: 'POST', body: JSON.stringify({ path }) }).then(() => undefined);

export async function addRecent(e: Omit<RecentEntry, 'at' | 'name'> & { name?: string }): Promise<void> {
  try {
    const r = await (await call('/api/recent', { method: 'POST', body: JSON.stringify(e) })).json();
    useDesktopStore.setState({ recent: r.recent });
  } catch {
    /* convenience only */
  }
}

export async function removeRecent(path: string): Promise<void> {
  const r = await (await call(`/api/recent?${q({ path })}`, { method: 'DELETE' })).json();
  useDesktopStore.setState({ recent: r.recent });
}

export const quitDesktop = () => call('/api/quit', { method: 'POST' }).then(() => undefined);

// ------------------------------------------------------------------ paths

export function pathSep(): string {
  return useDesktopStore.getState().info?.sep ?? (typeof navigator !== 'undefined' && /win/i.test(navigator.platform) ? '\\' : '/');
}

export function baseName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) ?? p;
}

export function dirName(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (i <= 0) return p.slice(0, i + 1) || p;
  const d = p.slice(0, i);
  return /^[A-Za-z]:$/.test(d) ? `${d}\\` : d;
}

export function joinPath(dir: string, ...parts: string[]): string {
  const sep = pathSep();
  let out = dir;
  for (const part of parts) {
    for (const seg of part.split(/[\\/]+/).filter(Boolean)) out = out.endsWith('/') || out.endsWith('\\') ? `${out}${seg}` : `${out}${sep}${seg}`;
  }
  return out;
}
