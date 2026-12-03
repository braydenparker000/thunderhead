// A real RAF's sensor window as a small test photo, and the caches that make a second run open in seconds.
// Not a test itself. Used by tests/harness/* (and any real-file test that wants ~1/16 of the pixels).
//
// WHY. A 40 MP X-Trans RAF takes ~150 s per 100 % render on the software GPU (SwiftShader) and ~12 min for the editor's
// first "hq" kept copy. Most of what the harness checks (seams between tiles, the view equalling the export, the graph
// equalling the classic frame, the budget) does not need 40 MP: it needs real sensor values, the real X-Trans pattern
// and the real black/white levels and colour matrices. So the RAF is decoded ONCE by the engine's own decoder
// (frontend/lab/engine/decode-worker.js, in headless Chromium), a window of it is cut on the 6 × 6 pattern's grid, and
// that window (mosaic + the decoder's 3 × 3 editing copy cut from the decoder's own) is the test's `decoded` source for
// graph/index.js `openPhoto` (the shape the made-up photo's tests use: { meta, width, height, proxy, mosaic }).
//
// WHAT THE WINDOW KEEPS. The sensor values as they are; the pattern's phase (the window starts on a multiple of 6 in both
// axes, so meta.cfa needs no rotation); black, white, wb, xyzToCamD65, chroma, iso, dr, orientation. fullWidth/fullHeight
// (and width/height, proxyWidth/proxyHeight) are the window's. `meta.crop` says where it was cut (x, y, and the frame's
// size) for anyone who needs it.
// WHAT IT DROPS: LENS CORRECTION. The RAF's lens tables (distortion, vignetting, fringing) are splines of the distance
// from the FRAME's centre and are normalised to the frame's diagonal (engine/lens.js); the engine has no notion of a
// window's offset in the frame, so applying them to a window would bend and darken it about the wrong centre. The
// fixture therefore sets `meta.lens = null`: these fixtures render with no lens correction (distortion, vignetting,
// fringing off). Checks that are about the lens itself need the full file (TH_FULL=1).
//
// SWITCHES (environment, so a test file needs no flag parsing; `--full` on a test's command line also works):
//   TH_FULL=1         the whole RAF, decoded as the tests always did (slow). Default: the window.
//   TH_RAF=<path>     the RAF to use (any local path, a private one included: nothing here ever writes the RAF, a window of
//                     it, or a cache of either anywhere but TH_CACHE_DIR/os.tmpdir()). Default: the public CC0 X-E5 sample.
//   TH_WINDOW=WxH@cx,cy   the window's size in sensor pixels and its centre as shares of the frame (default 1920x1278@0.5,0.5;
//                     W and H are rounded to multiples of 6)
//   TH_CACHE_DIR=<dir>  where intermediates are kept (default: <os.tmpdir()>/th-test-cache; CI caches that folder)
//   TH_RESULT_DIR=<dir> `report()` also writes each result as <dir>/<name>.json (the fan-out workflow gathers them)
//   CHROMIUM_PATH     the browser, as for the browser tests
//
// CACHES (all in CACHE_DIR; nothing in the repository):
//   crop-<key>.{json,bin}   the window: key = SHA-256 of the RAF's bytes + the decoder build + the window
//   kept-<key>.{json,bin}   an editor "kept copy" (OPFS folder `copy`, app/copy-kept.js): key = RAF's SHA-256 + the engine build
//   hashes.json             a RAF's SHA-256 by path, size and mtime (so a 90 MB file is hashed once)
// A hit reads the files from disk: no browser, no decode.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { serve } from '../../scripts/serve.mjs';
import { sampleRaf } from '../fixtures/sample-raf.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const on = (/** @type {string | undefined} */ v) => /^(1|true|yes|on)$/i.test(v || '');

