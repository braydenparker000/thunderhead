// @ts-check
// The space's files (its pictures, the room and its light, about 114 MB): fetched once through the page's own `get`,
// signed in, from the Worker's private store, and kept on the phone in Cache Storage under the release's name, so a
// later visit reads them from the phone. Each world keeps its own in a cache of its own: an older release's files go once
// the new one is whole, another world's are never touched, and a world can be taken off the phone by itself. Signing out
// wipes them all (th/session.js).

const CACHE = 'th-worlds';
/** The look this one took the place of kept its own files under this name: they go. */
const BEFORE = 'th-chapel';
/** The cache a world keeps its files in; the first world, the great room, has the plain name. @param {string} world */
const cacheOf = (world) => (world ? `${CACHE}-${world}` : CACHE);

/**
 * @param {{ version: string, get: (path: string) => Promise<Blob>, cache?: boolean, world?: string,
 *   on?: (type: string, e?: any) => void }} o
 *   `get(path)` fetches one file's bytes by its path in the release (e.g. `room/look.bin`), or throws; `world`: whose files
 *   they are (none: the great room's); `on('full', error)`: the phone would not keep a file
 */
export function createAssets({ version, get, cache = true, world = '', on = () => {} }) {
  const can = cache && typeof caches !== 'undefined';
  const name = cacheOf(world);
  /** The key a file is kept under: never fetched, only a name. @param {string} path */
  const key = (path) => new Request(new URL(`/worlds-kept/${version}/${path}`, location.href).href);
  const open = () => (can ? caches.open(name).catch(() => null) : Promise.resolve(null));
  /** @type {Map<string, Promise<Blob>>} */
  const inflight = new Map();
  /** what is still being put away: true once it is, false when the phone would not have it @type {Map<string, Promise<boolean>>} */
  const putting = new Map();

  /** One file's bytes, from the phone when it has them; else as soon as they are here, and the phone puts them away
   * meanwhile. @param {string} path @returns {Promise<Blob>} */
  const blob = (path) => {
    const had = inflight.get(path);
    if (had) return had;
    const p = (async () => {
      const store = await open();
      const kept = store ? await store.match(key(path)).catch(() => undefined) : undefined;
      if (kept) return kept.blob();
      const b = await get(path);
      if (store) {
        const put = () =>
          store.put(key(path), new Response(b, { headers: { 'Content-Type': b.type || 'application/octet-stream' } }));
        // no room for it: an older release's files make some
        const kept_ = put()
          .catch(() => prune().then(put))
          .then(
            () => true,
            (e) => {
              on('full', e);
              return false;
            },
          )
          .finally(() => putting.delete(path));
        putting.set(path, kept_);
      }
      return b;
    })();
    // only while it comes: a file's bytes are not held once read (the phone keeps them, not the page)
    inflight.set(path, p);
    p.then(() => putting.get(path))
      .finally(() => inflight.delete(path))
      .catch(() => {});
    return p;
  };

  /** Forgets this world's older releases, and the look's before this one. Other worlds' files stay. */
  async function prune() {
    if (!can) return;
    await caches.delete(BEFORE).catch(() => false);
    const store = await caches.open(name);
    const mine = `/worlds-kept/${version}/`;
    for (const req of await store.keys()) if (!new URL(req.url).pathname.startsWith(mine)) await store.delete(req);
  }

  return {
    blob,
    /** Whether the phone holds every one of these files. @param {string[]} paths */
    async kept(paths) {
      const store = await open();
      if (!store) return false;
      for (const p of paths) if (!(await store.match(key(p)))) return false;
      return true;
    },
    /** Fetches these files one after another in idle moments, never while the page is hidden, and only those
     * the phone lacks, while `go()` says so; stops at a failure (the next visit carries on), and at a file the phone
     * will not keep. Resolves true once the phone holds them all. @param {string[]} paths @param {() => boolean} [go] */
    async prefetch(paths, go = () => true) {
      const store = await open();
      if (!store) return false;
      for (const p of paths) {
        if (!putting.has(p)) {
          if (await store.match(key(p)).catch(() => undefined)) continue;
          await shown();
          await idle();
          if (!go()) return false;
          await blob(p);
        }
        if ((await putting.get(p)) === false) return false;
      }
      return true;
    },
    prune,
  };
}
/** @typedef {ReturnType<typeof createAssets>} Assets */

/** The worlds that have files on this phone, and how many bytes each takes.
 * @returns {Promise<{ world: string, bytes: number }[]>} */
export async function worldsKept() {
  const out = [];
  for (const n of typeof caches === 'undefined' ? [] : await caches.keys()) {
    if (n !== CACHE && !n.startsWith(`${CACHE}-`)) continue;
    const store = await caches.open(n);
    let bytes = 0;
    for (const req of await store.keys()) bytes += (await (await store.match(req))?.blob())?.size ?? 0;
    out.push({ world: n.slice(CACHE.length + 1), bytes });
  }
  return out;
}
/** Takes a world's files off the phone; it can be fetched again. @param {string} world */
export const forgetWorld = (world) =>
  typeof caches === 'undefined' ? Promise.resolve(false) : caches.delete(cacheOf(world));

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
