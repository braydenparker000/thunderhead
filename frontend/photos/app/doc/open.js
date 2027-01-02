// @ts-check
// The open photo's document (docs/design/EDITOR-ARCHITECTURE.md §2.8): what every tool reads and changes. One photo at a
// time; its current variant's Edit is a frozen object, replaced (never changed in place) by each change, so a reader
// may keep the one it was given and the graph can render it while the next is made. Every change is an op in the
// variant's history (history.js) and a `change` event; the document and the history are written on idle and on
// `pagehide` (store.js). Boards and the new UI import this, not session.js.
import { control, controlAt, clampTo } from './controls.js';
import { changed as diff, getAt, setAt } from './paths.js';
import { LIMITS, emptyEdit, freeze, shell } from './schema.js';
import { editAt, forward, goto as gotoAt, items, newHistory, record, redo as redoAt, setOp, undo as undoAt } from './history.js';

/** @typedef {import('./types.js').Edit} Edit @typedef {import('./types.js').PhotoDoc} PhotoDoc @typedef {import('./types.js').History} History
 * @typedef {import('./types.js').Op} Op @typedef {import('./types.js').OpBody} OpBody @typedef {import('./types.js').Change} Change */
/** Where the open document is written: store.js's functions, or a test's. @typedef {{ saveDoc(doc: PhotoDoc): Promise<unknown>,
 *   saveHistory(photo: string, variant: string, h: History): Promise<unknown>, writeAll?(doc: PhotoDoc, histories: Record<string, History>): Promise<unknown>,
 *   dropHistory?(photo: string, variant: string): Promise<unknown>,
 *   hold?(): boolean }} Sink `hold` true: nothing is written now (the photo is not opened whole, a finger is down); what is
 *   owed stays owed for the next `flush` */

/** 'change' { detail: Change }: after every change of the open document (and once when one opens or closes). */
export const events = new EventTarget();
/** @type {null | { doc: PhotoDoc, histories: Record<string, History>, kind: 'raf' | 'jpeg' | 'stack', sink: Sink | null, dirty: Set<string>, docDirty: boolean, readOnly?: boolean }} */
let s = null;
let clock = () => Date.now();
/** Tests give the time. @param {() => number} fn */
export const useClock = (fn) => { clock = fn; };
const validBase = (/** @type {any} */ b) => !!b && typeof b === 'object' && !Array.isArray(b) && !!b.light && typeof b.light === 'object' && !!b.wb && typeof b.wb === 'object';

/** Makes `doc` the open document (its edits frozen), with its histories (a variant without one starts a new one).
 * `sink` is where changes are written (none: kept in memory only). @param {PhotoDoc} doc @param {Record<string, History>} [histories]
 * @param {{ kind?: 'raf' | 'jpeg' | 'stack', sink?: Sink | null }} [o] */
export function adopt(doc, histories = {}, o = {}) {
  if (s) void flush().catch(() => {});
  const d = { ...doc, variants: doc.variants.map((v) => ({ ...v, edit: freeze(v.edit), snapshots: v.snapshots.map((x) => ({ ...x, edit: freeze(x.edit) })) })) };
  /** @type {Record<string, History>} */
  const hs = {};
  for (const v of d.variants) {
    const h = histories[v.id];
    hs[v.id] = h && Array.isArray(h.ops) && validBase(h.base) ? h : newHistory(v.edit);
  }
  s = { doc: d, histories: hs, kind: o.kind || 'raf', sink: o.sink ?? null, dirty: new Set(), docDirty: false };
  tell(['*'], null, 'open');
}
/** Opens a photo's document from this phone (store.js: migrating its legacy record on first open). `o.sink` writes it
 * (store.js's own by default: app/session.js passes one that holds while the photo is not opened whole). Says whether
 * the document is new (the photo never edited), and whether it is read-only: its stored document was made by a newer
 * version (store.js `loadDocAndKind`), so it opens for viewing and no change is written (no sink); the UI says "This
 * photo was edited by a newer version; changes here are not saved" (`readOnly()`). @param {string} photo @param {{ sink?: Sink }} [o] */
