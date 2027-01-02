// @ts-check
// A variant's history as an operation log (docs/design/EDITOR-ARCHITECTURE.md §2.4). Each op says what changed and
// enough to take it back; the Edit at any point is the base with the ops up to that point applied. A slider drag is
// one op (same path, same gesture or within PAUSE of the last); an op after Undo drops the redo tail; past MAX_OPS the
// oldest fold into the base; a whole Edit is kept every EVERY ops (a checkpoint) so going anywhere replays at most
// EVERY − 1 ops. Pure functions over plain data: open.js holds the live one, store.js writes it, tests drive it here.
import { getAt, setAt } from './paths.js';
import { shell } from './schema.js';
import { historyToLatest } from './process.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').Op} Op @typedef {import('./types.js').OpBody} OpBody
 * @typedef {import('./types.js').History} History @typedef {import('./types.js').Layer} Layer */

/** A control still for this long starts a new op when it moves again (past.js PAUSE); ops kept; checkpoint spacing. */
export const PAUSE = 1500, MAX_OPS = 1000, EVERY = 100;

/** A new history whose base is `edit`. @param {Edit} edit @returns {History} */
export const newHistory = (edit) => ({ ops: [], at: 0, base: edit, checkpoints: {} });

const where = (/** @type {Edit} */ e, /** @type {string} */ id) => e.layers.findIndex((l) => l.id === id);
/** @param {Edit} e @param {string} id @param {(l: Layer) => Layer} fn */
const onLayer = (e, id, fn) => { const i = where(e, id); if (i < 0) throw new RangeError(`no layer ${id}`); const layers = e.layers.slice(); layers[i] = fn(layers[i]); return { ...e, layers }; };
/** @param {Layer} l @param {(items: import('./types.js').MaskItem[]) => import('./types.js').MaskItem[]} fn */
const onItems = (l, fn) => ({ ...l, mask: { ...l.mask, items: fn(l.mask.items) } });
/** @template T @param {T[]} a @param {number} at @param {T} x */
const insert = (a, at, x) => { const out = a.slice(); out.splice(Math.max(0, Math.min(a.length, at)), 0, x); return out; };

/** The Edit with an op applied. @param {Edit} e @param {OpBody} op @returns {Edit} */
export function forward(e, op) {
  switch (op.k) {
    case 'set': return setAt(e, op.p, op.v, shell);
    case 'replace': return op.edit;
    case 'layer.add': return { ...e, layers: insert(e.layers, op.at, op.layer) };
    case 'layer.remove': return { ...e, layers: e.layers.filter((l) => l.id !== op.id) };
    case 'layer.move': { const i = where(e, op.id); if (i < 0) return e; const l = e.layers[i], rest = e.layers.filter((_, k) => k !== i); return { ...e, layers: insert(rest, op.to, l) }; }
    case 'item.add': return onLayer(e, op.layer, (l) => onItems(l, (items) => insert(items, op.at ?? items.length, op.item)));
    case 'item.remove': return onLayer(e, op.layer, (l) => onItems(l, (items) => items.filter((m) => m.id !== op.id)));
    case 'stroke': return onLayer(e, op.layer, (l) => onItems(l, (items) => items.map((m) => (m.id === op.item ? { ...m, strokes: [...(m.strokes || []), op.stroke] } : m))));
    case 'spot.add': return { ...e, retouch: [...e.retouch, op.spot] };
    case 'spot.remove': return { ...e, retouch: e.retouch.filter((_, i) => i !== op.i) };
    default: throw new TypeError(`unknown op ${/** @type {any} */ (op).k}`);
  }
}
/** The Edit with an op taken back (`e` is the Edit just after it). @param {Edit} e @param {OpBody} op @returns {Edit} */
export function backward(e, op) {
  switch (op.k) {
    case 'set': return setAt(e, op.p, op.was, shell);
    case 'replace': return op.was;
    case 'layer.add': return { ...e, layers: e.layers.filter((l) => l.id !== op.layer.id) };
    case 'layer.remove': return { ...e, layers: insert(e.layers, op.at, op.was) };
    case 'layer.move': return forward(e, { k: 'layer.move', id: op.id, from: op.to, to: op.from });
    case 'item.add': return onLayer(e, op.layer, (l) => onItems(l, (items) => items.filter((m) => m.id !== op.item.id)));
    case 'item.remove': return onLayer(e, op.layer, (l) => onItems(l, (items) => insert(items, op.at ?? items.length, op.was)));
    case 'stroke': return onLayer(e, op.layer, (l) => onItems(l, (items) => items.map((m) => (m.id === op.item ? { ...m, strokes: (m.strokes || []).filter((s) => s.id !== op.stroke.id) } : m))));
    case 'spot.add': return { ...e, retouch: e.retouch.slice(0, -1) };
    case 'spot.remove': return { ...e, retouch: insert(e.retouch, op.i, op.was) };
    default: throw new TypeError(`unknown op ${/** @type {any} */ (op).k}`);
  }
}

