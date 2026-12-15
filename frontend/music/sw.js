// Service worker: keeps the app's own files available offline. Online they
// come from the network (the browser's HTTP cache revalidates them), so the
// page always runs one consistent version of its modules, the audio engine's
// worklet included; the copies kept here serve the app when the network
// fails. After a failure the copies serve at once for a while, so a bad
// network costs one wait per launch, not one per module. Covers and the
// library index are never cached here; they stay with the Worker and the
// page's own storage.
//
// Song heads (library/heads.js): the page keeps the first seconds of the next
// songs (and the end of an Ogg file, which the decoder reads for the length)
// in their own cache. A song's range request that a head or tail covers is
// answered from it, as much as it holds; the rest of the song comes from the
// network as usual. Requests a head does not cover are not touched, so the
// browser's own retries keep working, except that a total in the network's
// answer that is not the head's (the file replaced under the same address)
// drops the head.
// The app's files kept whole for their release (th/music/release.js): once a page has started from a
// complete kept set, each open (home's frame of the player too: openPage) takes the page and every file
// from it at once, with no request; the site's release is asked in the background, and a new one is
// saved whole for the next open. Without a usable kept set (none yet, a week old, one a page did not
// start from, an incomplete one), the page comes from the network as described above and each open
// asks for the release, whose files then come from its set; a new release, no signal or a cache error
// take the way described above.
// P5 data move (MIGRATION.md §7 step 5): the library's requests are answered from the new Worker. The old Worker's origin
// is only the name they and the offline copies carry: every request to it is answered here, none leaves the phone (§8).
importScripts('/th/music/bridge.js');
try { importScripts('/th/music/release.js'); } catch { /* without it, every file asks the network as before */ }
// Downloads (owner, 2026-11-26): songs, playlists and albums saved to the phone's Downloads, streamed from here; their
// route below. Loaded after the bridge, whose answer fetches each song.
try { importScripts('/th/music/downloads.js'); } catch { /* without it, Music says the download could not finish */ }
// The flight recorder (th/report/journal.js) asks the worker of the page that recorded an event to send it: in Music's
// pages, this one. So they go from here as from home's worker (sw.js): when a page asks, and on the browser's own
// retries (sync). (Before, nothing here heard either, and they left only when home sent.)
try {
  importScripts('/th/report/fields.js', '/th/report/send.js');
} catch {
  /* without them, they go when home sends */
}
const report = () =>
  self.thReportSend
    ? self.thReportSend().then((r) => {
        if (r.why === 'not sent') throw new Error('to be tried again');
        return r;
      })
    : Promise.resolve(null);
self.addEventListener('sync', (e) => {
  if (e.tag === 'th-report') e.waitUntil(report());
});
// The app's own files this worker fetches (its release's, and the network-first ones), counted as Music's app files in
// Settings › Data use by their headers (th/data/worker.js, loaded by the bridge); the answer itself is untouched.
const own = (req, init) => fetch(req, init).then(r => { self.thData?.count('music.app', r); return r; });
const release = self.thMusicRelease?.make({ fetch: own, caches, clients: () => self.clients.matchAll({ type: 'all' }).then(l => l.map(c => c.id)) });
self.thMusicBridge.use('https://jarvis-hub-api.braydenparker999.workers.dev');
const net = (req, e) => self.thMusicBridge.handles(new URL(req.url)) ? self.thMusicBridge.answer(req, e) : fetch(req);
const CACHE = 'claude-player-v1';
const HEADS = 'claude-player-heads';
// A network that answers nothing for this long counts as offline...
const NETWORK_MS = 3000;
// ...and for this long after a failure the copies serve without asking it.
const BAD_NETWORK_MS = 60000;
let badUntil = 0;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './app.css', './manifest.webmanifest', './src/app.js'])).then(() => self.skipWaiting()));
});

