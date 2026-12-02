// @ts-check
// The open photo's edit as the session holds it since the switch-over (docs/design/EDITOR-ARCHITECTURE.md §2.6, §2.8):
// the photo's document (app/doc/open.js) is the one truth. This module opens it (store-backed, a legacy record migrated
// lazily), resolves the record's open-time quirks once the engine is made (each one `replace` op that clears its flag),
// gives a new photo where it starts (the owner's defaults and its camera's start, as the history's base), keeps the
// session's old view of the edit (`cur.values`, `cur.masks`… as doc/legacy.js `toState` makes it) for the old boards,
// and turns the old boards' calls (values by name, a crop, a curve, a look, a whole State, versions, history) into
// document ops. The legacy `edits` store is only read (by the migration), never written.
import * as doc from '../doc/open.js';
import { changed as diff, hashOf } from '../doc/paths.js';
import { emptyEdit } from '../doc/schema.js';
import { fromState, pathsOf, startToNames, startToPaths, toState } from '../doc/legacy.js';
import { pref, prefOn } from '/th/pref.js';
import { setting as settingOf, isReady } from '../settings.js';
import { startFor } from '../starts.js';
import { noiseStart } from './values.js';
import { cur, shotWb } from '../session.js';

/** @typedef {import('../doc/types.js').Edit} Edit @typedef {import('../doc/legacy.js').State} State */
/** Whether the document open is the open photo's. */
export const live = () => !!cur && doc.current()?.photo === cur.id;
/** The open photo's Edit as last seen for it (kept while another photo's document is being opened, so a frame of the
 * photo before still has its own edit), the projection's objects, and a before/after edit drawn for a moment. */
let seen = /** @type {Edit | null} */ (null), proj = /** @type {Record<string, unknown> | null} */ (null), shown = /** @type {Edit | null} */ (null);

/** The session's view of the document: what the old boards read (`cur.values` by today's names, Temp and Tint the shot's
 * own while the white is "As shot", `cur.masks`, `cur.spots`, `cur.geo`, `cur.curve`, `cur.cube`, `cur.start`, `cur.noise0`). */
export function project() {
  const c = cur, d = doc.current();
  if (!c || !d || d.photo !== c.id) return;
  const e = d.edit, st = toState(e);
  seen = e;
  if (e.wb.mode === 'shot') [st.values.Temp, st.values.Tint] = shotWb();
  Object.assign(c, { values: st.values, wb: st.wb, profile: st.profile, geo: st.geo || null, curve: st.curve || null, cube: st.cube || '', masks: st.masks || [], spots: st.spots || [],
    start: startToNames(e.start?.values || {}), noise0: e.start?.noise || 0 });
  proj = { values: c.values, wb: c.wb, geo: c.geo, curve: c.curve, masks: c.masks, spots: c.spots };
}
/** Forgets the photo before (another opens): its last edit stays drawable until the new one is in. @param {Edit | null} e */
export const opened = (e) => { seen = e; proj = null; shown = null; };
/** The edit the photo is drawn with now: a before/after's, else one an old board laid on `cur` for a frame (it put new
 * objects there: ui/viewer/classic-draw.js `withEdit`), else the document's. */
export function edit() {
  if (shown) return shown;
  const c = cur;
  if (c && proj && seen && (c.values !== proj.values || c.wb !== proj.wb || c.geo !== proj.geo || c.curve !== proj.curve || c.masks !== proj.masks || c.spots !== proj.spots)) return fromState(state(), seen);
  return seen;
}
/** Draws an edit for a moment, nothing saved (a before/after held, a layer hidden while held); null: the photo's own.
 * Given a function, it makes the edit from the photo's own. @param {Edit | ((e: Edit) => Edit) | null} e */
export function preview(e) { const own = seen; shown = e && own ? (typeof e === 'function' ? e(own) : e) : null; return !!own; }
/** An Edit, or a legacy State laid over the photo's own (looks' tiles, recipes, compare). @param {any} x */
export const asEdit = (x) => (x && x.light && x.wb && typeof x.wb === 'object' ? /** @type {Edit} */ (x) : seen ? fromState({ values: {}, wb: cur?.wb || 'As shot', profile: '', ...x }, seen) : null);
/** The edit as it stands, as today's State (a copy). @returns {State} */
export const state = () => JSON.parse(JSON.stringify({ values: cur?.values || {}, wb: cur?.wb || 'As shot', profile: cur?.profile || '', geo: cur?.geo || null, curve: cur?.curve || null, cube: cur?.cube || '', masks: cur?.masks || [], spots: cur?.spots || [] }));
/** The mark the kept view and tile are made with: the edit's own hash (kept-view.js). */
export const markEdit = () => (seen ? hashOf(seen) : '');

