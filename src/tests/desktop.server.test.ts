import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createCtServer } = require('../../desktop/ct-studio.cjs') as {
  createCtServer: (o: object) => { listen: (p: number) => Promise<number>; close: () => Promise<void>; token: string };
};

describe('desktop server (local file access for the app)', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-desktop-'));
  const dist = join(root, 'dist');
  const data = join(root, 'data');
  const ds = join(root, 'dataset');
  let port = 0;
  let srv: Awaited<ReturnType<typeof createCtServer>>;
  const base = () => `http://127.0.0.1:${port}`;
  const api = (p: string, init: RequestInit = {}) => fetch(`${base()}${p}`, { ...init, headers: { 'x-ct-token': srv.token, ...(init.headers ?? {}) } });

  beforeAll(async () => {
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>CT Studio</title>');
    writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');
    mkdirSync(join(ds, 'P01'), { recursive: true });
    mkdirSync(join(ds, 'P02'), { recursive: true });
    writeFileSync(join(ds, 'P01', 'image.nii.gz'), Buffer.from([1, 2, 3, 4]));
    writeFileSync(join(ds, 'P01', 'mask.nii.gz'), Buffer.from([5]));
    writeFileSync(join(ds, 'P02', 'image.nii.gz'), Buffer.from([6, 7]));
    srv = createCtServer({ distDir: dist, dataDir: data, onQuit: () => undefined });
    port = await srv.listen(0);
  });
  afterAll(async () => {
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('serves the app with a CSP; unknown routes fall back to index.html', async () => {
    const r = await fetch(`${base()}/`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await (await fetch(`${base()}/some/route`)).text()).toContain('CT Studio');
    expect((await fetch(`${base()}/assets/app.js`)).headers.get('content-type')).toContain('javascript');
    expect((await fetch(`${base()}/assets/missing.js`)).status).toBe(404);
  });

  it('refuses requests without the token, from other origins or other host names', async () => {
    expect((await fetch(`${base()}/api/hello`)).status).toBe(200);
    expect((await fetch(`${base()}/api/info`)).status).toBe(401);
    expect((await fetch(`${base()}/api/info`, { headers: { 'x-ct-token': 'nope' } })).status).toBe(401);
    expect((await api('/api/info', { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    // a DNS-rebinding page would send its own host name
    const http = await import('node:http');
    const status = await new Promise<number>((res) => http.get({ host: '127.0.0.1', port, path: '/', headers: { host: `evil.example:${port}` } }, (r) => res(r.statusCode ?? 0)));
    expect(status).toBe(403);
  });

  it('lists folders (case folders counted), the dataset tree and reads files', async () => {
    const info = await (await api('/api/info')).json();
    expect(info.places.length).toBeGreaterThan(0);
    const l = await (await api(`/api/list?path=${encodeURIComponent(ds)}`)).json();
    expect(l.caseFolders).toBe(2);
    expect(l.entries.map((e: { name: string }) => e.name)).toEqual(['P01', 'P02']);
    const t = await (await api(`/api/tree?root=${encodeURIComponent(ds)}`)).json();
    expect(t.files.map((f: { path: string }) => f.path).sort()).toEqual(['P01/image.nii.gz', 'P01/mask.nii.gz', 'P02/image.nii.gz']);
    const f = await api(`/api/file?path=${encodeURIComponent(join(ds, 'P01', 'image.nii.gz'))}`);
    expect([...new Uint8Array(await f.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    expect((await api(`/api/list?path=relative/path`)).status).toBe(400);
  });

  it('writes atomically and never replaces a file unless asked', async () => {
    const target = join(ds, 'P01', 'mask_corrected.nii.gz');
    const put = (overwrite: boolean, body: number[]) => api(`/api/file?path=${encodeURIComponent(target)}${overwrite ? '&overwrite=1' : ''}`, { method: 'PUT', body: new Uint8Array(body) });
    expect((await put(false, [9, 9])).status).toBe(200);
    expect([...readFileSync(target)]).toEqual([9, 9]);
    expect((await put(false, [1])).status).toBe(409);
    expect([...readFileSync(target)]).toEqual([9, 9]);
    expect((await put(true, [1, 2, 3])).status).toBe(200);
    expect([...readFileSync(target)]).toEqual([1, 2, 3]);
    expect(readdirSync(join(ds, 'P01')).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect((await api(`/api/file?path=${encodeURIComponent(join(ds, 'nofolder', 'x.txt'))}`, { method: 'PUT', body: 'x' })).status).toBe(404);
  });

  it('keeps recent folders in its own state file', async () => {
    await api('/api/recent', { method: 'POST', body: JSON.stringify({ path: ds, kind: 'dataset', detail: '2 cases' }) });
    const info = await (await api('/api/info')).json();
    expect(info.recent[0]).toMatchObject({ path: ds, kind: 'dataset', detail: '2 cases' });
    expect(existsSync(join(data, 'state.json'))).toBe(true);
    await api(`/api/recent?path=${encodeURIComponent(ds)}`, { method: 'DELETE' });
    expect((await (await api('/api/info')).json()).recent).toEqual([]);
  });
});
