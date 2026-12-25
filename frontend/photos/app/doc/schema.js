// @ts-check
// The edit document's shape and defaults (docs/design/EDITOR-ARCHITECTURE.md §2.2), the validator that reads anything
// stored or restored back into that shape (repairing what it can, saying why for each), and the deep freeze that hands
// an immutable Edit to the render graph. The defaults are built from controls.js, so the table and the empty edit can
// never disagree.
import { CONTROLS, ITEM, LAYER, LOCAL, RANGE, WB_MODES, clampTo, controlAt } from './controls.js';
import { LATEST, known, older, toLatest } from './process.js';
import { getAt, setAt } from './paths.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').PhotoDoc} PhotoDoc @typedef {import('./types.js').Variant} Variant
 * @typedef {import('./types.js').Layer} Layer @typedef {import('./types.js').MaskItem} MaskItem */

export const SCHEMA = 1;
/** §2.2 limits. A brush item holds one raster, as an AI item does; 8 of each across the edit. */
export const LIMITS = { variants: 32, snapshots: 50, layers: 16, items: 8, allItems: 64, brushes: 8, rasters: 8, retouch: 32, ranges: 8, styles: 64 };
export const KINDS = /** @type {MaskItem['kind'][]} */ (['all', 'brush', 'linear', 'radial', 'luma', 'color', 'subject', 'sky']);
export const OPS = /** @type {MaskItem['op'][]} */ (['add', 'subtract', 'intersect']);
export const TOOLS = ['Heal', 'Clone', 'Remove'];
/** engine/crop.js NONE (copied: the doc imports nothing from the engine; a test checks the two agree). */
export const NONE = Object.freeze({ quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, rect: null, aspect: 'Original', portrait: false });
/** Where a JPEG starts that a RAF does not (app/values.js STILL: the camera sharpened it and cleaned its colour). */
export const STILL = /** @type {Record<string, number>} */ ({ 'detail.sharpen.amount': 0, 'detail.noise.color': 0 });

/** The subtrees that are null until first used, and what they are once they are (paths.js `setAt` makes them). */
const SHELL = /** @type {Record<string, () => any>} */ ({
  levels: () => ({ black: 0, white: 255, gamma: 1, outBlack: 0, outWhite: 255 }),
  curves: () => ({}),
  'color.skin': () => ({ hue: 0, sat: 0, lum: 0, uniformity: { hue: 0, sat: 0, lum: 0 }, pick: [0, 0] }),
  'look.lut': () => ({ id: '', amount: 100 }),
});
/** The object a write into a missing subtree makes (`setAt`'s shell). @param {string} prefix */
export const shell = (prefix) => SHELL[prefix]?.() ?? (/^(levels|color\.skin|look\.lut)\./.test(prefix) ? undefined : {});
/** Controls added after documents were first written (2026-12-02: Brightness, black & white): absent, they are at their
 * start, which renders as before, so a document without them is whole, not repaired. */
const LATER = /^(light\.(brightness|tonemap|agxPreserve)|color\.(bw|calibration)(\..*)?|detail\.noise\.(xd|enhance)|effects\.(halation|bloom)(\..*)?)$/;
const nullable = (/** @type {string} */ path) => Object.keys(SHELL).some((p) => path === p || path.startsWith(`${p}.`));

/** A new photo's Edit: every control at its start, nothing laid on. `kind` 'jpeg' starts as values.js STILL says;
 * `o.at` overrides any control's start by path (the owner's defaults:
 * a starting look, Starfish strength, lens profile off…). `wb.temp`/`wb.tint` under 'shot' are the shot's own, filled
 * when the photo opens. @param {'raf' | 'jpeg' | 'stack'} [kind] @param {{ at?: Record<string, any> }} [o] @returns {Edit} */
