// The one service worker of the shell, scope / (ARCHITECTURE.md §8). stage.mjs writes the build
// number into BUILD; each release is precached whole into the cache th-<BUILD> from
// /precache.json (which leaves out labs and vendor/: site-config.mjs; a file the release
// before has with the same hash is copied from its cache, not fetched), and a new worker waits until the shell says it is a safe moment (§8.3).
// Never touched: the API and every other host, the ported app folders and /assets/ (they keep
// their own service workers), /repair/, and anything that is not a GET. It also shows Web Push notifications
// and makes the editor cross-origin isolated (`isolate`), and sends the
// editor's reports (th/report/send.js).
const BUILD = 0;
const CACHE = `th-${BUILD}`;
const VENDOR = 'th-vendor';
/** Ported apps (P1b) and the old shared files: their own documents, never intercepted. */
const PORTED = ['/music/', '/guitar/', '/podcasts/', '/astra/', '/media/', '/assets/'];
/** Shell routes: a navigation to one of them gets the cached shell (their stubs equal index.html). */
const SHELL = ['/', '/settings/', '/settings/password/', '/settings/agents/', '/settings/devices/', '/settings/memory/', '/settings/photos/', '/settings/workshop/', '/share/'];
/** Read from the network first (3 s), the cache only when offline. config.js is not: the same deploy writes it
 * into the release's precache, so it comes from the release's cache like every other file and a start never
 * waits on the network for it (the update check is sw.js itself, `registration.update()`, th/update.js). */
const FRESH = ['/release.json'];
/** The editor (Photos, `/photos/`) and the engine/self-test pages (`/lab/engine/`, `/lab/selftest/`) are
 * cross-origin isolated so their RAW engines can run threads (PHOTOS.md; SECURITY.md): the page gets COOP
 * and COEP, and the workers it starts (the engine's) COEP. Nothing else does. */
const EDITOR = (/** @type {URL} */ url) => url.pathname === '/lab/engine/' || url.pathname === '/photos/' || url.pathname === '/lab/selftest/';
const ENGINE_WORKERS = /^\/lab\/engine\//;

// The editor's reports go from here (th/report/send.js): when a page asks, and on the browser's own retries (sync).
try { importScripts('/th/report/fields.js', '/th/report/send.js'); } catch { /* a release without them */ }
const report = () => (self.thReportSend ? self.thReportSend().then((r) => { if (r.why === 'not sent') throw new Error('to be tried again'); return r; }) : Promise.resolve(null));
self.addEventListener('sync', (event) => { if (event.tag === 'th-report') event.waitUntil(report()); });
// The phone's data meter (th/data/worker.js): what this worker fetches is counted from its headers and posted to a
// page, a release's files as Updates, everything else by its path (Settings › Data use).
try { importScripts('/th/data/worker.js'); } catch { /* a release without it */ }
/** fetch, counted. @param {RequestInfo} req @param {RequestInit} [init] @param {string} [id] the part, else by its path */
async function net(req, init, id) {
  const r = await fetch(req, init);
  self.thData?.count(id ?? self.thData.partOf(new URL(typeof req === 'string' ? req : req.url, self.location.href).pathname), r);
  return r;
}

