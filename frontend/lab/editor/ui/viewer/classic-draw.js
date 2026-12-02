// @ts-check
// The classic drawing (docs/design/EDITOR-ARCHITECTURE.md §9.1: kept one release as `render.pipeline` = `classic`, and the
// only one with real stages today): the photo as today's session draws it (app/session.js, engine/gpu.js), the zoom's
// detail by app/zoom.js and zoom-fine.js on engine/full.js's views, and another edit drawn through those same paths
// (`withEdit`). ui/viewer/deps.js picks this or the graph's (graph-draw.js); nothing else in the viewer knows which.
//
// `withEdit`: the session has no call to draw another edit yet (its `unseen` is not exported and its `picture` gives a
// JPEG), so the edit is laid on its `cur` and the frame's settings written by `settle`, all inside `alone`, and put back
// before anything else draws. A different camera profile or .cube look cannot be laid this way (`applyProfile` is the
// session's own): such a side is drawn with the photo's look and says so (deps.js `lookDiffers`).
import * as D from './deps.js';

/** Runs `job` with the open photo drawn as the edit `st` (see the top), the engine to itself; then the photo's own edit
 * is put back and its frame's settings written again before anything else draws. Resolves with what `job` gave, or
 * null when the photo closed. @template T @param {any} st @param {() => Promise<T>} job @returns {Promise<T | null>} */
async function withEdit(st, job) {
  let out = /** @type {T | null} */ (null);
  await D.S.alone(async () => {
    const c = D.S.current();
    if (!c || !D.S.eng) return;
    const keep = { values: c.values, wb: c.wb, geo: c.geo, curve: c.curve, masks: c.masks, spots: c.spots };
    Object.assign(c, { values: { ...D.S.ZERO, ...st.values }, wb: st.wb, geo: st.geo || null, curve: st.curve || null, masks: st.masks || [], spots: st.spots || [] });
    D.S.white();
    try { out = await job(); } finally { Object.assign(c, keep); D.S.white(); await D.S.settle(); }
  });
  return out;
}
/** The photo as the edit `st` at the editing copy's size, exactly as the fitted photo is drawn (the screen's colours).
 * @param {any} st @returns {Promise<ImageData | null>} */
async function altFit(st) {
  const im = await withEdit(st, async () => { await D.S.settle({ fit: true, screen: false, wide: D.S.wideScreen }); return /** @type {ImageData} */ (await D.S.eng.snapshot()); });
  // the engine's last fitted frame is now the other edit's, and the histogram reads that one: drawn again as the photo's own
  await D.S.alone(async () => { if (D.S.eng && D.S.current()) await D.S.settle({ fit: true, screen: false, wide: D.S.wideScreen }); });
  return im;
}

/** One extra full-size view for the screen (compare's other side, the loupe): one at most, made when asked, let go on
 * leave. @type {{ v: any, w: number, h: number, of: any } | null} */
let extra = null;
/** The extra view, at least w × h. Null where the photo has no full-size pixels or the memory is not there.
 * @param {number} w @param {number} h */
async function extraView(w, h) {
  const big = D.S.whole();
  if (!big) return null;
  if (extra && extra.of === big && extra.w >= w && extra.h >= h) return extra.v;
  releaseExtra();
  if (!D.room(D.viewMem(w, h))) { D.Z.dropFine?.(); if (!D.room(D.viewMem(w, h))) return null; }
  const v = await big.view(w, h, null, false);
  if (D.S.whole() !== big) { v.dispose(); return null; }
  extra = { v, w, h, of: big };
  return v;
}
/** Lets the extra view go (compare left, the loupe closed). */
function releaseExtra() { if (extra) { try { if (extra.of === D.S?.whole()) extra.v.dispose(); } catch { /* gone with its photo */ } extra = null; } }

/** The sensor rectangle (X, Y, w × h) of the photo as the edit `st` (null: as it is), through the screen's full-size
 * path (engine/full.js `region`, as the 100 % view makes it): pixels and where they lie. @param {any} st
 * @param {number} X @param {number} Y @param {number} w @param {number} h @param {() => boolean} [stop]
 * @returns {Promise<{ im: ImageData, X: number, Y: number, w: number, h: number } | null>} */
async function altRegion(st, X, Y, w, h, stop = () => false) {
  const v = await extraView(Math.ceil(w), Math.ceil(h));
  if (!v) return null;
  const job = async () => {
    await D.S.settle();
    const r = await v.region(X, Y, w, h, null, { stop, note: () => {} });
    if (!r) return null;
    const im = await v.read(); v.rest();
    return { im, X: r.X, Y: r.Y, w: r.cw, h: r.ch };
  };
  return st ? withEdit(st, job) : (async () => { let o = null; await D.S.alone(async () => { if (D.S.current()) o = await job(); }); return o; })();
}
/** The sensor rectangle as an export makes it (a deep view, 32-bit, the exact colour maths; engine/export.js's path),
 * as 8-bit sRGB numbers, as the self-test reads it (frontend/lab/selftest/run.js). @param {number} X @param {number} Y @param {number} w @param {number} h */
async function exportRegion(X, Y, w, h) {
  const big = D.S.whole(), m = 12;
  if (!big) return null;
  let out = /** @type {ImageData | null} */ (null);
  await D.S.alone(async () => {
    await D.S.settle();
    const v = await big.view(w + 2 * m, h + 2 * m, null, false, true, false);
    try {
      const r = await v.region(X - m, Y - m, w + 2 * m, h + 2 * m, {});
      if (!r) return;
      const half = await v.halves(), d = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((Y - r.Y + y) * r.cw + X - r.X + x) * 4, k = (y * w + x) * 4; for (let j = 0; j < 3; j++) d[k + j] = Math.round(half[i + j] / 257); d[k + 3] = 255; }
      out = new ImageData(d, w, h);
    } finally { v.dispose(); }
  });
  await D.S.settle().catch(() => {});
  return out;
}

/** The stage the main view rests on (app/zoom-note.js), in the viewer's words. */
const stage = () => ({ stage: D.N.stage(), progress: D.N.progress(), why: D.N.why() });
/** @param {() => void} fn */
const onStage = (fn) => { D.N.stageEvents.addEventListener('stage', fn); return () => D.N.stageEvents.removeEventListener('stage', fn); };
/** What the main view shows now at full size, its pixels readable (verify), or null (the copy shows). */
async function shown() {
  const d = D.Z.shownDetail();
  if (!d) return null;
  const c = /** @type {HTMLCanvasElement} */ (d.canvas), g = c.getContext('2d');
  let im = g ? g.getImageData(0, 0, c.width, c.height) : null;
  if (!im) { const o = new OffscreenCanvas(c.width, c.height), og = /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d')); og.drawImage(c, 0, 0); im = og.getImageData(0, 0, c.width, c.height); }
  return { im, X: d.X, Y: d.Y, w: d.w, h: d.h, stage: d.stage };
}
/** The classic drawer (deps.js `Drawer`). */
export const classic = {
  kind: /** @type {'classic'} */ ('classic'), why: '',
  attach: () => () => {}, moved: () => {}, cap: () => {},
  stage, onStage, altFit, altRegion, exportRegion, shown, withEdit, release: releaseExtra,
  /** The fitted photo's pixels as drawn (session.js `pixels`: the engine's own frame). */
  pixels: () => D.S.pixels(),
};
