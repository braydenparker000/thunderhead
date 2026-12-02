// @ts-check
// The one place the editor opens IndexedDB (docs/design/EDITOR-ARCHITECTURE.md §2.5). Two databases:
// - `th-editor` stays at version 1, exactly as the release before made it: its stores `photos` (the photo records,
//   still written by app/store.js) and `edits` (the legacy edit records, only read now, to migrate them). It is never
//   upgraded, so an older release (a rollback, or one the service worker kept) opens it with
//   `indexedDB.open('th-editor', 1)` as it always did, and finds every record where it left it.
// - `th-editor-doc` (version 1) holds what is new: the edit documents, their histories, collections, styles, settings,
//   and the documents set aside unread (`unreadable`). An older release never opens it.
// The looks' own database (`th-looks`, app/looks.js) is opened here too, unchanged at version 1. (engine/profiles.js
// keeps the engine's own `th-engine` database: not the editor's.) Nothing here deletes or rewrites a record: deleting
// the owner's data needs their word (AGENTS.md).

export const DB = 'th-editor', VERSION = 1, DOC_DB = 'th-editor-doc', DOC_VERSION = 1, LOOKS_DB = 'th-looks', LOOKS_VERSION = 1;
/** The documents' database that goes with a legacy database's name (`th-editor` → `th-editor-doc`; tests' own names alike). @param {string} name */
export const docName = (name) => `${name}-doc`;

/** `th-editor` v1's stores, exactly as the release before made them. Never changed: an older release opens this database.
 * @type {Record<string, IDBObjectStoreParameters>} */
export const LEGACY_STORES = {
  photos: { keyPath: 'id' },        // store.js Photo records
  edits: {},                        // legacy edit records, by photo id (read-only now, never deleted)
};
/** `th-editor-doc`'s stores and how they are keyed (§2.5). `keyPath` absent: the key is given with each put.
 * @type {Record<string, IDBObjectStoreParameters>} */
export const DOC_STORES = {
  docs: { keyPath: 'photo' },       // PhotoDoc (app/doc/types.js), by its `photo` id
  history: {},                      // History, by `${photo}/${variant}`
  collections: { keyPath: 'id' },   // { id, name, kind: 'manual' | 'smart', ids?, rule?, created }
  styles: { keyPath: 'id' },        // Style (§2.8)
  settings: {},                     // the editor's settings, key → value (§5)
  unreadable: {},                   // a stored document that could not be read, copied here before anything replaced it: { photo, at, hash, errors, doc } by `${photo}/${at}`
};
/** Every store, by name, and which database holds it. */
export const STORES = { ...LEGACY_STORES, ...DOC_STORES };
/** Whether a store is the legacy database's. @param {string} store */
export const isLegacy = (store) => Object.hasOwn(LEGACY_STORES, store);

/** Makes each of `stores` that is missing; one that is there is left alone, records and all. Running it again changes
 * nothing. @param {IDBDatabase} d @param {Record<string, IDBObjectStoreParameters>} [stores] */
export function upgrade(d, stores = DOC_STORES) {
  for (const [name, how] of Object.entries(stores)) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, how);
}

/** Why an open failed while another tab holds the database at its older version (its page has to close first). */
export class Blocked extends Error {
  constructor() { super('The editor is open in another tab with an older version; close it and try again.'); this.name = 'BlockedError'; }
}

const shared = /** @type {Map<string, Promise<IDBDatabase>>} */ (new Map());
/** One connection per database for the page (opened once, again after it is closed). @param {string} key @param {() => Promise<IDBDatabase>} make */
function once(key, make) {
  let p = shared.get(key);
  if (!p) {
    p = make().then((d) => { const off = () => { if (shared.get(key) === p) shared.delete(key); }; d.addEventListener('close', off); d.addEventListener('versionchange', off); return d; }, (e) => { shared.delete(key); throw e; });
    shared.set(key, p);
  }
  return p;
}
/** `th-editor` at version 1 (photos, legacy edits), one connection shared by the page. A database a build of this
 * branch once took past version 1 is opened at the version it has, never lowered or changed.
 * @param {{ name?: string }} [o] another database name (tests) @returns {Promise<IDBDatabase>} */
export function open(o = {}) {
  if (o.name) return legacy(o.name);
  return once(DB, () => legacy(DB));
}
/** `th-editor-doc` (documents, histories, collections, styles, settings), one connection shared by the page. It
 * rejects, and the next call tries afresh, when its upgrade cannot run (another tab holds an older version: `Blocked`)
 * or is aborted (storage full, a store refused): then nothing has been changed.
 * @param {{ name?: string }} [o] the legacy database's name (tests): its documents' database is `docName(name)` @returns {Promise<IDBDatabase>} */
export function openDoc(o = {}) {
  if (o.name) return opening(docName(o.name), DOC_VERSION, DOC_STORES);
  return once(DOC_DB, () => opening(DOC_DB, DOC_VERSION, DOC_STORES));
}
/** @param {string} name */
function legacy(name) {
  return opening(name, VERSION, LEGACY_STORES).catch((e) => {
    if (e?.name !== 'VersionError') throw e;
    return opening(name, undefined, {});   // (already past 1: opened as it is, nothing made)
  });
}
/** @param {string} name @param {number | undefined} version @param {Record<string, IDBObjectStoreParameters>} stores @returns {Promise<IDBDatabase>} */
function opening(name, version, stores) {
  return new Promise((res, rej) => {
    let done = false;
    const r = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    r.onupgradeneeded = () => {
      const t = /** @type {IDBTransaction} */ (r.transaction);
      t.onabort = () => { if (!done) { done = true; rej(t.error || new DOMException('The upgrade was not kept.', 'AbortError')); } };
      try { upgrade(r.result, stores); } catch (e) { if (!done) { done = true; rej(e); } t.abort(); }   // (a store refused: none of it kept)
    };
    r.onblocked = () => { if (!done) { done = true; rej(new Blocked()); } };
    r.onsuccess = () => {
      const d = r.result;
      if (done) { d.close(); return; }   // it was given up as blocked, then went through once the other tab let go: not used
      done = true;
      // A newer version asked for in another tab: this connection steps aside rather than hold that tab up.
      d.addEventListener('versionchange', () => d.close());
      res(d);
    };
    r.onerror = () => { if (!done) { done = true; rej(r.error || new DOMException('The database could not be opened.', 'UnknownError')); } };
  });
}
/** The database that holds `store` (the page's shared connection). @param {string} store */
export const openFor = (store) => (isLegacy(store) ? open() : openDoc());

/** One request in a transaction of its own, settled by the transaction, not by its request: a write the phone will not
 * keep (its storage full) aborts at the commit, after its request succeeded. Resolves on `complete` with the request's
 * result; rejects on `abort` or `error`.
 * @template T @param {IDBDatabase} d @param {string} store @param {(s: IDBObjectStore) => IDBRequest<T>} fn
 * @param {IDBTransactionMode} [mode] @returns {Promise<T>} */
export function request(d, store, fn, mode = 'readonly') {
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), r = fn(t.objectStore(store));
    t.oncomplete = () => res(r.result);
    t.onabort = t.onerror = () => rej(t.error || r.error || new DOMException('The write was not kept.', 'AbortError'));
  });
}

/** The looks' database (`th-looks` v1, its one store `looks` keyed by `id`), a connection of its own each time, as
 * app/looks.js has always opened it (it closes each one when its transaction settles). @returns {Promise<IDBDatabase>} */
export function openLooks() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(LOOKS_DB, LOOKS_VERSION);
    r.onupgradeneeded = () => { r.result.createObjectStore('looks', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
