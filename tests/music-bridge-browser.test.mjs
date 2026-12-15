// The player's data move in Chromium (frontend/th/music/bridge.js in the real music/sw.js): with the
// owner signed in, the player's own requests to the old Worker's library URLs are answered from a
// mock new Worker and a mock bucket (with the CORS rule SETUP.md N2 sets). The catalog arrives; an
// <audio> element (crossOrigin, as the player makes it) plays a real Opus file through range
// requests the worker answers; Web Audio hears it (no CORS taint, so the EQ path works); and the
// old Worker is never reached. Local only; no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { until } from './fixtures/waits.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)', timeout: 180_000 };
/** A step that must settle within `ms`, else the test fails naming it (a stall on CI then says where it is). */
const step = (label, p, ms = 60_000) => {
  let t;
  const late = new Promise((_, no) => { t = setTimeout(() => no(new Error(`stalled ${ms / 1000} s: ${label}`)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
};
const OLD = 'https://jarvis-hub-api.braydenparker999.workers.dev';
const ID = `r2_native_${'c'.repeat(64)}`;
const TONE = readFileSync(new URL('./fixtures/tone.opus', import.meta.url));
const TOKEN = `th1_${'A'.repeat(43)}abcdef`;
let site, mock, browser, base, api;
const seen = {
  catalog: 0,
  revalidated: 0,
  since: [],
  sign: 0,
  ranges: [],
  auth: [],
  bucketAuth: [],
  // The catalog's sessions as they came, and the flight recorder's reports (the tests after the first).
  catalogAuth: [],
  reports: [],
};

before(async () => {
  if (live) return;
  mock = createServer((req, res) => {
    const origin = req.headers.origin ?? '';
    const cors = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
    const url = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') {
      const headers = 'Authorization, Content-Type, If-None-Match, Range, If-Range, TH-Client, TH-File-Name, TH-Sha256';
      const methods = 'GET, POST, PUT, DELETE';
      const allow = {
        'Access-Control-Allow-Methods': methods,
        'Access-Control-Allow-Headers': headers,
        'Access-Control-Max-Age': '60',
      };
      res.writeHead(204, { ...cors, ...allow });
      return res.end();
    }
    // The workshop, where the flight recorder's reports go (th/report/send.js): each day's file, kept as it came.
    if (/^\/v1\/workshop\//.test(url.pathname)) {
      let body = '';
      req.on('data', (d) => (body += d)).on('end', () => {
        const name = decodeURIComponent(req.headers['th-file-name'] ?? '');
        if (req.method === 'PUT') seen.reports.push({ auth: req.headers.authorization ?? '', name, body });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(req.method === 'PUT' ? { n: 1, have: [1] } : { removed: 1 }));
      });
      return;
    }
    if (url.pathname === '/v1/music/catalog') {
      seen.catalog++;
      seen.since.push(url.searchParams.get('since') ?? '');
      seen.auth.push(req.headers.authorization ?? '');
      seen.catalogAuth.push(req.headers.authorization ?? '');
      if (req.headers['if-none-match'] === '"m1-a"') {
        seen.revalidated++;
        res.writeHead(304, { ...cors, ETag: '"m1-a"', 'Access-Control-Expose-Headers': 'ETag' });
        return res.end();
      }
      const track = {
        id: ID, sha256: 'c'.repeat(64), size: TONE.length, audioKey: `native/audio/${'c'.repeat(64)}.opus`,
        mimeType: 'audio/ogg', path: 'Tone.opus', folder: 'Cloudflare R2/Test',
        r2Identity: { size: TONE.length, etag: 'e1', lastModified: '2026-10-01T00:00:00.000Z' },
        metadata: { title: 'Test Tone', artist: 'Test', dur: 3 },
      };
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json', ETag: '"m1-a"', 'Access-Control-Expose-Headers': 'ETag' });
      return res.end(JSON.stringify({ version: 1, kind: 'r2-library', complete: true, count: 1, generatedAt: '2026-10-29T00:00:00.000Z', tracks: [track] }));
    }
    if (url.pathname === '/v1/media/sign') {
      seen.sign++;
      seen.auth.push(req.headers.authorization ?? '');
      let body = '';
      req.on('data', (d) => (body += d)).on('end', () => {
        const [ref] = JSON.parse(body).refs;
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [{ ref, url: `${api}/r2/tone.opus?X-Amz-Signature=test`, expires_at: Date.now() + 3 * 3_600_000 }], errors: [] }));
      });
      return;
    }
    if (url.pathname === '/r2/tone.opus') {
      // The bucket: ranges, and the CORS rule of SETUP.md N2.
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      seen.ranges.push(req.headers.range ?? 'none');
      if (req.headers.authorization) seen.bucketAuth.push(req.headers.authorization);
      const head = { ...cors, 'Content-Type': 'audio/ogg', 'Accept-Ranges': 'bytes', ETag: '"e1"', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag' };
      if (!range) {
        res.writeHead(200, { ...head, 'Content-Length': String(TONE.length) });
        return res.end(TONE);
      }
      const a = Number(range[1]);
      const b = range[2] ? Math.min(Number(range[2]), TONE.length - 1) : TONE.length - 1;
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${TONE.length}`, 'Content-Length': String(b - a + 1) });
      return res.end(TONE.subarray(a, b + 1));
    }
    res.writeHead(404, cors).end();
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${mock.address().port}`;
  site = await serve(0, { api });
  base = `http://127.0.0.1:${site.address().port}`;
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
});
after(async () => { await browser?.close(); site?.close(); mock?.close(); });

test('the player’s library, audio and Web Audio come from the new Worker and the bucket, never the old Worker', opts, async () => {
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const oldCalls = [];
  await context.route(`${OLD}/**`, (route) => { oldCalls.push(route.request().url()); return route.abort(); });
  const first = await context.newPage();
  const errors = [];
  first.on('pageerror', (e) => errors.push(e.message));
  await first.goto(`${base}/no-such-page`);
  await step('the session written', first.evaluate((token) => new Promise((resolve, reject) => {
    const req = indexedDB.open('th-auth', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' }, 'session');
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), TOKEN));
  await first.goto(`${base}/music/`, { waitUntil: 'load' });
  // The player registers its worker only on https; here the test does, then opens it again under it.
  await step('the worker registered', first.evaluate(async () => { await navigator.serviceWorker.register('/music/sw.js', { scope: '/music/' }); await navigator.serviceWorker.ready; }));
  // Before its worker existed, the player asked the old Worker (blocked here); from now on it must
  // not. That page is closed first, so none of its late asks (a retry) can count against the new one.
  await step('the first page closed', first.close());
  oldCalls.length = 0;
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/music/`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  const catalog = await step('the catalog through the worker', page.evaluate(async (old) => (await (await fetch(`${old}/music/library.json`, { cache: 'no-cache', credentials: 'omit' })).json()), OLD));
  assert.equal(catalog.tracks[0].metadata.title, 'Test Tone');

  const heard = await step('the song heard through the worker', page.evaluate(async ([old, id]) => {
    const a = new Audio();
    a.crossOrigin = 'anonymous';
    a.src = `${old}/music/library/audio/${id}`;
    const ctx = new AudioContext();
    const an = ctx.createAnalyser();
    ctx.createMediaElementSource(a).connect(an);
    await ctx.resume();
    await a.play();
    let peak = 0;
    const buf = new Float32Array(an.fftSize);
    for (let i = 0; i < 200 && peak < 0.05; i++) {
      await new Promise((r) => setTimeout(r, 50));
      an.getFloatTimeDomainData(buf);
      for (const v of buf) peak = Math.max(peak, Math.abs(v));
    }
    for (let i = 0; i < 200 && a.currentTime < 0.5; i++) await new Promise((r) => setTimeout(r, 50));
    return { time: a.currentTime, peak, error: a.error?.code ?? null };
  }, [OLD, ID]));
  assert.equal(heard.error, null);
  assert.ok(heard.time > 0.2, `played (${heard.time} s)`);
  assert.ok(heard.peak > 0.05, `Web Audio hears the tone (peak ${heard.peak}): no CORS taint`);

  // The player asks for its library when it starts (and the test once more): the catalog came down
  // once; every later ask of the unchanged catalog cost a 304.
  assert.ok(seen.catalog >= 2, `asked ${seen.catalog} times`);
  assert.equal(seen.catalog - seen.revalidated, 1);
  assert.deepEqual([...new Set(seen.since)], ['', '2026-10-29T00:00:00.000Z'], 'later asks are since the copy kept');
  assert.ok(seen.sign >= 1);
  assert.ok(seen.ranges.some((r) => r.startsWith('bytes=')), `range requests reached the bucket: ${seen.ranges}`);
  assert.deepEqual([...new Set(seen.auth)], [`Bearer ${TOKEN}`], 'the Worker gets the session');
  assert.deepEqual(seen.bucketAuth, [], 'the bucket never does');
  assert.deepEqual(oldCalls, [], 'the old Worker was never reached');
  assert.deepEqual(errors, []);
  await step('the context closed', context.close());
});

/** A phone signed in (the session as the shell keeps it) with Music's worker registered; the old Worker unreachable. */
async function phone() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
  await context.route(`${OLD}/**`, (route) => route.abort());
  const page = await context.newPage();
  await page.goto(`${base}/no-such-page`);
  await page.evaluate(
    (token) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('th-auth', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => {
          const tx = req.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(
            { session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' },
            'session',
          );
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    TOKEN,
  );
  await page.goto(`${base}/music/`, { waitUntil: 'load' });
  await step('the phone’s worker registered', page.evaluate(async () => {
    await navigator.serviceWorker.register('/music/sw.js', { scope: '/music/' });
    await navigator.serviceWorker.ready;
  }));
  await step('the phone’s first page closed', page.close());
  return context;
}
/** Music's kept sets, as th/music/release.js saves them. @param {import('playwright').Page} page */
const kept = (page) =>
  step('the kept sets read', page.evaluate(async () => {
    const mark = await (await caches.open('claude-player-release')).match('/music/th-release-id');
    return mark ? JSON.parse(await mark.text()) : null;
  }), 20_000);
/** Home (a top-level page at /) gives Music's worker a one-time token and opens the player in a frame with it, as
 * th/island/frames.js does. Whether the worker took the token. @param {import('playwright').Page} page */
const openFrame = (page, token) =>
  step('the frame opened', page.evaluate(async (t) => {
    document.querySelector('iframe')?.remove();
    const reg = await navigator.serviceWorker.getRegistration('/music/');
    const ch = new MessageChannel();
    const ok = await new Promise((r) => {
      ch.port1.onmessage = (e) => r(e.data?.ok === true);
      reg.active.postMessage({ th: 'frame-token', token: t }, [ch.port2]);
      setTimeout(() => r(false), 5000);
    });
    const f = document.createElement('iframe');
    f.style.cssText = 'width:390px;height:700px;border:0';
    f.src = `/music/?th-frame=${t}`;
    document.body.append(f);
    return ok;
  }, token), 20_000);
/** The player in home's frame has started (its boot screen gone). */
const frameStarted = () => {
  try {
    const w = document.querySelector('iframe')?.contentWindow;
    return !!w?.__cp && !w.document.getElementById('cp-boot');
  } catch {
    return false;
  }
};
/** Whether the page in home's frame is the test's second release (the marker it adds to the page). */
const frameRelease2 = () =>
  !!document.querySelector('iframe').contentDocument.querySelector('meta[name="th-test-release"]');

test(
  'home’s frame of the player opens whole from the release kept on the phone, as any open does, and is trusted',
  opts,
  async () => {
    const context = await phone();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      // An open under the worker keeps the release's files, its page included, and starts from them.
      await page.goto(`${base}/music/`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.__cp && !document.getElementById('cp-boot'), null, { timeout: 30_000 });
      await until(
        async () => {
          const s = await kept(page);
          return s?.sets[s.current]?.complete && s.sets[s.current].trial === 0;
        },
        { message: 'the kept set never became complete' },
      );
      // A new release is live, with a page of its own.
      const live = await (await fetch(`${base}/music/`)).text();
      site.files.set(
        'music/index.html',
        Buffer.from(live.replace('</head>', '<meta name="th-test-release" content="2"></head>')),
      );
      site.release(2);
      site.files.set('index.html', Buffer.from('<!doctype html><meta charset="utf-8"><title>Home</title>'));
      await page.goto(`${base}/`, { waitUntil: 'load' });
      seen.catalogAuth.length = 0;

      assert.equal(await openFrame(page, 'a1'.repeat(16)), true, 'Music’s worker took home’s token');
      await page.waitForFunction(frameStarted, null, { timeout: 30_000 });
      assert.equal(
        await page.evaluate(frameRelease2),
        false,
        'its page from the kept set, as its files are: not the network’s newer page',
      );
      // The frame is home's: its library is asked for with the session (the player has one from the open before, so
      // the test asks).
      const library = (old) =>
        document
          .querySelector('iframe')
          .contentWindow.fetch(`${old}/music/library.json`)
          .then((r) => r.status);
      assert.equal(await step('the frame’s library through the worker', page.evaluate(library, OLD)), 200);
      assert.deepEqual([...new Set(seen.catalogAuth)], [`Bearer ${TOKEN}`], 'with the session');
      const stored = await step('the caches listed', page.evaluate(async () =>
        (
          await Promise.all(
            (await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)),
          )
        ).flat(),
      ));
      assert.deepEqual(
        stored.filter((u) => u.includes('th-frame=')),
        [],
        'no token’s address is kept',
      );

      // That open asked for the release in the background and saved the new one whole: the next open takes it.
      await until(async () => (await kept(page))?.next != null, {
        timeout: 30_000,
        message: 'the new release was never saved',
      });
      assert.equal(await openFrame(page, 'b2'.repeat(16)), true);
      await page.waitForFunction(frameStarted, null, { timeout: 30_000 });
      assert.equal(await page.evaluate(frameRelease2), true, 'the next open: the new release, whole');
      assert.deepEqual(errors, []);
    } finally {
      site.files.delete('music/index.html');
      site.files.delete('index.html');
      site.release(1);
      await step('the context closed', context.close());
    }
  },
);

test(
  'the flight recorder’s events from Music’s pages are sent by Music’s worker, as home’s worker sends them',
  opts,
  async () => {
    const context = await phone();
    const page = await context.newPage();
    try {
      await page.goto(`${base}/music/`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      seen.reports.length = 0;
      // An event recorded in Music (th/report/journal.js), where the owner leaves reports on: the recorder asks this
      // page's own worker, Music's, to send it. The worker sends at most once each half hour (th/report/send.js), and
      // the first page's close (phone()) may have sent its visit already: so the last send is put back an hour, inside
      // the sender's own lock and with the event, and whatever send comes next carries it.
      await page.evaluate(async () => {
        const j = await import('/th/report/journal.js');
        j.start();
        await j.allow(true);
        await navigator.locks.request('th-report-send', async () => {
          await new Promise((resolve, reject) => {
            const r = indexedDB.open('th-report');
            r.onerror = () => reject(r.error);
            r.onsuccess = () => {
              const t = r.result.transaction(['meta'], 'readwrite');
              t.objectStore('meta').put(Date.now() - 3_600_000, 'sentAt');
              t.oncomplete = () => {
                r.result.close();
                resolve(null);
              };
              t.onerror = () => reject(t.error);
            };
          });
          await j.log('open', { ms: 4321 });
        });
        j.sendSoon(true);
      });
      await until(() => seen.reports.some((r) => r.body.includes('4321')), {
        timeout: 20_000,
        message: 'Music’s worker sent nothing',
      });
      const sent = seen.reports.find((r) => r.body.includes('4321'));
      assert.equal(sent.auth, `Bearer ${TOKEN}`);
      assert.match(sent.name, /^report-[A-Za-z0-9-]+-\d{4}-\d{2}-\d{2}\.json$/);
      assert.ok(
        JSON.parse(sent.body).events.some((e) => e.kind === 'open' && e.ms === 4321),
        'the event, as recorded',
      );
    } finally {
      await context.close();
    }
  },
);

test(
  'a song’s head whose total the network contradicts (the file replaced under the same address) is dropped',
  opts,
  async () => {
    const context = await phone();
    // A page under Music's worker with no app in it (the player would keep and send heads of its own).
    site.files.set('music/blank.html', Buffer.from('<!doctype html><meta charset="utf-8"><title>Blank</title>'));
    const page = await context.newPage();
    try {
      await page.goto(`${base}/music/blank.html`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      const r = await page.evaluate(
        async ([url, total]) => {
          const range = async (a, b) => {
            const res = await fetch(url, { headers: { Range: `bytes=${a}-${b}` } });
            return {
              status: res.status,
              range: res.headers.get('Content-Range'),
              bytes: [...new Uint8Array(await res.arrayBuffer())],
            };
          };
          // The head of the file as it was (its first 100 bytes, of a longer file), kept as library/heads.js keeps it.
          const head = 100,
            old = total + 5000;
          await (await caches.open('claude-player-heads')).put(url, new Response(new Uint8Array(head).fill(7)));
          navigator.serviceWorker.controller.postMessage({
            type: 'heads',
            list: [[url, { head, tailStart: old, total: old, type: 'audio/ogg' }]],
          });
          let first;
          for (let i = 0; i < 100; i++) {
            first = await range(0, 9);
            if (first.range?.endsWith(`/${old}`)) break;
            await new Promise((ok) => setTimeout(ok, 25));
          }
          const past = await range(200, 209);
          const again = await range(0, 9);
          const stored = !!(await (await caches.open('claude-player-heads')).match(url));
          return { first, past, again, stored };
        },
        [`${OLD}/music/library/audio/${ID}`, TONE.length],
      );
      assert.deepEqual(
        [r.first.status, r.first.range, r.first.bytes],
        [206, `bytes 0-9/${TONE.length + 5000}`, Array(10).fill(7)],
        'the head answers its bytes',
      );
      assert.deepEqual(
        [r.past.status, r.past.range],
        [206, `bytes 200-209/${TONE.length}`],
        'past it, the network’s file: another total',
      );
      assert.deepEqual(
        [r.again.range, r.again.bytes],
        [`bytes 0-9/${TONE.length}`, [...TONE.subarray(0, 10)]],
        'the head dropped: its start comes from the file as it is now',
      );
      assert.equal(r.stored, false, 'and its bytes are gone');
    } finally {
      site.files.delete('music/blank.html');
      await context.close();
    }
  },
);