export function emptyEdit(kind = 'raf', o = {}) {
  /** @type {any} */
  let e = { process: { v: LATEST }, wb: {}, light: {}, presence: {}, curves: null, levels: null,
    color: { chrome: 0, chromeBlue: 0, mixer: {}, ranges: [], skin: null, grading: {}, calibration: {} }, detail: { sharpen: {}, noise: {} },
    optics: { defringe: {} }, geometry: { ...NONE }, effects: { vignette: {}, grain: {}, halation: {}, bloom: {} }, look: { lut: null }, layers: [], retouch: [], styles: [] };
  for (const d of CONTROLS) if (!nullable(d.path) && !d.path.startsWith('geometry.')) e = setAt(e, d.path, d.def, () => ({}));
  e = setAt(e, 'optics.defringe.purpleHue', [30, 70]); e = setAt(e, 'optics.defringe.greenHue', [40, 60]);   // (the two controls of each pair write one array)
  if (kind === 'jpeg') for (const [p, v] of Object.entries(STILL)) e = setAt(e, p, v);
  for (const [p, v] of Object.entries(o.at || {})) e = setAt(e, p, v, shell);
  return e;
}
/** A new layer's shape (layers.js fills id, name and items). @returns {Layer} */
export const emptyLayer = (/** @type {string} */ id, name = 'Layer') => ({ id, name, on: true, opacity: 100, mask: { items: [], invert: false, feather: 0, density: 100 }, adjust: {} });

/** A document of one variant holding `edit`. @param {string} photo @param {Edit} edit @param {number} [now] @returns {PhotoDoc} */
export function emptyDoc(photo, edit, now = Date.now()) {
  return { schema: SCHEMA, photo, current: 'v1', variants: [{ id: 'v1', name: 'Main', created: now, modified: now, origin: 'import', edit, snapshots: [] }], modified: now };
}

const isObj = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v);
const pts = (/** @type {unknown} */ p) => Array.isArray(p) && p.length >= 2 && p.every((q) => Array.isArray(q) && q.length === 2 && q.every((n) => isNum(n) && n >= 0 && n <= 1));

/** Reads an Edit back into its shape. Every field the template has is there afterwards, of its type and inside its
 * control's range; a field that was not is put right and said in `errors` (`path: why`). Fields the template does not
 * know are kept as they are (a backup from a newer build keeps what it holds). Never throws.
 * @param {unknown} input @param {'raf' | 'jpeg' | 'stack'} [kind] @returns {{ edit: Edit, errors: string[] }} */
