// @ts-check
// Cache keys (docs/design/EDITOR-ARCHITECTURE.md §1.6): a canonical JSON of exactly what a node declares it depends on,
// hashed with FNV-1a 64 to 16 hex characters. Canonical means the same value always gives the same text, on every
// build and every phone: object keys sorted, numbers as their shortest round-trip text with −0 as 0 (so 0.1 + 0.2 and
// 0.30000000000000004 agree, and 0.3 does not), `undefined` dropped from objects (as JSON does) and written as null in
// arrays, typed arrays as plain arrays, non-finite numbers as tagged strings rather than JSON's silent null (a NaN
// slider must not share a key with a null one). Functions and symbols are refused: a key holds data only.

const enc = new TextEncoder();
const PRIME = 0x100000001b3n, BASIS = 0xcbf29ce484222325n, MASK = 0xffffffffffffffffn;

/** The canonical text of a value. @param {unknown} v @returns {string} */
export function canonical(v) {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'number': return Number.isFinite(v) ? (Object.is(v, -0) ? '0' : String(v)) : JSON.stringify(`#${v}`);
    case 'string': return JSON.stringify(v);
    case 'boolean': return v ? 'true' : 'false';
    case 'bigint': return JSON.stringify(`#${v}n`);
    case 'undefined': return 'null';
    case 'object': {
      if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return canonical(Array.from(/** @type {ArrayLike<number>} */ (/** @type {unknown} */ (v))));
      if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
      if (v instanceof Date) return JSON.stringify(v.toISOString());
      if (v instanceof Map || v instanceof Set) throw new TypeError('keys: a Map or Set has no canonical order; pass an object or array');
      const o = /** @type {Record<string, unknown>} */ (v), ks = Object.keys(o).filter((k) => o[k] !== undefined).sort();
      return `{${ks.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
    }
    default: throw new TypeError(`keys: a ${typeof v} cannot be part of a key`);
  }
}

/** FNV-1a 64 of a string's UTF-8 bytes, 16 hex characters. @param {string} s */
export function fnv64(s) {
  let h = BASIS;
  for (const b of enc.encode(s)) h = ((h ^ BigInt(b)) * PRIME) & MASK;
  return h.toString(16).padStart(16, '0');
}

/** The hash of a value's canonical text: stable across sessions, builds and phones. @param {unknown} value */
export const hashOf = (value) => fnv64(canonical(value));

/** A node's key: its id, the variant its process names, its declared fields and its inputs' keys in order (§1.6).
 * The level and producer a node runs at are among `fields` (node.js puts them there), so every way of making a
 * picture that differs has a different key. `process` is the variant's process; see process.js for why tiles of two
 * processes that name the same variant may share a key.
 * @param {string} node @param {string} variant @param {number | null} process @param {unknown} fields @param {string[]} parents */
export const nodeKey = (node, variant, process, fields, parents) => hashOf({ node, variant, process, fields, parents });

/** A tile's key within a node's: the node's key and the tile's place on its grid. @param {string} key @param {number} i @param {number} j */
export const tileKey = (key, i, j) => `${key}:${i},${j}`;