/** A `set` op for `path`: when the path runs through a subtree that is null now (`levels`, `color.skin`, `look.lut`,
 * `curves`), the op sets that whole subtree instead, so Undo gives the null back rather than an object of undefineds.
 * @param {Edit} e @param {string} path @param {any} v @returns {OpBody} */
export function setOp(e, path, v) {
  const segs = path.split('.');
  for (let k = 1; k < segs.length; k++) {
    const p = segs.slice(0, k).join('.'), at = getAt(e, p);
    if (at === null || at === undefined) { const now = getAt(setAt(e, path, v, shell), p); return { k: 'set', p, v: now, was: at ?? null }; }
  }
  return { k: 'set', p: path, v, was: getAt(e, path) };
}

/** The Edit after the first `i` ops: from the nearest checkpoint at or before `i`, replaying the rest. @param {History} h @param {number} i */
export function editAt(h, i) {
  const n = Math.max(0, Math.min(h.ops.length, i));
  let from = 0, e = h.base;
  for (const k of Object.keys(h.checkpoints).map(Number)) if (k <= n && k > from && h.checkpoints[k]) { from = k; e = h.checkpoints[k]; }
  for (let k = from; k < n; k++) e = forward(e, h.ops[k]);
  return e;
}

/** Notes an op made on the Edit (`after` is the Edit with it applied; the caller made it, so it was checked there).
 * Coalesces a `set` into the op before it when that is a `set` of the same path at the tip of the log, and it has the
 * same gesture id or comes within PAUSE of it: the first `was` stays, so Undo goes back to before the drag. An op after
 * Undo drops the ops that were ahead. @param {History} h @param {Op} op @param {Edit} after
 * @returns {{ history: History, merged: boolean }} */
