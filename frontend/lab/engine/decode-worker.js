// @ts-nocheck
// The editor's shared decoder thread (frontend/photos/app/decoder.js starts it and queues its work; engine/raw is the
// Rust decoder it runs, built by scripts/engine-raw-build.mjs): it opens the RAF and bins the X-Trans mosaic into the
// editing proxy, off the page's thread so the UI never stalls.
// On a cross-origin isolated page (our service worker's COOP and COEP) it loads the threads build (pkg-threads/:
// shared memory, a rayon pool on Web Workers) so rawler decodes the RAF's strips on every core; otherwise, or
// if the pool does not start, the one-thread build.

import { lensOf } from './lens.js';
import { still } from './picture.js';
import { binned, unpack } from './stack.js';
import { pushOf } from './exif.js';

/** From the camera JPEG's Exif: how to turn the photo upright (rawler reads no orientation from a RAF), and
 * Fujifilm's DR setting (100, 200 or 400) from its maker notes: DR200 and DR400 shoot 1 and 2 stops darker on
 * purpose, and the developer adds it back. @param {DataView} j */
function exifInfo(j) {
  const out = { dr: 100, orientation: 'Normal', settings: '', iso: 0, fNumber: 0 };
  try {
    let a = 2;
    while (a + 10 <= j.byteLength && j.getUint8(a) === 0xff && j.getUint8(a + 1) !== 0xda) {
      if (j.getUint16(a) === 0xffe1 && j.getUint32(a + 4) === 0x45786966) break;
      const len = j.getUint16(a + 2);
      if (len < 2) return out;
      a += 2 + len;
    }
    if (a + 18 > j.byteLength || j.getUint16(a) !== 0xffe1 || j.getUint32(a + 4) !== 0x45786966) return out;
    const t = a + 10, le = j.getUint16(t) === 0x4949, u16 = (o) => j.getUint16(t + o, le), u32 = (o) => j.getUint32(t + o, le);
    const find = (/** @type {number} */ ifd, /** @type {number} */ tag) => { for (let k = 0, n = u16(ifd); k < n; k++) if (u16(ifd + 2 + k * 12) === tag) return ifd + 2 + k * 12; return -1; };
    const ifd0 = u32(4), o = find(ifd0, 0x0112);
    if (o >= 0) out.orientation = { 3: 'Rotate180', 6: 'Rotate90', 8: 'Rotate270' }[u16(o + 8)] || 'Normal';
    const exifEntry = find(ifd0, 0x8769);
    if (exifEntry < 0) return out;
    const exif = u32(exifEntry + 8), sens = find(exif, 0x8827), rei = find(exif, 0x8832), fn = find(exif, 0x829d);
    if (sens >= 0) out.iso = u16(sens + 2) === 4 ? u32(sens + 8) : u16(sens + 8);
    if ((!out.iso || out.iso === 65535) && rei >= 0) out.iso = u32(rei + 8);
    if (fn >= 0) { const p = u32(fn + 8), den = u32(p + 4); if (den) out.fNumber = u32(p) / den; }
    const mnEntry = find(exif, 0x927c);
    if (mnEntry < 0) return out;
    const mn = t + u32(mnEntry + 8);
    if (mn + 12 > j.byteLength || j.getUint32(mn) !== 0x46554a49 || j.getUint32(mn + 4) !== 0x46494c4d) return out;   // 'FUJIFILM'
    const io = mn + j.getUint32(mn + 8, true);
    const mk = /** @type {Record<number, number>} */ ({});
    for (let k = 0, n = j.getUint16(io, true); k < n; k++) {
      const e = io + 2 + k * 12, type = j.getUint16(e + 2, true);
      mk[j.getUint16(e, true)] = type === 3 ? j.getUint16(e + 8, true) : type === 8 ? j.getInt16(e + 8, true) : type === 9 ? j.getInt32(e + 8, true) : type === 4 ? j.getUint32(e + 8, true) : NaN;
    }
    out.dr = mk[0x1403] || 100;
    out.settings = recipe(mk);
  } catch {}
  return out;
}

/** The shot's in-camera settings that change the camera's JPEG (Fujifilm maker notes, as exiftool names them):
 * film simulation, highlight and shadow tone, colour. @param {Record<number, number>} mk */
