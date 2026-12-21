/**
 * Builds CT Studio desktop: one executable that serves the app on 127.0.0.1 and opens it in an
 * app window (Node single executable application with dist/ embedded; nothing is downloaded at
 * run time).
 *
 *   npm run desktop:build                 Windows x64 → release/CT Studio (Windows)/CT Studio.exe
 *   npm run desktop:build -- --linux      also Linux x64 → release/ct-studio-linux-x64/ct-studio
 *                                         (downloads the matching Linux Node binary once, at build time)
 *   options: --skip-web (use the existing dist/), --console (keep a console window on Windows)
 */
import { execFileSync, execSync } from 'node:child_process';
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { ico } from '../make-icons.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = join(root, 'release');
const work = join(out, '.build');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const log = (m) => console.log(`[desktop] ${m}`);

mkdirSync(work, { recursive: true });
if (!args.has('--skip-web')) {
  log('building the web app (npm run build)…');
  execSync('npm run build', { cwd: root, stdio: 'inherit' });
}

// ---- app files → SEA assets
const dist = join(root, 'dist');
const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (!n.endsWith('.map')) files.push(relative(dist, p).replace(/\\/g, '/'));
  }
};
walk(dist);
if (!files.includes('index.html')) throw new Error('dist/index.html missing: run npm run build');
const manifestPath = join(work, 'manifest.json');
writeFileSync(manifestPath, JSON.stringify({ version: pkg.version, files }));
const assets = { 'manifest.json': manifestPath };
for (const f of files) assets[`dist/${f}`] = join(dist, f);
const blob = join(work, 'sea-prep.blob');
const cfg = join(work, 'sea-config.json');
writeFileSync(cfg, JSON.stringify({ main: join(root, 'desktop', 'ct-studio.cjs'), output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, assets }, null, 2));
log(`embedding ${files.length} app files…`);
execFileSync(process.execPath, ['--experimental-sea-config', cfg], { stdio: 'inherit' });
const { inject } = await import('postject');

// ---- Windows
async function buildWindows() {
  if (process.platform !== 'win32') {
    log('Windows build skipped (build it on Windows: it needs node.exe and rcedit)');
    return;
  }
  const dir = join(out, 'CT Studio (Windows)');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, 'CT Studio.exe');
  copyFileSync(process.execPath, exe);
  stripSignature(exe); // Node.js's own signature would be broken by the changes below
  const icon = join(work, 'ct-studio.ico');
  writeFileSync(icon, ico());
  const { rcedit } = await import('rcedit');
  await rcedit(exe, {
    icon,
    'file-version': pkg.version,
    'product-version': pkg.version,
    'version-string': {
      ProductName: 'CT Studio',
      FileDescription: 'CT Studio — local CT viewer and mask review (research use only)',
      CompanyName: 'CT Studio',
      OriginalFilename: 'CT Studio.exe',
      InternalFilename: 'CT Studio',
      LegalCopyright: 'Research use only. Not a medical device.',
    },
  });
  await inject(exe, 'NODE_SEA_BLOB', readFileSync(blob), { sentinelFuse: FUSE });
  if (!args.has('--console')) setGuiSubsystem(exe);
  writeFileSync(join(dir, 'README.txt'), readme('CT Studio.exe'));
  log(`Windows: ${relative(root, exe)} (${(statSync(exe).size / 1e6).toFixed(0)} MB)`);
}

/**
 * Remove the Authenticode signature copied with node.exe: once resources and the app are added it
 * is invalid, and its table entry would point into the middle of the file. The result is a clean
 * unsigned program, ready to be signed (see the code signing policy in README.md).
 */
