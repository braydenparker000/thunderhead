// @ts-check
// The Music player's playlists, made from the Thunderhead's home (MUSIC.md §10.2). The player keeps
// them in its own IndexedDB `claude-player`, store `state`, key `pl:<id>`, as `{id, name, ids,
// created, modified}` (frontend/music/src/library/playlists.js), and reads them when it opens; a
// chip to `/music/#pl=<id>` opens that one. A playlist made here carries `made_by: 'thunderhead'`;
// its undo removes it only while the owner hasn't changed it (the player moves `modified` on any
// change).
//
// One job, one playlist: a phone verb whose result did not reach the Worker is handed out again
// (a claim lasts 120 s, up to 3 times; backend/src/areas/verbs/ops.ts), so the playlist a job makes
// is keyed on the job's id (`jobListId`) and a run handed out again answers with the playlist the
// first run made instead of making another. A Music player open in another frame or tab hears of
// each playlist made or removed here on the BroadcastChannel `th-music` (`watchPlaylists`), the
// mechanism home already uses between pages (th/session.js), and reads that one playlist again.

const DB = 'claude-player';
/** The channel an open Music player listens on for playlists made or removed from home. */
export const CHANNEL = 'th-music';

/** The player's database, opened as the player opens it (the same version and stores). @returns {Promise<IDBDatabase>} */
function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      for (const s of ['tracks', 'files', 'art', 'state']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, s === 'tracks' ? { keyPath: 'id' } : undefined);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** @template T @param {(store: IDBObjectStore) => IDBRequest<T>} fn @param {IDBTransactionMode} mode @returns {Promise<T>} */
async function state(fn, mode) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('state', mode);
      const r = fn(tx.objectStore('state'));
      tx.oncomplete = () => resolve(r.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** What this module touches, replaceable in a test (tests/th-music-playlists.test.mjs). */
export const deps = {
  /** @param {string} key @returns {Promise<any>} */
  get: (key) => state((s) => s.get(key), 'readonly'),
  /** @param {string} key @param {unknown} value */
  put: (key, value) => state((s) => s.put(value, key), 'readwrite'),
  /** @param {string} key */
  del: (key) => state((s) => s.delete(key), 'readwrite'),
  now: () => Date.now(),
  /** @returns {{ postMessage(m: unknown): void, close(): void, onmessage?: ((e: MessageEvent) => void) | null } | null} */
  channel: () => (typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null),
};

/** Tells an open Music player that playlist `id` was made or removed here. @param {string} id */
function tell(id) {
  try {
    const c = deps.channel();
    c?.postMessage({ kind: 'playlist', id });
    c?.close();
  } catch {
    // No player to tell: it reads its playlists when it opens.
  }
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');

/** The playlist id a job makes, from the job's (the verb's) id: `th` and its last 16 hex digits, a
 * shape the player's `#pl=` link and the sync take. Null without a job id (a run from a chip). @param {unknown} jobId */
export function jobListId(jobId) {
  const hex = String(jobId ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return hex.length >= 16 ? `th${hex.slice(-16)}` : null;
}

/** @param {{ id: string, ids: string[] }} pl */
const made = (pl) => ({
  ok: /** @type {const} */ (true),
  result: { list_id: pl.id, tracks: pl.ids.length },
  undo: { verb: 'music.delete_playlist', schema: 1, args: { list_id: pl.id } },
});

/** @param {{ name: string, refs: string[] }} args @param {{ id?: string }} [job] the verb being run */
export async function createPlaylist({ name, refs }, job = {}) {
  const keyed = jobListId(job?.id);
  // The same job again (handed out after a lost answer): the playlist its first run made.
  /** @type {{ id: string, ids: string[] } | undefined} */
  const had = keyed ? await deps.get(`pl:${keyed}`) : undefined;
  if (had && Array.isArray(had.ids)) return made(had);
  const now = deps.now();
  const pl = { id: keyed ?? newId(), name, ids: refs.map((r) => r.slice('music:'.length)), created: now, modified: now, made_by: 'thunderhead', ...(keyed ? { job: job.id } : {}) };
  await deps.put(`pl:${pl.id}`, pl);
  tell(pl.id);
  return made(pl);
}

/** @param {{ list_id: string }} args */
export async function deletePlaylist({ list_id }) {
  /** @type {{ made_by?: string, created: number, modified: number } | undefined} */
  const pl = await deps.get(`pl:${list_id}`);
  if (!pl) return { ok: /** @type {const} */ (true), result: {} };
  if (pl.made_by !== 'thunderhead' || pl.modified !== pl.created)
    return { ok: /** @type {const} */ (false), error: { code: 'owner_edited', message: 'the owner has changed this playlist' } };
  await deps.del(`pl:${list_id}`);
  tell(list_id);
  return { ok: /** @type {const} */ (true), result: {} };
}

/**
 * In the Music player: playlist `id` as its storage has it now, into the open player (added,
 * replaced, or gone), posted as a playlist change so the sync sends it on. Others are left as they
 * are. Returns whether anything changed.
 * @param {any} ctx the player's context (`ctx.playlists`) @param {string} id
 */
export async function refreshPlaylist(ctx, id) {
  const P = ctx?.playlists;
  if (!P || typeof id !== 'string' || !/^[a-z0-9]{4,40}$/.test(id)) return false;
  const db = P.library?.db;
  const rec = await (db?.getState ? db.getState(`pl:${id}`) : deps.get(`pl:${id}`)).catch(() => null);
  const local = P.get(id);
  if (rec && rec.id === id && Array.isArray(rec.ids)) {
    if (local && local.modified === rec.modified && local.ids.length === rec.ids.length) return false;
    if (local) Object.assign(local, rec);
    else P.items.push(rec);
    P.changed(local ?? rec);
    return true;
  }
  if (!rec && local) {
    P.items = P.items.filter((/** @type {any} */ p) => p !== local);
    P.changed(local);
    return true;
  }
  return false;
}

let watching = /** @type {ReturnType<typeof deps.channel>} */ (null);
/** In the Music player: listens for playlists made or removed from home while it is open, and
 * reads each one again (Library reads them all only as it starts). Once a page. @param {any} ctx */
export function watchPlaylists(ctx) {
  if (watching) return watching;
  const c = (watching = deps.channel());
  if (!c) return null;
  c.onmessage = (e) => {
    const m = e?.data;
    if (m?.kind === 'playlist' && typeof m.id === 'string') void refreshPlaylist(ctx, m.id);
  };
  return c;
}
