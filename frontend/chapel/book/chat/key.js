// @ts-check
// Content keys for the conversation's items: a short string that changes whenever what an item draws would, so a
// raster of the item can be kept until its key changes. Images (and other objects that are not plain data) count by
// identity: a new image object, or one that has loaded in place of none, changes the key.

/** @type {WeakMap<object, number>} */
const ids = new WeakMap();
let next = 1;

/** A number for an object (an image) that stays the same for as long as the object lives. @param {object} o */
export function objectId(o) {
  let id = ids.get(o);
  if (id === undefined) {
    id = next++;
    ids.set(o, id);
  }
  return id;
}

/** A 53-bit hash of a string (cyrb53), in base 36. @param {string} s */
export function hash(s) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** JSON of a value, with typed arrays as plain arrays and other non-plain objects (images) by identity.
 * @param {unknown} v */
export function serial(v) {
  return JSON.stringify(v, (_k, x) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return x;
    if (ArrayBuffer.isView(x)) return Array.from(/** @type {any} */ (x));
    const proto = Object.getPrototypeOf(x);
    return proto === Object.prototype || proto === null ? x : `#${objectId(x)}`;
  });
}

/** An item's key: its kind and a hash of everything given (the item, and whatever else changes its pixels).
 * @param {string} kind @param {...unknown} inputs */
export const keyOf = (kind, ...inputs) => `${kind}:${hash(serial(inputs))}`;