export function validateEdit(input, kind = 'raf') {
  const errors = /** @type {string[]} */ ([]), tpl = emptyEdit(kind);
  if (!isObj(input)) return { edit: tpl, errors: ['edit: not an object, made empty'] };
  const loose = ['shot', 'auto'].includes(/** @type {any} */ (input).wb?.mode);   // the numbers are the photo's, filled when it opens: never held to the slider
  /** @param {any} have @param {any} want @param {string} path @returns {any} */
  const fit = (have, want, path) => {
    if (want === null) return have;   // a nullable subtree: checked by its own rule below
    if (have === undefined && LATER.test(path)) return want;   // a control added since the document was written: at its start, said nowhere
    if (Array.isArray(want)) { if (Array.isArray(have)) return have; errors.push(`${path}: not a list`); return want; }
    if (isObj(want)) {
      if (!isObj(have)) { errors.push(`${path}: missing`); return want; }
      const out = { ...have };
      for (const k of Object.keys(want)) out[k] = fit(have[k], want[k], path ? `${path}.${k}` : k);
      return out;
    }
    const d = controlAt(path);
    if (loose && (path === 'wb.temp' || path === 'wb.tint')) { if (isNum(have)) return have; errors.push(`${path}: not a number`); return want; }
    if (typeof want === 'number') {
      if (!isNum(have)) { errors.push(`${path}: not a number`); return want; }
      if (d && d.type === 'range') { const c = clampTo(d, have); if (c !== have) errors.push(`${path}: ${have} held to ${c}`); return c; }
      if (d?.options && !d.options.includes(have)) { errors.push(`${path}: ${have} is not one of its choices`); return want; }
      return have;
    }
    if (typeof have !== typeof want) { errors.push(`${path}: not a ${typeof want}`); return want; }
    if (d?.options && !d.options.includes(have) && path !== 'geometry.aspect' && path !== 'wb.mode') { errors.push(`${path}: '${have}' is not one of its choices`); return want; }
    return have;
  };
  // (an older process's edit is moved up before it is held to the controls' ranges: a range a later process narrowed, as
  // Sharpening's 300 to 100, would hold the old number first and rescale what was left of it)
  const raw = /** @type {any} */ (input);
  const e = /** @type {any} */ (fit(isObj(raw) && isObj(raw.process) && older(raw.process.v) ? toLatest(raw) : raw, tpl, ''));
  if (older(e.process.v)) Object.assign(e, toLatest(e));   // (an older process's edit: moved up, process.js `toLatest`; not an error)
  else if (!known(e.process.v)) { errors.push(`process.v: ${e.process.v} is not a process this build renders, ${LATEST} used`); e.process = { ...e.process, v: LATEST }; }
  if (!WB_MODES.includes(e.wb.mode)) { errors.push(`wb.mode: '${e.wb.mode}' unknown, custom used`); e.wb = { ...e.wb, mode: 'custom' }; }
  const shellOk = (/** @type {string} */ p, /** @type {(v: any) => boolean} */ ok) => { const v = getAt(e, p); if (v !== null && v !== undefined && !ok(v)) { errors.push(`${p}: not of its shape, cleared`); Object.assign(e, setAt(e, p, null)); } };
  shellOk('curves', (c) => isObj(c) && Object.values(c).every((p) => p === null || pts(p)));
  shellOk('levels', (l) => isObj(l) && ['black', 'white', 'gamma', 'outBlack', 'outWhite'].every((k) => isNum(l[k])));
  shellOk('color.skin', (s) => isObj(s) && ['hue', 'sat', 'lum'].every((k) => isNum(s[k])) && isObj(s.uniformity));
  shellOk('look.lut', (l) => isObj(l) && typeof l.id === 'string' && isNum(l.amount));
  if (e.levels) e.levels = { ...e.levels };
  if (e.levels) for (const k of Object.keys(e.levels)) { const d = controlAt(`levels.${k}`); if (d) e.levels[k] = clampTo(d, e.levels[k]); }
  for (const k of ['purpleHue', 'greenHue']) { const h = e.optics.defringe[k]; if (!(Array.isArray(h) && h.length === 2 && h.every(isNum))) { errors.push(`optics.defringe.${k}: not a pair`); e.optics.defringe = { ...e.optics.defringe, [k]: tpl.optics.defringe[/** @type {'purpleHue'} */ (k)] }; } }
  if (!isObj(e.geometry) || !['quarter', 'angle', 'vertical', 'horizontal', 'scale'].every((k) => isNum(e.geometry[k]))) { errors.push('geometry: not a crop, none used'); e.geometry = { ...NONE }; }
  e.color = { ...e.color, ranges: list(copies(e.color.ranges), 'color.ranges', LIMITS.ranges, errors, (r, p) => item(r, p, RANGE, errors) && Array.isArray(r.center) && (r.center.length === 2 || r.center.length === 3)) };
  e.retouch = list(e.retouch, 'retouch', LIMITS.retouch, errors, (s) => isObj(s) && ['x', 'y', 'r', 'sx', 'sy', 'feather', 'opacity'].every((k) => isNum(s[k])) && TOOLS.includes(s.tool));
  e.styles = list(e.styles, 'styles', LIMITS.styles, errors, (s) => isObj(s) && typeof s.id === 'string');
  e.layers = layers(Array.isArray(e.layers) ? e.layers.map((/** @type {any} */ l) => (isObj(l) ? { ...l, adjust: isObj(l.adjust) ? { ...l.adjust } : l.adjust,
    mask: isObj(l.mask) ? { ...l.mask, items: copies(l.mask.items) } : l.mask } : l)) : [], errors);
  return { edit: e, errors };
}
/** Each element of a list copied one level down (the repairs below write into them, never into what was given). @param {any} a */
const copies = (a) => (Array.isArray(a) ? a.map((x) => (isObj(x) ? { ...x } : x)) : a);
/** A list held to `most`, its elements that `ok` refuses left out (each said). @param {any} a @param {string} path @param {number} most
 * @param {string[]} errors @param {(x: any, path: string) => boolean} ok */
