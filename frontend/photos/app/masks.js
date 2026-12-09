// @ts-check
// The open photo's masks (engine/local.js): adding one, laying it on the picture, its own adjustments, and what
// a range mask picks up under a tap. They are the edit document's layers seen as today's masks (session/edit.js:
// layers the old masks cannot hold are kept as they are), so every change here is one op of the document.
import { LAYERS } from '/lab/engine/brush.js';
import { cur, draw, eng, view } from './session.js';
import { putMasks, preview as previewEdit } from './session/edit.js';
import { fromState } from './doc/legacy.js';

/** @typedef {import('/lab/engine/local.js').Mask} Mask */
export const DRAW = ['Brush', 'Linear', 'Radial'], RANGE = ['Color', 'Luminance'];
/** The settings that run 0..100, and where each starts. */
export const UNI = /** @type {Record<string, number>} */ ({ Feather: 50, Range: 30, Amount: 100 });
export const list = () => /** @type {Mask[]} */ (cur?.masks || []);
/** A mask's name as the board lists it. @param {Mask} m */
export const label = (m) => (m.kind === 'Linear' || m.kind === 'Radial' ? `${m.kind} gradient` : m.kind) + (m.n > 1 ? ` ${m.n}` : '');
const named = (/** @type {number} */ i) => `Mask · ${label(list()[i])}`;
/** The masks as they now stand in `next`, one op of the document. */
let next = /** @type {Mask[] | null} */ (null);
const done = (/** @type {string} */ key, /** @type {string} */ name, val = '') => { const m = next; next = null; if (m) putMasks(m, key, `${name}${val ? ` ${val}` : ''}`); };

/** Adds a mask and returns its place in the list (−1 when there is no room: eight masks, of which four painted). A
 * gradient starts laid over the picture as it is shown: a linear one down from the top, a radial one in the middle.
 * @param {Mask['kind']} kind */
export function add(kind) {
  if (!cur || !eng || list().length >= 8 || (kind === 'Brush' && list().filter((m) => m.kind === 'Brush').length >= LAYERS)) return -1;
  const P = eng.maskPoint, c = P(0.5, 0.5), r = Math.hypot(P(0.75, 0.5)[0] - c[0], P(0.75, 0.5)[1] - c[1]);
  const a = kind === 'Linear' ? [...P(0.5, 0.15), ...P(0.5, 0.55)] : kind === 'Radial' ? [...c, r, r * 0.8] : null;
  next = [...list(), { kind, n: list().filter((m) => m.kind === kind).length + 1, vals: {}, invert: false, a, pick: null, ...(kind === 'Brush' ? { strokes: [] } : {}) }];
  const at = /** @type {Mask[]} */ (next).length - 1;
  done('', `Mask · ${label(/** @type {Mask[]} */ (next)[at])} added`);
  return at;
}
/** @param {number} i @param {Partial<Mask>} patch */
const set = (i, patch) => { if (cur) next = list().map((m, k) => (k === i ? { ...m, ...patch } : m)); };
/** One of a mask's own adjustments or settings. @param {number} i @param {string} name @param {number} v @param {string} text as the plate shows it */
export function setVal(i, name, v, text) { const m = list()[i]; if (!m || m.vals[name] === v) return; set(i, { vals: { ...m.vals, [name]: v } }); done(`mask${i}:${name}`, `${named(i)} · ${name}`, text); }
/** Where a gradient lies, in mask units (it follows a finger: one step of the history a drag). @param {number} i @param {number[]} a */
export function lay(i, a) { if (!list()[i]) return; set(i, { a }); done(`mask${i}:lay`, `${named(i)} moved`); }
/** A range mask takes the colour or the brightness under a tap. @param {number} i @param {number} u @param {number} v 0..1 across and down the picture */
export function pick(i, u, v) {
  const m = list()[i], t = m && eng && cur ? eng.toneAt(u, v, cur.shotEv) : null;
  if (!m || !t) return;
  set(i, { pick: m.kind === 'Color' ? [t[1], t[2]] : [t[0]] }); done('', `${named(i)} picked`);
}
/** @param {number} i */
export function invert(i) { const m = list()[i]; if (!m) return; set(i, { invert: !m.invert }); done('', `${named(i)} inverted`); }
/** Its adjustments back to none (where a gradient lies stays; what was painted goes). @param {number} i */
export function reset(i) { const m = list()[i]; if (!m) return; const name = `${named(i)} reset`; set(i, { vals: {}, invert: false, ...(m.strokes ? { strokes: [] } : {}) }); done('', name); }
let dabs = 0;
/** The brush touches the picture at `q` (mask units): the start of a stroke, or its next point. A stroke is one
 * step of the history however long the finger stays down.
 * @param {number} i @param {number[]} q @param {{ r: number, feather: number, flow: number, erase: boolean }} brush @param {boolean} start */
export function dab(i, q, brush, start) {
  const m = list()[i], strokes = m?.strokes || [], last = strokes[strokes.length - 1], at = q.map((v) => Math.round(v * 1e5) / 1e5);
  if (!m || m.kind !== 'Brush') return;
  if (start || !last) set(i, { strokes: [...strokes, { id: Date.now() * 100 + (dabs++ % 100), ...brush, pts: at }] });
  else { const n = last.pts.length; if (Math.hypot(at[0] - last.pts[n - 2], at[1] - last.pts[n - 1]) < last.r / 6) return; set(i, { strokes: [...strokes.slice(0, -1), { ...last, pts: [...last.pts, ...at] }] }); }
  done(`mask${i}:paint`, `${named(i)} ${brush.erase ? 'rubbed out' : 'painted'}`);
}
/** @param {number} i */
export function remove(i) { if (!cur || !list()[i]) return; const name = `${named(i)} deleted`; next = list().filter((_, k) => k !== i); done('', name); }
/** Which mask is laid over the picture on the GPU (−1: none) and in which display mode. @param {number} i @param {'red' | 'grey' | 'edges'} [mode] */
export function show(i, mode = 'red') {
  const m = mode === 'grey' || mode === 'edges' ? mode : 'red';
  if (view.mask === i && view.mode === m) return;
  view.mask = i; view.mode = m; draw();
}
/** The whole list at once (the Layers tab, ui/layers/store.js: a layer added, moved, its opacity…), one step of the
 * history; `key` keeps a gesture that goes on moving one step. @param {Mask[]} masks @param {string} key @param {string} name @param {string} [val] */
export function put(masks, key, name, val = '') { if (!cur) return; next = masks; done(key, name, val); }
/** The photo drawn with these masks for a moment, nothing saved (a layer's before/after while a finger holds it); null
 * puts the photo's own back. @param {Mask[] | null} masks */
export function preview(masks) {
  if (!cur) return;
  previewEdit(masks ? (e) => ({ ...e, layers: fromState({ values: {}, wb: 'Custom', profile: '', masks }, e).layers }) : null);
  draw();
}