export function record(h, op, after) {
  const last = h.at > 0 && h.at === h.ops.length ? h.ops[h.at - 1] : null;
  // (switch-over, 2026-12-02) only a gesture named joins ops: two one-off changes of a path are two ops, however close;
  // a drag's `replace`s (a grading wheel's two values, a mask moved) join by their gesture too
  const together = (/** @type {Op} */ a) => !!op.g && op.g === a.g;
  if (((op.k === 'set' && last?.k === 'set' && last.p === op.p) || (op.k === 'replace' && last?.k === 'replace')) && last && together(last)) {
    const ops = h.ops.slice(); ops[h.at - 1] = { ...op, was: last.was, t: op.t };
    const checkpoints = h.checkpoints[h.at] ? { ...h.checkpoints, [h.at]: after } : h.checkpoints;
    return { history: { ...h, ops, checkpoints }, merged: true };
  }
  // (a drag's first move made a subtree that was null (`setOp`: curves, levels): the moves after it are inside that one op)
  if (op.k === 'set' && last?.k === 'set' && together(last) && last.was === null && op.p.startsWith(`${last.p}.`)) {
    const ops = h.ops.slice(); ops[h.at - 1] = { ...last, label: op.label, v: getAt(after, last.p), t: op.t };
    const checkpoints = h.checkpoints[h.at] ? { ...h.checkpoints, [h.at]: after } : h.checkpoints;
    return { history: { ...h, ops, checkpoints }, merged: true };
  }
  const ops = [...h.ops.slice(0, h.at), op], at = ops.length;
  /** @type {Record<number, Edit>} */
  const checkpoints = {};
  for (const [k, e] of Object.entries(h.checkpoints)) if (Number(k) < at) checkpoints[Number(k)] = e;
  if (at % EVERY === 0) checkpoints[at] = after;
  return { history: fold({ ...h, ops, at, checkpoints }), merged: false };
}
/** Past MAX_OPS, the oldest EVERY ops become part of the base (a checkpoint stands exactly there, so nothing replays). @param {History} h @returns {History} */
export function fold(h) {
  let out = h;
  while (out.ops.length > MAX_OPS && out.at >= EVERY) {
    const base = out.checkpoints[EVERY] || editAt(out, EVERY);
    /** @type {Record<number, Edit>} */
    const checkpoints = {};
    for (const [k, e] of Object.entries(out.checkpoints)) if (Number(k) > EVERY) checkpoints[Number(k) - EVERY] = e;
    out = { ops: out.ops.slice(EVERY), at: out.at - EVERY, base, checkpoints };   // (a migrated first step's name no longer names the base)
  }
  return out;
}
/** One op back: the history moved and the Edit as it was; null at the start. @param {History} h @param {Edit} now the Edit at `h.at` */
export function undo(h, now) {
  if (h.at <= 0) return null;
  const op = h.ops[h.at - 1];
  return { history: { ...h, at: h.at - 1 }, edit: backward(now, op), op };
}
/** One op forward again; null at the tip. @param {History} h @param {Edit} now */
export function redo(h, now) {
  if (h.at >= h.ops.length) return null;
  const op = h.ops[h.at];
  return { history: { ...h, at: h.at + 1 }, edit: forward(now, op), op };
}
/** To the point after the first `i` ops (0: the base). @param {History} h @param {number} i */
export function goto(h, i) {
  const at = Math.max(0, Math.min(h.ops.length, Math.round(i)));
  return { history: { ...h, at }, edit: editAt(h, at) };
}
/** The History list's rows: each op's label and time, oldest first, and how many are applied. The base is row 0 when
 * the UI shows it ("Opened"). @param {History} h */
export const items = (h) => ({ items: h.ops.map((o) => ({ label: o.label, t: o.t })), at: h.at });
/** A history whose ops all hold, read back from storage: ops of unknown kind or shape end the log there (what came
 * before them stays), `at` held inside it, checkpoints only where they are whole Edits; an older process's edits and
 * values moved to the latest (process.js `historyToLatest`). @param {any} h @param {Edit} fallback @returns {History} */
export function sound(h, fallback) {
  if (!h || typeof h !== 'object' || !h.base || typeof h.base !== 'object') return newHistory(fallback);
  return historyToLatest(whole(h));
}
/** @param {any} h @returns {History} */
function whole(h) {
  const KINDS = ['set', 'replace', 'layer.add', 'layer.remove', 'layer.move', 'item.add', 'item.remove', 'stroke', 'spot.add', 'spot.remove'];
  const ops = /** @type {Op[]} */ ([]);
  for (const o of Array.isArray(h.ops) ? h.ops : []) { if (!o || !KINDS.includes(o.k) || typeof o.label !== 'string' || (o.k === 'set' && typeof o.p !== 'string') || (o.k === 'replace' && (!o.edit || !o.was))) break; ops.push(o); }
  /** @type {Record<number, Edit>} */
  const checkpoints = {};
  for (const [k, e] of Object.entries(h.checkpoints || {})) if (Number(k) > 0 && Number(k) <= ops.length && e && typeof e === 'object') checkpoints[Number(k)] = /** @type {Edit} */ (e);
  return { ops, at: Number.isInteger(h.at) ? Math.max(0, Math.min(ops.length, h.at)) : ops.length, base: h.base, checkpoints,
    ...(h.legacy && typeof h.legacy.name === 'string' ? { legacy: { name: h.legacy.name, val: String(h.legacy.val ?? '') } } : {}) };
}