export async function open(photo, o = {}) {
  const store = await import('./store.js');
  const { doc, kind, fresh, readOnly: ro } = await store.loadDocAndKind(photo);
  const pairs = ro ? [] : await Promise.all(doc.variants.map(async (v) => /** @type {[string, History | null]} */ ([v.id, await store.loadHistory(photo, v.id, v.edit)])));
  const sink = ro ? null : o.sink ? (o.sink.writeAll || o.sink.saveDoc !== store.saveDoc ? o.sink : { ...o.sink, writeAll: store.writeAll }) : store;
  adopt(doc, /** @type {Record<string, History>} */ (Object.fromEntries(pairs.filter(([, h]) => h))), { kind, sink });
  if (s) s.readOnly = !!ro;
  return { fresh: !!fresh, readOnly: !!ro };
}
/** Whether the open photo's changes are kept in memory only (its stored document is a newer version's: `open`). */
export const readOnly = () => !!s?.readOnly;
/** What the UI says of a read-only photo. */
export const READ_ONLY_NOTE = 'This photo was edited by a newer version; changes here are not saved.';
/** A new photo's document given where it starts (the owner's defaults, its camera's start: app/session.js), before any
 * change: its Edit and its history's base, no op, nothing written until its first change. False once it has ops. @param {Edit} e */
export function rebase(e) {
  if (!s) return false;
  const v = variant(), h = s.histories[v.id];
  if (h.ops.length) return false;
  const f = freeze(e);
  s.doc = { ...s.doc, variants: s.doc.variants.map((x) => (x === v ? { ...x, edit: f } : x)) };
  s.histories[v.id] = newHistory(f);
  tell(['*'], null, 'open');
  return true;
}
/** Closes the open document, writing what is owed first. */
export async function close() { if (!s) return; await flush(); s = null; tell(['*'], null, 'open'); }
/** Drops the open document without flushing owed changes (used before reopening after a backup restore). */
export function discard() {
  clearTimeout(timer); timer = 0;
  if (!s) return;
  const prev = s; s = null;
  prev.docDirty = false; prev.dirty.clear(); prev.sink = null;
  tell(['*'], null, 'open');
}

const variant = () => { const d = /** @type {NonNullable<typeof s>} */ (s).doc; return d.variants.find((v) => v.id === d.current) || d.variants[0]; };
/** The open photo, its current variant's id and its Edit (frozen), or null. */
export const current = () => (s ? { photo: s.doc.photo, variant: variant().id, edit: variant().edit } : null);
/** The open document (frozen edits), or null: for the Info panel and export. */
export const doc = () => s?.doc || null;
/** What kind of photo is open ('raf' | 'jpeg' | 'stack'). */
export const kind = () => s?.kind || 'raf';
/** A value of the current Edit by path; a control under a subtree still null (`levels`, `color.skin`) reads as its
 * start. @param {string} path */
export function get(path) {
  if (!s) return undefined;
  const v = getAt(variant().edit, path);
  return v === undefined ? (controlAt(path)?.def ?? undefined) : v;
}

/** @param {string[]} paths @param {Op | null} op @param {Change['source']} source */
function tell(paths, op, source) { events.dispatchEvent(new CustomEvent('change', { detail: /** @type {Change} */ ({ paths, op, source }) })); }
/** The current variant's Edit becomes `e`; written later. @param {Edit} e */
function put(e) {
  const st = /** @type {NonNullable<typeof s>} */ (s), v = variant(), now = clock();
  st.doc = { ...st.doc, modified: now, variants: st.doc.variants.map((x) => (x === v ? { ...x, edit: freeze(e), modified: now } : x)) };
  st.docDirty = true; st.dirty.add(v.id); later();
}
/** Applies and records an op on the current variant. Throws when the op does not fit the Edit (a layer that is not
 * there): nothing is changed then. @param {OpBody} body @param {{ label: string, gesture?: string, legacy?: Op['legacy'] }} how
 * @param {Change['source']} [source] @returns {Op | null} */
export function apply(body, how, source = 'ui') {
  if (!s) return null;
  const v = variant(), before = v.edit, after = forward(before, body), op = /** @type {Op} */ ({ ...body, t: clock(), label: how.label, ...(how.gesture ? { g: how.gesture } : {}), ...(how.legacy ? { legacy: how.legacy } : {}) });
  const r = record(s.histories[v.id], op, after);
  s.histories[v.id] = r.history;
  put(after);
  tell(body.k === 'set' ? [body.p] : diff(before, after), op, source);
  return op;
}
/** A control's value as the slider gives it, held to its range: one op, a drag coalesced into one by its gesture id
 * (or by the 1.5 s pause). False when it changes nothing. @param {string} path @param {any} value @param {{ gesture?: string, label?: string }} [o] */
