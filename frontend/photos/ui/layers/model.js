// @ts-check
// Layers as the edit document holds them (EDITOR-ARCHITECTURE.md §2.2 `Layer`, `MaskItem`): pure functions that make,
// change and move them, and the codec to and from today's flat mask list (engine/local.js `Mask`, what app/session.js
// saves and draws), so the Layers tab drives the real engine now. One layer of one item is one engine mask; what a
// layer adds that today's mask has no field for (its id, name, on/off, opacity) rides along on the mask as `ly`, and
// on/off and opacity are rendered through the mask's Amount (the engine multiplies a mask's weight by it, so a layer's
// opacity is exactly its Amount times its item's). A layer the engine cannot draw yet (several items, a mode other than
// add, an AI raster) is kept, marked, and drawn as nothing rather than wrong (`renders` says why).
// No DOM, no engine: Node tests prove decode(encode(x)) = x and that a saved mask decodes to the layer it always was.

/** @typedef {import('../../app/doc/types.js').Layer} Layer @typedef {import('../../app/doc/types.js').MaskItem} MaskItem */
/** @typedef {{ kind: string, n: number, vals: Record<string, number>, invert: boolean, a?: number[] | null, pick?: number[] | null, strokes?: any[], ly?: Meta }} Mask */
/** What a mask carries of its layer: ids, name, on/off, opacity, the item's own amount and kind, and items it cannot show.
 * @typedef {{ v: 1, id: string, name: string, on: boolean, opacity: number, amount: number, kind: string, iid: string, held: boolean, more?: MaskItem[] }} Meta */

/** The kinds, as the add menu lists them, their names, and today's engine kind for each. */
export const KINDS = /** @type {const} */ (['brush', 'linear', 'radial', 'luma', 'color', 'all', 'subject', 'sky']);
export const NAMES = /** @type {Record<string, string>} */ ({ brush: 'Brush', linear: 'Linear gradient', radial: 'Radial gradient', luma: 'Brightness range', color: 'Color range', all: 'Whole photo', subject: 'Subject', sky: 'Sky' });
const TO = /** @type {Record<string, string>} */ ({ brush: 'Brush', linear: 'Linear', radial: 'Radial', luma: 'Luminance', color: 'Color', all: 'Linear' });
const FROM = /** @type {Record<string, MaskItem['kind']>} */ ({ Brush: 'brush', Linear: 'linear', Radial: 'radial', Luminance: 'luma', Color: 'color' });
/** A Fill is a linear gradient laid so far off the picture that its weight is 1 everywhere (t ≈ −1000 ≪ 0): the
 * engine has no whole-picture kind yet, and this draws exactly one (local.js `weigh` case 2). */
export const FILL_A = [0.5, 1000, 0.5, 1001];
/** The legacy names of the adjustments a layer has (local.js `localRows` reads them), by the document's key. */
export const LEGACY = /** @type {Record<string, string>} */ ({ exposure: 'Exposure', contrast: 'Contrast', highlights: 'Highlights', shadows: 'Shadows', whites: 'Whites', blacks: 'Blacks',
  temp: 'Temp', tint: 'Tint', saturation: 'Saturation', hue: 'Hue', texture: 'Texture', clarity: 'Clarity', dehaze: 'Dehaze', sharpness: 'Sharpness' });
const START = /** @type {Record<string, number>} */ ({ Feather: 50, Range: 30, Amount: 100 });
/** A legacy mask's name (app/masks.js `label`). @param {string} kind @param {number} n */
export const legacyName = (kind, n) => (kind === 'Linear' || kind === 'Radial' ? `${kind} gradient` : kind) + (n > 1 ? ` ${n}` : '');

/** What the engine can draw now; WP3's engine raises these (deps.js `caps`). */
export const TODAY = {
  layers: 8, brushes: 4, combine: false, modes: ['add'], radialAngle: false, kinds: ['brush', 'linear', 'radial', 'luma', 'color', 'all'],
  adjust: Object.keys(LEGACY), layerFeather: false, brushOpacity: false, autoMask: false,
};
/** @typedef {typeof TODAY} Caps */

