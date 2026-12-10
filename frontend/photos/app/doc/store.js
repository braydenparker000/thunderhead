// @ts-check
// The edit documents on this phone (docs/design/EDITOR-ARCHITECTURE.md §2.5): IndexedDB `th-editor-doc` (app/db.js),
// store `docs` (a PhotoDoc by photo id, without histories) and `history` (a History by `${photo}/${variant}`). The
// photos' records and their legacy edits stay in `th-editor` v1 (`photos`, `edits`), where the release before keeps
// them: they are only read here. A photo whose document is not there yet but whose legacy record is is migrated as it
// opens (migrate.js), the document and its histories written in one transaction; the legacy record is never changed or
// deleted. A stored document that cannot be read is copied to `unreadable` before anything is written over it; one
// made by a newer version (`schema` above ours) is never written over: the photo opens read-only. Every write settles
// with its transaction: a write the phone will not keep (storage full) aborts at the commit, after its request
// succeeded, so success is `complete`, never the request's own success.
import { open as openLegacy, openDoc, isLegacy } from '../db.js';
import { fromLegacy } from './migrate.js';
import { SCHEMA, emptyDoc, emptyEdit, validate } from './schema.js';
import { sound } from './history.js';
import { hashOf } from './paths.js';
import { isVisit } from '../visit.js';

/** @typedef {import('./types.js').PhotoDoc} PhotoDoc @typedef {import('./types.js').History} History @typedef {'raf' | 'jpeg' | 'stack'} Kind */

let dbName = '';
const conns = /** @type {Map<string, Promise<IDBDatabase>>} */ (new Map());
/** Tests use databases of their own name (`name` for the legacy stores, db.js `docName(name)` for the rest, the same
 * stores, made by db.js). @param {{ name?: string }} o */
export function use(o) { dbName = o.name || ''; }
/** @param {boolean} legacy */
const db = (legacy) => {
  if (!dbName) return legacy ? openLegacy() : openDoc();
  const key = `${legacy ? 'l' : 'd'}:${dbName}`;
  if (!conns.has(key)) conns.set(key, (legacy ? openLegacy : openDoc)({ name: dbName }).then((d) => { d.addEventListener('close', () => conns.delete(key)); return d; }, (e) => { conns.delete(key); throw e; }));
  return /** @type {Promise<IDBDatabase>} */ (conns.get(key));
};
/** One transaction over `names` (all in one database: the legacy `photos`/`edits`, or the documents' stores): `body`
 * makes its requests (chaining more from their callbacks as it likes) and gives back a function that reads the result
 * once the transaction has completed. Rejects with the reason when it aborts (body threw, a request failed, the phone
 * would not keep it); then nothing of it was written.
 * @template T @param {string[]} names @param {IDBTransactionMode} mode @param {(t: IDBTransaction) => () => T} body @returns {Promise<T>} */
export async function tx(names, mode, body) {
  const legacy = names.every(isLegacy);
  if (!legacy && names.some(isLegacy)) throw new TypeError(`${names.join(', ')}: not one database (photos and edits are th-editor's alone)`);
  const d = await db(legacy);
  return new Promise((res, rej) => {
    const t = d.transaction(names, mode);
    let read = /** @type {() => T} */ (() => /** @type {any} */ (undefined)), failed = /** @type {unknown} */ (null);
    t.oncomplete = () => { try { res(read()); } catch (e) { rej(e); } };
    t.onabort = () => rej(failed || t.error || new DOMException('The write was not kept.', 'AbortError'));
    try { read = body(t); } catch (e) { failed = e; try { t.abort(); } catch { /* already finishing */ } }
  });
}
const kindOf = (/** @type {any} */ p) => /** @type {Kind} */ (p?.kind === 'jpeg' || p?.kind === 'stack' ? p.kind : 'raf');
export const historyKey = (/** @type {string} */ photo, /** @type {string} */ variant) => `${photo}/${variant}`;
/** Whether a stored document was made by a newer version of the editor than this one (never written over). @param {any} d */
export const newer = (d) => !!d && typeof d === 'object' && typeof d.schema === 'number' && d.schema > SCHEMA;
/** A photo's record and its legacy edit, from `th-editor` (read only). @param {string[]} ids @returns {Promise<Map<string, { rec: any, legacy: any }>>} */
function legacyOf(ids) {
  return tx(['photos', 'edits'], 'readonly', (t) => {
    const got = ids.map((id) => [id, t.objectStore('photos').get(id), t.objectStore('edits').get(id)]);
    return () => new Map(got.map(([id, p, e]) => [/** @type {string} */ (id), { rec: /** @type {IDBRequest} */ (p).result, legacy: /** @type {IDBRequest} */ (e).result }]));
  });
}
/** Copies a stored document that could not be read to `unreadable` (`${photo}/${at}`), in transaction `t`, unless the
 * same one is there already. @param {IDBTransaction} t @param {string} photo @param {any} raw @param {string[]} errors @param {number} at */
