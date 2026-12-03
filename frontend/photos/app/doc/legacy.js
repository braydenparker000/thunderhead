// @ts-check
// The adapter between the edit document and today's legacy shapes (docs/design/EDITOR-ARCHITECTURE.md §2.6), both ways:
// an Edit as app/past.js's State (what app/session.js holds as `cur` and draws with), and a whole PhotoDoc with its
// histories as the record session.js `record()` writes to the `edits` store. Wave 1 runs the new UI (built on
// doc/open.js) over the old engine through `toState`; wave 2 switches session.js to documents in one step, and until
// then a document can always be given back to the old editor as its own record. The mapping is renaming only: every
// number crosses unchanged (tests/lab-doc-legacy.test.mjs proves record → document → record on every record shape).
// What today's shapes cannot hold (a layer with several items, levels, colour ranges, a layer's vibrance…) is left
// out of `toState` and listed by `unheld`, so the UI can say "shows after the update" instead of drawing it wrong.
import { COLOURS, LOCAL, WB_NAMES, ZONES, legacyControl } from './controls.js';
import { NONE, emptyEdit } from './schema.js';
import { clone, getAt, same, setAt } from './paths.js';
import { forward, newHistory } from './history.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').PhotoDoc} PhotoDoc @typedef {import('./types.js').History} History
 * @typedef {import('./types.js').Layer} Layer @typedef {import('./types.js').MaskItem} MaskItem */
/** app/past.js State, written out here so this module imports nothing of the running editor.
 * @typedef {{ values: Record<string, number>, wb: string, profile: string, geo?: any, curve?: Record<string, any> | null, cube?: string, masks?: any[], spots?: any[] }} State */

/** Today's values in the order app/values.js ZERO lists them (a record's own key order; tests check the two agree). */
export const ORDER = ['Amount', 'Cube', 'Exposure', 'Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks', 'Temp', 'Tint', 'Vibrance', 'Saturation', 'Texture',
  'Clarity', 'Dehaze', 'Vignette', 'Grain', 'Grain size', 'Sharpening', 'Radius', 'Detail', 'Noise', 'Color noise', 'Distortion', 'Vignetting', 'Defringe',
  'Blending', 'Balance', 'Chrome', 'Chrome Blue', ...COLOURS.flatMap((c) => ['Hue', 'Sat', 'Lum'].map((a) => `Mix ${c} ${a}`)), ...ZONES.flatMap((z) => ['Hue', 'Sat', 'Lum'].map((a) => `Grade ${z} ${a}`))];
/** The few values whose path is not their control's alone: Noise feeds both the classic and the Starfish strength (one
 * dial served both, STATUS "The network"); Defringe both colours (finish.js has one amount); Cube is the LUT's. */
const PATHS = /** @type {Record<string, string[]>} */ ({ Noise: ['detail.noise.luma', 'detail.noise.starfish'], Defringe: ['optics.defringe.amount', 'optics.defringe.greenAmount'], Temp: ['wb.temp'], Tint: ['wb.tint'] });
/** Each value's paths in an Edit. @param {string} name */
export const pathsOf = (name) => PATHS[name] || (legacyControl(name) ? [/** @type {any} */ (legacyControl(name)).path] : []);
/** The name a path has in a record, for `start` values ('optics.distortion' → 'Distortion'). @param {string} path */
const nameOf = (path) => ORDER.find((n) => pathsOf(n)[0] === path);

/** Mask kinds, today's ↔ the document's. */
const KIND = /** @type {Record<string, MaskItem['kind']>} */ ({ Brush: 'brush', Linear: 'linear', Radial: 'radial', Luminance: 'luma', Color: 'color' });
const KIND_BACK = Object.fromEntries(Object.entries(KIND).map(([a, b]) => [b, a]));
/** masks.js `label`: a mask's name as the board lists it. @param {string} kind @param {number} n */
const labelOf = (kind, n) => (kind === 'Linear' || kind === 'Radial' ? `${kind} gradient` : kind) + (n > 1 ? ` ${n}` : '');
/** A layer's adjustments by today's mask value names (engine/local.js reads them), and back. */
const LOCAL_NAMES = LOCAL.filter((d) => d.legacy).map((d) => [/** @type {string} */ (d.legacy), d.path.slice('adjust.'.length)]);
const SETTINGS = /** @type {[string, 'amount' | 'feather' | 'range', number][]} */ ([['Amount', 'amount', 100], ['Feather', 'feather', 50], ['Range', 'range', 30]]);
const CURVE = /** @type {Record<string, string>} */ ({ RGB: 'rgb', Luma: 'luma', R: 'r', G: 'g', B: 'b' });
const CURVE_BACK = Object.fromEntries(Object.entries(CURVE).map(([a, b]) => [b, a]));