// Only this worker's own older caches go: the site's other caches (the player's offline music copies
// and covers, other apps' downloads) share the origin.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => /^claude-player-v\d+$/.test(k) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// The heads kept, by song URL: {head, tailStart, total, type} (bytes). From the page's messages, and
// from the heads cache's index when the worker starts. Chrome stops an idle worker and starts it again
// for the next request (a skip minutes into a song): range requests wait for the index, a few ms.
let heads = new Map(), told = false, headsKnown = false;
const HEADS_INDEX = new URL('heads-index.json', self.registration.scope).href;
const headsLoaded = (async () => {
  try { const list = await (await (await caches.open(HEADS)).match(HEADS_INDEX))?.json(); if (Array.isArray(list) && !told) heads = new Map(list); } catch { /* none yet */ }
  headsKnown = true;
})();
// (The page's 'ping' every 20 s while in use needs no answer: a message keeps the worker from being stopped.)
self.addEventListener('message', e => {
  if (e.data?.type === 'heads' && Array.isArray(e.data.list)) { heads = new Map(e.data.list); told = headsKnown = true; }
  // The page started (app.js): the kept set it came from may open the next page (th/music/release.js).
  else if (e.data?.type === 'booted') e.waitUntil(release?.booted(e.source?.id ?? '') ?? Promise.resolve());
  // A page has recorded events to send (th/report/journal.js).
  else if (e.data?.type === 'report-send') e.waitUntil(report().catch(() => null));
});

/** The part of a song's range request its head or tail covers: [start, end or null], or null. */
function covered(req) {
  const h = heads.get(req.url), range = h && /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') ?? '');
  if (!range) return null;
  const a = +range[1], b = range[2] ? +range[2] : null;
  return a < h.head || (a >= h.tailStart && a < h.total) ? [h, a, b] : null;
}

/** Where a song's tail is kept (library/heads.js). */
const tailKey = (url) => url + (url.includes('?') ? '&' : '?') + 'cp-tail';

/** A song's byte range from its head or tail: 206 with what they hold of it (gone from storage: the network's). */
async function fromHead(req, h, a, b, e) {
  const url = req.url, tail = a >= h.tailStart;
  const stored = await caches.open(HEADS).then((c) => c.match(tail ? tailKey(url) : url)).catch(() => null);
  const bytes = stored && new Uint8Array(await stored.arrayBuffer()), base = tail ? h.tailStart : 0;
  if (!bytes || a - base >= bytes.length) { heads.delete(url); return net(req, e); }
  const end = Math.min(b ?? h.total - 1, base + bytes.length - 1);
  return new Response(bytes.slice(a - base, end - base + 1), {status: 206, headers: {
    'Content-Type': h.type || 'application/octet-stream', 'Content-Range': `bytes ${a}-${end}/${h.total}`,
    'Content-Length': String(end - a + 1), 'Accept-Ranges': 'bytes',
  }});
}

/**
 * A range of a song with a head kept, that the head does not cover: the network's. When the network's total is not
 * the head's, the file was replaced under the same address: the head goes (forgotten here, its bytes deleted), so the
 * old file's first seconds are never again served before the new file's bytes. (A list from the page that still
 * names it finds nothing stored, and fromHead takes the network's.)
 */
