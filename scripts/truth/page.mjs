// The truth harness's browser side (docs/engineering/TRUTH.md): a build's site served as Azure does (that build's own
// scripts/serve.mjs), headless Chromium with a software WebGPU (SwiftShader, as the browser tests), and the real editor
// at /photos/?readback (a build before the move: /lab/editor/) with a RAF opened in it the way the owner opens one (the Library's store, then the session).
// Everything here reads what the page shows; nothing is changed in the build under test.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

export const FLAGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'];
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Waits for `ok()` every 100 ms, up to `ms`. @template T @param {() => Promise<T>} ok @param {number} ms @param {string} what */
export async function until(ok, ms, what) {
  const end = Date.now() + ms;
  for (;;) { const v = await ok(); if (v) return v; if (Date.now() > end) throw new Error(`timed out (${ms} ms): ${what}`); await sleep(100); }
}

/** Serves `root`'s frontend/ by that build's own server. @param {string} root a checkout of the repository */
export async function site(root) {
  const { serve } = await import(pathToFileURL(join(resolve(root), 'scripts', 'serve.mjs')).href);
  const server = await serve(0);
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

export async function launch() {
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  return chromium.launch({ ...exe, args: FLAGS });
}

/** Where a build serves the editor: /photos (since the move) or /lab/editor (a release before it, e.g. 20290b67). @param {string} base */
export async function editorAt(base) {
  const r = await fetch(`${base}/photos/app/session.js`).catch(() => null);
  return r?.ok ? '/photos' : '/lab/editor';
}

/** The editor with `raf` open on the Edit board, the photo's full-size pixels on the GPU and the page quiet.
 * @param {import('playwright').Browser} browser @param {string} base @param {string} raf
 * @param {{ dpr?: number, neural?: boolean, tiles?: number, gentle?: number, pipeline?: 'classic' | 'graph', log?: (s: string) => void }} [o] `pipeline`: Settings › Rendering › Advanced set before the photo opens (graph: the decoder's copy kept first); `gentle`: as after that many GPU resets
 *   blamed on making the full detail and Starfish (engine/gentle.js), so the 100 % view is drawn in smaller pieces, as on a phone that reset */
export async function openRaf(browser, base, raf, o = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: o.dpr || 2, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = /** @type {string[]} */ ([]);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') o.log?.(`[page ${m.type()}] ${m.text().slice(0, 300)}`); });
  const neural = o.neural !== false, ed = await editorAt(base);
  await page.addInitScript((at) => { /** @type {any} */ (globalThis).__ed = at; }, ed);   // where this build's editor lives (the page's evaluates import from it)
  await page.addInitScript(([n, g, graph]) => {
    try {
      if (!n) localStorage.setItem('th.s.photos.neural', 'false'); else localStorage.removeItem('th.s.photos.neural');
      if (g) localStorage.setItem('th.editor.gentle.3', JSON.stringify({ last: 0, jobs: { detail: { level: g, ok: 0 }, starfish: { level: g, ok: 0 } } }));
    } catch {}
    if (graph) /** @type {any} */ (globalThis).thFlip = { failOpen: 0, stall: false, watch: 600_000 };   // (the graph's watchdog bound is a phone's: a software GPU's first layer takes longer)
  }, [neural, o.gentle || 0, o.pipeline === 'graph']);
  const bytes = readFileSync(raf);
  await page.route('**/__truth/photo.raf', (r) => r.fulfill({ status: 200, body: bytes, headers: { 'content-type': 'application/octet-stream' } }));
  const t0 = Date.now();
  await page.goto(`${base}${ed}/?readback${o.tiles ? `&tiles=${o.tiles}` : ''}`, { waitUntil: 'load', timeout: 300_000 });
  // the shell (the router and the Library, ui/shell/start.js)
  // (a release before it, 20290b67: its own shell, `data-shell="2"`, or its older frame)
  await page.waitForFunction(() => !!document.querySelector('#ed-shell') || !!document.querySelector('#stage header') || (document.documentElement.dataset.shell === '2' && !!document.querySelector('body > *')), null, { timeout: 300_000 });
  if (o.pipeline) await page.evaluate(async (pipe) => { const s = await import(`${/** @type {any} */ (globalThis).__ed}/app/settings.js`).catch(() => null); if (s?.set) { await s.ready?.catch?.(() => {}); await s.set('render.pipeline', pipe).catch(() => {}); } }, o.pipeline);
  await page.evaluate(async (keep) => {
    const b = await (await fetch('/__truth/photo.raf')).arrayBuffer();
    const store = await import(`${/** @type {any} */ (globalThis).__ed}/app/store.js`), photo = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`);
    await store.add([new File([b], 'DSCF0001.RAF', { lastModified: 1_700_000_000_000 })], () => {});
    const id = store.photos()[0].id;
    if (keep) {   // the decoder's copy kept as the session keeps a better one (copy-kept.js): the graph's fitted Full then needs no 40 MP copy made on a software GPU (many minutes)
      const K = await import(`${/** @type {any} */ (globalThis).__ed}/app/copy-kept.js`), D = await import(`${/** @type {any} */ (globalThis).__ed}/app/decoder.js`), d = await D.frame(b.slice(0)), { copyKept: _k, ...meta } = d.meta;
      await K.saveCopy(id, d.proxy, JSON.stringify({ meta, width: d.width, height: d.height, preview: { dr: d.dr, dr0: /** @type {any} */ (d).dr0, settings: d.settings } }));
    }
    if (document.querySelector('#ed-shell') || document.documentElement.dataset.shell === '2') {   // as the Library opens one: the shell goes to the editor
      const bus = await import(`${/** @type {any} */ (globalThis).__ed}/app/bus.js`); bus.emit('library:open', { id });
      for (let i = 0; i < 600 && photo.current()?.id !== id; i++) await new Promise((r) => setTimeout(r, 50));
    } else { await photo.open(id); document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Edit' })); }   // (an older build's own frame)
  }, o.pipeline === 'graph');
  await until(() => quiet(page), 900_000, 'the photo opens with its full-size pixels');
  o.log?.(`opened in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { context, page, errors, opened: (Date.now() - t0) / 1000 };
}

/** The page has its full-size pixels and makes nothing: no frame, no job (engine/work.js), the zoom at rest. @param {import('playwright').Page} page */
export const quiet = (page) => page.evaluate(async () => {
  const p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), w = await import('/lab/engine/work.js'), z = await import(`${/** @type {any} */ (globalThis).__ed}/app/zoom.js`);
  const own = /** @type {any} */ (p).pipeline?.() === 'graph' ? !!p.photo() : !!p.whole();   // (on the render graph: its photo; it makes its own full size)
  return !!(p.ready && own && !p.busy() && w.allMaking().length === 0 && z.info().rest);
});

/** What the build says of the photo: the decoder's sizes and pattern, the picture's size. @param {import('playwright').Page} page */
export const facts = (page) => page.evaluate(async () => {
  const p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), z = await import(`${/** @type {any} */ (globalThis).__ed}/app/zoom.js`), m = /** @type {any} */ (p.cur)?.meta || /** @type {any} */ (p.eng)?.meta || {};
  const pick = (/** @type {any} */ o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => typeof v === 'number' || typeof v === 'string' || (Array.isArray(v) && v.length < 40 && v.every((x) => typeof x === 'number'))));
  let adapter = null; try { const a = await navigator.gpu.requestAdapter(); adapter = a && /** @type {any} */ (a).info ? { vendor: a.info.vendor, architecture: a.info.architecture, description: a.info.description } : null; } catch {}
  return { shape: p.shape(), fitted: z.fitted(), meta: pick(m), adapter, dpr: devicePixelRatio, build: document.querySelector('meta[name=build]')?.getAttribute('content') || null };
});

