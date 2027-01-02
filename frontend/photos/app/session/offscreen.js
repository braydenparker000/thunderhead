// @ts-check
// The open photo drawn off screen (docs/design/EDITOR-ARCHITECTURE.md §9.1): a Library tile or a look's (`picture`),
// another edit for compare (`render`, the fitted frame or a full-size region), the fitted pixels as they are now
// (`pixels`), the lean of its lines (`level`) and the walls that should stand upright (`uprightLines`). On the render graph each is the graph photo's own request; on the classic
// engine a frame drawn between the dial's frames (`alone`), then the photo's own look put back (session.js `unseen`).
// Moved out of app/session.js (2026-12-02), which hands these on as its own.
import { alone, cur, eng, graphNow, hooks, settle, shownEdit, unseen, whole } from '../session.js';
import * as E from './edit.js';
import { fittedOf, imageOf } from './graph-eng.js';
import { tilt, uprights } from '/lab/engine/level.js';

/** A frame read from the GPU (`eng.snapshot`), `w` pixels wide (0: its own size), as a JPEG: the browser's own work, off the
 * engine (it is not held meanwhile). @param {ImageData} im @param {number} w */
export async function small(im, w) {
  const bm = await createImageBitmap(im, w ? { resizeWidth: w, resizeHeight: Math.round((w * im.height) / im.width), resizeQuality: 'medium' } : {});
  try {
    const c = new OffscreenCanvas(bm.width, bm.height); /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')).drawImage(bm, 0, 0);
    return await c.convertToBlob({ type: 'image/jpeg', quality: w ? 0.8 : 0.92 });
  } finally { bm.close(); }
}
/** Encodes an already-sized ImageData (from GPU `thumbW` fast path) straight to a JPEG Blob. @param {ImageData} im */
async function smallDirect(im) {
  const c = new OffscreenCanvas(im.width, im.height);
  /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')).putImageData(im, 0, 0);
  return await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
}
/** The photo developed off screen (tiles.js): as it is now, or as the edit `st` would have it. A JPEG's URL, `w`
 * pixels wide; '' if the photo closes first. @param {any} st an Edit or a State (null: the photo's own) @param {number} w @param {NonNullable<Parameters<typeof unseen>[1]> & { aids?: any }} [more] */
export async function picture(st, w, more) {
  const me = cur; let im = /** @type {ImageData | null} */ (null), thumb = false;
  if (graphNow()) {
    const ph = graphNow(), e = st ? E.asEdit(st) || E.edit() : E.edit(), [pw] = ph.size(e, 0);
    const lv = [4, 3, 2, 1, 0].find((l) => !w || pw / [1, 3, 6, 12, 24][l] >= w) ?? 0;
    const tileOpts = w > 0 && w <= 320 ? { tier: /** @type {'preview'} */ ('preview'), priority: 5, owner: 'tile' } : {};
    const got = await fittedOf(ph, e, lv, more?.aids ? { ...tileOpts, priority: 90, aids: more.aids } : tileOpts);   // (`aids`: a mask laid over it in red, for its own small picture: it is what the finger just made, so it does not wait for the full detail)
    return cur === me ? URL.createObjectURL(await small(got, w && got.width > w ? w : 0)) : '';
  }
  await alone(async () => {
    if (cur !== me || !eng || !me) return;
    thumb = w > 0 && w <= 320 && eng.size()[0] > w;
    await unseen(st, thumb ? { ...more, thumbW: w, draft: true } : more);
    im = await (thumb ? eng.readThumb() : eng.snapshot());
  });
  const got = /** @type {ImageData | null} */ (im);
  return got && cur === me ? URL.createObjectURL(await (thumb ? smallDirect(got) : small(got, w))) : '';
}
/** Another edit drawn without touching the open one (compare, a look's tile): the fitted frame's pixels, or a full-size
 * region (`region: [X, Y, w, h]`, sensor pixels: on the graph its L0 picture pixels) as `{ im, X, Y, w, h }`, its pixels and
 * where they lie (engine/full.js `region`, or the graph's request). Null when the photo closes first. @param {any} edit @param {{ fit?: boolean, region?: number[], light?: boolean }} [o] */
