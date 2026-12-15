// @ts-check
// The chapel's files (its renders, maps and moves, about 63 MB): fetched once through the page's own `get`
// (signed in for the Worker's private store; plain for a prototype) and kept on the phone in Cache Storage,
// under the release of the renders, so a later visit reads them from the phone. An older release's files go
// once the new one is whole, and signing out wipes them all (th/session.js keeps no `th-chapel` cache).

const CACHE = 'th-chapel';

/**
 * @param {{ version: string, get: (path: string) => Promise<Blob>, cache?: boolean }} o
 *   `get(path)` fetches one file's bytes by its path in the release (e.g. `room/px.jpg`), or throws
 */
export function createAssets({ version, get, cache = true }) {
  const can = cache && typeof caches !== 'undefined';
  /** The key a file is kept under: never fetched, only a name. @param {string} path */
  const key = (path) => new Request(new URL(`/chapel-kept/${version}/${path}`, location.href).href);
  /** @type {Map<string, Promise<Blob>>} */
  const inflight = new Map();

  /** One file's bytes, from the phone when it has them. @param {string} path @returns {Promise<Blob>} */
  const blob = (path) => {
    const had = inflight.get(path);
    if (had) return had;
    const p = (async () => {
      const store = can ? await caches.open(CACHE).catch(() => null) : null;
      const kept = store ? await store.match(key(path)).catch(() => undefined) : undefined;
      if (kept) return kept.blob();
      const b = await get(path);
      if (store)
        await store
          .put(key(path), new Response(b, { headers: { 'Content-Type': b.type || 'application/octet-stream' } }))
          .catch(() => {});
      return b;
    })();
    // only while it comes: a file's bytes are not held once read (the phone keeps them, not the page)
    inflight.set(path, p);
    p.finally(() => inflight.delete(path)).catch(() => {});
    return p;
  };

  return {
    blob,
    /** @param {string} path */
    json: async (path) => JSON.parse(await (await blob(path)).text()),
    /** @param {string} path */
    bytes: async (path) => new Uint8Array(await (await blob(path)).arrayBuffer()),
    /** Whether the phone holds every one of these files. @param {string[]} paths */
    async kept(paths) {
      if (!can) return false;
      const store = await caches.open(CACHE);
      for (const p of paths) if (!(await store.match(key(p)))) return false;
      return true;
    },
    /** Fetches these files one after another in idle moments, never while the page is hidden, and only those
     * the phone lacks, while `go()` says so; stops at a failure (the next visit carries on). Resolves true once
     * the phone holds them all. @param {string[]} paths @param {() => boolean} [go] */
    async prefetch(paths, go = () => true) {
      const store = can ? await caches.open(CACHE).catch(() => null) : null;
      for (const p of paths) {
        if (store && (await store.match(key(p)).catch(() => undefined))) continue;
        await shown();
        await idle();
        if (!go()) return false;
        await blob(p);
      }
      return true;
    },
    /** Forgets every other release's files. */
    async prune() {
      if (!can) return;
      const store = await caches.open(CACHE);
      const mine = `/chapel-kept/${version}/`;
      for (const req of await store.keys()) if (!new URL(req.url).pathname.startsWith(mine)) await store.delete(req);
    },
  };
}

/** @typedef {ReturnType<typeof createAssets>} Assets */

const idle = () =>
  new Promise((r) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(r, { timeout: 3000 }) : setTimeout(r, 50),
  );
const shown = () =>
  new Promise((r) => {
    if (!document.hidden) return r(undefined);
    document.addEventListener('visibilitychange', function wait() {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', wait);
      r(undefined);
    });
  });
