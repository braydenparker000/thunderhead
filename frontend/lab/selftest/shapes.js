// @ts-check
// The speed run's shapes and choices (speed.js), with no graphics chip in them: which untrained networks are timed, how a
// layer is dressed in the ways found quickest, and what a shape's time is beside the shipped one's. Sums only, so a test
// can feed them known times.
import { lanes } from './ways.js';
import { round, sum } from './clock.js';

/** @typedef {import('./ways.js').Layer} Layer
 * @typedef {[number, number, number]} Asked a timed layer's side and channels, and the rows of tiles at a time that were quickest on it (about: fitRows)
 * @typedef {{ way: 'f23' | 'f43', N: 1 | 2 | 4, tex: boolean, rows: { f23: Asked[], f43: Asked[] }, bake: boolean, flatN: 1 | 2, per?: [number, number, 'f23' | 'f43' | 'flat'][] }} Best
 *   how a layer is best made here: the quicker Winograd; the multiply's cut (outputs at once, weights in a texture, counts
 *   written in); each Winograd's own rows; no Winograd's own outputs at once; `per`: the quickest way of each timed layer, where they differ
 * @typedef {{ name: string, way: string, at: number, ms?: number, head?: string, share?: number, full?: number } & Record<string, any>} Row a shape made one way: its layers' ms, `at` seconds into the stage */

/** Shapes to time. `first`: how many times smaller than the picture the finest scale is; `c`: the channels at it and at each
 * half of it; `down`, `mid`, `up`: the layers on the way down, at the bottom, on the way up; `end`: the numbers the last layer
 * makes for a place; `head`: what makes colours of them, the shipped `bank` (a small network for each of the pattern's 36
 * places) or `direct` (the last layer's numbers are the colours, so nothing more is paid). `anvil` is the shipped one, the
 * yardstick. The rest move work off the finest scale, where a channel costs four times what it does one step down and where
 * the fewest weights are; `six` begins at the sensor's own 6 × 6 repeat, `slimd` is `slim` with no bank.
 * @type {Record<string, { first: number, c: number[], down: number[], mid: number, up: number[], start: number, end: number, head: 'bank' | 'direct' }>} */
export const DESIGNS = {
  anvil: { first: 3, c: [64, 96, 160], down: [3, 2], mid: 4, up: [3, 2], start: 32, end: 56, head: 'bank' },
  slim: { first: 3, c: [48, 96, 192], down: [1, 2], mid: 5, up: [1, 2], start: 32, end: 56, head: 'bank' },
  slimd: { first: 3, c: [48, 96, 192], down: [1, 2], mid: 5, up: [1, 2], start: 32, end: 28, head: 'direct' },
  half: { first: 3, c: [32, 96, 192], down: [1, 2], mid: 5, up: [1, 2], start: 32, end: 28, head: 'direct' },
  six: { first: 6, c: [96, 192, 256], down: [2, 2], mid: 4, up: [2, 2], start: 128, end: 108, head: 'direct' },
  full: { first: 3, c: [64, 128, 224], down: [1, 3], mid: 6, up: [2, 3], start: 32, end: 56, head: 'bank' },
};

/** A shape's layers, in order, on a window `win` pixels wide (left out: the head, and the small passes that fold the
 * sensor's pattern in, weigh the bottom's channels and lay the picture out). @param {string} name @param {number} [win] @returns {(Layer & { name: string })[]} */
export function layersOf(name, win = 1056) {
  const d = DESIGNS[name], last = d.c.length - 1, out = /** @type {(Layer & { name: string })[]} */ ([]);
  /** @param {string} called @param {number} i the scale @param {number} ci @param {number} co @param {number} [times] @param {Layer['way']} [way] */
  const add = (called, i, ci, co, times = 1, way = 'f23') => {
    const side = win / d.first / 2 ** i;
    for (let k = 0; k < times; k++) out.push({ name: called, way, w: side, h: side, ci, co, skip: ci === co });
  };
  add('start', 0, d.start, d.c[0]);
  for (let i = 0; i < last; i++) {
    add(`down${i + 1}`, i, d.c[i], d.c[i], d.down[i]);
    add('fold', i + 1, d.c[i] * 4, d.c[i + 1], 1, 'pw');
  }
  add('mid', last, d.c[last], d.c[last], d.mid);
  for (let i = last - 1; i >= 0; i--) {
    add('unfold', i + 1, d.c[i + 1], d.c[i] * 4);
    add(`up${i + 1}`, i, d.c[i], d.c[i], d.up[i]);
  }
  add('end', 0, d.c[0], d.end);
  return out;
}

/** The names of the shipped network's layers in the order net-wino-v4.js numbers them. @param {any} a inspectV4Arch's answer */
export const layerNames = (a) => ['prep', 'stem', ...Array(a.enc1N).fill('enc1'), 'down1', ...Array(a.enc2N).fill('enc2'), 'down2', ...Array(a.mid3N).fill('mid3'), 'sca', 'sca', 'up2', ...Array(a.dec2N).fill('dec2'), 'up1', ...Array(a.dec1N).fill('dec1'), 'to_up', 'prepSafe', 'head'];

