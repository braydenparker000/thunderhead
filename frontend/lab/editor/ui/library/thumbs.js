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
let used = 0;
/** A tile's version: its picture changes when the photo is edited (store.js `saveTile`, `saveView`'s mark), and only then. @param {import('../../app/store.js').Photo} p */
export const verOf = (p) => `${p.edited ? 1 : 0}${p.view || ''}`;

/** The tile's picture now, if it is decoded at `px` or bigger, of this version. @param {string} id @param {number} px @param {string} ver */
export function now(id, px, ver) {
  const k = kept.get(id);
  if (!k || k.px < px * 0.9 || k.ver !== ver) return null;
  kept.delete(id); kept.set(id, k);   // most recently used last
  return k.bm;
}
/** The tile's picture decoded at `px` on its shorter side (a cover crop fills a square tile from it). @param {string} id @param {number} px @param {string} ver @returns {Promise<ImageBitmap | null>} */
export function get(id, px, ver) {
  const had = now(id, px, ver);
  if (had) return Promise.resolve(had);
  const key = `${id}@${px}@${ver}`, inFlight = making.get(key);
  if (inFlight) return inFlight;
  const p = (async () => {
    const blob = await store.tileBlob(id);
    if (!blob) return null;
    const probe = await createImageBitmap(blob).catch(() => null);   // (its size first: a decode at a size needs the side to fix)
    if (!probe) return null;
    const short = Math.min(probe.width, probe.height), k = Math.min(1, px / short);
    let bm = probe;
    if (k < 0.95) { bm = await createImageBitmap(probe, { resizeWidth: Math.max(1, Math.round(probe.width * k)), resizeHeight: Math.max(1, Math.round(probe.height * k)), resizeQuality: 'medium' }); probe.close(); }
    put(id, bm, px, ver);
    return bm;
  })().catch(() => null).finally(() => making.delete(key));
  making.set(key, p);
  return p;
}
/** @param {string} id @param {ImageBitmap} bm @param {number} px @param {string} ver */
function put(id, bm, px, ver) {
  const old = kept.get(id);
  if (old) { used -= old.bytes; kept.delete(id); old.bm.close(); }
  const bytes = bm.width * bm.height * 4;
  kept.set(id, { bm, px, bytes, ver }); used += bytes;
  for (const [k, v] of kept) { if (used <= BUDGET || k === id) break; kept.delete(k); used -= v.bytes; v.bm.close(); }
}
/** Draws a picture into a tile's canvas, cropped to fill it (the tile is square). @param {HTMLCanvasElement} c @param {ImageBitmap} bm */
export function paint(c, bm) {
  const g = c.getContext('2d');
  if (!g) return;
  const s = Math.min(bm.width, bm.height), sx = (bm.width - s) / 2, sy = (bm.height - s) / 2;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bm, sx, sy, s, s, 0, 0, c.width, c.height);
}
/** Lets every decoded picture go (the Library left; memory back to the editor). */
export function drop() { for (const v of kept.values()) v.bm.close(); kept.clear(); used = 0; }
/** How many pictures are kept (tests). */
export const size = () => kept.size;