export function set(path, value, o = {}) {
  if (!s) return false;
  const d = controlAt(path), v = d ? clampTo(d, value) : value;
  if (d?.options && !d.options.includes(v) && path !== 'geometry.aspect') throw new RangeError(`${path}: ${v} is not one of its choices`);
  const e = variant().edit;
  if (Object.is(getAt(e, path), v)) return false;
  // Temp or Tint moved by hand is a white of the owner's own (session.js `custom`): the mode goes with it, in the same op.
  // (always as the whole `wb`, so a drag that starts by leaving "As shot" stays one op)
  const wb = path === 'wb.temp' || path === 'wb.tint';
  apply(wb ? { k: 'set', p: 'wb', v: { ...e.wb, mode: 'custom', [path.slice(3)]: v }, was: e.wb } : setOp(e, path, v), { label: o.label || labelFor(path, v), gesture: o.gesture });
  return true;
}
/** What was done to a mask, in words: what has no control of its own. @param {string[]} p the path inside the layer @param {any} v */
function partly(p, v) {
  const k = p[p.length - 1], n = typeof v === 'number' ? ` ${Math.round(v)}` : '';
  if (k === 'invert') return v ? 'Inverted' : 'Not inverted';
  if (k === 'on') return v ? 'Shown' : 'Hidden';
  if (k === 'strokes') return v?.length ? (v[v.length - 1].erase ? 'Erased' : 'Painted') : 'Strokes cleared';
  return `${{ a: 'Moved', name: 'Renamed', opacity: 'Opacity', feather: p[0] === 'mask' && p.length === 2 ? 'Soften' : 'Feather', density: 'Density', range: 'Range', amount: 'Part strength', pick: 'Picked', op: 'Parts' }[k] || 'Changed'}${n}`;
}
/** The History list's words for a change: the control's label and value ('Exposure +0.80'). @param {string} path @param {any} v */
export function labelFor(path, v) {
  const d = controlAt(path), inLayer = path.startsWith('layers.') ? s && getAt(variant().edit, path.split('.').slice(0, 2).join('.'))?.name : '';
  if (!d) return inLayer ? `${inLayer} · ${partly(path.split('.').slice(2), v)}` : path;
  return `${inLayer ? `${inLayer} · ` : ''}${d.label} ${d.format(v)}`;
}
/** Several changes as one op (one Undo): `change` is a list of [path, value] or a function of the Edit. A `replace`.
 * @param {[string, any][] | ((e: Edit) => Edit)} change @param {string} label @param {Change['source']} [source] @param {{ gesture?: string }} [o] a drag's: its replaces are one op */
export function batch(change, label, source = 'ui', o = {}) {
  if (!s) return false;
  const was = variant().edit;
  let e = was;
  if (typeof change === 'function') e = change(was);
  else for (const [p, v] of change) { const d = controlAt(p); e = setAt(e, p, d ? clampTo(d, v) : v, shell); }
  return replace(e, label, source, o);
}
/** The whole Edit replaced as one op (paste, style, reset all, a snapshot). False when the same. @param {Edit} e
 * @param {string} label @param {Change['source']} [source] @param {{ gesture?: string }} [o] */
export function replace(e, label, source = 'ui', o = {}) {
  if (!s) return false;
  const was = variant().edit;
  if (!diff(was, e).length) return false;
  apply({ k: 'replace', edit: freeze(e), was }, { label, gesture: o.gesture }, source);
  return true;
}
/** One op back / forward. False at either end. */
export function undo() { return step(undoAt); }
export function redo() { return step(redoAt); }
/** @param {typeof undoAt} fn */
function step(fn) {
  if (!s) return false;
  const v = variant(), r = fn(s.histories[v.id], v.edit);
  if (!r) return false;
  s.histories[v.id] = r.history; const before = v.edit; put(r.edit); tell(diff(before, r.edit), r.op, 'undo');
  return true;
}
/** A drag given up (a second finger came down): what its gesture had changed goes back, and the history never had it. False
 * when the last op is not that gesture's. @param {string} gesture */
