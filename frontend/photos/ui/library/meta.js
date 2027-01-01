// @ts-check
// What the Library reads of a photo beyond engine/exif.js `shot` (EDITOR-ARCHITECTURE.md §4.6, §6 "Exif and maker
// notes"): the picture's size, the film simulation the camera was set to and its frame number (a burst's frames run
// on), from the camera JPEG's Exif and Fujifilm's maker notes. Read once at import and, for photos brought in before,
// lazily in the background (`backfill`), a few at a time while the phone is idle; the result is kept on the record
// as `meta` (store.js `Filed`), versioned by `V` so a better reading can be made again later.
import { find } from '/lab/engine/exif.js';
import { shapeOf } from '../../app/tile-shape.js';

/** The reading's version: a record whose `meta.v` is lower is read again. */
export const V = 1;

/** Fujifilm's FilmMode (maker-note tag 0x1401) by value; the monochrome ones are in Saturation (0x1003). */
const FILM = /** @type {Record<number, string>} */ ({ 0x000: 'Provia', 0x100: 'Provia', 0x110: 'Provia', 0x120: 'Astia', 0x130: 'Provia', 0x200: 'Velvia', 0x300: 'Astia', 0x400: 'Velvia',
  0x500: 'Pro Neg Std', 0x501: 'Pro Neg Hi', 0x600: 'Classic Chrome', 0x700: 'Eterna', 0x800: 'Classic Neg', 0x900: 'Bleach Bypass', 0xa00: 'Nostalgic Neg', 0xb00: 'Reala Ace' });
const MONO = /** @type {Record<number, string>} */ ({ 0x300: 'Monochrome', 0x301: 'Monochrome', 0x302: 'Monochrome', 0x303: 'Monochrome', 0x310: 'Sepia', 0x500: 'Acros', 0x501: 'Acros', 0x502: 'Acros', 0x503: 'Acros' });
/** Every film simulation name the Library can show, in the camera's menu order (the filter's list). */
export const FILMS = ['Provia', 'Velvia', 'Astia', 'Classic Chrome', 'Reala Ace', 'Pro Neg Hi', 'Pro Neg Std', 'Classic Neg', 'Nostalgic Neg', 'Eterna', 'Bleach Bypass', 'Acros', 'Monochrome', 'Sepia'];

/** @typedef {{ v: number, w: number, h: number, film: string, seq: number }} Meta */

/** The size, film simulation and frame number in a JPEG's first bytes (each 0 or '' where it does not say).
 * @param {Uint8Array} head @returns {Meta} */
export function extras(head) {
  const out = { v: V, w: 0, h: 0, film: '', seq: 0 };
  try {
    const t = find(head);
    if (!t) return out;
    const v = new DataView(t.buffer, t.byteOffset, t.byteLength), le = v.getUint16(0) === 0x4949;
    const ifd0 = entries(v, v.getUint32(4, le), le), exifAt = ifd0.get(0x8769);
    if (!exifAt) return out;
    const ex = entries(v, exifAt.value, le);
    out.w = ex.get(0xa002)?.value || 0; out.h = ex.get(0xa003)?.value || 0;
    const note = ex.get(0x927c);
    if (note && note.count > 12) {
      const at = note.value;   // (an offset: the notes are longer than four bytes)
      if (String.fromCharCode(...new Uint8Array(t.buffer, t.byteOffset + at, 8)) === 'FUJIFILM') {
        // Fujifilm's notes are little-endian whatever the file is, their offsets counted from the notes' own start
        const base = new DataView(t.buffer, t.byteOffset + at, Math.min(note.count, t.byteLength - at)), fuji = entries(base, base.getUint32(8, true), true);
        const mode = fuji.get(0x1401)?.value, sat = fuji.get(0x1003)?.value;
        out.film = (sat != null && MONO[sat]) || (mode != null ? FILM[mode] || '' : '');
        out.seq = fuji.get(0x1101)?.value || 0;
      }
    }
  } catch { /* a broken Exif says nothing */ }
  return out;
}
/** One directory's entries by tag: a short's or long's value where it fits in four bytes, else the offset of the data.
 * @param {DataView} v @param {number} at @param {boolean} le */
function entries(v, at, le) {
  const out = /** @type {Map<number, { type: number, count: number, value: number }>} */ (new Map());
  if (at + 2 > v.byteLength) return out;
  for (let k = 0, n = Math.min(v.getUint16(at, le), 512); k < n; k++) {
    const p = at + 2 + k * 12;
    if (p + 12 > v.byteLength) break;
    const tag = v.getUint16(p, le), type = v.getUint16(p + 2, le), count = v.getUint32(p + 4, le);
    const small = (type === 3 && count <= 2) || ((type === 4 || type === 9) && count === 1);
    out.set(tag, { type, count, value: small ? (type === 3 ? v.getUint16(p + 8, le) : v.getUint32(p + 8, le)) : v.getUint32(p + 8, le) });
  }
  return out;
}

/** Reads `meta` for every photo without one (or with an older reading), `batch` at a time while the phone is idle,
 * each batch written in one transaction; `done(ids)` after each. Stops when `signal` aborts. Gives how many it read.
 * @param {typeof import('../../app/store.js')} store @param {(ids: string[]) => void} done
 * @param {{ signal?: AbortSignal, batch?: number }} [o] */
export async function backfill(store, done, o = {}) {
  const want = store.photos().filter((p) => !p.meta || p.meta.v < V).map((p) => p.id), size = o.batch || 20;
  let n = 0;
  for (let i = 0; i < want.length && !o.signal?.aborted; i += size) {
    await idle();
    const ids = want.slice(i, i + size), patches = /** @type {[string, any][]} */ ([]);
    for (const id of ids) patches.push([id, { meta: extras(await store.jpegHead(id)) }]);
    await store.updateMany(patches).catch(() => {});   // (a phone out of room keeps none: read again next time)
    n += ids.length; done(ids);
  }
  return n;
}
/** Each photo's proportion (`ar`, store.js `Filed`) for those brought in before it was kept, `first` (the ones about to
 * be on screen) before the rest, a few at a time while the phone is idle. @param {typeof import('../../app/store.js')} store
 * @param {(ids: string[]) => void} done @param {{ signal?: AbortSignal, batch?: number, first?: string[] }} [o] */
export async function shapes(store, done, o = {}) {
  const lack = new Set(store.photos().filter((p) => p.ar == null).map((p) => p.id)), size = o.batch || 40;
  const want = o.first ? o.first.filter((id) => lack.has(id)) : [...lack];
  for (let i = 0; i < want.length && !o.signal?.aborted; i += size) {
    if (!o.first) await idle();
    const ids = want.slice(i, i + size);
    await store.updateMany(await Promise.all(ids.map(async (id) => /** @type {[string, any]} */ ([id, { ar: await shapeOf(await store.tileBlob(id)) }])))).catch(() => {});
    done(ids);
  }
  return want.length;
}
const idle = () => new Promise((res) => { const ric = /** @type {any} */ (globalThis).requestIdleCallback; if (ric) ric(res, { timeout: 600 }); else setTimeout(res, 16); });
