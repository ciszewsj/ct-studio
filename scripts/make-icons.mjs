// Generates the PWA PNG icons (no dependencies): node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#0b0d10');
const RING = hex('#38bdf8');
const ORGAN = hex('#9aa6b2');
const LESION = hex('#ef4444');

/** Coverage-based drawing in a 64-unit design space (matches public/favicon.svg). */
export function render(size) {
  const out = Buffer.alloc(size * size * 4);
  const S = 4; // supersampling
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const u = ((x + (sx + 0.5) / S) / size) * 64;
          const v = ((y + (sy + 0.5) / S) / size) * 64;
          // rounded square background (r = 12)
          const qx = Math.max(Math.abs(u - 32) - 20, 0);
          const qy = Math.max(Math.abs(v - 32) - 20, 0);
          if (Math.hypot(qx, qy) > 12) continue;
          let c = BG;
          const d = Math.hypot(u - 32, v - 32);
          if (((u - 32) / 12) ** 2 + ((v - 33) / 9) ** 2 <= 1) c = ORGAN;
          if (((u - 26) / 4) ** 2 + ((v - 33) / 3) ** 2 <= 1) c = LESION;
          if (Math.abs(d - 21) <= 2) c = RING;
          const tick = (Math.abs(u - 32) <= 1.5 && (v <= 14 && v >= 6 || v >= 50 && v <= 58)) || (Math.abs(v - 32) <= 1.5 && (u <= 14 && u >= 6 || u >= 50 && u <= 58));
          if (tick) c = RING;
          r += c[0];
          g += c[1];
          b += c[2];
          a += 255;
        }
      }
      const n = S * S;
      const i = (y * size + x) * 4;
      const cov = a / 255;
      out[i] = cov ? Math.round(r / cov) : 0;
      out[i + 1] = cov ? Math.round(g / cov) : 0;
      out[i + 2] = cov ? Math.round(b / cov) : 0;
      out[i + 3] = Math.round(a / n);
    }
  }
  return out;
}

/** Windows icon with PNG entries (16–256 px). */
export function ico(sizes = [16, 24, 32, 48, 64, 128, 256]) {
  const pngs = sizes.map((s) => png(s, render(s)));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    head[e] = s >= 256 ? 0 : s;
    head[e + 1] = s >= 256 ? 0 : s;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(pngs[i].length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += pngs[i].length;
  });
  return Buffer.concat([head, ...pngs]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const size of [192, 512]) {
    writeFileSync(new URL(`../public/icon-${size}.png`, import.meta.url), png(size, render(size)));
    console.log(`public/icon-${size}.png`);
  }
}