/** Today's mask as a layer of one item (§2.6). @param {any} m @param {number} i @returns {Layer} */
export function layerOf(m, i) {
  const vals = m.vals && typeof m.vals === 'object' ? m.vals : {}, kind = KIND[m.kind] || 'linear', n = Number.isInteger(m.n) ? m.n : 1;
  /** @type {Record<string, number>} */
  const adjust = {};
  for (const [k, v] of Object.entries(vals)) { const to = LOCAL_NAMES.find(([name]) => name === k)?.[1]; if (to && typeof v === 'number') adjust[to] = v; }
  /** @type {MaskItem} */
  const item = { id: 'I1', kind, op: 'add', invert: !!m.invert, amount: vals.Amount ?? 100, ...(Array.isArray(m.a) ? { a: m.a.slice() } : {}), ...(Array.isArray(m.pick) ? { pick: m.pick.slice() } : {}),
    ...(Array.isArray(m.strokes) ? { strokes: clone(m.strokes) } : {}), feather: vals.Feather ?? 50, range: vals.Range ?? 30 };
  return { id: `L${i + 1}`, name: labelOf(m.kind, n), on: true, opacity: 100, mask: { items: [item], invert: false, feather: 0, density: 100 }, adjust };
}
/** Whether a layer is one today's masks can hold: on, opaque, one added item of a kind they have, nothing new set. @param {Layer} l */
export function holdable(l) {
  const m = l.mask.items[0];
  return l.mask.items.length === 1 && l.on && l.opacity === 100 && !l.mask.invert && l.mask.feather === 0 && l.mask.density === 100 && m.op === 'add' && !!KIND_BACK[m.kind]
    && Object.keys(l.adjust).every((k) => LOCAL_NAMES.some(([, to]) => to === k));
}
/** A layer as today's mask (the caller has checked `holdable`). The settings appear in `vals` only where they are not
 * where they start: engine/local.js reads a missing one as its start, so the picture is the same. @param {Layer} l @param {Layer[]} all */
export function maskOf(l, all) {
  const m = l.mask.items[0], kind = KIND_BACK[m.kind], sameKind = all.filter((x) => KIND_BACK[x.mask.items[0]?.kind] === kind);
  const named = l.name.match(/^(?:Linear gradient|Radial gradient|Brush|Color|Luminance)(?: (\d+))?$/), n = named ? Number(named[1] || 1) : sameKind.indexOf(l) + 1;
  /** @type {Record<string, number>} */
  const vals = {};
  for (const [k, v] of Object.entries(l.adjust)) { const name = LOCAL_NAMES.find(([, to]) => to === k)?.[0]; if (name && typeof v === 'number') vals[name] = v; }
  for (const [name, key, start] of SETTINGS) if (m[key] !== undefined && m[key] !== start) vals[name] = /** @type {number} */ (m[key]);
  return { kind, n, vals, invert: !!m.invert, a: m.a ? m.a.slice() : null, pick: m.pick ? m.pick.slice() : null, ...(kind === 'Brush' ? { strokes: clone(m.strokes || []) } : {}) };
}

/** An Edit as app/past.js's State: what session.js puts on (`lay`) and draws with. @param {Edit} e @returns {State} */
export function toState(e) {
  /** @type {Record<string, number>} */
  const values = {};
  for (const name of ORDER) values[name] = name === 'Cube' ? e.look.lut?.amount ?? 100 : getAt(e, pathsOf(name)[0]);
  const geometry = { .../** @type {any} */ (e.geometry) };   // (keystoneAspect kept: the engine draws it, switch-over 2026-12-02)
  if (!geometry.keystoneAspect) delete geometry.keystoneAspect;
  /** @type {Record<string, any> | null} */
  let curve = null;
  if (e.curves) { curve = {}; for (const [k, v] of Object.entries(e.curves)) if (CURVE_BACK[k]) curve[CURVE_BACK[k]] = clone(v); }
  const layers = e.layers.filter(holdable);
  return { values, wb: WB_NAMES[e.wb.mode] || 'Custom', profile: e.look.profile, geo: same(geometry, NONE) ? null : clone(geometry), curve, cube: e.look.lut?.id || '',
    masks: layers.map((l) => maskOf(l, layers)), spots: clone(e.retouch) };
}
/** What of an Edit the engine does not draw yet, in the owner's words (the session draws the document itself since the
 * switch-over, graph/params.js `frameArgs`: layers with opacity, on/off and combined items, levels, colour ranges, skin
 * tone, the vignette's and grain's shapes, the defringe hues and keystone aspect all draw). @param {Edit} e */
export function unheld(e) {
  const out = /** @type {string[]} */ ([]), base = emptyEdit();
  for (const l of e.layers) {
    if (/** @type {any} */ (l.adjust).noise) out.push(`Layer ${l.name}: noise`);
    if (l.mask.items.some((m) => (m.strokes || []).some((/** @type {any} */ st) => st && st.auto))) out.push(`Layer ${l.name}: auto brush`);
  }
  for (const p of ['detail.sharpen.masking', 'detail.noise.method']) if (getAt(e, p) !== getAt(base, p)) out.push(p);
  if (e.detail.noise.starfish !== e.detail.noise.luma) out.push('detail.noise.starfish');
  if (!e.optics.profile || !e.optics.ca) out.push('optics');
  return out;
}