export const CACHE_DIR = process.env.TH_CACHE_DIR || join(tmpdir(), 'th-test-cache');
/** The whole file, not the window (TH_FULL=1 or `--full`). */
export const FULL = on(process.env.TH_FULL) || process.argv.includes('--full');
/** @returns {{ w: number, h: number, cx: number, cy: number }} */
export function windowOf(spec = process.env.TH_WINDOW || '') {
  const m = /^(\d+)x(\d+)(?:@([\d.]+),([\d.]+))?$/.exec(spec);
  const six = (/** @type {number} */ n) => Math.max(6, Math.round(n / 6) * 6);
  return m ? { w: six(+m[1]), h: six(+m[2]), cx: m[3] ? +m[3] : 0.5, cy: m[4] ? +m[4] : 0.5 } : { w: 1920, h: 1278, cx: 0.5, cy: 0.5 };
}

const sha = (/** @type {Iterable<string | Buffer>} */ parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest('hex'); };
const files = (/** @type {string[]} */ list) => sha(list.map((f) => (existsSync(join(ROOT, f)) ? readFileSync(join(ROOT, f)) : `(no ${f})`)));
const ls = (/** @type {string} */ dir, /** @type {(f: string) => boolean} */ ok) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? ls(`${dir}/${e.name}`, ok) : ok(`${dir}/${e.name}`) ? [`${dir}/${e.name}`] : [])).sort();

/** The decoder's build: what turns RAF bytes into { meta, proxy, mosaic } (the thread, the Rust decoder's WebAssembly, the
 * lens, Exif and picture readers, the stack reader). A window cut from one decoder's answer is valid for exactly that. */
export const decoderBuild = () => files(['frontend/lab/engine/decode-worker.js', 'frontend/lab/engine/lens.js', 'frontend/lab/engine/exif.js', 'frontend/lab/engine/stack.js', 'frontend/lab/engine/picture.js',
  'frontend/lab/engine/pkg/th_raw.js', 'frontend/lab/engine/pkg/th_raw_bg.wasm', 'frontend/lab/engine/pkg-threads/th_raw.js', 'frontend/lab/engine/pkg-threads/th_raw_bg.wasm']);
/** The engine's build: every script of the engine and the photos app (what makes a kept copy, and how the editor keeps it). */
export const engineBuild = () => files([...ls('frontend/lab/engine', (f) => f.endsWith('.js') || f.endsWith('.wasm')), ...ls('frontend/photos/app', (f) => f.endsWith('.js'))]);

/** A file's SHA-256, remembered by path, size and mtime. @param {string} file */
export function hashOf(file) {
  mkdirSync(CACHE_DIR, { recursive: true });
  const index = join(CACHE_DIR, 'hashes.json'), st = statSync(file), at = `${file}|${st.size}|${Math.round(st.mtimeMs)}`;
  /** @type {Record<string, string>} */ let known = {};
  try { known = JSON.parse(readFileSync(index, 'utf8')); } catch { /* none yet */ }
  if (known[at]) return known[at];
  const h = sha([readFileSync(file)]);
  known[at] = h; writeFileSync(`${index}.${process.pid}`, JSON.stringify(known)); renameSync(`${index}.${process.pid}`, index);
  return h;
}

/** The RAF to use: TH_RAF, else the public sample (fetched at test time, tests/fixtures/sample-raf.mjs).
 * @returns {{ file: string, why?: undefined } | { why: string, file?: undefined }} */
export function rafPath() {
  const own = process.env.TH_RAF;
  if (own) return existsSync(own) ? { file: own } : { why: `TH_RAF=${own} is not there` };
  return sampleRaf();
}

/** Chromium's flags for the software GPU: SwiftShader, as every browser test. (Mesa's lavapipe through Dawn's Vulkan backend was
 * tried on 2026-12-02 and cannot be had: see docs/engineering/TRUTH.md "A faster software GPU".) One place for them, so the
 * harness tests agree. @returns {{ args: string[], env: Record<string, string>, name: string }} */
export const gpuArgs = () => ({ name: 'swiftshader', env: {}, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });

/** Prints a result line and, with TH_RESULT_DIR, writes it as <dir>/<name>.json for scripts/truth/gather.mjs: numbers only (never pixels).
 * @param {string} name @param {Record<string, any>} data */