function setAside(t, photo, raw, errors, at) {
  const s = t.objectStore('unreadable'), hash = hashOf(raw), q = s.getAll(IDBKeyRange.bound(`${photo}/`, `${photo}/\uffff`));
  q.onsuccess = () => { if (!q.result.some((x) => x?.hash === hash)) s.put({ photo, at, hash, errors, doc: raw }, `${photo}/${at}`); };
}
/** What was set aside of a photo (oldest first). @param {string} photo */
export const unreadable = (photo) => tx(['unreadable'], 'readonly', (t) => { const q = t.objectStore('unreadable').getAll(IDBKeyRange.bound(`${photo}/`, `${photo}/\uffff`)); return () => q.result; });

/** The photo's document and what kind of photo it is. With no document yet: its legacy record migrated (and the result
 * written, document and histories in one transaction), or, never edited, a new document (written with its first
 * change, not now). A stored document is read back into its shape (schema.js `validate`); one past repair is first
 * copied to `unreadable`, then set aside for its legacy record, as if it were not there. One made by a newer version
 * (or one that could not be copied aside) is never written over: the photo opens with its legacy or a new edit and
 * `readOnly` true; the caller writes nothing (open.js keeps it in memory) and says so.
 * @param {string} photo @returns {Promise<{ doc: PhotoDoc, kind: Kind, migrated: boolean, fresh: boolean, readOnly: boolean, errors: string[] }>} */
