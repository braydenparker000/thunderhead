// @ts-check
// The chapel's files (its renders, maps and moves, about 69 MB a release): fetched once through the page's own `get`
// (signed in for the Worker's private store; plain for a prototype) and kept on the phone in Cache Storage,
// under the release of the renders, so a later visit reads them from the phone. A file a newer release did not change
// (the same size and etag in both lists) is moved across on the phone, not fetched again; an older release's other
// files go once every older release was weighed (never while a list cannot be had) and every unchanged file is kept
// under the newer one (the only copy of one the phone could not move stays), and signing out wipes them all
// (th/session.js keeps no `th-chapel`).

/** @typedef {import('../../shared/contract/api.ts').ChapelReleaseResponse} ChapelReleaseResponse */

const CACHE = 'th-chapel';
/** The waits before asking again for a file or list not had for want of a connection or a Worker able to answer
 * (429, 5xx); any other failure is final, a timeout too. */
const AGAIN_MS = [500, 2000];
/** The longest wait a busy Worker's `retry_after` gets (th/api.js `retryAfter`, seconds); one that asks for longer is
 * taken at its word, and the file or list is given up for now. */
const AGAIN_MAX_MS = 10_000;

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
  /** Whether the phone holds a file under this release. @param {Cache} store @param {string} path */
  const held = (store, path) => store.match(key(path)).then(Boolean, () => false);

  /** What older releases kept here hold unchanged in this one (its size, and the releases holding it), `whole` once
   * each of them was weighed, and `again` when a list could not be had (offline a moment, the Worker busy).
   * @typedef {{ same: Map<string, { size: number, from: string[] }>, whole: boolean, again: boolean }} Plan */
  /** Worked out once, and once more by `carry` if a list could not be had. @type {Promise<Plan> | undefined} */
  let plan;
  let replanned = false;
  /** @param {Cache} store @returns {Promise<Plan>} */
  const planned = (store) =>
    (plan ??= (async () => {
      const same = new Map();
      const older = new Set();
      for (const req of await store.keys()) {
        const r = /^\/chapel-kept\/([^/]+)\//.exec(new URL(req.url).pathname)?.[1];
        if (r && r !== version) older.add(r);
      }
      if (!older.size || !list) return { same, whole: !older.size, again: false };
      // a release's files: [] if the bucket has no such release, null if they cannot be had now
      const files = (/** @type {string} */ r) =>
        again(() => list(r)).then(
          (l) => (Array.isArray(l?.files) ? l.files : null),
          (e) => (e?.code === 'not_found' ? [] : null),
        );
      const [now, ...was] = await Promise.all([version, ...older].map(files));
      const missed = now === null || was.includes(null);
      // without this release's list nothing is carried, and nothing goes
      if (!now?.length) return { same, whole: false, again: missed };
      const want = new Map(now.map((f) => [f.path, f]));
      [...older].forEach((r, i) => {
        for (const f of was[i] ?? []) {
          const n = want.get(f.path);
          if (n?.etag && n.etag === f.etag && n.size === f.size)
            same.set(f.path, { size: f.size, from: [...(same.get(f.path)?.from ?? []), r] });
        }
      });
      return { same, whole: !missed, again: missed };
    })().catch(() => ({ same: new Map(), whole: false, again: true })));

  /** Moves under way, so a tap and the background pass move a file once. @type {Map<string, Promise<Blob | null>>} */
  const moving = new Map();
  /** Moves a file an older release kept here unchanged under this release: its bytes, or null. On a full phone the
   * older copy stays where it is, and its bytes serve. @param {Cache} store @param {string} path */
  const carryOne = (store, path) => {
    const had = moving.get(path);
    if (had) return had;
    const p = (async () => {
      const s = (await planned(store)).same.get(path);
      if (!s) return null;
      for (const r of s.from) {
        const b = await read(store, key(path, r));
        if (!b || b.size !== s.size) continue; // not here, or short
        // the older copy goes once this one is kept
        const moved = await store.put(key(path), kept(b)).then(
          () => true,
          () => false,
        );
        if (moved) await store.delete(key(path, r)).catch(() => {});
        return b;
      }
      return read(store, key(path)); // moved meanwhile (another visit's pass)
    })();
    moving.set(path, p);
    p.finally(() => moving.delete(path)).catch(() => {});
    return p;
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

  /** Forgets every other release's files once each was weighed, but for the only copy of a file this release holds
   * unchanged that is not kept under it yet (a full phone, a pass cut short): that one goes once it has been moved.
   * While a list cannot be had nothing goes: a visit that has them weighs them. Resolves true when nothing older is
   * left. */
  const prune = async () => {
    if (!can) return true;
    const store = await caches.open(CACHE);
    const { same, again: unweighed } = await planned(store);
    if (unweighed) return false;
    let left = 0;
    for (const req of await store.keys()) {
      const [, r, path] = /^\/chapel-kept\/([^/]+)\/(.+)$/.exec(new URL(req.url).pathname) ?? [];
      if (r === version) continue;
      if (r && path && same.get(path)?.from.includes(r) && !(await held(store, path))) left++;
      else await store.delete(req);
    }
    return !left;
  };

  return {
    blob,
    /** @param {string} path */
    json: async (path) => JSON.parse(await (await blob(path)).text()),
    /** @param {string} path */
    bytes: async (path) => new Uint8Array(await (await blob(path)).arrayBuffer()),
    /** Fetches these files one after another in idle moments, never while the page is hidden, and only those
     * the phone lacks, while `go()` says so; stops at a failure (the next visit carries on). Resolves true once
     * the phone holds them all (a full phone that cannot keep one: false). @param {string[]} paths
     * @param {() => boolean} [go] */
    async prefetch(paths, go = () => true) {
      const store = can ? await caches.open(CACHE).catch(() => null) : null;
      for (const p of paths) {
        if (store && (await held(store, p))) continue;
        await shown();
        await idle();
        if (!go()) return false;
        await blob(p);
        if (store && !(await held(store, p))) return false;
      }
      return true;
    },
    /** Moves under this release, as `prefetch` fetches but with no network (so on any connection), each file an
     * older release kept here holds unchanged; then, once each older release was weighed and every such file is
     * kept under this one, their other files go. Resolves true once none is left. A plan made while a list could
     * not be had is made again, once. @param {() => boolean} [go] */
    async carry(go = () => true) {
      const store = can ? await caches.open(CACHE).catch(() => null) : null;
      if (!store) return true;
      let p = await planned(store);
      if (p.again && !replanned) {
        replanned = true;
        plan = undefined;
        p = await planned(store);
      }
      const { same, whole } = p;
      for (const path of same.keys()) {
        if (await held(store, path)) continue;
        await shown();
        await idle();
        if (!go()) return false;
        await carryOne(store, path).catch(() => null);
      }
      // a move a full phone could not keep leaves its older copy, which serves until a later pass moves it
      return whole && prune();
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

/** Runs `f`, and again after each of AGAIN_MS (or as long as a busy Worker asks, if no longer than AGAIN_MAX_MS) while
 * it fails so. @template T @param {() => Promise<T>} f */
async function again(f) {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const { status, name, retryAfter } = /** @type {any} */ (e) ?? {};
      const passing = status ? status === 429 || status >= 500 : name !== 'TimeoutError';
      const asked = (Number(retryAfter) || 0) * 1000;
      if (!passing || i >= AGAIN_MS.length || asked > AGAIN_MAX_MS) throw e;
      await new Promise((r) => setTimeout(r, Math.max(AGAIN_MS[i], asked)));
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
