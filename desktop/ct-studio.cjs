'use strict';
/**
 * CT Studio desktop launcher: a local web server for the app + file access for it, and an app
 * window (Edge / Chrome / Chromium in app mode, or the default browser).
 *
 *  - Listens on 127.0.0.1 only. Requests whose Host is not 127.0.0.1:<port> / localhost:<port>
 *    are refused (DNS rebinding), API calls need the per-launch token (X-CT-Token header) and no
 *    CORS headers are ever sent, so other web pages cannot use the file API.
 *  - No network access of any kind: everything (app files included) is local.
 *  - Files are only written where the app asks (corrected masks, review, exports); an existing
 *    file is replaced only when the request says so (overwrite=1), atomically (temp file + rename).
 *
 * Runs as a Node single executable (scripts/desktop/build.mjs embeds dist/ as assets) or from
 * source: node desktop/ct-studio.cjs [--dist dist] [--port 47613] [--no-open] [--browser]
 */
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');

const APP = 'ct-studio';
const DEFAULT_PORT = 47613;
const MAX_RECENT = 12;
const IMAGE_RE = /\.(nii|nii\.gz|nrrd|nhdr|mha|mhd|dcm)$/i;

// ------------------------------------------------------------------ app files

function seaApi() {
  try {
    const sea = require('node:sea');
    return sea.isSea() ? sea : null;
  } catch {
    return null;
  }
}

/** App files: embedded in the executable, or a dist/ directory. */
function assetSource(distDir) {
  const sea = seaApi();
  if (sea && !distDir) {
    const manifest = JSON.parse(sea.getAsset('manifest.json', 'utf8'));
    const files = new Set(manifest.files);
    return { version: manifest.version, has: (p) => files.has(p), read: (p) => Buffer.from(sea.getAsset(`dist/${p}`)) };
  }
  const root = path.resolve(distDir || path.join(__dirname, '..', 'dist'));
  let version = 'dev';
  try {
    version = JSON.parse(fs.readFileSync(path.join(root, '..', 'package.json'), 'utf8')).version;
  } catch {
    /* not next to package.json */
  }
  const resolve = (p) => {
    const f = path.resolve(root, p);
    return f.startsWith(root + path.sep) ? f : null;
  };
  return {
    version,
    has: (p) => {
      const f = resolve(p);
      return !!f && fs.statSync(f, { throwIfNoEntry: false })?.isFile() === true;
    },
    read: (p) => fs.readFileSync(resolve(p)),
  };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

// ------------------------------------------------------------------ state (recent folders)

function dataDirDefault() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'CT Studio');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'CT Studio');
  return path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'ct-studio');
}

function makeState(dataDir) {
  const file = path.join(dataDir, 'state.json');
  let state = { recent: [] };
  try {
    state = { recent: [], ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    /* first run */
  }
  const save = () => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(state, null, 2));
    } catch {
      /* state is a convenience */
    }
  };
  return {
    recent: () => state.recent.filter((r) => fs.existsSync(r.path)),
    addRecent(entry) {
      const key = path.resolve(entry.path).toLowerCase();
      state.recent = [{ ...entry, path: path.resolve(entry.path), at: new Date().toISOString() }, ...state.recent.filter((r) => r.path.toLowerCase() !== key)].slice(0, MAX_RECENT);
      save();
    },
    removeRecent(p) {
      const key = path.resolve(p).toLowerCase();
      state.recent = state.recent.filter((r) => r.path.toLowerCase() !== key);
      save();
    },
  };
}

// ------------------------------------------------------------------ file helpers

/** Desktop / Documents / Downloads, also when Windows moved them (OneDrive, other drive). */
function knownFolders() {
  const home = os.homedir();
  const found = { Desktop: path.join(home, 'Desktop'), Documents: path.join(home, 'Documents'), Downloads: path.join(home, 'Downloads') };
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      const value = (name) => {
        const m = new RegExp(`^\\s*${name.replace(/[{}]/g, '\\$&')}\\s+REG_(?:EXPAND_)?SZ\\s+(.+)$`, 'mi').exec(out);
        return m ? m[1].trim().replace(/%([^%]+)%/g, (_, v) => process.env[v] ?? `%${v}%`) : null;
      };
      found.Desktop = value('Desktop') || found.Desktop;
      found.Documents = value('Personal') || found.Documents;
      found.Downloads = value('{374DE290-123F-4565-9164-39C4925E467B}') || found.Downloads;
    } catch {
      /* defaults */
    }
  }
  return found;
}

