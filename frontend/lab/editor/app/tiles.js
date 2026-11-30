// @ts-check
// Small pictures of the open photo, drawn off screen between the dial's frames: a look's tile, a version's, the
// 100 % view's map, the photo before any edit. Each is made once, when a board first asks, and kept by its key
// until another photo opens. A look's tile (a profile's, a `.cube`'s, a look of the owner's, a recipe's) shows the
// photo's own edit under the look, so its key carries a mark of that part of the edit: an exposure, a white balance or
// a crop changed since makes it again, and the one made before goes (standing in meanwhile).
import * as photo from './session.js';

let of = /** @type {unknown} */ (null);   // the photo these were made from
const made = /** @type {Map<string, string>} */ (new Map()), asked = /** @type {Set<string>} */ (new Set());
const latest = /** @type {Map<string, string>} */ (new Map());   // each sealed key's newest mark asked for

// What of the edit each kind of look tile shows: all but what the look itself sets (a profile's tile is the edit in
// that profile; a `.cube`'s, with that cube on), or for a look of the owner's or a recipe what is the photo's own
// (session.js `worn`, recipes.js `worn`: its exposure, white balance, lens corrections, crop, masks and spots).
const OWN = ['Exposure', 'Temp', 'Tint', 'Distortion', 'Vignetting'];
/** @type {Record<string, (st: import('./past.js').State) => unknown>} */
const PART = {
  'look:': (st) => ({ ...st, profile: '' }),
  'cube:': (st) => ({ ...st, cube: '' }),
  'mine:': (st) => [OWN.map((k) => st.values[k]), st.wb, st.geo, st.masks, st.spots],
  'fxw:': (st) => [OWN.map((k) => st.values[k]), st.geo, st.masks, st.spots],
};
let marks = /** @type {Record<string, string> | null} */ (null);   // read once for all the tiles a board asks for at once
/** A short mark of a string (FNV-1a). @param {string} s */
const hash = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36); };
/** The key a picture is kept by: a look tile's carries the mark of the edit under it. @param {string} key */
function sealed(key) {
  const kind = key.slice(0, key.indexOf(':') + 1), part = PART[kind];
  if (!part) return key;
  if (!marks) { const st = photo.state(); marks = Object.fromEntries(Object.entries(PART).map(([k, f]) => [k, hash(JSON.stringify(f(st)))])); queueMicrotask(() => { marks = null; }); }
  return `${key}${SEP}${marks[kind]}`;
}
const SEP = '\u001f', base = (/** @type {string} */ k) => k.split(SEP)[0];

/** A picture's URL: '' until it is made (a change follows, so the board draws again).
 * @param {string} key its name; a key that starts the same up to ':' as an older one replaces it when `only`
 * @param {import('./past.js').State | null | (() => import('./past.js').State)} st the edit to draw (or what makes it, asked only when the
 *   picture has to be made); null: the photo as it is now
 * @param {number} w pixels wide (0: the editing copy's own size) @param {{ amount?: number }} [more] @param {boolean} [only] */
export function tile(key, st, w, more, only = false) {
  const now = photo.current();
  if (now !== of) { of = now; for (const u of made.values()) URL.revokeObjectURL(u); made.clear(); asked.clear(); latest.clear(); }
  const name = key, full = sealed(key);
  if (full !== name) latest.set(name, full);
  if (now && !made.has(full) && !asked.has(full)) {
    asked.add(full);
    photo.picture(typeof st === 'function' ? st() : st, w, more).then((url) => {
      if (of !== now || !url || (full !== name && latest.get(name) !== full)) { if (url) URL.revokeObjectURL(url); if (of === now) asked.delete(full); return; }   // (an older mark's, made after a newer was asked for: let go)
      const kind = key.slice(0, key.indexOf(':') + 1);
      for (const [k, u] of made) if (k !== full && (base(k) === name || (only && k.startsWith(kind)))) { URL.revokeObjectURL(u); made.delete(k); asked.delete(k); }   // the one it replaces goes
      made.set(full, url); photo.events.dispatchEvent(new Event('change'));
    }, () => asked.delete(full));
  }
  if (made.has(full)) return /** @type {string} */ (made.get(full));
  const kind = key.slice(0, key.indexOf(':') + 1);   // the one it replaces stands in meanwhile
  return [...made].find(([k]) => k !== full && base(k) === name)?.[1] || (only && [...made].find(([k]) => k.startsWith(kind))?.[1]) || '';
}