const clone = (/** @type {any} */ x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
/** The next free id with this prefix ('L3', 'I2'). @param {{ id: string }[]} list @param {string} p */
export const nextId = (list, p) => `${p}${list.reduce((m, x) => Math.max(m, Number(String(x.id).slice(p.length)) || 0), 0) + 1}`;
/** The name a new layer of `kind` takes: the kind's, numbered after the first. @param {Layer[]} layers @param {string} kind */
export function nameFor(layers, kind) {
  const base = NAMES[kind] || 'Layer', taken = new Set(layers.map((l) => l.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}
/** A new item. @param {string} kind @param {Partial<MaskItem>} [o] @returns {MaskItem} */
export function newItem(kind, o = {}) {
  return /** @type {MaskItem} */ ({ id: 'I1', kind, op: 'add', invert: false, amount: 100, feather: 50, range: 30, ...(kind === 'brush' ? { strokes: [] } : {}), ...o });
}
/** A new layer of one item. @param {Layer[]} layers @param {string} kind @param {Partial<MaskItem>} [item] @returns {Layer} */
export function newLayer(layers, kind, item = {}) {
  return { id: nextId(layers, 'L'), name: nameFor(layers, kind), on: true, opacity: 100, mask: { items: [newItem(kind, item)], invert: false, feather: 0, density: 100 }, adjust: {} };
}

// ---- the tiles that start a mask, drawing a new gradient, and each layer's pin on the photo ----
/** A person's parts, offered once the high quality is chosen. */
export const PARTS = ['hair', 'skin', 'face', 'body', 'clothes', 'brows', 'eyes', 'iris', 'sclera', 'lips', 'teeth'];
/** The tiles' groups: what the networks find with one tap, what is drawn on the photo, what goes by tone or covers it all. */
const GROUPS = /** @type {[string, string[]][]} */ ([
  ['Select for me', ['subject', 'sky', 'people', 'background']],
  ['Draw on the photo', ['object', 'brush', 'linear', 'radial']],
  ['By tone or color', ['luma', 'color', 'all']],
  ['Parts of people', PARTS],
]);
/** The groups of tiles for the kinds this engine and site offer, in their order; an empty group is left out.
 * @param {string[]} kinds @returns {{ caption: string, kinds: string[] }[]} */
export const addGroups = (kinds) => GROUPS.map(([caption, ks]) => ({ caption, kinds: ks.filter((k) => kinds.includes(k)) })).filter((g) => g.kinds.length);
/** A gradient drawn with one drag, in mask units: linear from full effect where it started to none where it stopped
 * (feather 100: the fade is the whole of the drag); radial round where it started, `to` being its two radii.
 * @param {'linear' | 'radial'} kind @param {number[]} from @param {number[]} to @returns {Partial<MaskItem>} */
export function drawn(kind, from, to) {
  const r = (/** @type {number} */ v) => +v.toFixed(5);
  if (kind === 'linear') return { a: [from[0], from[1], to[0], to[1]].map(r), feather: 100 };
  return { a: [from[0], from[1], Math.max(0.005, to[0]), Math.max(0.005, to[1])].map(r) };
}
/** Where a layer's pin stands on the picture (mask units), or null where its mask has no place (a range, a Fill, an AI
 * mask): a linear gradient's middle, a radial one's centre, a brush's first dab. @param {Layer} l @returns {number[] | null} */
export function pinOf(l) {
  const m = l.mask.items[0];
  if (!m) return null;
  if (m.kind === 'linear' && m.a && m.a.length >= 4 && Math.abs(m.a[1]) < 100) return [(m.a[0] + m.a[2]) / 2, (m.a[1] + m.a[3]) / 2];   // (a Fill's line lies far off the picture)
  if (m.kind === 'radial' && m.a && m.a.length >= 2) return [m.a[0], m.a[1]];
  const pts = m.kind === 'brush' ? /** @type {any} */ (m).strokes?.find((/** @type {any} */ s) => !s.erase && s.pts?.length >= 2)?.pts : null;
  return pts ? [pts[0], pts[1]] : null;
}

// ---- changes: each returns a new list, the one given untouched ----
/** @param {Layer[]} ls @param {string} id @param {(l: Layer) => Layer} f */
const on = (ls, id, f) => ls.map((l) => (l.id === id ? f(l) : l));
/** @param {Layer[]} ls @param {Layer} l @param {number} [at] */
export const add = (ls, l, at = ls.length) => [...ls.slice(0, at), l, ...ls.slice(at)];
/** @param {Layer[]} ls @param {string} id */
export const remove = (ls, id) => ls.filter((l) => l.id !== id);
/** Moves a layer to place `to` (0 the bottom). @param {Layer[]} ls @param {string} id @param {number} to */
export function move(ls, id, to) { const l = ls.find((x) => x.id === id); if (!l) return ls; const rest = remove(ls, id); return add(rest, l, Math.max(0, Math.min(rest.length, to))); }
/** A copy of a layer just above it, named "… copy". @param {Layer[]} ls @param {string} id */
export function duplicate(ls, id) {
  const i = ls.findIndex((l) => l.id === id); if (i < 0) return ls;
  const c = clone(ls[i]); c.id = nextId(ls, 'L'); c.name = `${ls[i].name} copy`;
  return add(ls, c, i + 1);
}
/** @param {Layer[]} ls @param {string} id @param {Partial<Layer>} patch */
export const patch = (ls, id, patch) => on(ls, id, (l) => ({ ...l, ...patch }));
/** @param {Layer[]} ls @param {string} id @param {string} key @param {number} v */
export const setAdjust = (ls, id, key, v) => on(ls, id, (l) => {
  const a = /** @type {Record<string, any>} */ ({ ...l.adjust }), p = key.split('.');
  if (p.length === 2) { const g = { ...(a[p[0]] || {}), [p[1]]: v }; a[p[0]] = g; }
  else if (v === 0) delete a[key];
  else a[key] = v;
  return { ...l, adjust: a };
});
/** @param {Layer[]} ls @param {string} id @param {string} iid @param {Partial<MaskItem>} p */
export const patchItem = (ls, id, iid, p) => on(ls, id, (l) => ({ ...l, mask: { ...l.mask, items: l.mask.items.map((m) => (m.id === iid ? { ...m, ...p } : m)) } }));
/** @param {Layer[]} ls @param {string} id @param {MaskItem} item */
export const addItem = (ls, id, item) => on(ls, id, (l) => ({ ...l, mask: { ...l.mask, items: [...l.mask.items, { ...item, id: nextId(l.mask.items, 'I') }] } }));
/** @param {Layer[]} ls @param {string} id @param {string} iid */
export const removeItem = (ls, id, iid) => on(ls, id, (l) => ({ ...l, mask: { ...l.mask, items: l.mask.items.filter((m) => m.id !== iid) } }));
/** A brush stroke added to an item (or the last one grown: same id). @param {Layer[]} ls @param {string} id @param {string} iid @param {any} stroke */
export const stroke = (ls, id, iid, stroke) => on(ls, id, (l) => ({ ...l, mask: { ...l.mask, items: l.mask.items.map((m) => {
  if (m.id !== iid) return m;
  const s = m.strokes || [], last = s[s.length - 1];
  return { ...m, strokes: last && last.id === stroke.id ? [...s.slice(0, -1), stroke] : [...s, stroke] };
}) } }));

/** Why the engine cannot draw a layer as it is ([] when it can). @param {Layer} l @param {Caps} caps @param {boolean} [seg] AI raster masks are drawn */
export function renders(l, caps, seg = false) {
  const why = [], items = l.mask.items;
  if (!items.length) why.push('no mask');
  if (items.length > 1 && !caps.combine) why.push('several mask items');
  for (const m of items) {
    if (!caps.modes.includes(m.op) && items.indexOf(m) > 0) why.push(`${m.op} mode`);
    if (!caps.kinds.includes(m.kind) && !((m.kind === 'subject' || m.kind === 'sky') && seg)) why.push(`${NAMES[m.kind] || m.kind} masks`);
    if (m.kind === 'radial' && m.a && m.a[4] && !caps.radialAngle) why.push('a turned radial');
  }
  if ((l.mask.feather || 0) !== 0 && !caps.layerFeather) why.push('layer feather');
  for (const k of Object.keys(l.adjust)) if (!caps.adjust.includes(k) && /** @type {any} */ (l.adjust)[k]) why.push(k);
  return why;
}

/** The engine's mask for a layer (null: the engine cannot draw it, kept as a mask that weighs nothing).
 * @param {Layer} l @param {number} n this kind's number in the list @param {boolean} held */
function maskOf(l, n, held) {
  const m = l.mask.items[0] || newItem('linear'), kind = TO[m.kind] || 'Linear', eff = held && l.on ? (m.amount ?? 100) * (l.opacity ?? 100) / 100 * ((l.mask.density ?? 100) / 100) : 0;
  /** @type {Record<string, number>} */
  const vals = {};
  for (const [k, v] of Object.entries(l.adjust)) if (LEGACY[k] && typeof v === 'number' && v !== 0) vals[LEGACY[k]] = v;
  if ((m.feather ?? 50) !== START.Feather) vals.Feather = /** @type {number} */ (m.feather);
  if ((m.range ?? 30) !== START.Range) vals.Range = /** @type {number} */ (m.range);
  if (eff !== START.Amount) vals.Amount = eff;
  /** @type {Meta} */
  const ly = { v: 1, id: l.id, name: l.name, on: l.on, opacity: l.opacity ?? 100, amount: m.amount ?? 100, kind: m.kind, iid: m.id, held, ...(l.mask.items.length > 1 ? { more: clone(l.mask.items.slice(1)) } : {}) };
  return /** @type {Mask} */ ({ kind, n, vals, invert: !!m.invert !== !!l.mask.invert, a: m.kind === 'all' ? FILL_A.slice() : m.a ? m.a.slice(0, 4) : null, pick: m.pick ? m.pick.slice() : null,
    ...(kind === 'Brush' ? { strokes: clone(m.strokes || []) } : {}), ly });
}

/** Today's masks → layers, bottom first. A mask saved by the old board (no `ly`) is a layer named as the board named
 * it; one whose Amount the old board changed since (it no longer matches its layer's opacity and on/off) takes that
 * Amount as its own, at full opacity. @param {Mask[]} masks @returns {Layer[]} */
export function decode(masks) {
  const seen = new Set();
  return (masks || []).map((m, i) => {
    const vals = m.vals && typeof m.vals === 'object' ? m.vals : {}, L = m.ly && m.ly.v === 1 ? m.ly : null, eff = vals.Amount ?? 100;
    /** @type {Record<string, number>} */
    const adjust = {};
    for (const [k, name] of Object.entries(LEGACY)) if (typeof vals[name] === 'number' && vals[name] !== 0) adjust[k] = vals[name];
    const kind = L?.kind === 'all' && m.kind === 'Linear' ? 'all' : FROM[m.kind] || 'linear';
    let amount = eff, on = true, opacity = 100;
    if (L) {
      const expect = L.held && L.on ? L.amount * L.opacity / 100 : 0;
      if (Math.abs(expect - eff) < 1e-9) { amount = L.amount; on = L.on; opacity = L.opacity; }
      else if (L.held) { amount = eff; }   // the old board turned its Amount: that is the item's now
      else { amount = L.amount; on = L.on; opacity = L.opacity; }
    }
    let id = L?.id && !seen.has(L.id) ? L.id : `L${i + 1}`;
    while (seen.has(id)) id = `${id}b`;
    seen.add(id);
    /** @type {MaskItem} */
    const item = { id: L?.iid || 'I1', kind, op: 'add', invert: !!m.invert, amount, feather: vals.Feather ?? 50, range: vals.Range ?? 30,
      ...(kind !== 'all' && Array.isArray(m.a) ? { a: m.a.slice() } : {}), ...(Array.isArray(m.pick) ? { pick: m.pick.slice() } : {}), ...(kind === 'brush' ? { strokes: clone(m.strokes || []) } : {}) };
    return { id, name: L?.name || legacyName(m.kind, Number.isInteger(m.n) ? m.n : 1), on, opacity, mask: { items: [item, ...(L?.more ? clone(L.more) : [])], invert: false, feather: 0, density: 100 }, adjust };
  });
}
/** Layers → today's masks, bottom first. A layer unchanged since `prev` (same place, same content) keeps its very
 * mask, so an edit the Layers tab did not touch is saved as it was, byte for byte.
 * @param {Layer[]} layers @param {Caps} caps @param {{ masks: Mask[], layers: Layer[] }} [prev] @param {boolean} [seg] */
export function encode(layers, caps, prev, seg = false) {
  const counts = /** @type {Record<string, number>} */ ({});
  let brushes = 0;
  return layers.slice(0, caps.layers).map((l, i) => {
    const m0 = l.mask.items[0], kind = TO[m0?.kind] || 'Linear';
    counts[kind] = (counts[kind] || 0) + 1;
    const p = prev?.layers[i], same = p && p.id === l.id && JSON.stringify(p) === JSON.stringify(l) && prev?.masks[i];
    if (same) { if (kind === 'Brush') brushes++; return /** @type {Mask} */ (prev.masks[i]); }
    const held = renders(l, caps, seg).length === 0 && !(kind === 'Brush' && brushes >= caps.brushes);
    if (kind === 'Brush') brushes++;
    return maskOf(l, counts[kind], held);
  });
}

/** A layer as text for the clipboard (copy a layer to other photos: its shapes are in mask units, so it lands on the
 * same part of any photo). @param {Layer} l */
export const toClip = (l) => JSON.stringify({ thunderheadLayer: 1, layer: l });
/** A layer from clipboard text, with a fresh id among `layers`, or null when the text is not one. @param {string} text @param {Layer[]} layers */
export function fromClip(text, layers) {
  try {
    const o = JSON.parse(text), l = o?.thunderheadLayer === 1 ? o.layer : null;
    if (!l || typeof l !== 'object' || !l.mask || !Array.isArray(l.mask.items) || !l.mask.items.length) return null;
    if (!l.mask.items.every((/** @type {any} */ m) => KINDS.includes(m?.kind))) return null;
    const taken = new Set(layers.map((x) => x.name));
    return { ...clone(l), id: nextId(layers, 'L'), name: taken.has(l.name) ? `${l.name} copy` : String(l.name || 'Layer'), on: l.on !== false, opacity: Number.isFinite(l.opacity) ? l.opacity : 100, adjust: { ...(l.adjust || {}) } };
  } catch { return null; }
}
