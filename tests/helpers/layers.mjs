// The Layers, Retouch and Crop tabs' browser tests share these (frontend/photos/ui/layers/): the editor with a
// drawn photo open on one of the tabs, the photo's pixels as developed, the photo's place on screen, a
// value typed into a slider, real touches through CDP, and where a screenshot goes. Not a test itself.
import { chromium } from 'playwright';
import { serve } from '../../scripts/serve.mjs';
import { openEditor, addDrawn, openPhoto, launchOptions, SESSION } from './editor.mjs';
import { until } from '../fixtures/waits.mjs';

export { until };
export const SHOTS = process.env.WP8_SHOTS || '';
/** A server and a browser for one file. */
export async function start() { const server = await serve(0); return { server, base: `http://127.0.0.1:${server.address().port}`, browser: await chromium.launch(launchOptions()) }; }
/** The editor at `viewport` with a drawn photo open on `tab` (the new tabs on). @param {any} browser @param {string} base
 * @param {{ tab?: 'layers' | 'crop' | 'retouch', viewport?: { width: number, height: number }, photo?: any, query?: string }} [o] */
export async function opened(browser, base, o = {}) {
  const ed = await openEditor(browser, base, { query: o.query ?? '?readback', viewport: o.viewport, context: { deviceScaleFactor: SHOTS ? 2 : 1 } });
  const [id] = await addDrawn(ed.page, [o.photo || { name: 'IMG_0101.jpg', w: 1200, h: 800 }]);
  await openPhoto(ed.page, id, o.tab || 'layers');
  await ed.page.locator(`.t2-ed .t2-tabs .on[data-tab="${o.tab || 'layers'}"]`).waitFor();
  await ed.page.locator('.t2-ed :is(.ly-kinds, .ly-ml, .t2-act):visible').first().waitFor();
  await settled(ed.page);
  return { ...ed, id, cdp: await ed.context.newCDPSession(ed.page) };
}
/** The page has drawn what it was asked. @param {any} page */
export const settled = (page) => until(() => page.evaluate(async (S) => { const p = await import(S); return p.ready && !p.busy(); }, SESSION), { timeout: 60_000, message: 'the photo was drawn' }).then(() => page.waitForTimeout(150));
/** The developed photo's pixels (as cropped), sampled at shown (u, v) points: [r, g, b] each, a 5 × 5 mean.
 * @param {any} page @param {number[][]} at */