async function fromNetwork(req, e) {
  const r = await net(req, e);
  const h = heads.get(req.url);
  const total = /\/(\d+)$/.exec(r.headers.get('Content-Range') ?? '')?.[1];
  if (h && total && Number(total) !== h.total) {
    heads.delete(req.url);
    const gone = (c) => Promise.all([c.delete(req.url), c.delete(tailKey(req.url))]);
    await caches.open(HEADS).then(gone).catch(() => {});
  }
  return r;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  // A download the page asked for (th/music/downloads.js): its file, streamed.
  if (self.thMusicDownloads?.handles(url)) { e.respondWith(self.thMusicDownloads.answer(e)); return; }
  // An open of the player: its page, as openPage says.
  if (req.mode === 'navigate' && url.origin === self.location.origin && url.pathname.startsWith(new URL('./', self.registration.scope).pathname)) {
    // Home's frame of it, at ?th-frame=<token>: th/ported/frames.js has answered it (through thFramesPage, below).
    if (self.thFrames && url.searchParams.has('th-frame')) return;
    e.respondWith(openPage(req, e));
    return;
  }
  if (req.mode === 'navigate' && url.origin === self.location.origin) release?.check();
  // A worker the page starts: its files from the page's kept set too.
  else if (e.resultingClientId && e.clientId) release?.follow(e.resultingClientId, e.clientId);
  // A song's range request that its head or tail covers; one they don't, of a song with a head, checked against it.
  if (req.method === 'GET' && req.headers.has('range')) {
    if (!headsKnown) {
      e.respondWith(
        headsLoaded.then(() => {
          const c = covered(req);
          return c ? fromHead(req, ...c, e) : fromNetwork(req, e);
        }),
      );
      return;
    }
    const c = covered(req);
    if (c) { e.respondWith(fromHead(req, ...c, e)); return; }
    if (heads.has(req.url)) {
      e.respondWith(fromNetwork(req, e));
      return;
    }
  }
  if (self.thMusicBridge.handles(url)) { e.respondWith(self.thMusicBridge.answer(req, e)); return; }
  // Only same-origin GETs of the app itself; never media or range requests.
  if (req.method !== 'GET' || url.origin !== self.location.origin || req.headers.has('range')) return;
  // The site's shared files the player loads (th/, assets/, ui/, config.js): from the release's cache too, else
  // the network exactly as without this worker (they have no offline copies here).
  if (!url.pathname.startsWith(new URL('./', self.registration.scope).pathname) && /^\/(th|assets|ui)\/[^?]*\.js$|^\/config\.js$/.test(url.pathname) && !/^\/th\/music\/[^?]*\.js$/.test(url.pathname)) {
    if (release && Date.now() >= badUntil) e.respondWith(release.answer(req, undefined, e.clientId).catch(() => null).then(r => r ?? (noRelease(), own(req))));
    return;
  }
  // Music's Thunderhead modules (streaming, sync, playlists, DJ, search, ratings, tonight) are part of the app, offline too.
  if (!url.pathname.startsWith(new URL('./', self.registration.scope).pathname) && !/^\/th\/music\/[^?]*\.js$/.test(url.pathname)) return;
  const keep = (r, res) => { caches.open(CACHE).then(c => c.put(r, res)).catch(() => {}); };
  // (After a network failure the offline copies answer at once, as before: the release is not asked.)
  e.respondWith((release && Date.now() >= badUntil ? release.answer(req, keep, e.clientId) : Promise.resolve(null)).catch(() => null).then(r => r ?? (noRelease(), appFile(req))));
});

/**
 * An open of the player (its page `req`; `e` the navigation): from the kept set at once when it has one that may open
 * it (the release asked in the background), else the network's way (the release asked now), the page then kept for its
 * release. Either way the page's client takes its later files from the same set (th/music/release.js).
 */
function openPage(req, e) {
  if (!release) return appFile(req);
  const id = e.resultingClientId || '';
  const answer = release.open(req, id).catch(() => null);
  let pageKept;
  const kept = new Promise((ok) => {
    pageKept = ok;
  });
  e.waitUntil(answer.then((r) => Promise.all([release.behind(), r ? null : kept])).catch(() => {}));
  return answer.then(
    (r) => r ?? appFile(req, (res) => pageKept(release.keepPage(req, res, id))).finally(() => pageKept()),
  );
}

// Home opens the player in its frame at ?th-frame=<token> (th/ported/frames.js answers that load: it marks the frame
// as home's and asks for the page here). The page at the player's own address (`clean`), opened as any other: from
// its kept set at once, with its files from that same set. (Before, frames.js fetched it from the network while its
// files came from the kept set: a newer page with older files.)
self.thFramesPage = (e, clean) => openPage(new Request(clean), e);

/** No answer from the release: when the network gave none (no signal, or none in time), the offline copies
 * answer at once for a while, as after any network failure, so a weak signal waits once, not twice. */
function noRelease() {
  if (release?.down() && Date.now() >= badUntil) badUntil = Date.now() + BAD_NETWORK_MS;
}

/** One of the app's files: the network within NETWORK_MS, else the copy kept for offline. `fresh` hears a copy of
 * the network's answer (a page, for its release's kept set). */
function appFile(req, fresh) {
  return caches.open(CACHE).then(async cache => {
    if (Date.now() < badUntil) {
      const copy = await cache.match(req);
      if (copy) return copy;
    }
    // The request goes as it came (a navigation cannot be re-made with options).
    const network = own(req).then(r => { if (r.ok && r.type === 'basic') { cache.put(req, r.clone()); fresh?.(r.clone()); } return r; });
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(resolve, NETWORK_MS, null); });
    try {
      const r = await Promise.race([network, late]);
      if (r) return r;
    } catch { /* offline */ } finally {
      clearTimeout(timer);
    }
    badUntil = Date.now() + BAD_NETWORK_MS;
    return (await cache.match(req)) ?? network.catch(() => Response.error());
  });
}