function recipe(mk) {
  const FILM = /** @type {Record<number, string>} */ ({ 0: 'PROVIA', 0x120: 'ASTIA', 0x200: 'Velvia', 0x400: 'Velvia', 0x500: 'Pro Neg Std', 0x501: 'Pro Neg Hi', 0x600: 'CLASSIC CHROME', 0x700: 'ETERNA', 0x800: 'CLASSIC Neg', 0x900: 'BLEACH BYPASS', 0xa00: 'NOSTALGIC Neg', 0xb00: 'REALA ACE' });
  // a black-and-white shot has no film simulation tag: its kind and colour filter are in the saturation tag
  const MONO = /** @type {Record<number, string>} */ ({ 0x300: 'Monochrome', 0x301: 'Monochrome+R', 0x302: 'Monochrome+Ye', 0x303: 'Monochrome+G', 0x310: 'Sepia', 0x500: 'ACROS', 0x501: 'ACROS+R', 0x502: 'ACROS+Ye', 0x503: 'ACROS+G' });
  const SAT = /** @type {Record<number, string>} */ ({ 0: '0', 0x80: '+1', 0x100: '+2', 0xc0: '+3', 0xe0: '+4', 0x180: '-1', 0x400: '-2', 0x4c0: '-3', 0x4e0: '-4', 0x300: 'B&W', 0x500: 'ACROS', 0x8000: 'film' });
  const tone = (/** @type {number} */ v) => (Number.isFinite(v) ? v === 0 ? '0' : `${v < 0 ? '+' : ''}${-v / 16}` : '?');
  const film = 0x1401 in mk ? FILM[mk[0x1401]] ?? `0x${mk[0x1401].toString(16)}` : MONO[mk[0x1003]] || 'B&W';
  return `${film} · highlights ${tone(mk[0x1041])} · shadows ${tone(mk[0x1040])} · colour ${SAT[mk[0x1003]] ?? `0x${(mk[0x1003] ?? 0).toString(16)}`}`;
}