export async function loadDocAndKind(photo) {
  const [old, stored] = await Promise.all([legacyOf([photo]), tx(['docs'], 'readonly', (t) => { const a = t.objectStore('docs').get(photo); return () => a.result; })]);
  const { rec, legacy } = /** @type {{ rec: any, legacy: any }} */ (old.get(photo)), kind = kindOf(rec);
  let readOnly = false, errors = /** @type {string[]} */ ([]);
  if (stored) {
    const v = validate(stored, kind), l = v.doc?.legacy;
    // A document migrated and never changed since, whose legacy record the old editor has changed after (wave 1: the
    // boards still write `edits`), is migrated again: the record is the newer truth. One changed since keeps its own.
    const stale = !!(l && legacy && v.doc && v.doc.modified === l.at && hashOf(legacy) !== l.hash);
    if (v.ok && v.doc && !stale) return { doc: v.doc, kind, migrated: false, fresh: false, readOnly: false, errors: v.errors };
    if (newer(stored)) { readOnly = true; errors = [`document: made by a newer version (schema ${stored.schema}): opened read-only, nothing saved over it`]; }
    else if (!v.ok) {
      errors = [...v.errors, 'document could not be read: copied to unreadable, made anew'];
      try { await tx(['unreadable'], 'readwrite', (t) => { setAside(t, photo, stored, v.errors, Date.now()); return () => undefined; }); }
      catch { readOnly = true; errors.push('it could not be copied aside: opened read-only'); }
    }
  }
  const m = fromLegacy(legacy, kind, { photo });
  if (!m) return { doc: emptyDoc(photo, emptyEdit(kind)), kind, migrated: false, fresh: !stored, readOnly, errors };
  if (!readOnly) await writeAll(m.doc, m.histories);
  return { doc: m.doc, kind, migrated: !readOnly, fresh: false, readOnly, errors };
}
/** The photo's document (§2.8). @param {string} photo */
export const loadDoc = async (photo) => (await loadDocAndKind(photo)).doc;
/** A document and its histories in one transaction: all of it written or none. @param {PhotoDoc} doc @param {Record<string, History>} histories */
export function writeAll(doc, histories) {
  if (isVisit(doc.photo)) return Promise.resolve();   // (a photo open for a look only, app/visit.js: nothing written)
  return tx(['docs', 'history'], 'readwrite', (t) => {
    t.objectStore('docs').put(doc);
    for (const [v, h] of Object.entries(histories)) t.objectStore('history').put(h, historyKey(doc.photo, v));
    return () => undefined;
  });
}
/** @param {PhotoDoc} doc */
export const saveDoc = (doc) => (isVisit(doc.photo) ? Promise.resolve() : tx(['docs'], 'readwrite', (t) => { t.objectStore('docs').put(doc); return () => undefined; }));
const validBase = (/** @type {any} */ b) => !!b && typeof b === 'object' && !Array.isArray(b) && !!b.light && typeof b.light === 'object' && !!b.wb && typeof b.wb === 'object';
/** A variant's history (read back into its shape), or null (or fresh history over `fallback` when stored base is corrupt).
 * @param {string} photo @param {string} variant @param {import('./types.js').Edit} [fallback] @returns {Promise<History | null>} */
export async function loadHistory(photo, variant, fallback) {
  const h = await tx(['history'], 'readonly', (t) => { const r = t.objectStore('history').get(historyKey(photo, variant)); return () => r.result; });
  if (!h || typeof h !== 'object') return null;
  if (!validBase(h.base)) return fallback ? sound(null, fallback) : null;
  return sound(h, h.base);
}
/** @param {string} photo @param {string} variant @param {History} h */
export const saveHistory = (photo, variant, h) => (isVisit(photo) ? Promise.resolve() : tx(['history'], 'readwrite', (t) => { t.objectStore('history').put(h, historyKey(photo, variant)); return () => undefined; }));
/** @param {string} photo @param {string} variant */
export const dropHistory = (photo, variant) => (isVisit(photo) ? Promise.resolve() : tx(['history'], 'readwrite', (t) => { t.objectStore('history').delete(historyKey(photo, variant)); return () => undefined; }));
/** What open.js owes, written now (it is open.js's to know what that is). */
export async function flush() { const o = await import('./open.js'); await o.flush(); }

/** Changes a photo's document without opening it (sync, paste on many: §2.7), in one transaction: its document read
 * (or its legacy record migrated, or a new one made), `fn` given it and its current variant's history and returning
 * the new ones (or null: nothing to write), both written. `fn` runs inside the transaction and must not wait on
 * anything. Resolves true when it wrote. A stored document that cannot be read is copied to `unreadable` in the same
 * transaction first; one made by a newer version is left alone and this rejects (the caller counts the photo as not
 * done). @param {string} photo
 * @param {(doc: PhotoDoc, history: History | null, kind: Kind) => null | { doc: PhotoDoc, history: History }} fn */
