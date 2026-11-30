// @ts-check
// The one place the editor opens IndexedDB (docs/design/EDITOR-ARCHITECTURE.md §2.5). `th-editor` is at version 2:
// the upgrade only adds stores, so the legacy ones (`photos`, `edits`) and every record in them stay exactly as they
// were, readable by this release and the one before. The looks' own database (`th-looks`, app/looks.js) is opened here
// too, unchanged at version 1. (engine/profiles.js keeps the engine's own `th-engine` database: not the editor's.)
// Nothing here deletes or rewrites a record: deleting the owner's data needs their word (AGENTS.md).

export const DB = 'th-editor', VERSION = 2, LOOKS_DB = 'th-looks', LOOKS_VERSION = 1;

/** Every store of `th-editor` v2 and how it is keyed (§2.5). `keyPath` absent: the key is given with each put.
 * `photos` and `edits` are version 1's, exactly as store.js made them; the rest are new in version 2.
 * @type {Record<string, IDBObjectStoreParameters>} */
export const STORES = {
  photos: { keyPath: 'id' },        // store.js Photo records
  edits: {},                        // legacy edit records, by photo id (read-only once the edit document lands, never deleted)
  docs: { keyPath: 'photo' },       // PhotoDoc (app/doc/types.js), by its `photo` id
  history: {},                      // History, by `${photo}/${variant}`
  collections: { keyPath: 'id' },   // { id, name, kind: 'manual' | 'smart', ids?, rule?, created }
  styles: { keyPath: 'id' },        // Style (§2.8)
  settings: {},                     // the editor's settings, key → value (§5)
};

/** The upgrade from whatever version the phone has (0: none yet; 1: today's) to 2: each store that is missing is
 * made; one that is there is left alone, records and all. Running it again changes nothing.
 * @param {IDBDatabase} d */
export function upgrade(d) {
  for (const [name, how] of Object.entries(STORES)) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, how);
}

/** Why an open failed while another tab holds the database at its older version (its page has to close first). */
export class Blocked extends Error {
  constructor() { super('The editor is open in another tab with an older version; close it and try again.'); this.name = 'BlockedError'; }
}

let dbP = /** @type {Promise<IDBDatabase> | null} */ (null);
/** `th-editor` at version 2, one connection shared by the page (opened once, again after it is closed). It rejects,
 * and the next call tries afresh, when the upgrade cannot run (another tab holds the old version: `Blocked`) or is
 * aborted (storage full, a store refused): the version stays what it was and nothing has been changed.
 * @param {{ name?: string }} [o] another database name (tests) @returns {Promise<IDBDatabase>} */
export function open(o = {}) {
  if (o.name) return opening(o.name);
  return (dbP ||= opening(DB).then((d) => { const off = () => { dbP = null; }; d.addEventListener('close', off); d.addEventListener('versionchange', off); return d; }, (e) => { dbP = null; throw e; }));
}
/** @param {string} name @returns {Promise<IDBDatabase>} */
function opening(name) {
  return new Promise((res, rej) => {
    let done = false;
    const r = indexedDB.open(name, VERSION);
    r.onupgradeneeded = () => {
      const t = /** @type {IDBTransaction} */ (r.transaction);
      t.onabort = () => { if (!done) { done = true; rej(t.error || new DOMException('The upgrade was not kept.', 'AbortError')); } };
      try { upgrade(r.result); } catch (e) { if (!done) { done = true; rej(e); } t.abort(); }   // (a store refused: none of it kept)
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