export function report(name, data) {
  const body = { name, mode: FULL ? 'full' : 'window', window: FULL ? null : windowOf(), gpu: gpuArgs().name, ...data };
  console.log(`# ${name} ${JSON.stringify(body)}`);
  const dir = process.env.TH_RESULT_DIR;
  if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${name}.json`), JSON.stringify(body, null, 1)); }
}
/** Launches Chromium on the chosen software GPU. */
export const launch = () => { const g = gpuArgs(), exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}; return chromium.launch({ ...exe, args: g.args, env: { ...process.env, ...g.env } }); };

/** The page-side cut: decode the RAF (the engine's own decode, in full) and cut the window. Runs in the page.
 * @param {{ w: number, h: number, cx: number, cy: number }} win */
const CUT = String(async (win, url) => {
  const { decode } = await import('/lab/engine/graph/nodes/sensor-photo.js');
  const d = await decode({ raw: async () => (await fetch(url)).arrayBuffer() }), m = d.meta, W = m.fullWidth, H = m.fullHeight;
  if (!d.mosaic) throw new Error('the decoder gave no mosaic: only the X-Trans RAFs have a window cut');
  const w = Math.min(win.w, Math.floor(W / 6) * 6), h = Math.min(win.h, Math.floor(H / 6) * 6);
  const x0 = Math.max(0, Math.min(Math.floor((W - w) / 6) * 6, Math.round((win.cx * W - w / 2) / 6) * 6)), y0 = Math.max(0, Math.min(Math.floor((H - h) / 6) * 6, Math.round((win.cy * H - h / 2) / 6) * 6));
  const mosaic = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) mosaic.set(d.mosaic.subarray((y0 + y) * W + x0, (y0 + y) * W + x0 + w), y * w);
  const pw = d.width, cw = w / 3, ch = h / 3, proxy = new Uint16Array(cw * ch * 4);   // the decoder's own copy (3 × 3 binned by colour): origin on a multiple of 6, so a whole number of its pixels
  for (let y = 0; y < ch; y++) proxy.set(d.proxy.subarray(((y0 / 3 + y) * pw + x0 / 3) * 4, ((y0 / 3 + y) * pw + x0 / 3 + cw) * 4), y * cw * 4);
  const { lens: _lens, ...rest } = m;
  const meta = { ...rest, lens: null, width: w, height: h, fullWidth: w, fullHeight: h, proxyWidth: cw, proxyHeight: ch, crop: { x: x0, y: y0, fullWidth: W, fullHeight: H, lens: _lens ? 'dropped' : 'none' } };
  const bin = new Uint8Array(mosaic.byteLength + proxy.byteLength); bin.set(new Uint8Array(mosaic.buffer), 0); bin.set(new Uint8Array(proxy.buffer), mosaic.byteLength);
  let s = ''; for (let i = 0; i < bin.length; i += 32768) s += String.fromCharCode(...bin.subarray(i, i + 32768));
  return { meta, proxyWidth: cw, proxyHeight: ch, mosaicLength: mosaic.length, proxyLength: proxy.length, b64: btoa(s) };
});

/** Serves one file on a port of its own (CORS open) until closed. @param {string} file @returns {Promise<{ url: string, close: () => void }>} */
async function rafServer(file) {
  const srv = createServer((_q, r) => { r.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream', 'content-length': statSync(file).size }); createReadStream(file).pipe(r); });
  await new Promise((done) => srv.listen(0, '127.0.0.1', () => done(null)));
  return { url: `http://127.0.0.1:${/** @type {any} */ (srv.address()).port}/frame.raf`, close: () => srv.close() };
}

/** The window of a RAF as a decoded photo, from the cache or cut now (one decode, in a headless Chromium of its own unless
 * `env` gives one). @param {{ file?: string, window?: { w: number, h: number, cx: number, cy: number }, env?: { browser: import('playwright').Browser, base: string }, log?: (s: string) => void }} [o]
 * @returns {Promise<Fixture>} */