const LIST = '/precache.json';
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const res = await net(LIST, { cache: 'no-store' }, 'updates');
    if (!res.ok) throw new Error(`precache.json: ${res.status}`);
    const { build, files } = await res.clone().json();
    // A worker never caches a release other than its own (a deploy still uploading).
    if (build !== BUILD) throw new Error(`precache.json is build ${build}, this worker is ${BUILD}`);
    const cache = await caches.open(CACHE);
    // The newest release before kept whole (its list, put last, says so): a file with the same path and hash is
    // copied from it once its bytes are the listed size; everything else comes from the network.
    const old = (await caches.keys()).filter((n) => /^th-\d+$/.test(n) && n !== CACHE).sort((a, b) => Number(b.slice(3)) - Number(a.slice(3)));
    let from = '', had = new Map();
    for (const n of old) {
      const l = await caches.match(LIST, { cacheName: n });
      if (l) { from = n; had = new Map((await l.json()).files.map((f) => [f.path, f.hash])); break; }
    }
    // Every file fetched is checked against its staged size, so a half-uploaded release fails the
    // install and the old worker keeps serving the old release whole.
    await Promise.all(files.map(async ({ path, size, hash }) => {
      let r = hash && had.get(path) === hash ? await caches.match(`/${path}`, { cacheName: from }) : undefined;
      if (r && (await r.clone().arrayBuffer()).byteLength !== size) r = undefined;
      if (!r) {
        r = await net(`/${path}`, { cache: 'reload' }, 'updates');
        const body = await r.clone().arrayBuffer();
        if (!r.ok || body.byteLength !== size) throw new Error(`/${path}: ${r.status}, ${body.byteLength} of ${size} bytes`);
      }
      await cache.put(`/${path}`, r);
    }));
    await cache.put(LIST, res);   // last: its being there says the release is whole
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Only older releases go; th-vendor and the caches apps make (offline audio, PDFs) stay.
    for (const name of await caches.keys()) if (/^th-\d+$/.test(name) && name !== CACHE) await caches.delete(name);
    // Prune superseded /look/<10-hex>/ bundles from th-vendor (never /look/pictures/ or /vendor/).
    try {
      const theme = await caches.match('/ui/theme.js', { cacheName: CACHE });
      const activeLook = theme ? /const LOOK = '(\/look\/[0-9a-f]{10}\/)';/.exec(await theme.text())?.[1] || '' : '';
      if (activeLook && (await caches.has(VENDOR))) {
        const vc = await caches.open(VENDOR);
        for (const req of await vc.keys()) {
          const p = new URL(req.url).pathname;
          if (/^\/look\/[0-9a-f]{10}\//.test(p) && !p.startsWith(activeLook)) await vc.delete(req);
        }
      }
    } catch {}
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'skipWaiting') self.skipWaiting();
  if (event.data?.type === 'report-send') event.waitUntil(report().catch(() => null));
  // Sign-out: close any personal notifications left in the tray and forget per-client fallback state.
  if (event.data?.k === 'signed_out') {
    fellByClient.clear();
    event.waitUntil(self.registration.getNotifications?.().then((list) => list.forEach((n) => n.close())).catch(() => {}));
  }
  // The editor asks, each time it opens with a signal, to be kept for when there is none.
  if (event.data?.type === 'keepEditor') event.waitUntil(keepEditor().then((r) => r, (e) => ({ kept: false, fetched: 0, why: String(e?.message || e) })).then((r) => event.source?.postMessage({ type: 'editorKept', build: BUILD, ...r })));
});

// The new editor with no signal. Its files (photos/, lab/engine/: 13 MB, most of it the RAW decoder) are not
// precached: every release would fetch them again on every phone. Once the editor has been opened with a
// signal they are kept in th-lab-<BUILD> from /lab/offline.json, which lists each with its size and a hash, so
// a later release fetches only the files that changed and takes the rest from the release before. With no
// signal the editor opens from what is kept, even when that is an older release's (whole, so its files agree).
const LAB = /^\/(photos|lab\/engine)\//, LAB_LIST = '/lab/offline.json', LAB_CACHE = /^th-lab-\d+$/;
/** The newest release whose editor is kept whole, as its cache's name, or ''. */
async function keptLab() {
  const names = (await caches.keys()).filter((n) => LAB_CACHE.test(n)).sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)));
  for (const n of names) if (await caches.match(LAB_LIST, { cacheName: n })) return n;
  return '';
}
async function keepEditor() {
  const name = `th-lab-${BUILD}`;
  if (await caches.match(LAB_LIST, { cacheName: name })) return { kept: true, fetched: 0 };
  const res = await net(LAB_LIST, { cache: 'no-store' }, 'photos');
  if (!res.ok) throw new Error(`${LAB_LIST}: ${res.status}`);
  const list = await res.clone().json();
  if (list.build !== BUILD) throw new Error(`the list is release ${list.build}, this worker is ${BUILD}`);
  const old = await keptLab(), had = old ? await (await caches.match(LAB_LIST, { cacheName: old })).json() : { files: [] };
  const same = new Map(had.files.map((f) => [f.path, f.hash])), cache = await caches.open(name);
  let fetched = 0;
  for (const f of list.files) {
    const key = `/${f.path}`;
    let r = old && same.get(f.path) === f.hash ? await caches.match(key, { cacheName: old }) : undefined;
    if (!r) {
      r = await net(key, { cache: 'reload' }, 'photos');
      const size = (await r.clone().arrayBuffer()).byteLength;
      if (!r.ok || size !== f.size) throw new Error(`${key}: ${r.status}, ${size} of ${f.size} bytes`);
      fetched += size;
    }
    await cache.put(key, r);
  }
  await cache.put(LAB_LIST, res);   // last: its being there says the rest is whole
  for (const n of await caches.keys()) if (LAB_CACHE.test(n) && n !== name) await caches.delete(n);
  return { kept: true, fetched };
}
/** Just after a release, until this release's editor is kept whole: which of its files are the kept release's own,
 * unchanged (the same hash in both lists). Read once from this release's list; a failure is asked again. */
