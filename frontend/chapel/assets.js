// @ts-check
// The chapel's files (its renders, maps and moves, about 69 MB a release): fetched once through the page's own `get`
// (signed in for the Worker's private store; plain for a prototype) and kept on the phone in Cache Storage,
// under the release of the renders, so a later visit reads them from the phone. A file a newer release did not change
// (the same size and etag in both lists) is moved across on the phone, not fetched again; an older
// release's other files go once it was weighed, and signing out wipes them all (th/session.js keeps no `th-chapel`).

/** @typedef {import('../../shared/contract/api.ts').ChapelReleaseResponse} ChapelReleaseResponse */

const CACHE = 'th-chapel';
/** The waits before asking again for a file or list not had for want of a connection or a Worker able to answer
 * (429, 5xx); any other failure is final, a timeout too. */
const AGAIN_MS = [500, 2000];

/**
 * @param {{ version: string, get: (path: string) => Promise<Blob>,
 *   list?: (release: string) => Promise<ChapelReleaseResponse>, cache?: boolean }} o
 *   `get(path)` fetches one file's bytes by its path in the release (e.g. `room/px.jpg`), or throws; `list(release)`
 *   what a release holds, or throws (`not_found`: no such release); without it nothing is carried
 */
export function createAssets({ version, get, list, cache = true }) {
  const can = cache && typeof caches !== 'undefined';
  /** The key a file is kept under: never fetched, only a name. @param {string} path @param {string} [release] */
  const key = (path, release = version) => new Request(new URL(`/chapel-kept/${release}/${path}`, location.href).href);
  /** @param {Blob} b */
  const kept = (b) => new Response(b, { headers: { 'Content-Type': b.type || 'application/octet-stream' } });
  /** @type {Map<string, Promise<Blob>>} */
  const inflight = new Map();

  /** What older releases kept here hold unchanged in this one (its size, and the releases holding it), and `whole`
   * once each of them was weighed; worked out once.
   * @type {Promise<{ same: Map<string, { size: number, from: string[] }>, whole: boolean }> | undefined} */
  let plan;
  /** @param {Cache} store */
  const planned = (store) =>
    (plan ??= (async () => {
      const same = new Map();
      const older = new Set();
      for (const req of await store.keys()) {
        const r = /^\/chapel-kept\/([^/]+)\//.exec(new URL(req.url).pathname)?.[1];
        if (r && r !== version) older.add(r);
      }
      if (!older.size || !list) return { same, whole: !older.size };
      // a release's files: [] if the bucket has no such release, null if they cannot be had now
      const files = (/** @type {string} */ r) =>
        again(() => list(r)).then(
          (l) => (Array.isArray(l?.files) ? l.files : null),
          (e) => (e?.code === 'not_found' ? [] : null),
        );
      const [now, ...was] = await Promise.all([version, ...older].map(files));
      // without this release's list nothing is carried, and nothing goes
      if (!now?.length) return { same, whole: false };
      const want = new Map(now.map((f) => [f.path, f]));
      [...older].forEach((r, i) => {
        for (const f of was[i] ?? []) {
          const n = want.get(f.path);
          if (n?.etag && n.etag === f.etag && n.size === f.size)
            same.set(f.path, { size: f.size, from: [...(same.get(f.path)?.from ?? []), r] });
        }
      });
      return { same, whole: was.every(Boolean) };
    })().catch(() => ({ same: new Map(), whole: false })));

  /** Moves a file an older release kept here unchanged under this release: its bytes, or null.
   * @param {Cache} store @param {string} path */
  const carryOne = async (store, path) => {
    const s = (await planned(store)).same.get(path);
    if (!s) return null;
    for (const r of s.from) {
      const b = await read(store, key(path, r));
      if (!b || b.size !== s.size) continue; // not here, or short
      // the older copy goes once this one is kept (a full phone keeps it)
      await store
        .put(key(path), kept(b))
        .then(() => store.delete(key(path, r)))
        .catch(() => {});
      return b;
    }
    return read(store, key(path)); // moved meanwhile (a tap and the background pass at once)
  };

  /** One file's bytes, from the phone when it has them. @param {string} path @returns {Promise<Blob>} */
  const blob = (path) => {
    const had = inflight.get(path);
    if (had) return had;
    const p = (async () => {
      const store = can ? await caches.open(CACHE).catch(() => null) : null;
      // (a kept copy that cannot be read is fetched again, and replaced)
      const b = store && ((await read(store, key(path))) ?? (await carryOne(store, path).catch(() => null)));
      if (b) return b;
      const got = await again(() => get(path));
      if (store) await store.put(key(path), kept(got)).catch(() => {});
      return got;
    })();
    // only while it comes: a file's bytes are not held once read (the phone keeps them, not the page)
    inflight.set(path, p);
    p.finally(() => inflight.delete(path)).catch(() => {});
    return p;
  };

  /** Forgets every other release's files. */
  const prune = async () => {
    if (!can) return;
    const store = await caches.open(CACHE);
    const mine = `/chapel-kept/${version}/`;
    for (const req of await store.keys()) if (!new URL(req.url).pathname.startsWith(mine)) await store.delete(req);
  };

  return {
    blob,
    /** @param {string} path */
    json: async (path) => JSON.parse(await (await blob(path)).text()),
    /** @param {string} path */
    bytes: async (path) => new Uint8Array(await (await blob(path)).arrayBuffer()),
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
    /** Moves under this release, as `prefetch` fetches but with no network (so on any connection), each file an
     * older release kept here holds unchanged; then, once each older release was weighed, their other files go.
     * Resolves true once none is left. @param {() => boolean} [go] */
    async carry(go = () => true) {
      const store = can ? await caches.open(CACHE).catch(() => null) : null;
      if (!store) return true;
      const { same, whole } = await planned(store);
      for (const path of same.keys()) {
        if (await store.match(key(path)).catch(() => undefined)) continue;
        await shown();
        await idle();
        if (!go()) return false;
        await carryOne(store, path).catch(() => null);
      }
      if (whole) await prune();
      return whole;
    },
    prune,
  };
}

/** @typedef {ReturnType<typeof createAssets>} Assets */

/** A kept file's bytes, or null. @param {Cache} store @param {Request} req */
const read = (store, req) =>
  store
    .match(req)
    .then((m) => m?.blob() ?? null)
    .catch(() => null);

/** Runs `f`, and again after each of AGAIN_MS while it fails so. @template T @param {() => Promise<T>} f */
async function again(f) {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const { status, name } = /** @type {any} */ (e) ?? {};
      const passing = status ? status === 429 || status >= 500 : name !== 'TimeoutError';
      if (!passing || i >= AGAIN_MS.length) throw e;
      await new Promise((r) => setTimeout(r, AGAIN_MS[i]));
    }
  }
}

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