// ---- gestures: the old boards' `key` (a control that keeps moving within 1.5 s is one op, as past.js had it) ----
let gid = 0, lastKey = '', lastT = 0;
/** @param {string} key */
export function gesture(key) {
  if (!key) return undefined;
  const now = Date.now();
  if (key !== lastKey || now - lastT >= 1500) gid++;
  lastKey = key; lastT = now;
  return `s${gid}:${key}`;
}
/** The document changed by `fn` as one op. @param {(e: Edit) => Edit} fn @param {string} label @param {string} [key] */
export const put = (fn, label, key = '') => (live() ? doc.batch(fn, label, 'ui', { gesture: gesture(key) }) : false);
/** Values by today's names (session/adjust.js), one op: Temp/Tint make the white the owner's own (or "As shot" again when
 * both are back on the shot's). @param {Record<string, number>} patch @param {string} key @param {string} label */
export function setNames(patch, key, label) {
  if (!live()) return false;
  const e = /** @type {Edit} */ (doc.current()?.edit), pairs = /** @type {[string, any][]} */ ([]), [k, t] = shotWb();
  /** @type {any} */
  let wb = null;
  for (const [n, v] of Object.entries(patch)) {
    if (n === 'Temp' || n === 'Tint') { wb ||= { ...e.wb, ...(e.wb.mode === 'shot' ? { temp: k, tint: t } : {}) }; wb[n === 'Temp' ? 'temp' : 'tint'] = v; continue; }
    for (const p of n === 'Cube' ? ['look.lut.amount'] : pathsOf(n)) pairs.push([p, v]);
  }
  if (wb) { wb.mode = wb.temp === k && wb.tint === t ? 'shot' : 'custom'; if (JSON.stringify(wb) !== JSON.stringify(e.wb)) pairs.push(['wb', wb]); }
  const g = gesture(key);
  if (pairs.length === 1 && pairs[0][0] !== 'wb') return doc.set(pairs[0][0], pairs[0][1], { gesture: g, label });
  return pairs.length ? doc.batch(pairs, label, 'ui', { gesture: g }) : false;
}
/** The white balance by its mode and numbers, one op. @param {string} mode @param {number} temp @param {number} tint @param {string} label */
export const setWb = (mode, temp, tint, label) => put((e) => ({ ...e, wb: { ...e.wb, mode: /** @type {any} */ (mode), temp, tint } }), label, 'wb');
/** The crop (engine/crop.js; none: as shot), one op ("Crop" and what changed). @param {any} g @param {string} [val] */
export const setGeo = (g, val = '') => put((e) => ({ ...e, geometry: { .../** @type {any} */ (e.geometry), ...g } }), `Crop${val ? ` ${val}` : ''}`, 'crop');   // (what the old board does not know, keystone's aspect, stays)
const CURVE = /** @type {Record<string, string>} */ ({ RGB: 'rgb', Luma: 'luma', R: 'r', G: 'g', B: 'b' });
/** One channel's points (RGB, R, G or B); none, with no channel, straightens them all. @param {string} [ch] @param {number[][] | null} [pts] */
export const setCurve = (ch, pts) => put((e) => ({ ...e, curves: ch ? (() => { const c = { ...(e.curves || {}) }; if (pts) c[CURVE[ch] || ch] = pts; else delete c[CURVE[ch] || ch]; return Object.keys(c).length ? c : null; })() : null }), ch ? `Curve · ${ch}` : 'Curve reset', 'curve');
/** The look (camera profile) by id. @param {string} id @param {string} label */
export const setLook = (id, label) => put((e) => ({ ...e, look: { ...e.look, profile: id } }), `Look · ${label}`, 'look');
/** A `.cube` look on (its amount kept), or off ('' or the one on). @param {string} id @param {string} label */
export const setCube = (id, label) => put((e) => ({ ...e, look: { ...e.look, lut: id && e.look.lut?.id !== id ? { id, amount: e.look.lut?.amount ?? 100 } : null } }), label, 'look');
/** A whole State put on, one op. @param {State} st @param {string} name */
export const lay = (st, name) => put((e) => fromState({ ...st, values: { ...st.values } }, e), name);
/** Today's masks put on (masks.js): the layers they hold made again, layers they cannot hold kept. @param {any[]} masks @param {string} key @param {string} name */
export const putMasks = (masks, key, name) => put((e) => ({ ...e, layers: fromState({ values: {}, wb: 'Custom', profile: '', masks }, e).layers }), name, key);
/** The retouched spots put on (heal.js). @param {any[]} spots @param {string} key @param {string} name */
export const putSpots = (spots, key, name) => put((e) => ({ ...e, retouch: spots }), name, key);