/** A canvas's pixels as a lossless PNG (base64), read straight from the canvas, never from a screenshot. @param {import('playwright').Page} page @param {string} which 'fitted' | 'live' (the 100 % view in one pass) | 'still' (in tiles: from a third to 100 %, and at 100 % after a GPU reset) | 'closer' (Starfish's) */
export const canvasPng = (page, which) => page.evaluate(async (k) => {
  const p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), kids = /** @type {HTMLElement} */ (document.querySelector('.fillphoto'))?.children;
  const c = /** @type {HTMLCanvasElement} */ (k === 'fitted' ? p.canvas : k === 'still' ? kids?.[2] : k === 'live' ? kids?.[3] : kids?.[4]);
  if (!c || !c.width) return null;
  const at = (() => {   // the sensor rectangle it holds, from how zoom.js laid it (`place`: translate(X·q, Y·q) scale(w·q / width, …), q the fitted photo's share of the sensor)
    if (k === 'fitted') return { X: 0, Y: 0, w: c.width, h: c.height };
    const z = /** @type {any} */ (globalThis).__zoomInfo, m = /** @type {RegExpMatchArray} */ (c.style.transform.match(/translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+), ([-\d.e]+)\)/));
    if (!m || !z) return null;
    const q = z.q; return { X: Math.round(+m[1] / q), Y: Math.round(+m[2] / q), w: Math.round((+m[3] * c.width) / q), h: Math.round((+m[4] * c.height) / q) };
  })();
  const o = new OffscreenCanvas(c.width, c.height); o.getContext('2d')?.drawImage(c, 0, 0);
  const b = new Uint8Array(await (await o.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return { png: btoa(s), width: c.width, height: c.height, at, shown: c.style.display === 'block' };
}, which);