export function drop(gesture) {
  if (!s || !gesture) return false;
  const v = variant(), h = s.histories[v.id], at = h.at - 1;
  if (h.at !== h.ops.length || h.ops[at]?.g !== gesture) return false;
  const r = undoAt(h, v.edit);
  if (!r) return false;
  s.histories[v.id] = { ...r.history, ops: h.ops.slice(0, at), checkpoints: Object.fromEntries(Object.entries(h.checkpoints).filter(([k]) => Number(k) <= at)) };
  const before = v.edit; put(r.edit); tell(diff(before, r.edit), r.op, 'undo');
  return true;
}
export const canUndo = () => !!s && s.histories[variant().id].at > 0;
export const canRedo = () => !!s && s.histories[variant().id].at < s.histories[variant().id].ops.length;
/** To the point after the first `i` ops of the History list (0: as opened). @param {number} i */
export function goto(i) {
  if (!s) return false;
  const v = variant(), h = s.histories[v.id];
  if (!h || !validBase(h.base)) { s.histories[v.id] = newHistory(v.edit); return false; }
  const r = gotoAt(h, i);
  if (!validBase(r.edit)) return false;
  s.histories[v.id] = r.history; const before = v.edit; put(r.edit); tell(diff(before, r.edit), null, 'undo');
  return true;
}
/** The History list: each op's label and time, oldest first; `at` ops applied; `base` the row before them. */
export function history() {
  if (!s) return { items: [], at: 0, base: '' };
  const h = s.histories[variant().id];
  return { ...items(h), base: h.legacy ? [h.legacy.name, h.legacy.val].filter(Boolean).join(' ') : 'Opened' };
}

/** Keeps the Edit as it stands under a name (LR "Snapshots"); at most 50 a variant, the oldest go. Its id. @param {string} name */
export function snapshot(name) {
  if (!s) return '';
  const v = variant(), n = v.snapshots.reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0) + 1, id = `s${n}`;
  const snaps = [...v.snapshots, { id, name: name || `Snapshot ${n}`, created: clock(), edit: v.edit }].slice(-LIMITS.snapshots);
  s.doc = { ...s.doc, variants: s.doc.variants.map((x) => (x === v ? { ...x, snapshots: snaps } : x)) }; s.docDirty = true; later();
  tell([], null, 'ui');
  return id;
}
/** The current variant's snapshots, newest last. */
export const snapshots = () => (s ? variant().snapshots.map(({ id, name, created }) => ({ id, name, created })) : []);
/** Puts a snapshot on: a `replace` op, so Undo comes back. @param {string} id */
export function applySnapshot(id) { const x = s && variant().snapshots.find((y) => y.id === id); return x ? replace(x.edit, `Snapshot · ${x.name}`) : false; }
/** @param {string} id @param {string} [name] renames it; none: deletes it */
export function editSnapshot(id, name) {
  if (!s) return;
  const v = variant(), snaps = name === undefined ? v.snapshots.filter((x) => x.id !== id) : v.snapshots.map((x) => (x.id === id ? { ...x, name } : x));
  s.doc = { ...s.doc, variants: s.doc.variants.map((x) => (x === v ? { ...x, snapshots: snaps } : x)) }; s.docDirty = true; later(); tell([], null, 'ui');
}

/** The variants (virtual copies): id, name, where it came from, when changed, and which is current. */
export const variants = () => (s ? s.doc.variants.map((v) => ({ id: v.id, name: v.name, origin: v.origin, modified: v.modified, current: v.id === /** @type {any} */ (s).doc.current })) : []);
/** A new variant copied from `fromId` (the current one by default), made current. Its id ('' when there are 32). @param {string} [fromId] @param {string} [name] */
export function newVariant(fromId, name) {
  if (!s || s.doc.variants.length >= LIMITS.variants) return '';
  const from = s.doc.variants.find((v) => v.id === fromId) || variant(), n = s.doc.variants.reduce((m, v) => Math.max(m, Number(v.id.slice(1)) || 0), 0) + 1, id = `v${n}`, now = clock();
  s.doc = { ...s.doc, current: id, modified: now, variants: [...s.doc.variants, { id, name: name || `Variant ${n}`, created: now, modified: now, origin: 'copy', edit: from.edit, snapshots: [] }] };
  s.histories[id] = newHistory(from.edit); s.dirty.add(id); s.docDirty = true; later();
  tell(['*'], null, 'open');
  return id;
}
/** Makes another variant current (its own history comes with it). @param {string} id */
export function switchVariant(id) {
  if (!s || s.doc.current === id || !s.doc.variants.some((v) => v.id === id)) return false;
  s.doc = { ...s.doc, current: id }; s.docDirty = true; later(); tell(['*'], null, 'open');
  return true;
}
/** @param {string} id @param {string} name */
export function renameVariant(id, name) {
  if (!s || !name) return;
  s.doc = { ...s.doc, variants: s.doc.variants.map((v) => (v.id === id ? { ...v, name } : v)) }; s.docDirty = true; later(); tell([], null, 'ui');
}
/** Deletes a variant and its history (the owner's choice in the menu); never the last one. @param {string} id */
export function deleteVariant(id) {
  if (!s || s.doc.variants.length < 2 || !s.doc.variants.some((v) => v.id === id)) return false;
  const left = s.doc.variants.filter((v) => v.id !== id);
  s.doc = { ...s.doc, variants: left, current: s.doc.current === id ? left[0].id : s.doc.current }; delete s.histories[id]; s.dirty.delete(id);
  void s.sink?.dropHistory?.(s.doc.photo, id); s.docDirty = true; later(); tell(['*'], null, 'open');
  return true;
}