let knownCache = null;

function places() {
  const home = os.homedir();
  const out = [{ name: 'Home', path: home }];
  knownCache ??= knownFolders();
  for (const [n, p] of Object.entries(knownCache)) if (fs.existsSync(p)) out.push({ name: n, path: p });
  if (process.platform === 'win32') {
    for (let c = 65; c <= 90; c++) {
      const d = `${String.fromCharCode(c)}:\\`;
      try {
        fs.accessSync(d);
        out.push({ name: `${String.fromCharCode(c)}:`, path: d, drive: true });
      } catch {
        /* no drive */
      }
    }
  } else {
    out.push({ name: '/', path: '/', drive: true });
    for (const m of ['/media', '/mnt']) if (fs.existsSync(m)) out.push({ name: m, path: m, drive: true });
  }
  return out;
}

function absPath(p) {
  if (typeof p !== 'string' || !p.trim()) throw httpError(400, 'A path is required.');
  if (p.includes('\0')) throw httpError(400, 'Invalid path.');
  if (!path.isAbsolute(p)) throw httpError(400, 'The path must be absolute.');
  return path.resolve(p);
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

async function listDir(dir) {
  const dirents = await fsp.readdir(dir, { withFileTypes: true });
  const entries = [];
  let caseFolders = 0;
  for (const d of dirents) {
    if (d.name.startsWith('.') || d.name === '$RECYCLE.BIN' || d.name === 'System Volume Information') continue;
    const full = path.join(dir, d.name);
    let st;
    try {
      st = await fsp.stat(full);
    } catch {
      continue;
    }
    const e = { name: d.name, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: st.mtimeMs };
    if (e.dir && entries.length < 400) {
      try {
        const inner = await fsp.readdir(full);
        e.images = inner.filter((n) => IMAGE_RE.test(n)).length;
        if (e.images) caseFolders++;
      } catch {
        e.images = 0;
      }
    }
    entries.push(e);
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? null : parent, caseFolders, entries };
}

async function tree(root, depth, limit = 50000) {
  const files = [];
  const walk = async (dir, rel, d) => {
    let dirents;
    try {
      dirents = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of dirents) {
      if (e.name.startsWith('.') || files.length >= limit) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (d > 0) await walk(path.join(dir, e.name), r, d - 1);
      } else if (e.isFile()) {
        try {
          files.push({ path: r, size: (await fsp.stat(path.join(dir, e.name))).size });
        } catch {
          /* vanished */
        }
      }
    }
  };
  await walk(root, '', depth);
  return files;
}

function reveal(p) {
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st) throw httpError(404, 'Not found.');
  const opts = { detached: true, stdio: 'ignore' };
  if (process.platform === 'win32') {
    const args = st.isDirectory() ? [`"${p}"`] : [`/select,"${p}"`];
    spawn('explorer.exe', args, { ...opts, windowsVerbatimArguments: true }).unref();
  } else if (process.platform === 'darwin') spawn('open', st.isDirectory() ? [p] : ['-R', p], opts).unref();
  else spawn('xdg-open', [st.isDirectory() ? p : path.dirname(p)], opts).unref();
}

// ------------------------------------------------------------------ server

/**
 * @param {{ distDir?: string, port?: number, token?: string, dataDir?: string, host?: string,
 *           log?: (msg: string) => void, onQuit?: () => void }} opts
 */
