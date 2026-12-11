// @ts-check
// Today's saved edits as documents (docs/design/EDITOR-ARCHITECTURE.md §2.6): the record app/session.js `record()` writes
// to the `edits` store, in each shape it has had, becomes a PhotoDoc with its histories. Each number lands at its path,
// then the edit is moved from process 2 (what every record was rendered with) to the one process there is
// (process.js `toLatest`: a control process 3 rescaled gets the number that renders nearest what it did). What session.js decides only when the photo opens
// (Tint kept relative to the shot's, Noise and its start never saved, the push the DR setting implies) is kept as the
// photo's quirk in `process.compat`, for the session to resolve as it always has. Pure: the record is read, never
// changed; running it twice gives the same document (`now` aside). The record itself stays in `edits`, never deleted.
import { load } from '../past.js';
import { LATEST, known, older, toLatest } from './process.js';
import { emptyDoc, emptyEdit } from './schema.js';
import { ORDER, fromState, startToPaths, toState } from './legacy.js';
import { hashOf } from './paths.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').PhotoDoc} PhotoDoc @typedef {import('./types.js').History} History
 * @typedef {import('./types.js').Op} Op @typedef {import('./legacy.js').State} State */

/** The keys a record may hold besides its values (session.js `record`, past.js `dump`). */
const OWN = new Set(['noise0', 'start0', 'wb', 'profile', 'geo', 'curve', 'cube', 'masks', 'spots', 'v', 'p', 'push', 'steps', 'at', 'versions']);
/** The process a record's numbers are of: 2, what every record session.js wrote was rendered with; a record made from a
 * document (legacy.js `toLegacy`) says its own in `p`. @param {Record<string, any>} r */
export const processOf = (r) => (known(r?.p) || older(r?.p) ? /** @type {number} */ (r.p) : 2);
/** Where each value starts for a kind of photo: app/values.js ZERO (with STILL for a JPEG), from the document's own
 * defaults (Temp is 0 there: the record's "not read yet", filled from the shot when it opens). A record of a process
 * before 5 started Sharpening at 40 and Noise at 0, on those processes' scales. @param {string} kind @param {number} [pv] */
export function zero(kind, pv = LATEST) {
  const v = toState(emptyEdit(kind === 'jpeg' ? 'jpeg' : 'raf')).values; v.Temp = 0;
  if (pv < 5) { if (kind !== 'jpeg') v.Sharpening = 40; v.Noise = 0; }
  return v;
}

/** A record as session.js `open` reads it: its values over where they start, its names and objects only when they are
 * of their type (what is not is read as none, exactly as there). @param {Record<string, any>} r @param {string} kind @returns {State} */
export function stateOf(r, kind) {
  const z = zero(kind, processOf(r)), values = { ...z };
  for (const [k, v] of Object.entries(r)) if (k in z && typeof v === 'number') values[k] = v;
  return { values, wb: String(r.wb || 'As shot'), profile: String(r.profile || ''), geo: r.geo && typeof r.geo === 'object' ? r.geo : null, curve: r.curve && typeof r.curve === 'object' ? r.curve : null,
    cube: typeof r.cube === 'string' ? r.cube : '', masks: Array.isArray(r.masks) ? r.masks : [], spots: Array.isArray(r.spots) ? r.spots : [] };
}

/** A legacy record as a document and its histories (by variant id), or null for none (no record, or an empty one: the
 * photo was never edited, and opens as new). `photo` is the photo's id; `now` the time given to what has none.
 * @param {unknown} record @param {'raf' | 'jpeg' | 'stack'} [kind] @param {{ photo?: string, now?: number }} [o]
 * @returns {{ doc: PhotoDoc, histories: Record<string, History> } | null} */
export function fromLegacy(record, kind = 'raf', o = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record) || !Object.keys(record).length) return null;
  const r = /** @type {Record<string, any>} */ (record), now = o.now ?? Date.now(), steps0 = Array.isArray(r.steps) ? r.steps : [];
  const dropped = Object.keys(r).filter((k) => !OWN.has(k) && !ORDER.includes(k));
  for (const k of ORDER) if (k in r && typeof r[k] !== 'number') dropped.push(k);
  /** @type {NonNullable<Edit['process']['compat']>} */
  const compat = { push: !r.push && steps0.length > 1 ? 'dr' : 'raf' };   // session.js: push 0 only with history to go by
  if (r.wb === 'Custom' && r.v !== 2) compat.tintRelative = true;
  if (typeof r.Noise !== 'number' && typeof r.noise0 !== 'number') compat.noiseByIso = true;
  const start = { values: r.start0 && typeof r.start0 === 'object' ? startToPaths(r.start0) : {}, noise: typeof r.noise0 === 'number' ? r.noise0 : zero(kind, processOf(r)).Noise };
  const pv = processOf(r), base = { ...emptyEdit(kind), process: { v: pv, compat }, start };   // (the records' own process, §2.3)
  const edit = (/** @type {State} */ st) => toLatest(fromState(st, base, dropped));
  const now0 = stateOf(r, kind), main = edit(now0);
  // The history as past.js gives it to session.js (its steps, or "Imported" and "Earlier edits" made up when it has none).
  const first = { values: zero(kind, pv), wb: 'As shot', profile: '' }, past = load(r, first, now0, kind === 'jpeg' ? 'JPEG' : 'RAF');
  const states = past.steps.map((s) => edit(s.st));
  /** @type {History} */
  const h = { ops: states.slice(1).map((e, i) => /** @type {Op} */ ({ k: 'replace', edit: e, was: states[i], t: now, label: [past.steps[i + 1].name, past.steps[i + 1].val].filter(Boolean).join(' '), legacy: { name: past.steps[i + 1].name, val: past.steps[i + 1].val } })),
    at: past.at, base: states[0], checkpoints: {}, legacy: { name: past.steps[0].name, val: past.steps[0].val } };
  for (let k = 100; k <= h.ops.length; k += 100) h.checkpoints[k] = states[k];
  const doc = emptyDoc(o.photo || '', main, now);
  doc.modified = now;
  /** @type {Record<string, History>} */
  const histories = { v1: h };
  past.versions.forEach((v, i) => {
    const id = `v${i + 2}`, e = edit(v.st);
    doc.variants.push({ id, name: v.name, created: now, modified: now, origin: 'legacy-version', edit: e, snapshots: [] });
    histories[id] = { ops: [{ k: 'replace', edit: e, was: main, t: now, label: 'Made from version' }], at: 1, base: main, checkpoints: {} };
  });
  doc.legacy = { from: r.v === 2 ? 'edits-v2' : 'edits-v1', hash: hashOf(r), at: now, ...(dropped.length ? { dropped: [...new Set(dropped)] } : {}) };
  return { doc, histories };
}