let carried = /** @type {Promise<{ name: string, same: Set<string> } | null> | null} */ (null);
// A signal that connects but carries nothing (a dead cell, a captive Wi-Fi) would hold the editor for ever though a
// whole release of it is kept: the network has LAB_WAIT to answer, then the kept release serves, and once one file of
// a load has come from it the rest of that load does too (`fell`, until the next navigation), so no page runs on two
// releases' files.
const LAB_WAIT = 3000;
/** Kept-release fallback pinned per client id (`resultingClientId` on navigate, `clientId` on subresources) so one
 * tab's slow-network fallback never mixes an older release's files into another tab. */
const fellByClient = new Map();
const setFell = (id, name) => {
  fellByClient.delete(id);
  if (name) {
    fellByClient.set(id, name);
    if (fellByClient.size > 128) fellByClient.delete(fellByClient.keys().next().value);
  }
};
let slowAt = 0;
/** The network's answer, or a failure once LAB_WAIT has passed without one. @param {Promise<Response>} p */
const inTime = (p) => new Promise((res, rej) => {
  let heard = false;
  const t = setTimeout(() => { if (!heard) { slowAt = Date.now(); rej(new Error('the network did not answer in time')); } }, LAB_WAIT);
  p.then((r) => { heard = true; clearTimeout(t); res(r); }, (e) => { heard = true; clearTimeout(t); rej(e); });
});
const carry = () => (carried ||= (async () => {
  const name = await keptLab();
  if (!name || name === `th-lab-${BUILD}`) return null;
  const res = await inTime(net(LAB_LIST, { cache: 'no-store' }, 'photos')), list = res.ok ? await res.json() : null;
  if (list?.build !== BUILD) return null;
  const had = await (await caches.match(LAB_LIST, { cacheName: name })).json(), old = new Map(had.files.map((f) => [f.path, f.hash]));
  return { name, same: new Set(list.files.filter((f) => old.get(f.path) === f.hash).map((f) => `/${f.path}`)) };
})().catch(() => null).then((c) => { if (!c) carried = null; return c; }));
/** One of the editor's files: this release's kept copy; else the kept release's, where the file did not change
 * (a release changes a few of them: the decoder and its threads' files, megabytes, need not come over the network
 * again each time); else the network; else (no signal) the newest kept. */