function list(a, path, most, errors, ok) {
  if (!Array.isArray(a)) return [];
  const out = a.filter((x, i) => ok(x, `${path}.${i}`) || (errors.push(`${path}.${i}: not of its shape, left out`), false));
  if (out.length > most) errors.push(`${path}: ${out.length} is more than ${most}, the last left out`);
  return out.slice(0, most);
}
/** A record of numbers checked against controls (layer adjust, item settings, a colour range): each held to range. @param {any} o
 * @param {string} path @param {import('./controls.js').ControlDef[]} defs @param {string[]} errors */
function item(o, path, defs, errors) {
  if (!isObj(o)) return false;
  for (const d of defs) {
    const v = getAt(o, d.path);
    if (v === undefined) continue;
    if (!isNum(v)) { errors.push(`${path}.${d.path}: not a number, left out`); Object.assign(o, setAt(o, d.path, d.def)); continue; }
    const c = clampTo(d, v); if (c !== v) { errors.push(`${path}.${d.path}: ${v} held to ${c}`); Object.assign(o, setAt(o, d.path, c)); }
  }
  return true;
}
/** The layers, each in its shape, within the limits (§2.2). @param {any} a @param {string[]} errors @returns {Layer[]} */
function layers(a, errors) {
  let all = 0, brushes = 0, rasters = 0;
  const ids = new Set();
  return list(a, 'layers', LIMITS.layers, errors, (l, p) => {
    if (!isObj(l) || !isObj(l.mask) || !Array.isArray(l.mask.items)) return false;
    if (typeof l.id !== 'string' || !l.id || ids.has(l.id)) { const id = `L${ids.size + 1}x`; errors.push(`${p}.id: missing or repeated, ${id} given`); l.id = id; }
    ids.add(l.id);
    if (typeof l.name !== 'string') l.name = 'Layer';
    if (typeof l.on !== 'boolean') { errors.push(`${p}.on: not a boolean`); l.on = true; }
    if (!isNum(l.opacity)) { errors.push(`${p}.opacity: not a number`); l.opacity = 100; }
    l.mask = { invert: false, feather: 0, density: 100, ...l.mask };
    if (!isObj(l.adjust)) { errors.push(`${p}.adjust: missing`); l.adjust = {}; } else l.adjust = { ...l.adjust };
    item(l, p, LAYER, errors); item(l, p, LOCAL, errors);
    const seen = new Set();
    l.mask.items = list(l.mask.items, `${p}.mask.items`, LIMITS.items, errors, (m, q) => {
      if (!isObj(m) || !KINDS.includes(m.kind)) return false;
      if (all >= LIMITS.allItems) return false;
      if (m.kind === 'brush' && ++brushes > LIMITS.brushes) return false;
      if ((m.kind === 'subject' || m.kind === 'sky') && (++rasters > LIMITS.rasters || !isObj(m.raster) || typeof m.raster.blob !== 'string' || typeof m.raster.model !== 'string')) return false;
      if (typeof m.id !== 'string' || !m.id || seen.has(m.id)) { m.id = `I${seen.size + 1}x`; errors.push(`${q}.id: missing or repeated, ${m.id} given`); }
      seen.add(m.id);
      if (!OPS.includes(m.op)) { errors.push(`${q}.op: '${m.op}' unknown, add used`); m.op = 'add'; }
      if (typeof m.invert !== 'boolean') m.invert = !!m.invert;
      if (!isNum(m.amount)) { errors.push(`${q}.amount: not a number`); m.amount = 100; }
      if (m.a !== undefined && !(Array.isArray(m.a) && m.a.every(isNum))) { errors.push(`${q}.a: not numbers, left out`); delete m.a; }
      if (m.strokes !== undefined && !Array.isArray(m.strokes)) { errors.push(`${q}.strokes: not a list`); m.strokes = []; }
      all++;
      return item(m, q, ITEM, errors);
    });
    return true;
  });
}