function createCtServer(opts = {}) {
  const assets = assetSource(opts.distDir);
  const token = opts.token || crypto.randomBytes(24).toString('hex');
  const tokenBuf = Buffer.from(token);
  const dataDir = opts.dataDir || dataDirDefault();
  const state = makeState(dataDir);
  const log = opts.log || (() => undefined);
  let port = 0;
  let lastPing = 0;

  const json = (res, status, body) => {
    const s = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(s) });
    res.end(s);
  };

  const readJson = async (req) => {
    let n = 0;
    const chunks = [];
    for await (const c of req) {
      n += c.length;
      if (n > 1e6) throw httpError(413, 'Request too large.');
      chunks.push(c);
    }
    try {
      return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    } catch {
      throw httpError(400, 'Invalid JSON.');
    }
  };

  const tokenOk = (req) => {
    const t = Buffer.from(String(req.headers['x-ct-token'] || ''));
    return t.length === tokenBuf.length && crypto.timingSafeEqual(t, tokenBuf);
  };

  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/hello') return json(res, 200, { app: APP, version: assets.version });
    if (!tokenOk(req)) return json(res, 401, { error: 'Missing or wrong token. Start CT Studio from its program.' });
    const q = (k) => url.searchParams.get(k);
    switch (route) {
      case 'GET /api/info':
        return json(res, 200, { app: APP, version: assets.version, platform: process.platform, sep: path.sep, home: os.homedir(), places: places(), recent: state.recent(), dataDir });
      case 'POST /api/ping':
        lastPing = Date.now();
        return json(res, 200, { ok: true });
      case 'GET /api/list':
        return json(res, 200, await listDir(absPath(q('path'))));
      case 'GET /api/stat': {
        const st = await fsp.stat(absPath(q('path'))).catch(() => null);
        return json(res, 200, st ? { exists: true, dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs } : { exists: false });
      }
      case 'GET /api/tree': {
        const root = absPath(q('root'));
        const st = await fsp.stat(root).catch(() => null);
        if (!st?.isDirectory()) throw httpError(404, `Folder not found: ${root}`);
        const depth = Math.max(0, Math.min(6, Number(q('depth') ?? 3)));
        return json(res, 200, { root, name: path.basename(root) || root, files: await tree(root, depth) });
      }
      case 'GET /api/file': {
        const p = absPath(q('path'));
        const st = await fsp.stat(p).catch(() => null);
        if (!st?.isFile()) throw httpError(404, `File not found: ${p}`);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-store', 'Last-Modified': new Date(st.mtimeMs).toUTCString() });
        if (req.method === 'HEAD') return res.end();
        await pipeline(fs.createReadStream(p), res);
        return;
      }
      case 'PUT /api/file': {
        const p = absPath(q('path'));
        const overwrite = q('overwrite') === '1';
        const dir = path.dirname(p);
        if (q('mkdirs') === '1') await fsp.mkdir(dir, { recursive: true });
        const dst = await fsp.stat(dir).catch(() => null);
        if (!dst?.isDirectory()) throw httpError(404, `Folder not found: ${dir}`);
        const existing = await fsp.stat(p).catch(() => null);
        if (existing?.isDirectory()) throw httpError(409, `${p} is a folder.`);
        if (existing && !overwrite) return json(res, 409, { error: `${path.basename(p)} already exists.`, exists: true });
        const tmp = path.join(dir, `.${path.basename(p)}.ct-studio-${crypto.randomBytes(4).toString('hex')}.tmp`);
        try {
          await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }));
          await fsp.rename(tmp, p);
        } catch (e) {
          await fsp.rm(tmp, { force: true }).catch(() => undefined);
          throw e;
        }
        log(`wrote ${p}`);
        return json(res, 200, { path: p, size: (await fsp.stat(p)).size });
      }
      case 'POST /api/reveal':
        reveal(absPath((await readJson(req)).path));
        return json(res, 200, { ok: true });
      case 'POST /api/recent': {
        const b = await readJson(req);
        state.addRecent({ path: absPath(b.path), kind: b.kind === 'file' ? 'file' : 'dataset', name: String(b.name || path.basename(b.path)).slice(0, 200), detail: b.detail ? String(b.detail).slice(0, 200) : undefined });
        return json(res, 200, { recent: state.recent() });
      }
      case 'DELETE /api/recent':
        state.removeRecent(absPath(q('path')));
        return json(res, 200, { recent: state.recent() });
      case 'POST /api/quit':
        json(res, 200, { ok: true });
        setTimeout(() => (opts.onQuit ? opts.onQuit() : process.exit(0)), 100);
        return;
      default:
        return json(res, 404, { error: 'Unknown API call.' });
    }
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    let p = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (p.includes('..') || p.includes('\0')) {
      res.writeHead(400).end();
      return;
    }
    if (!p || !assets.has(p)) {
      if (path.extname(p) && p !== 'index.html') {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
        return;
      }
      p = 'index.html';
    }
    const body = assets.read(p);
    const ext = path.extname(p).toLowerCase();
    const immutable = p.startsWith('assets/');
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...(ext === '.html' ? { 'Content-Security-Policy': CSP, 'X-Frame-Options': 'DENY' } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const server = http.createServer(async (req, res) => {
    const host = String(req.headers.host || '');
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
      return;
    }
    const url = new URL(req.url || '/', `http://${host}`);
    try {
      if (url.pathname.startsWith('/api/')) {
        const origin = req.headers.origin;
        if (origin && origin !== `http://${host}`) return json(res, 403, { error: 'Forbidden origin.' });
        await api(req, res, url);
      } else serveStatic(req, res, url);
    } catch (e) {
      const status = e.status || (e.code === 'ENOENT' ? 404 : e.code === 'EACCES' || e.code === 'EPERM' ? 403 : 500);
      if (!res.headersSent) json(res, status, { error: e.status ? e.message : `${e.code || 'Error'}: ${e.message}` });
      else res.destroy();
      if (status >= 500) log(`error ${req.method} ${url.pathname}: ${e.stack || e}`);
    }
  });
  server.requestTimeout = 0; // large uploads

  return {
    server,
    token,
    version: assets.version,
    lastPing: () => lastPing,
    /** Listen on the first free port from `start`. */
    listen(start = DEFAULT_PORT, tries = 20) {
      const host = opts.host || '127.0.0.1';
      return new Promise((resolve, reject) => {
        let p = start;
        const attempt = () => {
          server.once('error', (e) => {
            if (e.code === 'EADDRINUSE' && start !== 0 && p < start + tries - 1) {
              p++;
              attempt();
            } else reject(e);
          });
          server.listen(p, host, () => {
            port = server.address().port;
            resolve(port);
          });
        };
        attempt();
      });
    },
    close: () => new Promise((r) => server.close(() => r())),
  };
}