// ---- history and versions: the document's own ----
/** The photo's history as the old boards list it: row 0 the base, then each op; `at` the row it stands at. */
export function history() { const h = doc.history(); return { steps: live() ? [{ name: h.base, val: '' }, ...h.items.map((i) => ({ name: i.label, val: '' }))] : [], at: live() ? h.at : 0 }; }
/** @param {number} i */
export const goto = (i) => { if (live()) doc.goto(i); };
export const undo = () => { if (live()) doc.undo(); };
/** The photo's versions as the old boards list them: as imported, then its variants (the one current marked). */
export function versions() {
  const d = doc.doc(), base = doc.editAtStep(0);
  if (!live() || !d || !base) return [];
  return [{ name: 'Original', st: toState(base), on: false, id: '' }, ...d.variants.map((v) => ({ name: v.name, st: toState(v.edit), on: v.id === d.current, id: v.id }))];
}
/** Keeps the edit as it stands as a new variant (made current: the picture does not change). */
export const keep = () => { if (live()) doc.newVariant(undefined, `Version ${doc.variants().length}`); };
/** Puts a version on: the Original as one op, a variant by switching to it. @param {number} i */
export function version(i) {
  const v = versions()[i];
  if (!v) return;
  if (!v.id) { const b = doc.editAtStep(0); if (b) doc.replace(b, 'Version · Original'); } else doc.switchVariant(v.id);
}

// ---- opening ----
/** A setting of the new catalogue, its default until the settings are read. @param {string} key @param {any} def */
const setting = (key, def) => { try { const v = isReady() ? settingOf(key) : undefined; return v ?? def; } catch { return def; } };
let startEdit = /** @type {Edit | null} */ (null);
/** Once the engine is made (the shot's white and ISO known): a new photo's start laid as its base (the owner's defaults,
 * its camera and lens start, its ISO's noise, the shot's white), or a record's quirks resolved, each one op that drops
 * its flag. @param {{ fresh: boolean, kind: string, iso: number, shot: any, looks: { id: string, label: string }[], shotTint: number }} o */
export function begin(o) {
  const d = doc.current();
  if (!d || !live()) return;
  const n = prefOn('photos.new_noise', true) ? noiseStart(o.iso || 0) : 0;
  if (o.fresh) {
    const [k, t] = shotWb(), at = /** @type {Record<string, any>} */ ({ 'wb.temp': k, 'wb.tint': t, 'detail.noise.luma': n, 'detail.noise.starfish': n });
    const color = pref('photos.new_profile') !== 'shot' ? o.looks.find((x) => x.label === 'Adobe Color') : null;
    if (color) at['look.profile'] = color.id;
    if (setting('defaults.lensProfile', true) === false) at['optics.profile'] = false;
    if (setting('defaults.ca', true) === false) at['optics.ca'] = false;
    const proc = setting('defaults.process', 'latest');
    let e = emptyEdit(o.kind === 'jpeg' ? 'jpeg' : 'raf', { at, ...(typeof proc === 'number' ? { process: proc } : {}) });
    const s = setting('defaults.cameraStarts', true) !== false && o.shot ? startFor(o.shot) : null;
    if (s) { const st = toState(e); Object.assign(st.values, s.values); if (s.profile) st.profile = s.profile; st.curve = s.curve || null; st.cube = s.cube || ''; e = fromState(st, e); }
    doc.rebase({ ...e, start: { values: startToPaths(s?.values || {}), noise: n } });
  } else {
    const h0 = doc.history().at;
    const c = { ...(d.edit.process.compat || {}) }, e0 = d.edit;
    if (c.tintRelative) { delete c.tintRelative; doc.replace({ ...e0, wb: { ...e0.wb, tint: e0.wb.tint + Math.round(o.shotTint) }, process: { ...e0.process, compat: { ...c } } }, 'Updated white balance', 'open'); }
    if (c.noiseByIso) {
      delete c.noiseByIso;
      const e1 = /** @type {Edit} */ (doc.current()?.edit);
      doc.replace({ ...e1, start: { values: e1.start?.values || {}, noise: n }, detail: { ...e1.detail, noise: { ...e1.detail.noise, luma: n, starfish: n } }, process: { ...e1.process, compat: { ...c } } }, `Noise for ISO ${o.iso || ''}`.trim(), 'open');
    }
    startEdit = h0 === 0 ? /** @type {Edit} */ (doc.current()?.edit) : null;
    return;
  }
  startEdit = doc.current()?.edit || null;
}
/** Whether the edit is anything but where the photo started (as imported, or as its quirks made it on opening). */
export function edited() {
  const e = doc.current()?.edit, b = doc.editAtStep(0);
  return !!e && (!b || diff(e, b).length > 0) && (!startEdit || diff(e, startEdit).length > 0);
}
/** The brightness push a record's history implies ('dr': from the DR setting alone, session.js `shot`). */
export const pushOf = () => (doc.current()?.edit.process.compat?.push === 'dr' ? 0 : 1);