/** Reads a stored or restored document back into its shape: `ok` false only when it cannot be one at all (not an
 * object, no photo id, no variant with an edit); otherwise each repair is said in `errors` and `doc` is usable.
 * @param {unknown} input @param {'raf' | 'jpeg' | 'stack'} [kind] @returns {{ ok: boolean, doc: PhotoDoc | null, errors: string[] }} */
export function validate(input, kind = 'raf') {
  const errors = /** @type {string[]} */ ([]), d = /** @type {any} */ (input);
  if (!isObj(d)) return { ok: false, doc: null, errors: ['document: not an object'] };
  if (typeof d.photo !== 'string' || !d.photo) return { ok: false, doc: null, errors: ['photo: no photo id'] };
  if (d.schema !== SCHEMA) return { ok: false, doc: null, errors: [`schema: ${d.schema} is not ${SCHEMA}`] };
  const ids = new Set();
  const variants = (Array.isArray(d.variants) ? d.variants : []).filter((/** @type {any} */ v, /** @type {number} */ i) => {
    if (!isObj(v) || !isObj(v.edit)) { errors.push(`variants.${i}: no edit, left out`); return false; }
    if (typeof v.id !== 'string' || !v.id || ids.has(v.id)) { errors.push(`variants.${i}.id: missing or repeated, left out`); return false; }
    ids.add(v.id); return true;
  }).slice(0, LIMITS.variants).map((/** @type {any} */ v) => {
    const r = validateEdit(v.edit, kind); errors.push(...r.errors.map((x) => `variants.${v.id}.edit.${x}`));
    const snaps = (Array.isArray(v.snapshots) ? v.snapshots : []).filter((/** @type {any} */ s) => isObj(s) && typeof s.id === 'string' && isObj(s.edit))
      .map((/** @type {any} */ s) => ({ ...s, name: String(s.name ?? ''), created: isNum(s.created) ? s.created : 0, edit: validateEdit(s.edit, kind).edit }));
    if (snaps.length > LIMITS.snapshots) errors.push(`variants.${v.id}.snapshots: more than ${LIMITS.snapshots}, the oldest left out`);
    return { ...v, name: typeof v.name === 'string' ? v.name : v.id, created: isNum(v.created) ? v.created : 0, modified: isNum(v.modified) ? v.modified : 0,
      origin: ['import', 'copy', 'legacy-version', 'paste'].includes(v.origin) ? v.origin : 'copy', edit: r.edit, snapshots: snaps.slice(-LIMITS.snapshots) };
  });
  if (!variants.length) return { ok: false, doc: null, errors: [...errors, 'variants: none with an edit'] };
  const current = ids.has(d.current) && variants.some((/** @type {any} */ v) => v.id === d.current) ? d.current : variants[0].id;
  if (current !== d.current) errors.push(`current: '${d.current}' is no variant, ${current} used`);
  return { ok: true, doc: { ...d, current, variants, modified: isNum(d.modified) ? d.modified : 0 }, errors };
}

/** Freezes an Edit deeply, so the graph and history can hold it without copying. A subtree already frozen is left
 * as it is (and not walked): an Edit made from a frozen one by paths.js `setAt` shares all it did not change, so
 * freezing it walks only the copied path. @template T @param {T} v @returns {T} */
export function freeze(v) {
  if (v === null || typeof v !== 'object' || Object.isFrozen(v)) return v;
  Object.freeze(v);
  for (const k of Object.keys(v)) freeze(/** @type {any} */ (v)[k]);
  return v;
}