/** A State as an Edit. `base` gives what a State does not hold (the process and its quirks, `start`, and the new
 * controls), so a State put back over an Edit changes only what the State holds. A wb name today's editor does not
 * know is drawn as Custom (session.js `white` sets its numbers): it becomes 'custom', said in `dropped`.
 * @param {State} st @param {Edit} base @param {string[]} [dropped] @returns {Edit} */
export function fromState(st, base, dropped = []) {
  /** @type {any} */
  let e = { ...base, wb: { ...base.wb } };
  for (const name of ORDER) {
    const v = st.values[name];
    if (typeof v !== 'number') continue;
    if (name === 'Cube') continue;   // the LUT's amount: with the LUT below
    for (const p of pathsOf(name)) e = setAt(e, p, v);
  }
  const mode = Object.keys(WB_NAMES).find((k) => WB_NAMES[k] === st.wb);
  if (!mode) dropped.push(`wb:${st.wb}`);
  e.wb = { ...e.wb, mode: mode || 'custom' };
  e.look = { ...e.look, profile: st.profile || '', lut: st.cube ? { id: st.cube, amount: typeof st.values.Cube === 'number' ? st.values.Cube : 100 } : null };
  e.geometry = st.geo && typeof st.geo === 'object' ? clone(st.geo) : { ...NONE };
  if (st.curve && typeof st.curve === 'object') { const c = /** @type {Record<string, any>} */ ({}); for (const [k, v] of Object.entries(st.curve)) if (CURVE[k]) c[CURVE[k]] = clone(v); else dropped.push(`curve.${k}`); e.curves = c; } else e.curves = null;
  const keep = base.layers.filter((l) => !holdable(l));   // layers today's masks cannot hold stay as they were
  e.layers = [...(st.masks || []).map((m, i) => layerOf(m, i)), ...keep.map((l) => ({ ...l, id: `${l.id}` }))];
  if (keep.length) { const ids = new Set(); e.layers = e.layers.map((/** @type {Layer} */ l, /** @type {number} */ i) => { const id = ids.has(l.id) ? `L${i + 1}k` : l.id; ids.add(id); return id === l.id ? l : { ...l, id }; }); }
  e.retouch = clone(st.spots || []);
  return e;
}

/** `start` values by today's names ('Distortion') as paths, and back; a name with no path is kept as it is. @param {Record<string, number>} v */
export const startToPaths = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k === 'Cube' ? 'look.lut.amount' : pathsOf(k)[0] || k, x]));
/** @param {Record<string, number>} v */
export const startToNames = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k === 'look.lut.amount' ? 'Cube' : nameOf(k) || k, x]));

/** The steps a legacy record keeps (past.js MOST). */
export const MOST = 60;
/** A whole document as the record session.js `record()` writes: the current variant's values, its start, white
 * balance, look, crop, curve, LUT, masks and spots, the process quirks (`v` and `push`), its history as `steps`/`at`
 * (the base and the Edit after each op; at most MOST, the first always kept) and the other variants as `versions`.
 * The keys come in record()'s own order, so a record made from a migrated one is the same text.
 * @param {PhotoDoc} doc @param {Record<string, History>} [histories] by variant id @returns {Record<string, any>} */
export function toLegacy(doc, histories = {}) {
  const v = doc.variants.find((x) => x.id === doc.current) || doc.variants[0], e = v.edit, c = e.process.compat || {}, st = toState(e);
  const values = { ...st.values };
  if (c.noiseByIso) delete values.Noise;   // never saved: the session sets it from the ISO, as it always did
  const h = histories[v.id] || newHistory(e);
  /** @type {{ name: string, val: string, st: State }[]} */
  let steps = [{ ...(h.legacy || { name: 'Imported', val: '' }), st: toState(h.base) }];
  let now = h.base;
  for (const op of h.ops) { now = forward(now, op); steps.push({ ...(op.legacy || { name: op.label, val: '' }), st: toState(now) }); }
  let at = h.at;
  if (steps.length > MOST) { const cut = steps.length - MOST; steps = [steps[0], ...steps.slice(cut + 1)]; at = Math.max(at > cut ? at - cut : 0, at > 0 ? 1 : 0); }
  if (c.push === 'dr' && steps.length < 2) { steps.push({ name: 'Opened', val: '', st: steps[0].st }); at = 1; }   // two steps or more: session.js reads push 0 only then
  const start = e.start;
  return {
    ...values, ...(c.noiseByIso ? {} : { noise0: start?.noise || 0 }), ...(start && Object.keys(start.values).length ? { start0: startToNames(start.values) } : {}),
    wb: st.wb, profile: st.profile, geo: st.geo, curve: st.curve, cube: st.cube, masks: st.masks, spots: st.spots, ...(c.tintRelative ? {} : { v: 2 }), push: c.push === 'dr' ? 0 : 1,
    steps, at, versions: doc.variants.filter((x) => x !== v).map((x) => ({ name: x.name, st: toState(x.edit) })),
  };
}