async function lab(req, path, nav = false, cid = '', childCid = '') {
  const key = path.endsWith('/') ? `${path}index.html` : path;
  if (nav) setFell(cid, '');   // a load of its own: the network is tried again
  const mine = await caches.match(key, { cacheName: `th-lab-${BUILD}` });
  if (mine) return mine;
  const curFell = () => fellByClient.get(cid) || '';
  const pin = (name) => { setFell(cid, name); if (childCid && childCid !== cid) setFell(childCid, name); };
  const kept = async () => { const name = curFell() || (await keptLab()), hit = name ? await caches.match(key, { cacheName: name }) : undefined; if (hit) pin(name); return hit; };
  if (curFell()) { const hit = await kept(); if (hit) return hit; }   // this load came from the kept release: all of it does
  const c = await carry(), same = c?.same.has(key) ? await caches.match(key, { cacheName: c.name }) : undefined;
  if (same) return same;
  // (the keeping may have finished between those two looks: the kept release's cache is gone, and this release's is whole)
  const now = c?.same.has(key) ? await caches.match(key, { cacheName: `th-lab-${BUILD}` }) : undefined;
  if (now) return now;
  if (!c && Date.now() - slowAt < LAB_WAIT * 2) { const hit = await kept(); if (hit) return hit; }   // the list just went unanswered: the network is not tried again for each file
  // The wait is cut short only where a kept release could serve instead: with none (a first open, the keeping off), a
  // slow network is still the only way to the editor, and is waited for as any page's is.
  const stand = curFell() || (await keptLab());
  try {
    return await (stand ? inTime(net(req)) : net(req));
  } catch (e) {
    const hit = await kept();
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (PORTED.some((p) => path === p.slice(0, -1) || path.startsWith(p))) return;
  // Repair (repair/repair.js) must work when this worker's cached release does not: never answered here.
  if (path === '/repair' || path.startsWith('/repair/')) return;
  const cid = req.mode === 'navigate' ? (event.resultingClientId || event.clientId || '') : (event.clientId || '');
  const childCid = req.destination === 'worker' ? (event.resultingClientId || '') : '';
  if (req.mode === 'navigate') { event.respondWith(EDITOR(url) ? isolate(LAB.test(path) ? lab(req, path, true, cid) : page(req, path), true) : page(req, path)); return; }
  if (req.destination === 'worker' && ENGINE_WORKERS.test(path)) { event.respondWith(isolate(LAB.test(path) ? lab(req, path, false, cid, childCid) : cached(req, path), false)); return; }
  if (FRESH.includes(path)) { event.respondWith(fresh(req, path)); return; }
  if (path.startsWith('/vendor/') || path.startsWith('/look/')) { event.respondWith(vendor(req)); return; }   // look/<hash>/: scripts/look-config.mjs
  event.respondWith(LAB.test(path) ? lab(req, path, false, cid, childCid) : cached(req, path));
});