export async function sample(page, at) {
  await settled(page);
  return page.evaluate(async ([S, at]) => {
    const p = await import(S), im = await p.pixels();
    return at.map(([u, v]) => { const x0 = Math.round(u * (im.width - 1)), y0 = Math.round(v * (im.height - 1)), s = [0, 0, 0]; let n = 0;
      for (let y = Math.max(0, y0 - 2); y <= Math.min(im.height - 1, y0 + 2); y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(im.width - 1, x0 + 2); x++) { const i = (y * im.width + x) * 4; s[0] += im.data[i]; s[1] += im.data[i + 1]; s[2] += im.data[i + 2]; n++; }
      return s.map((c) => c / n); });
  }, [SESSION, at]);
}
/** Mean brightness of a sample. @param {number[]} c */
export const lum = (c) => (c[0] + c[1] + c[2]) / 3;
/** The photo's rectangle on screen (client pixels). @param {any} page */
export const photoRect = (page) => page.evaluate(async () => (await import('/photos/ui/layers/deps.js')).viewer.transform());
/** Opens a tool's room, which stands in the strip's place: one section, or `*`, all of the tab's. @param {any} page @param {string} tab @param {string} section */
export async function room(page, tab, section) {
  await page.evaluate(async ([tab, section]) => { (await import('/photos/ui/editor/sheet.js')).toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab, section } })); }, [tab, section]);
  await page.locator('.t2-done:visible').waitFor();
  await page.evaluate(() => { for (const t of document.querySelectorAll('.t2-pane:not([hidden]) .t2-sec:not([hidden]) .t2-sec-toggle[aria-expanded="false"]')) /** @type {HTMLElement} */ (t).click(); });
  await settled(page);
}
/** Back to the strip. @param {any} page */
export const leave = async (page) => { const d = page.locator('.t2-done:visible'); if (await d.count()) { await d.click(); await d.waitFor({ state: 'hidden' }); } };
/** Types a value into a slider by its control id (either package's slider: its value key opens a field). @param {any} page @param {string} id @param {number} v */
export async function typeValue(page, id, v) {
  const row = page.locator(`[data-control="${id}"]:visible`).first(), here = await row.count();
  if (!here) await room(page, await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.t2-tabs .on[data-tab]'))?.dataset.tab || 'layers'), '*');   // (the strip has the one in hand open; the room has them all)
  await row.scrollIntoViewIfNeeded();
  await row.locator('button[class$="-value"]').click();
  const f = row.locator('input');
  await f.fill(String(v)); await f.press('Enter');
  if (!here) await leave(page);
  await settled(page);
}
/** A one-finger touch along client points (CDP: pointer events of the touch kind). @param {any} cdp @param {number[][]} pts */
export async function swipe(cdp, pts, ms = 16) {
  const at = (/** @type {number[]} */ p) => [{ x: p[0], y: p[1], id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(pts[0]) });
  for (const p of pts.slice(1)) { await new Promise((r) => setTimeout(r, ms)); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(p) }); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
/** A tap. @param {any} cdp @param {number[]} p */
export const tap = (cdp, p) => swipe(cdp, [p, p], 30);
/** Two fingers spreading about (x, y): a pinch. @param {any} cdp @param {number} x @param {number} y */
export async function pinch(cdp, x, y) {
  const two = (/** @type {number} */ d) => [{ x: x - d, y, id: 1 }, { x: x + d, y, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [two(30)[0]] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two(30) });
  for (let d = 34; d <= 90; d += 4) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: two(d) }); await new Promise((r) => setTimeout(r, 16)); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
/** The open photo's masks and spots and crop as the session holds them (what is saved). @param {any} page */
export const saved = (page) => page.evaluate(async (S) => { const p = await import(S), c = p.current(); return JSON.parse(JSON.stringify({ masks: c.masks, spots: c.spots, geo: c.geo })); }, SESSION);
/** A screenshot under the scratch folder when WP8_SHOTS is set. @param {any} page @param {string} name */
export async function shot(page, name) { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); }
/** The layers as the tabs see them. @param {any} page */
export const layersNow = (page) => page.evaluate(async () => JSON.parse(JSON.stringify((await import('/photos/ui/layers/store.js')).layers())));
/** Undo / redo as the editor's top bar does. @param {any} page */
export const undo = (page) => page.click('.t2-ed [aria-label^="Undo"]:visible').then(() => settled(page));
export const redo = (page) => page.click('.t2-ed [aria-label^="Redo"]:visible').then(() => settled(page));
/** Adds a mask by its tile (behind New mask once there is one). @param {any} page @param {keyof typeof TILE} words */
export async function addLayer(page, words) {
  if (await page.locator('.ly-plus:visible').count()) await page.click('.ly-plus');
  await page.click(`.ly-kinds [data-kind="${TILE[words]}"]:visible`);
  // a gradient is drawn on the photo with one drag (onphoto.js `drawNew`): a radial one from the middle out a quarter of
  // the picture's width, a linear one down from full effect near the top to none at the middle
  const how = DRAWN[words];
  if (how) {
    await page.waitForSelector('.ly-draw-hint');
    const r = await photoRect(page), at = (/** @type {number[]} */ p) => [r.left + r.width * p[0], r.top + r.height * p[1]];
    const [x0, y0] = at(how[0]), [x1, y1] = at(how[1]);
    await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x1, y1, { steps: 8 }); await page.mouse.up();
  }
  await settled(page);
}
const TILE = { Brush: 'brush', 'Radial gradient': 'radial', 'Linear gradient': 'linear', 'Brightness range': 'luma', Sky: 'sky' };
const DRAWN = /** @type {Record<string, number[][]>} */ ({ 'Radial gradient': [[0.5, 0.5], [0.75, 0.5]], 'Linear gradient': [[0.5, 0.15], [0.5, 0.5]] });
