// @ts-check
// How the Library's photos lie (ui/library/grid.js): each whole, in its own proportion, in rows that fill the width.
// A row takes photos until they would stand about as tall as the tile size asks, then is stretched or shrunk to end at
// the edge; the last row of a day fills it too where its photos would not stand much taller for it, and is else left as
// long as they are. Tall photos ask for a taller row than wide ones, so
// a portrait is not a sliver beside them. Pure arithmetic over the proportions, once for a view: no page, no reading
// (tests/photos-rows.test.mjs runs it in node).

/** A section's header (a day's, with its number large, is taller), and the gap between photos, in px. */
export const HEAD = 44,
  DAY = 62,
  GAP = 2;
export const headOf = (/** @type {{ day?: unknown } | undefined} */ s) => (s?.day ? DAY : HEAD);
/** The proportions a tile is drawn in (a panorama or a sliver beyond them is cropped to them). */
const WIDE = 2.6,
  TALL = 0.56;
/** @typedef {{ y: number, h: number, start: number, count: number }} Line */
/** @typedef {{ x: Float32Array, y: Float32Array, w: Float32Array, h: Float32Array, lines: Line[], heads: number[], total: number, height: number, lineAt: (y: number) => number }} Lay
 *   `heads` each section's top; `height` the row height a 3:2 photo gets; `lineAt(y)` the first line ending below `y` */

/** Lays a view out. @param {{ ar: number }[]} rows @param {{ start: number, count: number, day?: unknown }[]} sections @param {number} width
 * @param {number} cols how many 3:2 photos go across @returns {Lay} */
export function lay(rows, sections, width, cols) {
  const n = rows.length,
    x = new Float32Array(n),
    y = new Float32Array(n),
    w = new Float32Array(n),
    h = new Float32Array(n),
    lines = /** @type {Line[]} */ ([]),
    heads = [];
  const H = (width - GAP * (cols - 1)) / cols / 1.5,
    shape = (/** @type {number} */ i) => Math.min(WIDE, Math.max(TALL, rows[i].ar || 1.5));
  let top = 0;
  for (const s of sections) {
    heads.push(top);
    top += headOf(s);
    for (let i = s.start, end = s.start + s.count; i < end; ) {
      // photos are taken until the row is no taller than it should be; the one before is kept where it was nearer
      let k = 0,
        sum = 0,
        tall = Infinity,
        off = Infinity;
      while (i + k < end) {
        const a = shape(i + k),
          t = (width - GAP * k) / (sum + a),
          o = Math.log(t / (H * Math.sqrt((1.5 * (k + 1)) / (sum + a))));
        if (o < 0 && k && -o > off) break;
        k++;
        sum += a;
        tall = t;
        off = o;
        if (o <= 0) break;
      }
      const full = i + k < end || (off < 0.5 && tall < H * 2); // (the last row of a day: full unless its photos would stand 1.65 times as tall as they should)
      const hh = Math.round(full ? tall : H * Math.sqrt((1.5 * k) / sum)),
        per = full ? tall : hh;
      let left = 0,
        at = 0;
      for (let j = i; j < i + k; j++) {
        at += shape(j) * per; // (kept whole: what rounding takes from one photo is not put on the last)
        const end1 = full && j === i + k - 1 ? width : Math.round(at);
        x[j] = left;
        y[j] = top;
        w[j] = Math.max(1, end1 - left);
        h[j] = hh;
        left = end1 + GAP;
        at += GAP;
      }
      lines.push({ y: top, h: hh, start: i, count: k });
      i += k;
      top += hh + GAP;
    }
  }
  const lineAt = (/** @type {number} */ at) => {
    let lo = 0,
      hi = lines.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (lines[m].y + lines[m].h <= at) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  return { x, y, w, h, lines, heads, total: top, height: H, lineAt };
}
/** The item under a point, or -1 (a header, or past a row's end). @param {Lay} l @param {number} px @param {number} py */
export function under(l, px, py) {
  const L = l.lines[l.lineAt(py - GAP)];
  if (!L || py < L.y) return -1;
  let i = L.start;
  const last = L.start + L.count - 1;
  while (i < last && px >= l.x[i + 1]) i++;
  return px > l.x[i] + l.w[i] + GAP ? -1 : i;
}
