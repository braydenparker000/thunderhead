// @ts-check
// Tiles' pictures for the grid (EDITOR-ARCHITECTURE.md §4.6): each photo's small tile file (store.js `tileBlob`) decoded
// off the page's thread by createImageBitmap at the size the tile is drawn, kept in a small cache by bytes, the
// oldest closed when it is full. No object URLs: nothing to revoke, nothing kept for photos scrolled past. A decode
// asked twice is made once; one asked at another size is made again (the tile size changed).
import * as store from '../../app/store.js';

const BUDGET = 64 << 20;   // decoded bytes kept: about 250 tiles of 256 px, a few screens of the densest grid
/** @type {Map<string, { bm: ImageBitmap, px: number, bytes: number, ver: string }>} */
const kept = new Map();
/** @type {Map<string, Promise<ImageBitmap | null>>} */
const making = new Map();
/** @type {Map<string, number>} */
const epochs = new Map();
const closed = /** @type {WeakSet<ImageBitmap>} */ (new WeakSet());
const pinned = /** @type {Map<ImageBitmap, number>} */ (new Map());
const pendingClose = /** @type {Set<ImageBitmap>} */ (new Set());
let used = 0;

/** Closes `bm` once no active draw pins it, deferred past pending microtasks so in-flight `.then(paint)` callers never hit a closed bitmap. @param {ImageBitmap} bm */
function retire(bm) {
  if (!bm || closed.has(bm)) return;
  pendingClose.add(bm);
  if ((pinned.get(bm) || 0) > 0) return;
  queueMicrotask(() => setTimeout(() => {
    if (!pendingClose.has(bm) || (pinned.get(bm) || 0) > 0) return;
    pendingClose.delete(bm);
    if (!closed.has(bm)) { closed.add(bm); try { bm.close(); } catch { /* already closed */ } }
  }, 0));
}
/** Pins `bm` so eviction/drop defers `close()` until `unpin(bm)` finishes. @param {ImageBitmap} bm */
export function pin(bm) {
  if (!bm || closed.has(bm)) return false;
  pinned.set(bm, (pinned.get(bm) || 0) + 1);
  return true;
}
/** Releases a pin on `bm`, closing it if it was retired while pinned. @param {ImageBitmap} bm */
export function unpin(bm) {
  const n = (pinned.get(bm) || 0) - 1;
  if (n > 0) { pinned.set(bm, n); return; }
  pinned.delete(bm);
  if (pendingClose.has(bm)) {
    pendingClose.delete(bm);
    if (!closed.has(bm)) { closed.add(bm); try { bm.close(); } catch { /* already closed */ } }
  }
}

/** A tile's version: its picture changes when the photo is edited (store.js `saveTile`, `saveView`'s mark) or invalidated. @param {import('../../app/store.js').Photo} p */
export const verOf = (p) => `${p.edited ? 1 : 0}${p.view || ''}${epochs.get(p.id) ? `#${epochs.get(p.id)}` : ''}`;

/** Drops cached bitmaps for `ids` and bumps their version so visible grid tiles repaint fresh. @param {Iterable<string>} ids */
export function invalidate(ids) {
  for (const id of ids) {
    epochs.set(id, (epochs.get(id) || 0) + 1);
    const old = kept.get(id);
    if (old) { used -= old.bytes; kept.delete(id); retire(old.bm); }
  }
}

/** The tile's picture now, if it is decoded at `px` or bigger, of this version. @param {string} id @param {number} px @param {string} ver */
export function now(id, px, ver) {
  const k = kept.get(id);
  if (!k || k.px < px * 0.9 || k.ver !== ver || closed.has(k.bm) || !k.bm.width) return null;
  kept.delete(id); kept.set(id, k);   // most recently used last
  return k.bm;
}
/** The tile's picture decoded at `px` on its shorter side (a cover crop fills a square tile from it). @param {string} id @param {number} px @param {string} ver @returns {Promise<ImageBitmap | null>} */
export function get(id, px, ver) {
  const had = now(id, px, ver);
  if (had) return Promise.resolve(had);
  const key = `${id}@${px}@${ver}`, inFlight = making.get(key);
  if (inFlight) return inFlight;
  const ep = epochs.get(id) || 0;
  const p = (async () => {
    const blob = await store.tileBlob(id);
    if (!blob) return null;
    // decoded and made small in one step, off the page's thread (a bitmap resized from a bitmap is the page's work): its
    // width 1.5 × the tile, so a 3:2 picture's short side fills the square (a tile file is 480 on its long side)
    const bm = await createImageBitmap(blob, { resizeWidth: Math.min(720, Math.round(px * 1.5)), resizeQuality: 'medium' }).catch(() => null);
    if (!bm) return null;
    if ((epochs.get(id) || 0) !== ep) { retire(bm); return null; }
    put(id, bm, px, ver);
    return bm;
  })().catch(() => null).finally(() => making.delete(key));
  making.set(key, p);
  return p;
}
/** @param {string} id @param {ImageBitmap} bm @param {number} px @param {string} ver */
function put(id, bm, px, ver) {
  const old = kept.get(id);
  if (old) { used -= old.bytes; kept.delete(id); retire(old.bm); }
  const bytes = bm.width * bm.height * 4;
  kept.set(id, { bm, px, bytes, ver }); used += bytes;
  for (const [k, v] of kept) { if (used <= BUDGET || k === id) break; kept.delete(k); used -= v.bytes; retire(v.bm); }
}
/** Draws a picture into a tile's canvas, cropped to fill it (square in the grid, 3:2 in the filmstrip). Returns false if the bitmap was
 * closed/detached before drawing (so the caller does not cache a blank tile). @param {HTMLCanvasElement} c @param {ImageBitmap} bm */
export function paint(c, bm) {
  const g = c.getContext('2d');
  if (!g || !bm || closed.has(bm) || !bm.width || !bm.height) return false;
  if (!pin(bm)) return false;
  try {
    const k = Math.min(bm.width / c.width, bm.height / c.height), w = c.width * k, hh = c.height * k;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bm, (bm.width - w) / 2, (bm.height - hh) / 2, w, hh, 0, 0, c.width, c.height);
    return true;
  } catch {
    return false;
  } finally {
    unpin(bm);
  }
}
/** Lets every decoded picture go (the Library left; memory back to the editor). */
export function drop() { for (const v of kept.values()) retire(v.bm); kept.clear(); used = 0; }
/** How many pictures are kept (tests). */
export const size = () => kept.size;
