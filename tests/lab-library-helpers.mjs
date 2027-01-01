// The Library's browser tests share these (frontend/photos/ui/library/, EDITOR-ARCHITECTURE.md §4.6, WP9): the
// Library, the editor page's first screen, and a roll of invented photos written straight into the editor's
// IndexedDB and private files, as an import would leave them, so thousands can be set up in seconds. Every name,
// camera and date here is made up. Not a test itself (node --test runs tests/*.test.mjs).
import { EDITOR_URL, launchOptions } from './helpers/editor.mjs';

export { launchOptions };
/** The two phones the Library is checked at, touch on. */
export const PHONES = { a15: { width: 412, height: 915 }, small: { width: 390, height: 844 } };

/** The Library (no photos yet unless `init` puts some). Gives the context, the page and the page errors.
 * @param {import('playwright').Browser} browser @param {string} base
 * @param {{ viewport?: { width: number, height: number }, scale?: number, init?: () => void, query?: string }} [o] */
export async function openLibrary(browser, base, o = {}) {
  const context = await browser.newContext({ viewport: o.viewport || PHONES.a15, hasTouch: true, isMobile: !!o.scale, deviceScaleFactor: o.scale || 1, serviceWorkers: 'block', acceptDownloads: true });
  if (o.init) await context.addInitScript(o.init);
  const page = await context.newPage(), errors = /** @type {string[]} */ ([]);
  page.on('pageerror', (e) => errors.push(e.message));
  const q = (o.query || '').replace(/^&/, '');
  await page.goto(`${base}${EDITOR_URL}${q ? `?${q}` : ''}`, { waitUntil: 'load' });
  await page.waitForSelector('.lib .lib-top');
  return { context, page, errors };
}
/** Reloads the page and waits for the Library again. @param {import('playwright').Page} page */
export async function reload(page) { await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.lib .lib-top'); await settled(page); }
/** Waits until the grid shows the photos (or says there are none). @param {import('playwright').Page} page */
export const settled = (page) => page.waitForFunction(() => document.querySelector('.lib-tile') || !document.querySelector('.lib-empty')?.hidden || !document.querySelector('.lib-blocked')?.hidden, null, { timeout: 60_000 });

/** Writes `n` invented photos into the phone's storage (records in th-editor's `photos`, a small tile each in OPFS
 * `grid/`), then reloads so the Library reads them. Ids are `p0`, `p1`, …; p0 is the newest. Deterministic: photo i is
 * rated i % 6, picked when i % 4 === 1, rejected when i % 9 === 4, a JPEG when i % 7 === 0, edited when i % 5 === 2,
 * labelled red when i % 11 === 3, from three cameras, two shot per second in runs of three (bursts), a day per 40.
 * @param {import('playwright').Page} page @param {number} n @param {{ tiles?: boolean }} [o] */
export async function seed(page, n, o = {}) {
  await page.evaluate(async ([n, tiles]) => {
    const { open } = await import('/photos/app/db.js');
    const db = await open(), day = 864e5, t0 = new Date(2026, 9, 20, 18, 0, 0).getTime();
    const cams = ['FUJIFILM X-E5', 'FUJIFILM X-T50', 'FUJIFILM X100VI'], lenses = ['XF23mmF2 R WR', 'XF56mmF1.2 R WR', ''], films = ['Classic Chrome', 'Acros', 'Provia', 'Classic Neg', 'Velvia'];
    const recs = [];
    for (let i = 0; i < n; i++) {
      const d = Math.floor(i / 40), k = i % 40, run = Math.floor(k / 3), taken = t0 - d * day - run * 60_000 - (k % 3) * 400;   // three frames 0.4 s apart: a burst
      const cam = i % 3 === 2 ? 2 : (i >> 4) % 2;
      recs.push({ id: `p${i}`, name: `DSCF${String(1000 + i).padStart(4, '0')}.${i % 7 === 0 ? 'JPG' : 'RAF'}`, size: 30e6 + i, taken, stamp: taken, added: t0 + 3600e3 - Math.floor(i / 120) * day, ar: 1.5, film: '', rating: i % 6,
        flag: i % 9 === 4 ? 'reject' : i % 4 === 1 ? 'pick' : 'none', ...(i % 7 === 0 ? { kind: 'jpeg' } : {}), ...(i % 5 === 2 ? { edited: true } : {}), ...(i % 11 === 3 ? { label: 'red' } : {}),
        shot: { camera: cams[cam], lens: cam === 2 ? '' : lenses[i % 2], iso: [160, 400, 800, 3200, 6400][i % 5], time: [1 / 250, 1 / 60, 1 / 1000, 0.5][i % 4], f: [2, 2.8, 5.6, 8][i % 4], mm: cam === 2 ? 23 : i % 2 ? 56 : 23 },
        meta: { v: 1, w: 7728, h: 5152, film: films[i % 5], seq: 1000 + i } });
    }
    await new Promise((res, rej) => { const t = db.transaction('photos', 'readwrite'), s = t.objectStore('photos'); for (const r of recs) s.put(r); t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); });
    if (!tiles) return;
    // 24 tiles of hues and numbers, used round the roll, each photo's own file (as store.js keeps one a photo)
    const made = [];
    for (let k = 0; k < 24; k++) {
      const c = new OffscreenCanvas(240, 160), g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
      g.fillStyle = `hsl(${k * 15} 45% 38%)`; g.fillRect(0, 0, 240, 160); g.fillStyle = `hsl(${(k * 15 + 180) % 360} 50% 62%)`; g.beginPath(); g.arc(120, 80, 46, 0, 7); g.fill();
      made.push(await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 }));
    }
    const root = await navigator.storage.getDirectory(), grid = await root.getDirectoryHandle('grid', { create: true }), raw = await root.getDirectoryHandle('raw', { create: true });
    const one = async (/** @type {any} */ d, /** @type {string} */ name, /** @type {Blob} */ b) => { const w = await (await d.getFileHandle(name, { create: true })).createWritable(); await w.write(b); await w.close(); };
    for (let i = 0; i < n; i += 8) await Promise.all(Array.from({ length: Math.min(8, n - i) }, (_, j) => Promise.all([one(grid, `p${i + j}.jpg`, made[(i + j) % 24]), one(raw, `p${i + j}.${(i + j) % 7 === 0 ? 'jpg' : 'raf'}`, new Blob([new Uint8Array(16)]))])));
  }, /** @type {const} */ ([n, o.tiles !== false]));
  await reload(page);
}
/** The long tasks (over 50 ms) the page has run since `mark()`. @param {import('playwright').Page} page */
export const longTasks = {
  mark: (/** @type {import('playwright').Page} */ page) => page.evaluate(() => { const w = /** @type {any} */ (window); w.LONG = []; w.LONG_OBS?.disconnect(); w.LONG_OBS = new PerformanceObserver((l) => { for (const e of l.getEntries()) w.LONG.push(e.duration); }); w.LONG_OBS.observe({ type: 'longtask' }); }),
  read: (/** @type {import('playwright').Page} */ page) => page.evaluate(() => /** @type {number[]} */ (/** @type {any} */ (window).LONG || [])),
};
/** A finger's hold on a point, then a drag to another (touch), as the Library's select paint expects.
 * @param {import('playwright').Page} page @param {{ x: number, y: number }} from @param {{ x: number, y: number }} to */
export async function holdAndDrag(page, from, to) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (/** @type {string} */ type, /** @type {{ x: number, y: number }[]} */ pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ x: p.x, y: p.y })) });
  await touch('touchStart', [from]);
  await page.waitForTimeout(600);
  for (let k = 1; k <= 8; k++) { await touch('touchMove', [{ x: from.x + ((to.x - from.x) * k) / 8, y: from.y + ((to.y - from.y) * k) / 8 }]); await page.waitForTimeout(30); }
  await touch('touchEnd', []);
  await cdp.detach();
}
/** A tile's centre on screen. @param {import('playwright').Page} page @param {string} id */
export const tileAt = (page, id) => page.evaluate((id) => { const r = document.querySelector(`.lib-tile[data-id="${id}"]`)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, id);
