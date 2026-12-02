// @ts-check
// The edit documents on this phone (docs/design/EDITOR-ARCHITECTURE.md §2.5): IndexedDB `th-editor` v2 (app/db.js), store
// `docs` (a PhotoDoc by photo id, without histories) and `history` (a History by `${photo}/${variant}`). A photo whose
// document is not there yet but whose legacy record is (`edits`) is migrated as it opens (migrate.js), the document and
// its histories written in one transaction; the legacy record is only read, never changed or deleted. Every write
// settles with its transaction: a write the phone will not keep (storage full) aborts at the commit, after its request
// succeeded, so success is `complete`, never the request's own success.
import { open as openDb } from '../db.js';
import { fromLegacy } from './migrate.js';
import { emptyDoc, emptyEdit, validate } from './schema.js';
import { sound } from './history.js';
import { hashOf } from './paths.js';

/** @typedef {import('./types.js').PhotoDoc} PhotoDoc @typedef {import('./types.js').History} History @typedef {'raf' | 'jpeg' | 'stack'} Kind */

let dbName = '';
const conns = /** @type {Map<string, Promise<IDBDatabase>>} */ (new Map());
/** Tests use a database of their own name (the same stores, made by db.js). @param {{ name?: string }} o */
export function use(o) { dbName = o.name || ''; }
const db = () => {
  if (!dbName) return openDb();
  if (!conns.has(dbName)) conns.set(dbName, openDb({ name: dbName }).then((d) => { d.addEventListener('close', () => conns.delete(dbName)); return d; }, (e) => { conns.delete(dbName); throw e; }));
  return /** @type {Promise<IDBDatabase>} */ (conns.get(dbName));
};
/** One transaction over `names`: `body` makes its requests (chaining more from their callbacks as it likes) and gives
 * back a function that reads the result once the transaction has completed. Rejects with the reason when it aborts
 * (body threw, a request failed, the phone would not keep it); then nothing of it was written.
 * @template T @param {string[]} names @param {IDBTransactionMode} mode @param {(t: IDBTransaction) => () => T} body @returns {Promise<T>} */