/** The zoom's state, and q (the fitted photo's design pixels per sensor pixel), kept on the page for canvasPng. @param {import('playwright').Page} page */
export const zoomState = (page) => page.evaluate(async () => {
  const z = await import(`${/** @type {any} */ (globalThis).__ed}/app/zoom.js`), p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), i = z.info(), f = z.fitted(), [fw] = p.shape();
  const s = { ...i, q: f.width / fw, fitted: f };
  /** @type {any} */ (globalThis).__zoomInfo = s; return s;
});

/** Zooms out to fitted, and waits until it rests. @param {import('playwright').Page} page */
export async function unzoom(page) {
  if ((await zoomState(page)).on) await page.evaluate(async () => (await import(`${/** @type {any} */ (globalThis).__ed}/app/zoom.js`)).toggle());
  await until(async () => !(await zoomState(page)).on && (await quiet(page)), 300_000, 'fitted again');
}

/** From fitted, a double tap where the picture's share (u, v) shows: the zoom keeps that point under the finger at 100 %.
 * Tapped again until the two taps land as one double tap (a software GPU can hold the second back). @param {import('playwright').Page} page @param {number} u @param {number} v */
export async function zoomTo(page, u, v) {
  await unzoom(page);
  const r = await page.evaluate(async () => { const p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), b = p.canvas.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
  const x = r.x + u * r.w, y = r.y + v * r.h;
  for (let i = 0; i < 8; i++) {
    await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y);
    await sleep(700);
    if ((await zoomState(page)).pct >= 99) break;
    await sleep(1500);
  }
  if ((await zoomState(page)).pct < 99) throw new Error('the double tap did not zoom to 100 %');
}

/** Waits until the 100 % view is made (and Starfish's, when on) and nothing more is being made. @param {import('playwright').Page} page @param {boolean} neural @param {number} [ms] */
export async function settled(page, neural, ms = 1_800_000) {
  await sleep(400);
  return until(async () => {
    const z = await zoomState(page);
    if (!z.rest || !(await quiet(page))) return false;
    const shown = await page.evaluate(() => { const k = /** @type {HTMLElement} */ (document.querySelector('.fillphoto')).children, on = (/** @type {number} */ i) => /** @type {HTMLElement} */ (k[i]).style.display === 'block'; return { still: on(2), live: on(3), closer: on(4) }; });
    return neural ? shown.closer : shown.live || shown.still || shown.closer;
  }, ms, `the 100 % view is made${neural ? ' (and Starfish\'s)' : ''}`);
}

