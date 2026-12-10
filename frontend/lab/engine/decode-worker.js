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
import { parseFujiJpeg } from './fuji-makernote.js';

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
      const sbuf = e.data.stack instanceof ArrayBuffer ? e.data.stack : await e.data.stack.arrayBuffer();
      const { meta, mosaic } = unpack(sbuf);
      self.postMessage({ preview: true, dr: meta.dr || 100, settings: meta.settings || '', fuji: meta.fuji || null, tag });
      const proxy = binned(mosaic, meta);
      self.postMessage({ meta, width: meta.proxyWidth, height: meta.proxyHeight, proxy, decodeMs: 0, threads: 1, threadsError: '', tag }, [proxy.buffer]);
      if (e.data.full && meta.cfaWidth === 6) self.postMessage({ mosaic, tag }, [mosaic.buffer]);
      return;
    }
    const buf = e.data.buf ?? e.data;
    // the camera's own JPEG first (RAF header: its offset and length at bytes 84 and 88, big-endian), so the
    // photo shows while the RAW decodes
    const v = new DataView(buf);
    let info = { dr: 100, orientation: 'Normal', settings: '', iso: 0, fNumber: 0, fuji: null };
    if (v.byteLength > 92 && new TextDecoder().decode(new Uint8Array(buf, 0, 8)) === 'FUJIFILM') {
      const off = v.getUint32(84), len = v.getUint32(88);
      if (off + len <= v.byteLength) {
        info = parseFujiJpeg(new DataView(buf, off, len));
        const told = info.dr; info.dr = pushOf(v) ?? told;   // the RAF's own record of the camera's push, where it has one (exif.js)
        self.postMessage({ preview: new Blob([new Uint8Array(buf, off, len)], { type: 'image/jpeg' }), dr: info.dr, dr0: told, settings: info.settings, fuji: info.fuji, tag });
      }
    }
    const lens = lensOf(buf), asked = performance.now();
    const { decode, threads } = await ready;
    const t0 = performance.now();
    const d = decode(new Uint8Array(buf));
    const t1 = performance.now();
    let mosaic = null;
    let meta;
    try {
      const proxy = d.proxy();
      try { meta = JSON.parse(d.meta()); } catch (err) { throw new Error(`its metadata could not be read (${err?.message || err})`); }
      if (meta.orientation === 'Normal') meta.orientation = info.orientation;
      meta.iso = info.iso; meta.dr = info.dr; meta.fNumber = info.fNumber; meta.lens = lens;
      if (info.fuji) meta.fuji = info.fuji;
      const msg = { meta, width: d.width(), height: d.height(), proxy, decodeMs: t1 - t0, threads, threadsError, tag, boot: { ...boot, waited: Math.round(t0 - asked), age: Math.round(asked - born) } };
      self.postMessage(msg, [proxy.buffer]);
      // the sensor's pixels follow the editing copy, so the photo is on screen first
      mosaic = e.data.full && meta.cfaWidth === 6 ? d.mosaic() : null;
    } finally { d.free(); }
    if (e.data.full && meta.cfaWidth === 6) {
      if (mosaic?.length) self.postMessage({ mosaic, tag }, [mosaic.buffer]);
      else self.postMessage({ error: 'the decoder gave an empty mosaic', tag });
    }
  } catch (err) { self.postMessage({ error: String(err?.message || err), tag }); }
};