/** The same response with COEP (and COOP for a page) added. @param {Promise<Response>} pending @param {boolean} doc */
async function isolate(pending, doc) {
  const res = await pending;
  if (res.type === 'opaque' || res.type === 'opaqueredirect' || res.status < 200) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  if (doc) headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The cached copy of a precached file, else the network. */
async function cached(req, path) {
  const hit = await caches.match(path, { cacheName: CACHE });
  return hit ?? net(req);
}

/** A navigation: shell routes get the shell; a precached page (/signin/) its own copy; anything
 * the release doesn't know (an app added later, a typo) goes to the network as usual. */
async function page(req, path) {
  const dir = path.endsWith('/') ? path : `${path}/`;
  const key = SHELL.includes(dir) ? '/index.html' : `${dir}index.html`;
  const hit = await caches.match(key, { cacheName: CACHE });
  if (hit) return hit;
  return net(req);
}

async function fresh(req, path) {
  try {
    const res = await net(req, { signal: AbortSignal.timeout(3000) });
    if (res.ok) (await caches.open(CACHE)).put(path, res.clone());
    return res;
  } catch (e) {
    const hit = await caches.match(path, { cacheName: CACHE });
    if (hit) return hit;
    throw e;
  }
}

/** Vendor paths carry their version, so a cached copy never goes stale. */
async function vendor(req) {
  const cache = await caches.open(VENDOR);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await net(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

// Web Push (SECURITY.md §10): a push carries only a kind and an id; its words come from the API
// with this phone's own session, else a line that says nothing. Every push shows a notification;
// a tap opens its place on this site (Home, the device list) in an open window if there is one.
const PUSH_ID = /^[A-Za-z0-9_-]{8,64}$/;

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let msg = null;
    try {
      msg = event.data?.json() ?? null;
    } catch {}
    let words = { title: 'Thunderhead', body: 'Thunderhead has something for you.', url: '/' };
    try {
      const [token, api] = await Promise.all([session(), apiOrigin()]);
      if (token && api && PUSH_ID.test(msg?.id ?? '')) {
        const r = await fetch(`${api}/v1/push/items/${msg.id}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (r.ok) words = await r.json();
      }
    } catch {}
    await self.registration.showNotification(words.title, {
      body: words.body,
      tag: msg?.id,
      icon: '/ui/app-icon-192.png',
      data: { url: words.url },
    });
  })());
});

// The push service replaced or dropped this phone's subscription: subscribe again with the same key and send
// the new one to the Worker with this phone's session, as th/push/phone.js does, so pushes keep arriving.
self.addEventListener('pushsubscriptionchange', (event) => event.waitUntil((async () => {
  const key = event.oldSubscription?.options?.applicationServerKey;
  const sub = event.newSubscription ?? (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
  const [token, api] = await Promise.all([session(), apiOrigin()]);
  if (!sub || !token || !api) return;
  const j = sub.toJSON();
  await fetch(`${api}/v1/push/subscription`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: j.endpoint, keys: { p256dh: j.keys?.p256dh, auth: j.keys?.auth } }),
    cache: 'no-store',
  });
})()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openAt(event.notification.data?.url || '/'));
});

/** Home's own places: home and the pages it opens itself by their routes (apps/home/boot.js ROUTES). */
const HOME = ['/', '/settings/password/', '/settings/agents/', '/settings/devices/', '/settings/memory/',
  '/settings/photos/', '/settings/workshop/'];

/** A place on this site, in an open window if there is one: the window itself, never an app's frame inside home
 * (th/island), where a place loaded would end its music. Home's own places open in home as it is, which says so
 * (apps/home/boot.js), so what plays in its island plays on; anything else, or home silent for 1.5 s, loads there.
 * @param {string} at */
async function openAt(at) {
  const asked = new URL(at, self.location.origin);
  const url = asked.origin === self.location.origin ? asked.href : `${self.location.origin}/`;
  const windows = await self.clients.matchAll({ type: 'window' });
  const open = windows.find((c) => c.frameType !== 'nested' && new URL(c.url).origin === self.location.origin);
  if (!open) return self.clients.openWindow(url);
  await open.focus();
  const home = HOME.includes(new URL(open.url).pathname), to = new URL(url);
  if (open.url === url) {
    if (home) open.postMessage({ type: 'th-notify', how: 'focus' });
    return;
  }
  const route = home && HOME.includes(to.pathname) && !to.search && !to.hash;
  if (route && (await ask(open, { type: 'th-route', path: to.pathname }, 1500))) return;
  // (home's flight recorder hears first, a moment at most)
  if (home) await ask(open, { type: 'th-notify', how: 'navigate' }, 300);
  await open.navigate(url).catch(() => {});
}

/** Says `message` to a window with a port for its answer: whether it answered that it did, within `ms`.
 * @param {WindowClient} c @param {object} message @param {number} ms */
function ask(c, message, ms) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const done = (/** @type {boolean} */ ok) => {
      clearTimeout(timer);
      port1.close();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), ms);
    port1.onmessage = (e) => done(e.data?.ok === true);
    try {
      c.postMessage(message, [port2]);
    } catch {
      done(false);
    }
  });
}

/** One request on a database's `kv` store as th/idb.js keeps it, never creating it; its result,
 * or null when there is none. @param {string} name @param {IDBTransactionMode} mode @param {(s: IDBObjectStore) => IDBRequest} run */
function kv(name, mode, run) {
  return new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(name);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => req.transaction.abort();
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const t = db.transaction('kv', mode);
        const r = run(t.objectStore('kv'));
        t.oncomplete = () => resolve(r.result ?? null);
        t.onerror = t.onabort = () => resolve(null);
      } catch {
        resolve(null);
      } finally {
        db.close();
      }
    };
  });
}

/** The session's token from IndexedDB `th-auth`, as the shell keeps it; null when signed out. */
async function session() {
  const s = await kv('th-auth', 'readonly', (store) => store.get('session'));
  return typeof s?.token === 'string' ? s.token : null;
}

/** The API's address from this site's config.js (cached release first so push alerts survive a site outage), or ''. */
async function apiOrigin() {
  const res = (await caches.match('/config.js', { cacheName: CACHE })) ?? (await fetch('/config.js', { cache: 'no-cache' }));
  const text = await res.text();
  const m = /CONFIG = (\{.*\});/.exec(text);
  return m ? String(JSON.parse(m[1]).api || '') : '';
}