export async function tx(names, mode, body) {
  const d = await db();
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

/** The photo's document and what kind of photo it is. With no document yet: its legacy record migrated (and the result
 * written, document and histories in one transaction), or, never edited, a new document (written with its first
 * change, not now). A stored document is read back into its shape (schema.js `validate`); one past repair is set aside
 * for its legacy record, as if it were not there. @param {string} photo @returns {Promise<{ doc: PhotoDoc, kind: Kind, migrated: boolean, fresh: boolean, errors: string[] }>} */
export async function loadDocAndKind(photo) {
  const got = await tx(['docs', 'photos', 'edits'], 'readonly', (t) => {
    const a = t.objectStore('docs').get(photo), b = t.objectStore('photos').get(photo), c = t.objectStore('edits').get(photo);
    return () => ({ doc: a.result, rec: b.result, legacy: c.result });
  });
  const kind = kindOf(got.rec);
  if (got.doc) {
    const v = validate(got.doc, kind), l = v.doc?.legacy;
    // A document migrated and never changed since, whose legacy record the old editor has changed after (wave 1: the
    // boards still write `edits`), is migrated again: the record is the newer truth. One changed since keeps its own.
    const stale = !!(l && got.legacy && v.doc && v.doc.modified === l.at && hashOf(got.legacy) !== l.hash);
    if (v.ok && v.doc && !stale) return { doc: v.doc, kind, migrated: false, fresh: false, errors: v.errors };
  }
  const m = fromLegacy(got.legacy, kind, { photo });
  if (!m) return { doc: emptyDoc(photo, emptyEdit(kind)), kind, migrated: false, fresh: !got.doc, errors: got.doc ? ['document could not be read: made anew'] : [] };
  await writeAll(m.doc, m.histories);
  return { doc: m.doc, kind, migrated: true, fresh: false, errors: [] };
}
/** The photo's document (§2.8). @param {string} photo */
export const loadDoc = async (photo) => (await loadDocAndKind(photo)).doc;
/** A document and its histories in one transaction: all of it written or none. @param {PhotoDoc} doc @param {Record<string, History>} histories */
export function writeAll(doc, histories) {
  return tx(['docs', 'history'], 'readwrite', (t) => {
    t.objectStore('docs').put(doc);
    for (const [v, h] of Object.entries(histories)) t.objectStore('history').put(h, historyKey(doc.photo, v));
    return () => undefined;
  });
}
/** @param {PhotoDoc} doc */
export const saveDoc = (doc) => tx(['docs'], 'readwrite', (t) => { t.objectStore('docs').put(doc); return () => undefined; });
/** A variant's history (read back into its shape), or null. @param {string} photo @param {string} variant @returns {Promise<History | null>} */
export async function loadHistory(photo, variant) {
  const h = await tx(['history'], 'readonly', (t) => { const r = t.objectStore('history').get(historyKey(photo, variant)); return () => r.result; });
  return h ? sound(h, h.base) : null;
}
/** @param {string} photo @param {string} variant @param {History} h */
export const saveHistory = (photo, variant, h) => tx(['history'], 'readwrite', (t) => { t.objectStore('history').put(h, historyKey(photo, variant)); return () => undefined; });
/** @param {string} photo @param {string} variant */
export const dropHistory = (photo, variant) => tx(['history'], 'readwrite', (t) => { t.objectStore('history').delete(historyKey(photo, variant)); return () => undefined; });
/** What open.js owes, written now (it is open.js's to know what that is). */
export async function flush() { const o = await import('./open.js'); await o.flush(); }

/** Changes a photo's document without opening it (sync, paste on many: §2.7), in one transaction: its document read
 * (or its legacy record migrated, or a new one made), `fn` given it and its current variant's history and returning
 * the new ones (or null: nothing to write), both written. `fn` runs inside the transaction and must not wait on
 * anything. Resolves true when it wrote. @param {string} photo
 * @param {(doc: PhotoDoc, history: History | null, kind: Kind) => null | { doc: PhotoDoc, history: History }} fn */
export function updateDoc(photo, fn) {
  return tx(['docs', 'history', 'photos', 'edits'], 'readwrite', (t) => {
    let wrote = false;
    const docs = t.objectStore('docs'), hs = t.objectStore('history');
    const r = docs.get(photo), p = t.objectStore('photos').get(photo), e = t.objectStore('edits').get(photo);
    e.onsuccess = () => {
      const kind = kindOf(p.result), v = r.result ? validate(r.result, kind) : null;
      /** @type {{ doc: PhotoDoc, histories: Record<string, History> }} */
      let base;
      if (v?.ok && v.doc) base = { doc: v.doc, histories: {} };
      else base = fromLegacy(e.result, kind, { photo }) || { doc: emptyDoc(photo, emptyEdit(kind)), histories: {} };
      const key = historyKey(photo, base.doc.current), hr = hs.get(key);
      hr.onsuccess = () => {
        const h0 = hr.result ? sound(hr.result, hr.result.base) : base.histories[base.doc.current] || null, out = fn(base.doc, h0, kind);
        if (!out) return;
        docs.put(out.doc); hs.put(out.history, key); wrote = true;
        for (const [id, h] of Object.entries(base.histories)) if (id !== base.doc.current) hs.put(h, historyKey(photo, id));   // (a migration's other variants)
      };
    };
    return () => wrote;
  });
}

/** Every stored document, and every history (`history` too when asked): for the backup file. @param {{ history?: boolean }} [o] */
export function everything(o = {}) {
  return tx(['docs', 'history', 'photos', 'styles', 'collections', 'settings'], 'readonly', (t) => {
    const all = (/** @type {string} */ n) => t.objectStore(n).getAll();
    const docs = all('docs'), photos = all('photos'), styles = all('styles'), collections = all('collections'), settingVals = all('settings'), settingKeys = t.objectStore('settings').getAllKeys();
    const hv = o.history ? all('history') : null, hk = o.history ? t.objectStore('history').getAllKeys() : null;
    return () => ({ docs: /** @type {PhotoDoc[]} */ (docs.result), photos: photos.result, styles: styles.result, collections: collections.result,
      settings: Object.fromEntries(settingKeys.result.map((k, i) => [String(k), settingVals.result[i]])),
      histories: hk && hv ? Object.fromEntries(hk.result.map((k, i) => [String(k), hv.result[i]])) : {} });
  });
}
/** Migrates, in the background, every legacy record that has no document yet: `batch` a transaction, waiting on
 * `pause()` between (the Library passes an idle wait). Resolves with how many were migrated.
 * @param {{ batch?: number, pause?: () => Promise<void> }} [o] */
export async function migrateAll(o = {}) {
  const n = o.batch || 20, pause = o.pause || (() => new Promise((r) => setTimeout(r, 0)));
  const ids = await tx(['docs', 'edits'], 'readonly', (t) => {
    const a = t.objectStore('edits').getAllKeys(), b = t.objectStore('docs').getAllKeys();
    return () => { const have = new Set(b.result.map(String)); return a.result.map(String).filter((k) => !have.has(k)); };
  });
  let done = 0;
  for (let i = 0; i < ids.length; i += n) {
    done += await tx(['docs', 'history', 'photos', 'edits'], 'readwrite', (t) => {
      let k = 0;
      for (const id of ids.slice(i, i + n)) {
        const d = t.objectStore('docs').get(id), p = t.objectStore('photos').get(id), e = t.objectStore('edits').get(id);
        e.onsuccess = () => {
          if (d.result) return;   // (made meanwhile, by an open)
          const m = fromLegacy(e.result, kindOf(p.result), { photo: id });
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
