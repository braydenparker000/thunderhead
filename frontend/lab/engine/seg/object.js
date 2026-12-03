// @ts-check
// Tap to select (the Layers tab's Object, ui/layers/pick.js): SAM 2.1's encoding of the photo made once and kept, in
// memory for the photo open and beside it on this phone (OPFS masks/<photo>/sam.emb, as half floats: 33.6 MB), so a
// photo opened again answers its first tap at once; then each change of taps (add, take away) and box is one decoding,
// a fraction of a second on a phone's GPU. The item records the taps and the box (its `source`), so a mask whose pixels
// are lost is made again from them (layer.js `remake`).
import { encode, select } from './index.js';
import { half, widen } from './f16.js';

/** @typedef {import('./index.js').Picture} Picture @typedef {{ u: number, v: number, add: boolean }} Tap
 * @typedef {{ e0: Float32Array, e1: Float32Array, e2: Float32Array }} Emb */
const SIZES = [32 * 256 * 256, 64 * 128 * 128, 256 * 64 * 64], TOTAL = SIZES[0] + SIZES[1] + SIZES[2];
let now = /** @type {{ key: string, emb: Promise<Emb | null> } | null} */ (null);
const fileOf = async (/** @type {string} */ photo, create = false) => (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('masks', { create })).getDirectoryHandle(photo, { create })).getFileHandle('sam.emb', { create });

/** The kept encoding for a photo whose picture is `w` × `h`, or null. @param {string} photo @param {number} w @param {number} h */
async function kept(photo, w, h) {
  try {
    const b = await (await (await fileOf(photo)).getFile()).arrayBuffer(), u = new Uint32Array(b, 0, 4);
    if (u[0] !== 0x31454d53 || u[1] !== w || u[2] !== h || b.byteLength !== 16 + TOTAL * 2) return null;   // 'SME1'
    const all = widen(new Uint16Array(b, 16, TOTAL));
    return { e0: all.subarray(0, SIZES[0]), e1: all.subarray(SIZES[0], SIZES[0] + SIZES[1]), e2: all.subarray(SIZES[0] + SIZES[1]) };
  } catch { return null; }
}
/** Keeps an encoding beside the photo (no OPFS: held for this session only). @param {string} photo @param {number} w @param {number} h @param {Emb} e */
async function keep(photo, w, h, e) {
  try {
    const hv = new Uint16Array(TOTAL); let o = 0;
    for (const a of [e.e0, e.e1, e.e2]) { for (let i = 0; i < a.length; i++) hv[o + i] = half(a[i]); o += a.length; }
    const wr = await (await fileOf(photo, true)).createWritable(); await wr.write(new Blob([new Uint32Array([0x31454d53, w, h, 0]), hv])); await wr.close();
  } catch { /* none kept */ }
}

/** The photo's encoding: held, kept, or made now (and kept). Null when SAM is not on this phone.
 * @param {string} photo @param {Picture} pic @param {{ signal?: AbortSignal }} [o] */
export function embedding(photo, pic, o = {}) {
  const key = `${photo}|${pic.width}x${pic.height}`;
  if (now?.key !== key) {
    const p = (async () => (await kept(photo, pic.width, pic.height)) || (async () => { const e = await encode(pic, o); if (e) void keep(photo, pic.width, pic.height, e); return e; })())();
    now = { key, emb: p };
    p.then((e) => { if (!e && now?.key === key) now = null; }, () => { if (now?.key === key) now = null; });
  }
  return now.emb;
}
/** The object under the taps and inside the box: the mask (index.js Result), or null without SAM. `long`: the mask's
 * long side (a preview smaller). @param {string} photo @param {Picture} pic @param {Tap[]} taps @param {number[] | null} box
 * @param {{ signal?: AbortSignal, long?: number }} [o] */
export async function objectMask(photo, pic, taps, box, o = {}) {
  const emb = await embedding(photo, pic, o);
  return emb ? select(pic, emb, taps, box, o) : null;
}
/** Lets the held encoding go (the photo closed). */
export const forget = () => { now = null; };
