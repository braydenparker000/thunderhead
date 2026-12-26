// @ts-check
// The photo as the owner last left it, kept to show at once when it is opened again. Opening a 40 MP RAF takes
// a couple of seconds on the phone; until it is developed, the screen showed the camera's own JPEG, which is not
// the owner's edit. So when an edit is kept, its Library tile and this are made from the one frame (session.js
// `keepTile`): the editing copy's frame, cropped and edited, about the screen's size (LONG on its longer side),
// kept on this phone beside the tile (store.js `saveView`) with a mark of the edit it was made from (the edit
// document's hash, since the switch-over). On open it shows in place of the camera JPEG only while that mark is the
// mark of the photo's edit now: an edit changed in
// any other way (another tab, a paste on many) shows the camera JPEG as before. It is made from the edit again whenever
// it is wanted.
import * as store from './store.js';
import { fingers } from './pace.js';
import { preview } from './shown.js';
import { note as keep } from './timings.js';

// A JPEG at 0.85: measured in Chromium on the editor's sample photo (1405 × 937, 2026-11-13), it is 64 KB at 46.9 dB, where
// a WebP of that quality (0.96 or so) is larger and a WebP at 0.85 is 17 KB but only 45.0 dB; the JPEG encodes ten times faster.
// VIEW: the way the kept picture is made; 2 from the decoder's copy laid on the X-Trans pattern's own cells (2026-11-30): one
// kept before is not shown (it stood 2 to 3 sensels off), the camera JPEG is, until the edit is kept again
const VIEW = 2, LONG = 1600, TYPE = 'image/jpeg', QUALITY = 0.85;

/** A short mark of a text: two edits with one mark are the same edit (FNV-1a, with the text's length). @param {string} s */
export function mark(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return `${s.length}.${(h >>> 0).toString(36)}`; }
/** The mark of an edit, from its hash (doc/paths.js `hashOf` of the current variant's Edit; '' for none). @param {string} hash */
export const markOf = (hash) => (hash ? mark(`${VIEW}|${hash}`) : '');

// fingers on the screen (pace.js): a dial still turning is never made to wait for an encoder
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
let chain = Promise.resolve();

/** Keeps the frame `im` (the photo as edited, the size of its editing copy) for the photo `id`, made from the edit
 * marked `at` (`markOf`, read before the frame was drawn). Nothing is done when the kept one was made from this
 * edit already. One at a time, after the fingers have let go; the resize and the encoding are the browser's own asynchronous work.
 * @param {string} id @param {string} at @param {ImageData} im */
export function keepView(id, at, im) {
  if (!at || store.photos().find((p) => p.id === id)?.view === at) return;
  chain = chain.then(async () => {
    for (let i = 0; fingers() && i < 50; i++) await sleep(200);   // (a finger whose lifting was never heard holds it 10 s at most)
    if (store.photos().find((p) => p.id === id)?.view === at) return;
    const k = Math.min(1, LONG / Math.max(im.width, im.height)), w = Math.max(1, Math.round(im.width * k)), h = Math.max(1, Math.round(im.height * k));
    const bm = await createImageBitmap(im, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }), c = new OffscreenCanvas(w, h);
    /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')).drawImage(bm, 0, 0); bm.close();
    await store.saveView(id, await c.convertToBlob({ type: TYPE, quality: QUALITY }), at);
  }).catch((err) => console.warn('kept picture not made', err));
}

/** What the open's timing says of the first picture: when the tap was, how long until a picture of the photo showed, and whether it was the kept one. */
const seen = { tap: 0, first: 0, kept: false };
let made = /** @type {string[]} */ ([]), pending = '';
/** The tap on a photo to open it. */
export const tap = () => { seen.tap = performance.now(); seen.first = 0; seen.kept = false; };
/** The photo's edit document opened (`openDoc`, which resolves once doc/open.js holds it), and the first picture to show
 * of it, decoded: the kept one when it was made from this edit, else the camera's JPEG (shown.js `preview`).
 * @template T @param {string} id @param {() => Promise<T>} openDoc @returns {Promise<[T, string]>} */
export async function firstPicture(id, openDoc) {
  const p = store.photos().find((x) => x.id === id), camera = p?.view ? null : preview(id);   // nothing kept: the JPEG is decoded while the edit is read
  const [saved, file] = await Promise.all([openDoc(), p?.view ? store.viewFile(id) : null]);
  const doc = await import('./doc/open.js'), { markOfEdit } = await import('./doc/paths.js'), c = doc.current();
  if (file && c?.photo === id && p?.view === markOf(markOfEdit(c.edit))) {
    const url = URL.createObjectURL(file), im = new Image();
    im.src = url;
    if (await im.decode().then(() => true, () => false)) { made.push(url); pending = url; seen.kept = true; return [saved, url]; }
    URL.revokeObjectURL(url);
  }
  pending = ''; seen.kept = false;
  return [saved, await (camera || preview(id))];
}
/** The first picture is on (session.js `open`): the time is taken, and kept pictures no longer shown are let go. */
export function onScreen() {
  seen.first = performance.now() - seen.tap;
  for (const u of made) if (u !== pending) URL.revokeObjectURL(u);
  made = pending ? [pending] : [];
}
/** Keeps a timing (timings.js); an open's carries `first` (ms from the tap to the first picture) and `kept: 1` when
 * that picture was the kept one. @type {typeof keep} */
export const note = (kind, ms, more = {}) => keep(kind, ms, kind === 'open' ? { ...more, first: Math.round(seen.first), ...(seen.kept ? { kept: 1 } : {}) } : more);