export async function updateDoc(photo, fn) {
  const { rec, legacy } = /** @type {{ rec: any, legacy: any }} */ ((await legacyOf([photo])).get(photo)), kind = kindOf(rec);
  return tx(['docs', 'history', 'unreadable'], 'readwrite', (t) => {
    let wrote = false, refused = false;
    const docs = t.objectStore('docs'), hs = t.objectStore('history'), r = docs.get(photo);
    r.onsuccess = () => {
      const v = r.result ? validate(r.result, kind) : null;
      if (newer(r.result)) { refused = true; return; }
      if (v && !v.ok) setAside(t, photo, r.result, v.errors, Date.now());
      /** @type {{ doc: PhotoDoc, histories: Record<string, History> }} */
      let base;
      if (v?.ok && v.doc) base = { doc: v.doc, histories: {} };
      else base = fromLegacy(legacy, kind, { photo }) || { doc: emptyDoc(photo, emptyEdit(kind)), histories: {} };
      const key = historyKey(photo, base.doc.current), hr = hs.get(key);
      hr.onsuccess = () => {
        const curV = base.doc.variants.find((x) => x.id === base.doc.current) || base.doc.variants[0];
        const h0 = hr.result && validBase(hr.result.base) ? sound(hr.result, curV.edit) : base.histories[base.doc.current] || null, out = fn(base.doc, h0, kind);
        if (!out) return;
        docs.put(out.doc); hs.put(out.history, key); wrote = true;
        for (const [id, h] of Object.entries(base.histories)) if (id !== base.doc.current) hs.put(h, historyKey(photo, id));   // (a migration's other variants)
      };
    };
    return () => { if (refused) throw new Error('This photo was edited by a newer version; it was not changed here.'); return wrote; };
  });
}

/** Every stored document, and every history (`history` too when asked): for the backup file. The photos' records are
 * read from `th-editor`, the rest from `th-editor-doc`. @param {{ history?: boolean }} [o] */
export async function everything(o = {}) {
  const photos = await tx(['photos'], 'readonly', (t) => { const q = t.objectStore('photos').getAll(); return () => q.result; });
  const rest = await tx(['docs', 'history', 'styles', 'collections', 'settings'], 'readonly', (t) => {
    const all = (/** @type {string} */ n) => t.objectStore(n).getAll();
    const docs = all('docs'), styles = all('styles'), collections = all('collections'), settingVals = all('settings'), settingKeys = t.objectStore('settings').getAllKeys();
    const hv = o.history ? all('history') : null, hk = o.history ? t.objectStore('history').getAllKeys() : null;
    return () => ({ docs: /** @type {PhotoDoc[]} */ (docs.result), styles: styles.result, collections: collections.result,
      settings: Object.fromEntries(settingKeys.result.map((k, i) => [String(k), settingVals.result[i]])),
      histories: hk && hv ? Object.fromEntries(hk.result.map((k, i) => [String(k), hv.result[i]])) : {} });
  });
  return { ...rest, photos };
}
/** Migrates, in the background, every legacy record that has no document yet: `batch` a transaction, waiting on
 * `pause()` between (the Library passes an idle wait). A stored document is never written over here. Resolves with
 * how many were migrated. @param {{ batch?: number, pause?: () => Promise<void> }} [o] */
export async function migrateAll(o = {}) {
  const n = o.batch || 20, pause = o.pause || (() => new Promise((r) => setTimeout(r, 0)));
  const keys = await tx(['edits'], 'readonly', (t) => { const a = t.objectStore('edits').getAllKeys(); return () => a.result.map(String); });
  const have = await tx(['docs'], 'readonly', (t) => { const b = t.objectStore('docs').getAllKeys(); return () => new Set(b.result.map(String)); });
  const ids = keys.filter((k) => !have.has(k));
  let done = 0;
  for (let i = 0; i < ids.length; i += n) {
    const part = ids.slice(i, i + n), old = await legacyOf(part);
    done += await tx(['docs', 'history'], 'readwrite', (t) => {
      let k = 0;
      for (const id of part) {
        const d = t.objectStore('docs').getKey(id);
        d.onsuccess = () => {
          if (d.result !== undefined) return;   // (made meanwhile, by an open)
          const { rec, legacy } = /** @type {{ rec: any, legacy: any }} */ (old.get(id)), m = fromLegacy(legacy, kindOf(rec), { photo: id });
          if (!m) return;
          t.objectStore('docs').put(m.doc);
          for (const [v, h] of Object.entries(m.histories)) t.objectStore('history').put(h, historyKey(id, v));
          k++;
        };
      }
      return () => k;
    });
    if (i + n < ids.length) await pause();
  }
  return done;
}
