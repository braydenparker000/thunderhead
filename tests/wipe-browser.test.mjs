// What a sign-out wipes (SIGN-IN.md §11.3, owner 2026-11-21), in Chromium: everything personal that has
// a copy on the account goes, the ported apps' synced stores among it (Podcasts' positions, follows and
// feeds, Guitar's library and ladder, Music's taste weights); what lives only on this phone stays
// (Music's library and settings, the DJ's learning, My Media, the editor's reports, setup and reset codes).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API } from './fixtures/mock-api.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only' };
let server, browser, base;
before(async () => {
  if (live) return;
  server = await serve(0, { api: API });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

const WIPED_KEYS = ['jarvis.podcasts.v1', 'jarvis.guitar.library.v1', 'th.p.guitar.ladder', 'th.music.taste', 'th.p.podcasts.sync'];
const KEPT_KEYS = ['cp-settings', 'cp-settings-tags', 'cp-list-opts', 'cp-search-history', 'cp-first-run', 'th.music.dj', 'mymedia.progress.v1', 'mymedia.saved.v1', 'mymedia.queue.v1', 'th-theme'];
const WIPED_DBS = ['th-auth', 'th-data', 'jarvis-podcasts'];
const KEPT_DBS = ['claude-player', 'th-report', 'th-setup', 'th-recover', 'th-editor', 'th-editor-doc', 'th-editor-export', 'th-looks', 'th-engine'];
// Music's catalogue stays (its snapshot `r2:index` in `claude-player` stays too, so it keeps nothing more),
// along with code caches (`th-<build>`, `th-lab-<build>`, `th-vendor`) and public AI mask models (`th-seg`); every other cache goes.
// The space's pictures (`th-worlds`, about 50 MB from the private bucket; `th-chapel`, the look's before it) go too.
const WIPED_CACHES = ['claude-player-audio', 'claude-player-played', 'claude-player-heads', 'claude-player-covers', 'jarvis-podcast-audio-v1', 'th-worlds', 'th-nets', 'th-chapel'];
const KEPT_CACHES = ['th-7', 'th-lab-7', 'th-vendor', 'th-seg', 'th-music-catalog'];

test('wipe() removes the synced stores and keeps the phone-only ones', opts, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/no-such-page`);
  await page.evaluate(async ([keys, dbs, cacheNames]) => {
    for (const k of keys) localStorage.setItem(k, '{"example":1}');
    for (const name of dbs) await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
    // Guitar's store: its songs, practice log and searches go; its preferences are the phone's and stay.
    localStorage.setItem('jarvis.guitar.v2', JSON.stringify({ songs: { s1: { key: 's1' } }, log: { '2026-11-01': 60 }, searches: ['an invented song'], prefs: { tabScale: 1 } }));
    for (const name of cacheNames) await (await caches.open(name)).put(`/example/${name}`, new Response('x'));
    // OPFS: Study's synced books go on sign-out; phone-only Photos directories (`raw/`, `masks/`) must survive.
    const root = await navigator.storage.getDirectory();
    const putFile = async (parts, bytes) => {
      let d = root;
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
      const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable();
      await w.write(new Uint8Array(bytes));
      await w.close();
    };
    await putFile(['study', 'b1.pdf'], [1, 2, 3]);
    await putFile(['raw', 'p1.raf'], [4, 5, 6, 7]);
    await putFile(['masks', 'p1', 'm.bin'], [8, 9]);
  }, [[...WIPED_KEYS, ...KEPT_KEYS], [...WIPED_DBS, ...KEPT_DBS], [...WIPED_CACHES, ...KEPT_CACHES]]);
  await page.evaluate(() => import('/th/session.js').then((m) => m.wipe()));
  const left = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory(), opfs = [];
    for await (const name of /** @type {any} */ (root).keys()) opfs.push(name);
    const rawFile = await (await (await root.getDirectoryHandle('raw')).getFileHandle('p1.raf')).getFile();
    const maskFile = await (await (await (await root.getDirectoryHandle('masks')).getDirectoryHandle('p1')).getFileHandle('m.bin')).getFile();
    return {
      keys: Object.keys(localStorage),
      dbs: (await indexedDB.databases()).map((d) => d.name),
      caches: await caches.keys(),
      opfs: opfs.sort(),
      rawBytes: [...new Uint8Array(await rawFile.arrayBuffer())],
      maskBytes: [...new Uint8Array(await maskFile.arrayBuffer())],
    };
  });
  for (const k of WIPED_KEYS) assert.ok(!left.keys.includes(k), `wiped ${k}`);
  assert.equal(await page.evaluate(() => localStorage.getItem('jarvis.guitar.v2')), '{"prefs":{"tabScale":1}}');
  for (const k of KEPT_KEYS) assert.ok(left.keys.includes(k), `kept ${k}`);
  for (const d of WIPED_DBS) assert.ok(!left.dbs.includes(d), `wiped ${d}`);
  for (const d of KEPT_DBS) assert.ok(left.dbs.includes(d), `kept ${d}`);
  assert.deepEqual([...left.caches].sort(), [...KEPT_CACHES].sort(), 'only code caches, public AI models and Music’s catalogue stay');
  assert.deepEqual(left.opfs, ['masks', 'raw'], 'study/ OPFS goes; Photos OPFS stays intact');
  assert.deepEqual(left.rawBytes, [4, 5, 6, 7]);
  assert.deepEqual(left.maskBytes, [8, 9]);
  assert.deepEqual(errors, []);
  await page.close();
});