/** A one-finger drag of (dx, dy) screen pixels, slow and held still before lifting, so it does not glide on (fling.js). @param {import('playwright').Page} page @param {number} dx @param {number} dy */
export async function drag(page, dx, dy) {
  const cdp = await page.context().newCDPSession(page), x0 = 206, y0 = 330, n = 24;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= n; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / n, y: y0 + (dy * i) / n }] }); await sleep(30); }
  await sleep(350);   // held still: no speed left to glide with
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + dx, y: y0 + dy }] });
  await sleep(120);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** The sensor rectangle X, Y, w × h made by the export's path (engine/export.js: a deep view, 32-bit floats, exact colour
 * maths, no dither; `best` by Starfish) with a 12-pixel margin as the export has, read as 16-bit sRGB numbers and given
 * back rounded to 8 bits as a PNG, with the rectangle it holds; null on a build whose deep views have no `halves()`. @param {import('playwright').Page} page
 * @param {number} X @param {number} Y @param {number} w @param {number} h @param {boolean} [best] */
export const exportRegion = (page, X, Y, w, h, best = false) => page.evaluate(async ({ X, Y, w, h, best }) => {
  const p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), E = 12, big = /** @type {any} */ (p.whole());
  let out = /** @type {any} */ (null);
  await p.alone(async () => {
    await p.settle();
    const v = await big.view(w + 2 * E, h + 2 * E, null, false, true, best);
    if (typeof v.halves !== 'function') { v.dispose(); return; }   // (a build before 16-bit sRGB exports, 3e911de6's parent: its deep views read otherwise; not measured)
    try {
      const at = await v.region(X - E, Y - E, w + 2 * E, h + 2 * E, {}), half = await v.halves(), d = new Uint8ClampedArray(w * h * 4);
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const i = ((Y - at.Y + r) * at.cw + X - at.X + c) * 4, o = (r * w + c) * 4; for (let k = 0; k < 3; k++) d[o + k] = Math.round(half[i + k] / 257); d[o + 3] = 255; }
      const cv = new OffscreenCanvas(w, h); cv.getContext('2d')?.putImageData(new ImageData(d, w, h), 0, 0);
      const b = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
      out = { png: btoa(s), width: w, height: h, at: { X, Y, w, h }, net: v.net };
    } finally { v.dispose(); }
  });
  await p.settle().catch(() => {});
  return out;
}, { X, Y, w, h, best });

/** Sets controls as the dial does (adjust.js setValues), and waits for the frame. @param {import('playwright').Page} page @param {Record<string, number>} values */
export const setValues = (page, values) => page.evaluate(async (vals) => {
  const p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), a = /** @type {any} */ (p).setValues ? p : await import(`${/** @type {any} */ (globalThis).__ed}/app/adjust.js`);   // (the session's own since the document; an older build's adjust.js)
  for (const [k, v] of Object.entries(vals)) a.setValues({ [k]: v }, k, k, String(v));
  for (let i = 0; i < 600 && p.busy(); i++) await new Promise((r) => setTimeout(r, 20));
}, values);

/** Which canvas holds the 100 % view now: 'live' (one pass) or 'still' (in tiles). @param {import('playwright').Page} page */
export const detailCanvas = (page) => page.evaluate(() => { const k = /** @type {HTMLElement} */ (document.querySelector('.fillphoto')).children; return /** @type {HTMLElement} */ (k[3]).style.display !== 'block' && /** @type {HTMLElement} */ (k[2]).style.display === 'block' ? 'still' : 'live'; });
