// The edit document's tests share these (frontend/photos/app/doc/, docs/design/EDITOR-ARCHITECTURE.md §2): Node
// resolves the site's root-absolute imports (/lab/…, /th/…) to frontend/ as the browser does, so the editor's own
// modules (app/values.js, app/past.js) can be imported here as they are; `legacyView` is what app/session.js `open`
// makes of a saved record (its pure part, written from session.js lines 87–141 with the real past.js and values.js),
// the reference a migrated record must give back; and `record` builds a record as session.js `record()` writes one.
// Not a test itself. Import this module first, then the editor's modules with `await import()`.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const FRONTEND = new URL('../../frontend/', import.meta.url);
registerHooks({
  resolve(spec, ctx, next) {
    if (/^\/(lab|th)\//.test(spec)) return next(pathToFileURL(new URL(`.${spec}`, FRONTEND).pathname).href, ctx);
    return next(spec, ctx);
  },
});

export const DOC = '../frontend/photos/app/doc/';
const { ZERO, STILL, WB } = await import('../../frontend/photos/app/session/values.js');
const past = await import('../../frontend/photos/app/past.js');
const { LATEST } = await import('../../frontend/photos/app/doc/process.js');   // (a record `record()` builds is of today's process: it says so in `p`, as legacy.js `toLegacy` writes it)
export { ZERO, STILL, past };

/** A mask's values as engine/local.js reads them: a missing one is its start, so a value at its start is no value. */
const LOCAL_START = { Feather: 50, Range: 30, Amount: 100 };
const canonVals = (vals = {}) => Object.fromEntries(Object.entries(vals).filter(([k, v]) => v !== (LOCAL_START[k] ?? 0)).sort(([a], [b]) => (a < b ? -1 : 1)));
const NONE = { quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, rect: null, aspect: 'Original', portrait: false };
/** Everything a frame is drawn from, with what does not change the picture made one way: a mask's settings at their
 * start, its name's number, the LUT's amount with no LUT on, a crop of nothing, a white balance name session.js does
 * not know (drawn as Custom: its numbers set the white, session.js `white`). */
function canonState(st) {
  const values = { ...st.values };
  if (!st.cube) values.Cube = 100;
  return { values, wb: st.wb in WB ? st.wb : 'Custom', profile: st.profile, geo: JSON.stringify(st.geo ?? null) === JSON.stringify(NONE) ? null : st.geo ?? null, curve: st.curve ?? null, cube: st.cube || '',
    masks: (st.masks || []).map((m) => ({ kind: m.kind, n: m.n ?? 1, vals: canonVals(m.vals), invert: !!m.invert, a: m.a ?? null, pick: m.pick ?? null, ...(m.kind === 'Brush' ? { strokes: m.strokes || [] } : {}) })),
    spots: st.spots || [] };
}
/** What session.js `open` makes of a saved record before the engine is there: the photo's values and the rest (`cur`),
 * its quirks, where Reset goes, and its history and versions (past.js `load`). Where the session waits on the photo
 * itself (Noise by its ISO; Tint against the shot's), the marker says so. @param {object} edit @param {'raf' | 'jpeg' | 'stack'} kind */
export function legacyView(edit, kind = 'raf') {
  const plain = kind === 'jpeg', zero = { ...ZERO, ...(plain ? STILL : {}) };
  const cur = { values: { ...zero, ...Object.fromEntries(Object.entries(edit).filter(([k, v]) => k in ZERO && typeof v === 'number')) }, wb: String(edit.wb || 'As shot'), profile: String(edit.profile || ''),
    geo: edit.geo && typeof edit.geo === 'object' ? edit.geo : null, curve: edit.curve && typeof edit.curve === 'object' ? edit.curve : null, cube: typeof edit.cube === 'string' ? edit.cube : '',
    masks: Array.isArray(edit.masks) ? edit.masks : [], spots: Array.isArray(edit.spots) ? edit.spots : [] };
  const p = past.load(edit, { values: zero, wb: 'As shot', profile: '' }, past.copy(cur), plain ? 'JPEG' : 'RAF');
  const iso = typeof edit.Noise !== 'number';
  const noise0 = typeof edit.noise0 === 'number' ? edit.noise0 : iso ? 'iso' : 0;
  if (iso) { cur.values.Noise = 'iso'; for (const s of p.steps) s.st.values.Noise = 'iso'; }
  return {
    cur: canonState(cur), oldTint: edit.wb === 'Custom' && edit.v !== 2, push: !edit.push && edit.steps?.length > 1 ? 0 : 1, noise0, start: edit.start0 && typeof edit.start0 === 'object' ? edit.start0 : null,
    steps: p.steps.map((s) => ({ name: s.name, val: s.val, st: canonState(s.st) })), at: p.at, versions: p.versions.map((v) => ({ name: v.name, st: canonState(v.st) })),
  };
}

/** A State as past.js `copy` makes one, every value present in ZERO's order. */
export function state(values = {}, more = {}, kind = 'raf') {
  return { values: { ...ZERO, ...(kind === 'jpeg' ? STILL : {}), ...values }, wb: 'As shot', profile: '', geo: null, curve: null, cube: '', masks: [], spots: [], ...more };
}
/** A record as session.js `record()` writes it (its key order too), from the photo's State and its past. */
export function record(st, o = {}) {
  return { ...st.values, noise0: o.noise0 ?? 0, ...(o.start0 ? { start0: o.start0 } : {}), wb: st.wb, profile: st.profile, geo: st.geo, curve: st.curve, cube: st.cube, masks: st.masks, spots: st.spots, v: 2, p: LATEST, push: o.push ?? 1,
    steps: o.steps ?? [{ name: 'Imported', val: 'RAF', st: state() }, { name: 'Earlier edits', val: '', st }], at: o.at ?? (o.steps ? o.steps.length - 1 : 1), versions: o.versions ?? [] };
}