// ------------------------------------------------------------------ app window

function findBrowser() {
  const env = process.env;
  if (process.platform === 'win32') {
    const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
    const rel = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'Chromium\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'];
    for (const r of rel) for (const root of roots) if (fs.existsSync(path.join(root, r))) return path.join(root, r);
    return null;
  }
  if (process.platform === 'darwin') {
    for (const p of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']) if (fs.existsSync(p)) return p;
    return null;
  }
  for (const n of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser']) {
    try {
      const p = execFileSync('which', [n], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (p) return p;
    } catch {
      /* not installed */
    }
  }
  return null;
}

/** Opens the app. Returns the browser process when it is an app window we can watch. */
function openWindow(url, dataDir, { defaultBrowser = false, log = () => undefined } = {}) {
  const browser = defaultBrowser ? null : findBrowser();
  if (browser) {
    const args = [`--app=${url}`, `--user-data-dir=${path.join(dataDir, 'browser-profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-features=Translate,msEdgeSidebarV2', '--start-maximized'];
    if (process.platform === 'linux') args.push('--class=CT Studio');
    log(`opening ${browser}`);
    const child = spawn(browser, args, { stdio: 'ignore', detached: false });
    child.on('error', (e) => log(`browser failed: ${e.message}`));
    return child;
  }
  log('opening the default browser');
  const opts = { stdio: 'ignore', detached: true };
  if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '""', `"${url}"`], { ...opts, windowsVerbatimArguments: true }).unref();
  else if (process.platform === 'darwin') spawn('open', [url], opts).unref();
  else spawn('xdg-open', [url], opts).unref();
  return null;
}

// ------------------------------------------------------------------ main

function parseArgs(argv) {
  const a = { port: DEFAULT_PORT, open: true, defaultBrowser: false, idleExit: 120 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i];
    if (k === '--port') a.port = Number(next());
    else if (k === '--dist') a.distDir = next();
    else if (k === '--data') a.dataDir = next();
    else if (k === '--token') a.token = next();
    else if (k === '--no-open') a.open = false;
    else if (k === '--browser') a.defaultBrowser = true;
    else if (k === '--idle-exit') a.idleExit = Number(next());
    else if (k === '--help' || k === '-h') a.help = true;
  }
  return a;
}

async function probe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/hello', timeout: 1500, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(s).app === APP);
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write('CT Studio (research use only)\n  --port N     first port to try (default 47613)\n  --no-open    do not open a window\n  --browser    open in the default browser instead of an app window\n  --idle-exit S  quit S seconds after the last window closed (0 = never)\n  --dist DIR   serve app files from DIR\n  --data DIR   settings / browser profile folder\n');
    return;
  }
  const dataDir = path.resolve(args.dataDir || dataDirDefault());
  fs.mkdirSync(dataDir, { recursive: true });
  const logFile = path.join(dataDir, 'ct-studio.log');
  const log = (m) => {
    try {
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`);
    } catch {
      /* no log */
    }
  };
  const sessionFile = path.join(dataDir, 'session.json');

  // already running: open another window of it
  if (!args.token) {
    try {
      const s = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      if (s.port && s.token && (await probe(s.port))) {
        log(`already running on ${s.port}`);
        if (args.open) openWindow(`http://127.0.0.1:${s.port}/?ct-token=${s.token}`, dataDir, { defaultBrowser: args.defaultBrowser, log });
        return;
      }
    } catch {
      /* not running */
    }
  }

  let quitting = false;
  const quit = (why) => {
    if (quitting) return;
    quitting = true;
    log(`quit (${why})`);
    try {
      const s = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      if (s.pid === process.pid) fs.rmSync(sessionFile, { force: true });
    } catch {
      /* gone */
    }
    process.exit(0);
  };
  const app = createCtServer({ distDir: args.distDir, token: args.token, dataDir, log, onQuit: () => quit('quit from the app') });
  const port = await app.listen(args.port);
  fs.writeFileSync(sessionFile, JSON.stringify({ port, token: app.token, pid: process.pid }), { mode: 0o600 });
  const url = `http://127.0.0.1:${port}/?ct-token=${app.token}`;
  log(`CT Studio ${app.version} on ${url.replace(app.token, '…')}`);
  if (!args.open) {
    try {
      process.stdout.write(`CT Studio ${app.version}: ${url}\n`);
    } catch {
      /* no console */
    }
  }

  const started = Date.now();
  if (args.open) {
    const child = openWindow(url, dataDir, { defaultBrowser: args.defaultBrowser, log });
    // an app window with its own profile: quit with it (unless it handed over to a running one)
    child?.on('exit', () => {
      if (Date.now() - started > 8000) setTimeout(() => quit('window closed'), 1500);
    });
  }
  // safety net: quit when no window has pinged for a while
  if (args.idleExit > 0) {
    setInterval(() => {
      const last = app.lastPing() || started;
      if (Date.now() - last > args.idleExit * 1000) quit('no window open');
    }, 5000).unref();
  }
  process.on('SIGINT', () => quit('SIGINT'));
  process.on('SIGTERM', () => quit('SIGTERM'));
}

module.exports = { createCtServer, parseArgs, DEFAULT_PORT };

if (seaApi() || require.main === module) {
  process.stdout.on?.('error', () => undefined);
  // in a single executable argv[1] is the first argument, unless it repeats the executable
  const argv = seaApi() && process.argv[1] !== process.execPath ? process.argv.slice(1) : process.argv.slice(2);
  main(argv).catch((e) => {
    try {
      fs.mkdirSync(dataDirDefault(), { recursive: true });
      fs.appendFileSync(path.join(dataDirDefault(), 'ct-studio.log'), `${new Date().toISOString()} fatal: ${e.stack || e}\n`);
    } catch {
      /* nothing else to do */
    }
    process.exit(1);
  });
}