export async function render(edit, o = {}) {
  const me = cur; let im = /** @type {ImageData | null} */ (null), reg = /** @type {{ im: ImageData, X: number, Y: number, w: number, h: number } | null} */ (null);
  if (graphNow()) {
    const ph = graphNow(), e = edit ? E.asEdit(edit) || edit : shownEdit();
    if (!o.region) { const f = await fittedOf(ph, e, 1, o.light ? { light: true } : {}); return cur === me ? f : null; }
    const [X, Y, w, h] = o.region, r = await ph.render({ edit: e, region: { x: X, y: Y, w, h }, level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, owner: 'session', ...(o.light ? { light: true } : {}) });
    return cur === me ? { im: imageOf(r), X: r.rect.x, Y: r.rect.y, w: r.rect.w, h: r.rect.h } : null;
  }
  await alone(async () => {
    if (cur !== me || !eng || !me) return;
    const big = whole(); if (o.region && big) { await unseen(edit, { fit: false, views: false }); const [X, Y, w, h] = o.region, v = await big.view(w, h, null, false); try { const r = await v.region(X, Y, w, h); if (r) { reg = { im: await v.read(), X: r.X, Y: r.Y, w: r.cw, h: r.ch }; v.rest(); } } finally { v.dispose(); } await settle(); }   // the edit's frame settings (its look too), then that rectangle by the full-size path
    else { await unseen(edit, { fit: true }); im = await eng.snapshot(); }
  });
  return o.region ? reg : im;
}
/** The fitted photo's pixels as it is now (for clipping overlay); null if the photo closes first. */
export async function pixels() {
  const me = cur; let im = /** @type {ImageData | null} */ (null);
  if (graphNow()) {
    const e = E.edit() || shownEdit();
    const cached = await hooks.pixels?.(e).catch(() => null);
    if (cached && cur === me) return cached;
    const f = await fittedOf(graphNow(), e);
    return cur === me ? f : null;
  }
  await alone(async () => { if (cur === me && eng && me) { await unseen(null); im = await eng.snapshot(); } });
  return im;
}
/** The fitted photo with its own look but this frame, for what reads its lines. @param {(g: any) => any} framed the geometry wanted, from its own */
async function inFrame(framed) {
  const me = cur, own = /** @type {any} */ (E.edit()), st = own && { ...own, geometry: framed(own.geometry || {}) };
  let im = /** @type {ImageData | null} */ (null);
  if (graphNow() && st) im = await fittedOf(graphNow(), st);
  else await alone(async () => { if (cur === me && eng && me) { await unseen(st); im = await eng.snapshot(); } });
  return cur === me ? /** @type {ImageData | null} */ (im) : null;
}
/** How far the picture's lines lean, in degrees clockwise (engine/level.js), read from it as cropped and turned but not
 * straightened, so pressing Auto again gives the same angle (AUDIT.md 4.1). */
export async function level() { const im = await inFrame((g) => ({ ...g, angle: 0 })); return im ? tilt(im) : 0; }
/** Two lines along what should stand upright (a building's walls; engine/level.js `uprights`), each two points in shares of
 * the upright, uncropped picture: for the guided upright (ui/layers/cropmath.js `guided`). Null where the photo has none.
 * @returns {Promise<number[][][] | null>} */
export async function uprightLines() {
  let q = 0;
  const im = await inFrame((g) => { q = (((g.quarter || 0) % 4) + 4) % 4; return { ...g, angle: 0, vertical: 0, horizontal: 0, scale: 0, keystoneAspect: 0, flipH: false, flipV: false, rect: null, aspect: 'Original' }; });
  const t = im && uprights(im);
  if (!im || !t) return null;
  const back = (/** @type {number} */ u, /** @type {number} */ v) => (q === 1 ? [v, 1 - u] : q === 2 ? [1 - u, 1 - v] : q === 3 ? [1 - v, u] : [u, v]);   // (the quarter turns taken off again)
  return [0.15, 0.85].map((x) => [0.1, 0.9].map((v) => back(x + ((t.a + t.b * (x - 0.5)) * (v - 0.5) * im.height) / im.width, v)));
}