/** Where a control starts for this photo: its camera/lens start (`start.values`), else the empty edit's (a JPEG's
 * own where it differs). The white balance starts as shot. @param {string} path */
export function startOf(path) {
  const e = s && variant().edit, st = e?.start?.values || {};
  if (path in st) return st[path];
  if (path === 'detail.noise.luma' || path === 'detail.noise.starfish') return e?.start?.noise ?? control(path)?.def;
  return getAt(emptyOf(s?.kind === 'jpeg' ? 'jpeg' : 'raf'), path) ?? controlAt(path)?.def;
}
/** The empty edit of a kind, made once and only read: `startOf` is asked for every control on every change (the tabs'
 * dots, the sections' counts), and making it anew each time was most of a slider move's time on the interface's thread
 * (2026-12-04: 250 of 297 ms a move with the processor slowed four times). */
const empties = /** @type {Map<string, any>} */ (new Map());
const emptyOf = (/** @type {'raf' | 'jpeg'} */ kind) => { let e = empties.get(kind); if (!e) empties.set(kind, (e = emptyEdit(kind))); return e; };
/** Whether a control has moved from where it starts. @param {string} path */
export const edited = (path) => !!s && !Object.is(get(path), startOf(path));
/** Puts controls back where they start, as one op. @param {string[]} paths @param {string} [label] */
export function reset(paths, label = 'Reset') { return batch(paths.map((p) => [p, startOf(p)]), label); }

/** The History as it stands at op `i` (for a preview of a History row without going there). @param {number} i */
export const editAtStep = (i) => {
  if (!s) return null;
  const v = variant(), h = s.histories[v.id];
  if (!h || !validBase(h.base)) return v.edit;
  const e = editAt(h, i);
  return validBase(e) ? e : v.edit;
};

let timer = /** @type {any} */ (0);
const later = () => { if (!timer && s?.sink) timer = setTimeout(() => { timer = 0; flush().catch((err) => events.dispatchEvent(new CustomEvent('unsaved', { detail: err }))); }, 400); };   // 'unsaved': the phone would not keep it (session.js says so on the photo)
/** Whether a change of the open document is owed to the phone. */
export const owed = () => !!s && (s.docDirty || s.dirty.size > 0);
let inFlight = /** @type {Promise<void> | null} */ (null);
/** Writes what is owed now (document + changed variant histories in one atomic transaction via `writeAll` when
 * supported), serialized so concurrent flushes never overlap and edits arriving mid-flush are persisted before
 * resolving. Pass `{ force: true }` (used on `pagehide` / `visibilitychange` hidden) to flush regardless of `hold()`.
 * @param {{ force?: boolean }} [o] */
export async function flush(o = {}) {
  const force = !!o?.force;
  clearTimeout(timer); timer = 0;
  if (inFlight) { await inFlight.catch(() => {}); return flush(o); }
  const st = s;
  if (!st?.sink || (!force && st.sink.hold?.()) || (!st.docDirty && !st.dirty.size)) return;
  const run = (async () => {
    while (st.sink && (force || st !== s || !st.sink.hold?.()) && (st.docDirty || st.dirty.size > 0)) {
      clearTimeout(timer); timer = 0;
      const ids = [...st.dirty]; st.dirty.clear();
      const wroteDoc = st.docDirty; st.docDirty = false;
      try {
        if (wroteDoc && st.sink.writeAll) {
          /** @type {Record<string, History>} */
          const hs = {};
          for (const id of ids) if (st.histories[id]) hs[id] = st.histories[id];
          await st.sink.writeAll(st.doc, hs);
        } else {
          if (wroteDoc) await st.sink.saveDoc(st.doc);
          for (const id of ids) if (st.histories[id]) await st.sink.saveHistory(st.doc.photo, id, st.histories[id]);
        }
      } catch (err) { if (wroteDoc) st.docDirty = true; for (const id of ids) st.dirty.add(id); throw err; }
    }
  })();
  inFlight = run;
  try { await run; } finally { if (inFlight === run) inFlight = null; }
}
const flushLeaving = () => { void flush({ force: true }).catch(() => {}); };
if (typeof addEventListener === 'function') addEventListener('pagehide', flushLeaving);
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushLeaving(); });
}