const THREADS = Math.max(1, Math.min(8, navigator.hardwareConcurrency || 4));
// How long the decoder took to start, in ms: its code loaded, its WebAssembly made ready, its threads started.
// It rides on each decode's answer (`boot`), so the phone's own numbers say where an open's time goes.
const boot = { code: 0, wasm: 0, pool: 0 }, born = performance.now(), ms = (/** @type {number} */ t) => Math.round(performance.now() - t);
async function threaded() {
  let t = performance.now();
  const glue = await import('./pkg-threads/th_raw.js');
  boot.code = ms(t); t = performance.now();
  await glue.default({ module_or_path: new URL('./pkg-threads/th_raw_bg.wasm', import.meta.url) });
  boot.wasm = ms(t); t = performance.now();
  await Promise.race([glue.initThreadPool(THREADS), new Promise((_, no) => setTimeout(() => no(new Error('the decode threads did not start')), 10_000))]);
  boot.pool = ms(t);
  return { decode: glue.decode, jpeg: glue.jpeg, threads: THREADS };
}
async function plain() {
  let t = performance.now();
  const glue = await import('./pkg/th_raw.js');
  boot.code = ms(t); t = performance.now();
  await glue.default({ module_or_path: new URL('./pkg/th_raw_bg.wasm', import.meta.url) });
  boot.wasm = ms(t);
  return { decode: glue.decode, jpeg: glue.jpeg, threads: 1 };
}
let threadsError = '';
// A pool that did not start leaves its half-started threads where this thread cannot reach them. The editor's
// (app/decoder.js: its threads are named 'decoder', or 'one-thread' once one asked) is asked to let this thread go
// and start a one-thread one, which never tries the pool; another page's thread goes on in one thread, as before.
const editor = self.name === 'decoder' || self.name === 'one-thread', pooled = self.crossOriginIsolated && THREADS > 1 && self.name !== 'one-thread';
const ready = pooled ? threaded().catch((err) => {
  threadsError = String(err?.message || err); console.warn(`decoder: one thread (${err})`);
  if (!editor) return plain();
  self.postMessage({ restart: true, why: threadsError }); return new Promise(() => {});
}) : plain();
// The editor holds its requests until this is said; one that cannot be decoded hears why from its own answer.
if (editor) ready.then(({ threads }) => self.postMessage({ up: true, threads }), (err) => self.postMessage({ up: false, error: String(err?.message || err) }));
// A message is a RAF's bytes, or { buf, full: true, tag } to also get the sensor's own pixels, for 100 % and
// export. Every answer carries the request's tag, so a page that has moved on to another photo can tell.
// { jpeg: [rgb, width, rows, quality, fine], tag } is one band of an export's JPEG to encode (files.js).
// { picture: file, tag } is a JPEG to open: a picture already, which needs no decoder (picture.js).
// { stack: file, full, tag } is a stack to open: frames averaged into one, kept as sensor data (stack.js).
self.onmessage = async (e) => {
  const tag = e.data.tag;
  try {
    if (e.data.jpeg) {
      const out = (await ready).jpeg(...e.data.jpeg);
      self.postMessage({ jpeg: out, tag }, [out.buffer]);
      return;
    }
    if (e.data.picture) {
      const s = await still(e.data.picture);
      self.postMessage({ ...s, tag }, [s.proxy.buffer, s.picture]);
      return;
    }
    if (e.data.stack) {
      const { meta, mosaic } = unpack(await e.data.stack.arrayBuffer());
      self.postMessage({ preview: true, dr: meta.dr || 100, settings: meta.settings || '', tag });
      const proxy = binned(mosaic, meta);
      self.postMessage({ meta, width: meta.proxyWidth, height: meta.proxyHeight, proxy, decodeMs: 0, threads: 1, threadsError: '', tag }, [proxy.buffer]);
      if (e.data.full && meta.cfaWidth === 6) self.postMessage({ mosaic, tag }, [mosaic.buffer]);
      return;
    }
    const buf = e.data.buf ?? e.data;
    // the camera's own JPEG first (RAF header: its offset and length at bytes 84 and 88, big-endian), so the
    // photo shows while the RAW decodes
    const v = new DataView(buf);
    let info = { dr: 100, orientation: 'Normal', settings: '', iso: 0, fNumber: 0 };
    if (v.byteLength > 92 && new TextDecoder().decode(new Uint8Array(buf, 0, 8)) === 'FUJIFILM') {
      const off = v.getUint32(84), len = v.getUint32(88);
      if (off + len <= v.byteLength) {
        info = exifInfo(new DataView(buf, off, len));
        const told = info.dr; info.dr = pushOf(v) ?? told;   // the RAF's own record of the camera's push, where it has one (exif.js)
        self.postMessage({ preview: new Blob([new Uint8Array(buf, off, len)], { type: 'image/jpeg' }), dr: info.dr, dr0: told, settings: info.settings, tag });   // dr0: by the maker notes' DR setting alone, as it was read until 2026-11-13 (an edit made then keeps it)
      }
    }
    const lens = lensOf(buf), asked = performance.now();
    const { decode, threads } = await ready;
    const t0 = performance.now();
    const d = decode(new Uint8Array(buf));
    const t1 = performance.now();
    const proxy = d.proxy();
    let meta;
    try { meta = JSON.parse(d.meta()); } catch (err) { d.free(); throw new Error(`its metadata could not be read (${err?.message || err})`); }   // (a NaN or an infinity the Rust side wrote)
    if (meta.orientation === 'Normal') meta.orientation = info.orientation;
    meta.iso = info.iso; meta.dr = info.dr; meta.fNumber = info.fNumber; meta.lens = lens;   // the lens's own corrections, from the RAF (lens.js)
    const msg = { meta, width: d.width(), height: d.height(), proxy, decodeMs: t1 - t0, threads, threadsError, tag, boot: { ...boot, waited: Math.round(t0 - asked), age: Math.round(asked - born) } };
    self.postMessage(msg, [proxy.buffer]);
    // the sensor's pixels follow the editing copy, so the photo is on screen first
    const mosaic = e.data.full && meta.cfaWidth === 6 ? d.mosaic() : null;
    d.free();
    if (mosaic?.length) self.postMessage({ mosaic, tag }, [mosaic.buffer]);
  } catch (err) { self.postMessage({ error: String(err?.message || err), tag }); }
};
