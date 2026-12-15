// Settings › Files for the workshop (MENU-AND-SETTINGS.md §6.9), in Chromium at 390×844 against a
// mocked Worker that keeps pieces as the real one does (API.md §11.27): a file goes up in pieces,
// each with its own SHA-256; one that stops part way says so, and the same file chosen again sends
// only the rest; the pieces joined are the file; a file already there is not sent again; Remove
// asks first, then takes it. And the editor's reports there (th/report/: the recorder, and the sender the background
// worker and Settings use), with Settings' line about them.
// Invented bytes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type, TH-Client, TH-File-Name, TH-Sha256', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE' };
const PART = 1024;
let server, browser, base;
before(async () => {
  if (live) return;
  server = await serve(0, { api: API });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });

/** The mocked Worker's workshop: files by id, each with its pieces; `fail` refuses a piece once. */
async function workshop(page) {
  const w = { files: new Map(), puts: [], deletes: [], fail: null };
  const reply = (route, status, body) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await page.route(new RegExp(`^${API}/v1/workshop`), async (route) => {
    const req = route.request(), url = new URL(req.url()), [, , , id, , n] = url.pathname.split('/');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (req.headers().authorization !== `Bearer ${TOKEN}`) return reply(route, 401, { error: { code: 'unauthorized' } });
    if (req.method() === 'GET') {
      const items = [...w.files.entries()].map(([fid, f]) => ({ id: fid, name: f.name, bytes: f.bytes, parts: Math.ceil(f.bytes / PART), have: [...f.pieces.keys()].sort((a, b) => a - b), at: f.at }));
      return reply(route, 200, { items, bytes: items.reduce((s, f) => s + [...w.files.get(f.id).pieces.values()].reduce((t, b) => t + b.length, 0), 0), limit: 1024 * 1024, part_bytes: PART });
    }
    if (req.method() === 'DELETE') { w.deletes.push(id); const had = w.files.delete(id); return reply(route, had ? 200 : 404, had ? { removed: 1 } : { error: { code: 'not_found' } }); }
    const body = req.postDataBuffer() ?? Buffer.alloc(0), h = req.headers();
    w.puts.push(Number(n));
    if (w.fail === Number(n)) { w.fail = null; return reply(route, 422, { error: { code: 'validation' } }); }
    if (createHash('sha256').update(body).digest('hex') !== h['th-sha256']) return reply(route, 422, { error: { code: 'validation' } });
    const f = w.files.get(id) ?? { name: decodeURIComponent(h['th-file-name']), bytes: Number(url.searchParams.get('bytes')), pieces: new Map(), at: Date.UTC(2026, 10, 12, 9) };
    f.pieces.set(Number(n), body);
    w.files.set(id, f);
    return reply(route, 200, { n: Number(n), have: [...f.pieces.keys()].sort((a, b) => a - b) });
  });
  return w;
}