export async function cropOf(o = {}) {
  const raf = o.file || (() => { const r = rafPath(); if (!r.file) throw new Error(r.why); return r.file; })(), win = o.window || windowOf(), say = o.log || (() => {});
  const rafHash = hashOf(raf), key = sha([rafHash, decoderBuild(), JSON.stringify(win)]).slice(0, 32), json = join(CACHE_DIR, `crop-${key}.json`), bin = join(CACHE_DIR, `crop-${key}.bin`);
  mkdirSync(CACHE_DIR, { recursive: true });
  if (!(existsSync(json) && existsSync(bin))) {
    const t0 = Date.now(), own = o.env ? null : { server: await serve(0), browser: await launch() }, env = o.env || { browser: /** @type {any} */ (own).browser, base: `http://127.0.0.1:${/** @type {any} */ (own).server.address().port}` };
    try {
      // the RAF from a server of its own: a route's body past about 64 MB (an X-H2's 87 MB RAF) closes the browser
      const file = await rafServer(raf), page = await env.browser.newPage();
      await page.goto(`${env.base}/lab/engine/graph/keys.js?readback`, { waitUntil: 'load' });
      const cut = await page.evaluate(`(${CUT})(${JSON.stringify(win)}, ${JSON.stringify(file.url)})`).finally(() => { file.close(); return page.close(); });
      const { b64, ...head } = /** @type {any} */ (cut);
      writeFileSync(`${bin}.${process.pid}`, Buffer.from(b64, 'base64')); renameSync(`${bin}.${process.pid}`, bin);
      writeFileSync(`${json}.${process.pid}`, JSON.stringify({ ...head, rafHash, decoderBuild: decoderBuild(), window: win })); renameSync(`${json}.${process.pid}`, json);
      say(`cut a ${head.meta.fullWidth}x${head.meta.fullHeight} window at ${head.meta.crop.x},${head.meta.crop.y} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } finally { if (own) { await own.browser.close(); own.server.close(); } }
    return open(key, false);
  }
  say(`window from the cache (${key.slice(0, 8)})`);
  return open(key, true);
}
/** @typedef {{ key: string, cached: boolean, meta: Record<string, any>, width: number, height: number, proxy: Uint16Array, mosaic: Uint16Array, json: string, bin: string, window: { x: number, y: number, fullWidth: number, fullHeight: number }, rafHash: string }} Fixture */
/** @param {string} key @param {boolean} cached @returns {Fixture} */
function open(key, cached) {
  const json = join(CACHE_DIR, `crop-${key}.json`), bin = join(CACHE_DIR, `crop-${key}.bin`), j = JSON.parse(readFileSync(json, 'utf8')), buf = readFileSync(bin), ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return { key, cached, meta: j.meta, width: j.proxyWidth, height: j.proxyHeight, mosaic: new Uint16Array(ab, 0, j.mosaicLength), proxy: new Uint16Array(ab, j.mosaicLength * 2, j.proxyLength), json, bin, window: j.meta.crop, rafHash: j.rafHash };
}

/** Page-side: the decoded photo for a test, either the window (from the routes `install` set) or the whole RAF decoded as the
 * tests always did. Sets `globalThis.__real = { decoded, full, label }` and returns { full, size }. Runs in the page. */
const LOAD = String(async (mode, key) => {
  const G = /** @type {any} */ (globalThis);
  if (mode === 'full') {
    const { decode } = await import('/lab/engine/graph/nodes/sensor-photo.js');
    const decoded = await decode({ raw: async () => (await fetch('/__crop/frame.raf')).arrayBuffer() });
    G.__real = { decoded, full: true, label: 'the whole file' };
    return { full: true, size: [decoded.meta.fullWidth, decoded.meta.fullHeight] };
  }
  const [j, b] = await Promise.all([fetch(`/__crop/${key}.json`).then((r) => r.json()), fetch(`/__crop/${key}.bin`).then((r) => r.arrayBuffer())]);
  const decoded = { meta: j.meta, width: j.proxyWidth, height: j.proxyHeight, mosaic: new Uint16Array(b, 0, j.mosaicLength), proxy: new Uint16Array(b, j.mosaicLength * 2, j.proxyLength) };
  G.__real = { decoded, full: false, label: `a ${j.meta.fullWidth}x${j.meta.fullHeight} window` };
  return { full: false, size: [j.meta.fullWidth, j.meta.fullHeight] };
});

/** Makes the real photo available to a page: routes for the window's bytes (or the whole RAF), and `globalThis.__real.decoded`
 * in the page. Call after the page has loaded a page of the site that serves /lab/engine. `mode`: 'crop' (default) or 'full'
 * (FULL). Gives { full, size, fx? } where `size` is the sensor size of what is loaded.
 * @param {import('playwright').Page} page @param {{ file?: string, full?: boolean, log?: (s: string) => void, window?: { w: number, h: number, cx: number, cy: number } }} [o] */
export async function prepare(page, o = {}) {
  const full = o.full ?? FULL, r = o.file ? { file: o.file } : rafPath();
  if (!r.file) throw new Error(/** @type {string} */ (r.why));
  if (full) {
    const bytes = readFileSync(r.file);
    await page.route('**/__crop/frame.raf', (q) => q.fulfill({ status: 200, body: bytes, contentType: 'application/octet-stream' }));
    return { ...(await page.evaluate(`(${LOAD})('full')`)), fx: null };
  }
  const fx = await cropOf({ file: r.file, window: o.window, log: o.log });
  await install(page, fx);
  return { ...(await page.evaluate(`(${LOAD})('crop', ${JSON.stringify(fx.key)})`)), fx };
}
/** Routes a window's two files into a page (`/__crop/<key>.json` and `.bin`). @param {import('playwright').Page} page @param {Fixture} fx */
export async function install(page, fx) {
  await page.route(`**/__crop/${fx.key}.json`, (r) => r.fulfill({ status: 200, body: readFileSync(fx.json), contentType: 'application/json' }));
  await page.route(`**/__crop/${fx.key}.bin`, (r) => r.fulfill({ status: 200, body: readFileSync(fx.bin), contentType: 'application/octet-stream' }));
}

/** The window as a photo in the editor's Library, as `importRaf` (tests/helpers/flip.mjs) puts the whole RAF there: a RAF-kind
 * photo whose file is only the RAF's header and its camera JPEG (the first `jpeg offset + length` bytes: enough for the tile and
 * the shot's Exif, and the only part of the real file the page ever sees), its kept copy laid as the session keeps one
 * (copy-kept.js: the window's decoder copy and what the decoder said), and the window's decoded answer handed to the graph's
 * sensor side (graph/nodes/sensor-photo.js `remember`), so the open never asks the decoder for a RAF that is not all there. The
 * editor then opens it on the graph from its kept copy and `session.photo()` is the window's. (Stack-format photos, engine/
 * stack.js, open on the classic pipeline only, so they cannot stand in.) Needs `install(page, fx)` first; the page's origin must
 * serve /photos. The page must not be reloaded between this and the open (the sensor side is in memory). Gives the photo's id.
 * @param {import('playwright').Page} page @param {Fixture} fx @param {string} file the RAF the window was cut from */
export async function importCrop(page, fx, file) {
  const raf = readFileSync(file), at = raf.length > 92 && raf.toString('latin1', 0, 8) === 'FUJIFILM' ? raf.readUInt32BE(84) + raf.readUInt32BE(88) : 0;
  const head = raf.subarray(0, at > 0 && at <= raf.length ? at : Math.min(raf.length, 1 << 20));
  await page.route('**/__crop/head.raf', (r) => r.fulfill({ status: 200, body: head, contentType: 'application/octet-stream' }));
  return page.evaluate(async (key) => {
    const store = await import('/photos/app/store.js'), K = await import('/photos/app/copy-kept.js'), sp = await import('/lab/engine/graph/nodes/sensor-photo.js');
    const [j, b, h] = await Promise.all([fetch(`/__crop/${key}.json`).then((r) => r.json()), fetch(`/__crop/${key}.bin`).then((r) => r.arrayBuffer()), fetch('/__crop/head.raf').then((r) => r.arrayBuffer())]);
    const mosaic = new Uint16Array(b, 0, j.mosaicLength), proxy = new Uint16Array(b, j.mosaicLength * 2, j.proxyLength);
    await store.add([new File([h], 'DSCF0042.RAF', { lastModified: 1_700_000_000_000 })], () => {});
    const looks = await import('/photos/app/looks.js'), G = /** @type {any} */ (globalThis);
    await looks.ready; if (G.CUBE && !looks.list('cube').length) await looks.addCube(new File([G.CUBE], 'Warm.cube'));   // (the flip's made-up .cube, as importRaf lays it, where the page has one)
    const id = store.photos()[0].id, { copyKept: _k, ...meta } = j.meta;
    await K.saveCopy(id, proxy, JSON.stringify({ meta, width: j.proxyWidth, height: j.proxyHeight, preview: { dr: j.meta.dr, dr0: j.meta.dr, settings: '' } }));
    sp.remember(id, { decoded: { meta: j.meta, width: j.proxyWidth, height: j.proxyHeight, proxy, mosaic } });
    return id;
  }, fx.key);
}

// --- the editor's kept copy (OPFS `copy/<id>.v<V>`, `.m<V>`), carried between runs -------------------------------------
const keptFiles = (/** @type {string} */ key) => [join(CACHE_DIR, `kept-${key}.json`), join(CACHE_DIR, `kept-${key}.bin`)];
/** The cache key of a photo's kept copy: the RAF's bytes and the engine build (the copy is made by engine code, and `V` in
 * copy-kept.js says how). @param {string} file */
export const keptKey = (file) => sha([hashOf(file), engineBuild(), 'kept']).slice(0, 32);
/** Restores a photo's kept copy from the cache into the page's OPFS under `id` (before the photo is opened, so the open takes
 * it: no twelve-minute copy). True on a hit. @param {import('playwright').Page} page @param {string} id @param {string} key from keptKey */
export async function restoreKept(page, id, key) {
  const [json, bin] = keptFiles(key);
  if (!(existsSync(json) && existsSync(bin))) return false;
  const said = readFileSync(json, 'utf8'), buf = readFileSync(bin), CH = 8 << 20;
  await page.evaluate(async ([id, said]) => {
    const K = await import('/photos/app/copy-kept.js'), d = await (await navigator.storage.getDirectory()).getDirectoryHandle('copy', { create: true });
    const m = await (await d.getFileHandle(K.metaName(id), { create: true })).createWritable(); await m.write(said); await m.close();
    /** @type {any} */ (globalThis).__keptW = await (await d.getFileHandle(K.copyName(id), { create: true })).createWritable();
  }, [id, said]);
  for (let at = 0; at < buf.length; at += CH) await page.evaluate(async (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); await /** @type {any} */ (globalThis).__keptW.write(u); }, buf.subarray(at, at + CH).toString('base64'));
  await page.evaluate(async () => { await /** @type {any} */ (globalThis).__keptW.close(); });
  return true;
}
/** Saves a photo's kept copy (and what the decoder said of it) from the page's OPFS into the cache, once it is made. False if
 * the page has none. @param {import('playwright').Page} page @param {string} id @param {string} key from keptKey */
export async function saveKept(page, id, key) {
  const head = await page.evaluate(async (id) => {
    try {
      const K = await import('/photos/app/copy-kept.js'), d = await (await navigator.storage.getDirectory()).getDirectoryHandle('copy');
      const m = await (await (await d.getFileHandle(K.metaName(id))).getFile()).text(), f = await (await d.getFileHandle(K.copyName(id))).getFile();
      /** @type {any} */ (globalThis).__keptF = f; return { said: m, size: f.size };
    } catch { return null; }
  }, id);
  if (!head) return false;
  const [json, bin] = keptFiles(key), CH = 8 << 20, parts = [];
  for (let at = 0; at < head.size; at += CH) parts.push(Buffer.from(await page.evaluate(async ([at, CH]) => { const u = new Uint8Array(await /** @type {any} */ (globalThis).__keptF.slice(at, at + CH).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }, [at, CH]), 'base64'));
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(`${bin}.${process.pid}`, Buffer.concat(parts)); renameSync(`${bin}.${process.pid}`, bin);
  writeFileSync(`${json}.${process.pid}`, head.said); renameSync(`${json}.${process.pid}`, json);
  return true;
}
