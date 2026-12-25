// @ts-check
// Reading and writing an Edit by path (docs/design/EDITOR-ARCHITECTURE.md §2.4: a `set` op's `p`). A path is dotted:
// 'light.exposure', 'color.mixer.red.h', 'optics.defringe.purpleHue.0'. Inside an array whose elements carry an `id`
// (layers, mask items, colour ranges, snapshots) a segment is that id: 'layers.L3.adjust.temp',
// 'layers.L3.mask.items.I1.feather'; elsewhere it is the index ('retouch.2.sx'). Writing never changes the object it
// is given: each object on the path is copied once and the rest is shared, so an old Edit stays what it was (history
// and the frozen snapshot handed to the graph rely on that).

/** The path's segments. @param {string} path */
export const split = (path) => (path ? path.split('.') : []);
/** An element of `a` by segment: the one whose id it is, else the index it spells. @param {any[]} a @param {string} seg */
export function indexIn(a, seg) {
  const byId = a.findIndex((x) => x && typeof x === 'object' && x.id === seg);
  if (byId >= 0) return byId;
  return /^\d+$/.test(seg) && Number(seg) < a.length ? Number(seg) : -1;
}
/** The value at `path`, or undefined where the path leads nowhere. @param {any} obj @param {string} path */
export function getAt(obj, path) {
  let o = obj;
  for (const s of split(path)) {
    if (o === null || typeof o !== 'object') return undefined;
    if (Array.isArray(o)) { const i = indexIn(o, s); if (i < 0) return undefined; o = o[i]; } else o = o[s];
  }
  return o;
}
/** `obj` with `value` at `path` (`undefined`: the key taken out). An object missing on the way (a null `levels`, a `skin` not picked yet) is made from
 * `shell(prefix)` when given, else `{}`; a missing array element is an error (an op names an element that exists).
 * @template T @param {T} obj @param {string} path @param {any} value @param {(prefix: string) => any} [shell] @returns {T} */
export function setAt(obj, path, value, shell) {
  const segs = split(path);
  if (!segs.length) return value;
  /** @param {any} o @param {number} k @returns {any} */
  const put = (o, k) => {
    const s = segs[k], last = k === segs.length - 1;
    if (o === null || o === undefined) o = shell?.(segs.slice(0, k).join('.')) ?? {};
    if (Array.isArray(o)) {
      const i = indexIn(o, s);
      if (i < 0) throw new RangeError(`no ${s} in ${segs.slice(0, k).join('.') || 'the edit'}`);
      const copy = o.slice(); copy[i] = last ? value : put(o[i], k + 1); return copy;
    }
    if (typeof o !== 'object') throw new TypeError(`${segs.slice(0, k).join('.')} is not an object`);
    if (last && value === undefined) { const { [s]: _gone, ...rest } = o; return rest; }   // (an op taken back that had added the key: gone again, not undefined)
    return { ...o, [s]: last ? value : put(o[s], k + 1) };
  };
  return put(obj, 0);
}
/** Whether two JSON-like values are the same (key order ignored; -0 and 0 alike, as JSON writes them). @param {any} a @param {any} b @returns {boolean} */
export function same(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}
/** The paths whose values differ between two Edits, down to `depth` segments (a whole layer counts as one at 2). @param {any} a @param {any} b */
export function changed(a, b, depth = 3, prefix = '') {
  /** @type {string[]} */
  const out = [];
  if (same(a, b)) return out;
  if (!depth || a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return [prefix];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[k], b[k])) out.push(...changed(a[k], b[k], depth - 1, prefix ? `${prefix}.${k}` : k));
  return out;
}
/** A deep copy of JSON-like data (typed arrays kept as they are: nothing in an Edit holds one). @template T @param {T} v @returns {T} */
export const clone = (v) => (v === undefined ? v : structuredClone(v));
/** An edit's mark: what its kept view, its tile and its kept export are known by. A control added since (Enhance) is left out
 * while it is at its start, so the marks made before there was one still hold. @param {any} edit */
export function markOfEdit(edit) {
  const noise = edit?.detail?.noise;
  if (!noise || noise.enhance !== 0) return hashOf(edit);
  const { enhance: _none, ...rest } = noise;
  return hashOf({ ...edit, detail: { ...edit.detail, noise: rest } });
}
/** A short, stable mark of JSON-like data: canonical JSON (keys sorted, `undefined` dropped) through two FNV-1a 32
 * passes with different starts, as 16 hex characters (fast on a phone: no BigInt; it marks, it does not secure). @param {unknown} value */
export function hashOf(value) {
  /** @type {(v: any) => any} */
  const canon = (v) => (v === null || typeof v !== 'object' ? v : Array.isArray(v) ? v.map(canon) : Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canon(v[k])])));
  const s = JSON.stringify(canon(value)) ?? 'undefined';
  let a = 0x811c9dc5, b = 0x050c5d1f;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