/** Signed in on home against the mocked Worker, with `kept` in this phone's storage first. */
async function home(kept = {}, path = '/') {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', timezoneId: 'UTC', locale: 'en-GB' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((k) => { try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('th.p.sent', '1'); for (const [key, v] of Object.entries(k)) localStorage.setItem(key, v); } } catch {} }, kept);
  await mockApi(page, {});
  const w = await workshop(page);
  await page.goto(`${base}/no-such-page`);
  await page.evaluate((token) => new Promise((resolve) => { const req = indexedDB.open('th-auth', 1); req.onupgradeneeded = () => req.result.createObjectStore('kv'); req.onsuccess = () => { const tx = req.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' }, 'session'); tx.oncomplete = () => { req.result.close(); resolve(); }; }; }), TOKEN);
  await page.goto(`${base}${path}`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-signed-in]');
  return { page, context, errors, w };
}

test('a file goes to the workshop in pieces, goes on from where it stopped, and can be removed', opts, async () => {
  const { page, context, errors, w } = await home();
  // From Settings, by its row.
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('th:open', { detail: { name: 'settings' } })));
  await page.click('.spage.in [data-page="workshop"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.spage.in .page-title')].some((h) => h.textContent === 'Files for the workshop'));
  await page.waitForSelector('#workshop-files .sempty');
  assert.equal(await page.textContent('#workshop-files .sempty'), 'Nothing sent yet.');
  assert.ok((await page.$eval('#workshop-pick', (b) => b.getBoundingClientRect().height)) >= 44, 'the button is a full touch target');

  const bytes = Buffer.from(Uint8Array.from({ length: 2 * PART + 300 }, (_, i) => (i * 31) % 251));
  const file = { name: 'DSCF0042.RAF', mimeType: 'application/octet-stream', buffer: bytes };
  const line = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#workshop-line')?.textContent ?? ''), re.source);
  // The third piece is refused once: the file stops, and says where it is.
  w.fail = 3;
  await page.setInputFiles('#workshop-file', file);
  await line(/stopped part way/);
  assert.deepEqual(w.puts, [1, 2, 3]);
  await page.waitForSelector('#workshop-files [data-file]');
  assert.match(await page.textContent('#workshop-files [data-file] .row-detail'), /^2 of 3 pieces in\./);
  // Chosen again: only the rest goes, and the pieces joined are the file.
  await page.setInputFiles('#workshop-file', file);
  await line(/DSCF0042\.RAF: sent\./);
  assert.deepEqual(w.puts, [1, 2, 3, 3]);
  const [stored] = [...w.files.values()];
  assert.deepEqual([stored.name, stored.bytes], ['DSCF0042.RAF', bytes.length]);
  assert.ok(Buffer.concat([1, 2, 3].map((n) => stored.pieces.get(n))).equals(bytes), 'the pieces joined are the file, byte for byte');
  await page.waitForFunction(() => /sent 12 Nov/.test(document.querySelector('#workshop-files [data-file] .row-detail')?.textContent ?? ''));
  assert.equal(await page.textContent('#workshop-files [data-file] .row-detail'), '2 KB · sent 12 Nov');
  assert.equal(await page.textContent('#workshop-room'), '2 KB of 1 MB used. Files stay until you remove them.');
  assert.equal(await page.isHidden('#workshop-bar'), true);
  // Already there: nothing is sent. An empty file is refused in words.
  await page.setInputFiles('#workshop-file', [file, { name: 'empty.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(0) }]);
  await line(/already there\..*empty\.bin: That file is empty\./);
  assert.equal(w.puts.length, 4);
  // Remove asks first.
  await page.click('#workshop-files [data-file] button');
  await page.waitForSelector('.csheet');
  assert.equal(await page.textContent('.csheet h2'), 'Remove this file?');
  await page.click('.csheet .btn.danger');
  await page.waitForSelector('#workshop-files .sempty');
  assert.equal(w.deletes.length, 1);
  assert.equal(w.files.size, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the editor’s reports go from the recorder: known fields only, a day to one file, the one before removed, none when switched off, none within half an hour of the last but Send now; Settings shows them', opts, async () => {
  const { page, context, errors, w } = await home();
  // As Settings' "Send now" sends ({ now: true }); a page's own ask (a screen-off) gives no option.
  const send = (o = { now: true }) => page.evaluate(async (o) => { await import('/th/report/fields.js'); await import('/th/report/send.js'); return /** @type {any} */ (globalThis).thReportSend(o); }, o);
  // what the editor records: a visit, a job begun and ended, a timing with a field not on the list
  await page.evaluate(async () => {
    const j = await import('/th/report/journal.js'); j.start(); await j.allow(true);
    const end = j.begin('open'); await j.log('open', { ms: 8127, file: 'raf', name: 'DSCF0042.RAF' }); end();
    for (let i = 0; i < 100 && (await j.stats()).kept < 5; i++) await new Promise((r) => setTimeout(r, 20));
  });
  const first = await send();
  assert.equal(first.files, 1);
  assert.equal(w.files.size, 1);
  const [[id1, f]] = [...w.files.entries()], said = JSON.parse(f.pieces.get(1).toString('utf8')), day = new Date().toISOString().slice(0, 10);
  assert.equal(f.name, `report-phone-${day}.json`, 'a day to one file, by the phone (headless Chrome names no model)');
  assert.equal(said.v, 2); assert.equal(said.day, day);
  const kinds = said.events.map((/** @type {any} */ e) => e.kind);
  for (const k of ['begin', 'open', 'dropped', 'end', 'phone']) assert.ok(kinds.includes(k), `${k} in ${kinds}`);
  const open = said.events.find((/** @type {any} */ e) => e.kind === 'open');
  assert.deepEqual([open.ms, open.file, 'name' in open], [8127, 'raf', false], 'known fields only');
  // (home's own visit began at boot, so its phone's fields a headless browser leaves empty may be told first)
  const left = said.events.filter((/** @type {any} */ e) => e.kind === 'dropped').map((/** @type {any} */ e) => e.name);
  assert.ok(left.includes('name'), `the field left off is named, so it is seen: ${left}`);
  assert.equal(said.sessions.length, 1);
  // nothing new: nothing goes
  assert.equal((await send()).why, 'nothing new');
  assert.equal(w.puts.length, 1);
  // something new: the day's file goes again whole, and the one before is removed
  await page.evaluate(async () => { const j = await import('/th/report/journal.js'); await j.log('full', { ms: 2100, mb: 175 }); });
  await send();
  assert.deepEqual([w.puts.length, w.deletes, w.files.size], [2, [id1], 1]);
  assert.ok(JSON.parse([...w.files.values()][0].pieces.get(1).toString('utf8')).events.some((/** @type {any} */ e) => e.kind === 'full' && e.mb === 175));
  // a page's own ask within half an hour of the last send: nothing goes (each send puts up the day's file whole)
  assert.equal((await send({})).why, 'too soon');
  assert.equal(w.puts.length, 2);
  // switched off: nothing goes, however new
  await page.evaluate(async () => { const j = await import('/th/report/journal.js'); await j.allow(false); await j.log('full', { ms: 1900 }); });
  assert.equal((await send()).why, 'switched off');
  assert.equal(w.puts.length, 2);
  // Settings › Privacy and data says what is kept and waiting, and when they last went
  await page.evaluate(async () => { const { reportsGroup } = await import('/apps/settings/reports.js'); document.body.append(reportsGroup()); });
  await page.waitForFunction(() => /\d+ kept · 1 waiting · last sent just now/.test(document.querySelector('[data-reports="line"] .row-detail')?.textContent || ''));
  // a last send that reads as later than now (the phone's clock put back) holds nothing back
  await page.evaluate(async () => {
    const j = await import('/th/report/journal.js'); await j.allow(true);
    await new Promise((resolve) => { const r = indexedDB.open('th-report'); r.onsuccess = () => { const t = r.result.transaction(['meta'], 'readwrite'); t.objectStore('meta').put(Date.now() + 86_400_000, 'sentAt'); t.oncomplete = () => { r.result.close(); resolve(null); }; }; });
  });
  assert.equal((await send({})).files, 1);
  assert.equal(w.puts.length, 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test('/settings/workshop/ opens the page itself', opts, async () => {
  const { page, context, errors } = await home({}, '/settings/workshop/');
  await page.waitForFunction(() => [...document.querySelectorAll('.spage.in .page-title')].some((h) => h.textContent === 'Files for the workshop'));
  await page.waitForSelector('#workshop-pick');
  assert.deepEqual(errors, []);
  await context.close();
});