/** What the shipped head costs beside the layers a shape is made of, from `speed-anvil`'s times: `prepSafe` and `head` (the
 * bank reads what prepSafe lays out; `to_up` is a layer of the shape, its `end`), ms, `of` those layers' ms.
 * @param {[string, number, number][] | undefined} layers @returns {{ ms: number, of: number } | null} */
export function headOf(layers) {
  const t = (/** @type {(name: string) => boolean} */ is) => round(sum((layers || []).filter(([name]) => is(name)).map((l) => l[1])), 2);
  const bank = ['prepSafe', 'head'], aside = ['prep', 'sca', ...bank], ms = t((n) => bank.includes(n)), of = t((n) => !aside.includes(n));
  return ms > 0 && of > 0 ? { ms, of } : null;
}

// ── how a layer is made ──────────────────────────────────────────────────────────────────────────────────────────────

/** Rows of tiles at a time that mean the whole picture. */
export const ALL = 999;
/** How a layer is made until something quicker is found. @type {Best} */
export const PLAIN = { way: 'f23', N: 2, tex: false, rows: { f23: [[352, 64, 4]], f43: [[352, 64, 4]] }, bake: false, flatN: 2 };

/** The timed layer most like this one. @template {[number, number, any]} T @param {T[]} list @param {Layer} l @returns {T} */
function near(list, l) {
  const far = (/** @type {T} */ [s, c]) => Math.abs(Math.log(l.w / s)) + Math.abs(Math.log(Math.sqrt(l.ci * l.co) / c));
  return list.reduce((a, b) => (far(b) < far(a) ? b : a));
}

/** The rows of tiles a layer is best cut in, asked for about `asked`: a narrow layer has few tiles in a row, and a strip
 * that does not fill the chip's groups of 16 leaves lanes with nothing to do. So: the count nearest the asked one, up to
 * three times it, whose lanes are nearly as busy as they can be. @param {Layer} l @param {number} asked */
export function fitRows(l, asked) {
  const tall = Math.ceil(l.h / (l.way === 'f43' ? 4 : 2));
  if (asked * 1.5 >= tall) return tall;
  const all = Array.from({ length: Math.min(tall, asked * 3) - Math.ceil(asked * 0.75) + 1 }, (_, i) => Math.ceil(asked * 0.75) + i);
  // (the multiply is most of the work: its lanes count for three, those of the ways to the tiles and back for one)
  const busy = all.map((r) => { const { mul, side } = lanes(l, r); return 4 / (3 / mul + 1 / side); }), most = Math.max(...busy);
  return all.filter((_, i) => busy[i] >= 0.93 * most).reduce((a, b) => (Math.abs(b - asked) < Math.abs(a - asked) ? b : a));
}

/** A layer made one way (`best`: a 3×3 one the way that was quickest on the timed layer most like it), as the multiply is
 * best cut here. @param {Layer} l @param {'now' | 'f23' | 'f43' | 'flat' | 'pw' | 'dw' | 'best'} way @param {Best} best @returns {Layer} */
export function dress(l, way, best) {
  if (way === 'best') way = best.per?.length ? near(best.per, l)[2] : best.way;
  if (way === 'now' || way === 'dw') return { ...l, way };
  if (way === 'flat') return { ...l, way, N: best.flatN };
  const cut = { ...l, way, N: best.N, tex: best.tex, bake: best.bake };
  return way === 'pw' ? cut : { ...cut, rows: fitRows(cut, near(best.rows[way], l)[2]) };
}

// ── a shape beside the shipped one ───────────────────────────────────────────────────────────────────────────────────

/** Whether a row is the yardstick: the shipped shape, made the shipped way. @param {Row} r */
export const isYard = (r) => r.name === 'anvil' && r.way === 'now';

/** What the yardstick took at a moment: the chip warms and slows, so a line is drawn between its readings before and after
 * (before the first or after the last, that one). Null: it was never read. @param {Row[]} rows @param {number} at */
export function yardAt(rows, at) {
  const read = rows.filter((r) => isYard(r) && Number(r.ms) > 0), before = read.filter((r) => r.at <= at).pop(), after = read.find((r) => r.at > at);
  if (!before || !after) return Number((before || after)?.ms) || null;
  return Number(before.ms) + ((Number(after.ms) - Number(before.ms)) * (at - before.at)) / (after.at - before.at);
}

/** Each shape's part of the shipped network's time (`share`), by what the yardstick took at the same moment, and with the
 * head when `speed-anvil` told its time (`full`: ms with it): the bank's is that part of the yardstick it was there, so it
 * slows as the rest does. Written on the rows; done again as readings come. @param {Row[]} rows @param {{ ms: number, of: number } | null} head */
export function shares(rows, head) {
  for (const r of rows) {
    const yard = yardAt(rows, r.at), ms = Number(r.ms);
    if (!yard || !(ms > 0)) continue;
    const bank = head ? (yard * head.ms) / head.of : 0, own = r.head === 'bank' ? bank : 0;
    if (head) r.full = round(ms + own, 1);
    if (!isYard(r)) r.share = round((ms + own) / (yard + bank), 3);
  }
}