function stripSignature(exe) {
  const b = readFileSync(exe);
  const pe = b.readUInt32LE(0x3c);
  if (b.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file');
  const opt = pe + 24;
  const entry = opt + (b.readUInt16LE(opt) === 0x20b ? 112 : 96) + 4 * 8; // data directory 4: certificate table
  const offset = b.readUInt32LE(entry);
  const size = b.readUInt32LE(entry + 4);
  if (!size) return;
  if (offset + size !== b.length) throw new Error('signature is not at the end of node.exe');
  b.writeUInt32LE(0, entry);
  b.writeUInt32LE(0, entry + 4);
  writeFileSync(exe, b.subarray(0, offset));
}

/** No console window: PE optional header Subsystem = WINDOWS_GUI. */
function setGuiSubsystem(exe) {
  const b = readFileSync(exe);
  const pe = b.readUInt32LE(0x3c);
  if (b.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file');
  const opt = pe + 24;
  b.writeUInt16LE(2, opt + 68);
  writeFileSync(exe, b);
}

// ---- Linux
async function buildLinux() {
  const ver = process.version;
  const name = `node-${ver}-linux-x64`;
  // on Linux x64 the running Node is the binary to use; elsewhere it is downloaded once
  const cache = process.platform === 'linux' && process.arch === 'x64' ? process.execPath : join(work, `${name}.node`);
  if (!existsSync(cache)) {
    const url = `https://nodejs.org/dist/${ver}/${name}.tar.gz`;
    log(`downloading ${url} (build time only)…`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed: ${res.status}`);
    const tgz = join(work, `${name}.tar.gz`);
    await pipeline(res.body, createWriteStream(tgz));
    const tar = gunzipSync(readFileSync(tgz));
    let off = 0;
    let found = false;
    while (off + 512 <= tar.length) {
      const fname = tar.toString('utf8', off, off + 100).replace(/\0.*$/s, '');
      if (!fname) break;
      const size = parseInt(tar.toString('ascii', off + 124, off + 136).replace(/\0.*$/s, '').trim(), 8) || 0;
      if (fname === `${name}/bin/node`) {
        writeFileSync(cache, tar.subarray(off + 512, off + 512 + size));
        found = true;
        break;
      }
      off += 512 + Math.ceil(size / 512) * 512;
    }
    rmSync(tgz, { force: true });
    if (!found) throw new Error('bin/node not found in the archive');
  }
  const dir = join(out, 'ct-studio-linux-x64');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, 'ct-studio');
  copyFileSync(cache, exe);
  await inject(exe, 'NODE_SEA_BLOB', readFileSync(blob), { sentinelFuse: FUSE });
  chmodSync(exe, 0o755);
  writeFileSync(join(dir, 'ct-studio.png'), (await import('../make-icons.mjs')).png(256, (await import('../make-icons.mjs')).render(256)));
  writeFileSync(
    join(dir, 'ct-studio.desktop'),
    ['[Desktop Entry]', 'Type=Application', 'Name=CT Studio', 'Comment=Local CT viewer and mask review (research use only)', 'Exec=ct-studio', 'Icon=ct-studio', 'Terminal=false', 'Categories=Science;MedicalSoftware;', 'StartupWMClass=CT Studio', ''].join('\n'),
  );
  writeFileSync(join(dir, 'README.txt'), readme('./ct-studio'));
  log(`Linux: ${relative(root, exe)} (${(statSync(exe).size / 1e6).toFixed(0)} MB)`);
}

function readme(exe) {
  return `CT Studio ${pkg.version} — local CT viewer and manual segmentation / mask review.
RESEARCH USE ONLY. Not a medical device; not for clinical diagnosis or treatment decisions.

Start: ${exe}
  Opens CT Studio in its own window (Microsoft Edge, Google Chrome or Chromium in app mode;
  otherwise the default browser). Close the window to quit, or use the power button in the app.

Everything runs on this computer:
  - a small web server listens on 127.0.0.1 only (port 47613 or the next free one) and is not
    reachable from other computers; other web pages cannot use it (per-launch access token);
  - no internet connection is needed or used;
  - images are read and results written directly in your folders (corrected masks are saved
    next to the original as mask_corrected.nii.gz; originals are never modified).

Settings, recent folders, the app window's profile and a log are kept in
  Windows: %LOCALAPPDATA%\\CT Studio      Linux: ~/.local/state/ct-studio

Options: --browser (default browser instead of an app window), --port N, --no-open
`;
}

await buildWindows();
if (args.has('--linux')) await buildLinux();
log('done');
