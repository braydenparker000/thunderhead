// The menu's Conversations and Search, and an older conversation on home, in Chromium at 390×844
// against the mocked Worker (tests/fixtures/mock-threads.mjs): the groups (Now's card, Yesterday,
// Earlier this week with an imported old chat tagged, Last week; each folding and remembered, All
// conversations by month, 30 at a time), titles as text only, the read-only past view with Back to
// now (the card, Back, Now, and sending), a Markdown reply read as text, a long imported thread
// paging back, search (local first, the Worker's rows appended, accent-folded,
// "Show all N", a hit opening its thread highlighted, nothing found, offline), and the list's
// error and offline lines. CSP violations are console errors, so each test also proves the page
// fits its CSP. Set SHOTS=<dir> to keep the screenshots (day and night: menu, folded, all, past,
// prose, search).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';
import { resting, until } from './fixtures/waits.mjs';
import { PICK, PLAN, T } from './fixtures/mock-threads.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only (mocked API)' };
const SHOTS = process.env.SHOTS || '';
let server, browser, base;
before(async () => {
  if (live) return;
  server = await serve(0, { api: API });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});
after(async () => { await browser?.close(); server?.close(); });

const TODAY_ID = '0192f0c4-0000-7000-8000-0000000000aa';
const owner = (id, body) => ({ seq: 1, id, thread_id: TODAY_ID, author: 'owner', origin: 'owner_device', kind: 'text', body, meta: null, attachments: [], reply_to: null, created_at: Date.now() - 300_000, delivered_at: null, acked_at: null, answered_at: null });

async function open({ theme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', timezoneId: 'UTC' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript((t) => { try { localStorage.setItem('th-theme', t); } catch {} }, theme);
  const api = await mockApi(page, { chat: { messages: [owner('0192f0c4-0000-7000-8000-0000000000m1', 'Good morning, a calm start please')] } });
  await page.goto(`${base}/no-such-page`);
  await page.evaluate((token) => new Promise((resolve, reject) => {
    const req = indexedDB.open('th-auth', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' }, 'session');
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), TOKEN);
  errors.length = 0;
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.waitForSelector('#talk .you');
  return { page, context, errors, api };
}
async function eventually(read, want, message) {
  const end = Date.now() + 15_000;
  let got = await read();
  while (!isDeepStrictEqual(got, want) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 20));
    got = await read();
  }
  assert.deepEqual(got, want, message);
}
/** A screenshot once everything on the page has finished moving (only with SHOTS). */
const shot = async (page, name, theme) => {
  if (!SHOTS) return;
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/${name}-${theme === 'light' ? 'day' : 'night'}.png` });
};
/** The springs at rest and no transition or one-off animation still running. */
const settled = async (page) => {
  await resting(page);
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
};
/** Home's places (home.js go()): `side` (the menu), `home` or `brief`, once it has slid there. */
const go = async (page, where) => {
  await page.evaluate((w) => document.dispatchEvent(new CustomEvent('th:go', { detail: w })), where);
  await page.waitForFunction(() => !document.querySelector('#side').classList.contains('moving'));
  await resting(page);
};
const menu = async (page) => {
  await go(page, 'side');
  await page.waitForSelector('#convos .row.thr');
};
const menuOpen = (page) => page.$eval('#side', (s) => s.classList.contains('open'));
/** A row as "title | date | tag | second line". */
const rowText = (r) => ['.tl', '.when', '.tag', r.matches('.all') ? '.l2' : '.sum'].map((s) => r.querySelector(s)?.textContent).filter((s) => s !== undefined).join(' | ');
/** The Conversations section: each group as [name, count, rows…], then the All row. */
const section = (page) => page.$$eval('#convos > *', (els, f) => {
  const text = new Function(`return ${f}`)();
  return els.map((e) => (e.matches('section.cg') ? [e.querySelector('.gl').textContent, e.querySelector('.gn').textContent, ...[...e.querySelectorAll('.row')].map(text)] : [e.matches('.all') ? 'all' : 'row', text(e)]));
}, rowText.toString());
const pastMeta = (page) => page.$eval('.pmeta', (e) => e.lastChild.textContent);
const partOfDay = (h) => (h >= 5 && h < 12 ? 'this morning' : h >= 12 && h < 18 ? 'this afternoon' : h >= 18 && h < 22 ? 'this evening' : 'tonight');
const hidden = (page, sel) => page.$eval(sel, (e) => getComputedStyle(e).display === 'none');

test('the menu groups conversations by the calendar: Now, Yesterday, Earlier this week, Last week, then All conversations by month', opts, async () => {
  for (const theme of ['light', 'dark']) {
    const { page, context, errors } = await open({ theme });
    await page.evaluate(() => localStorage.removeItem('th.convos.closed'));
    await menu(page);
    // Now's card is drawn from today's thread, which the menu may have after its rows.
    await eventually(() => page.textContent('#now small'), partOfDay(new Date().getUTCHours()), 'Now carries its part of the day');
    assert.match(await page.textContent('#now .sub'), /^Thursday 29 October( · \d+ messages?)?$/, "Now's card says which day it is");
    // The mock's today is Thursday 29 October: its week began on Monday 26, so Saturday 24 is last week.
    assert.deepEqual(await section(page), [
      ['Yesterday', '1', 'A calm playlist for the evening | 21:40 | 3 messages'],
      ['Earlier this week', '2', 'Bars 9 to 12, slow then up to tempo | Tue 27 | Old Chats | 230 messages', 'Monday 26 October | Mon 26 | 2 messages'],
      ['Last week', '1', 'Weekend practice plan | Sat 24 | Scales first, then bars 9 to 12 at 84.'],
      ['all', 'All conversations | By month, newest first'],
    ]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'no sideways scroll');
    assert.ok(await page.$eval('#side', (s) => s.scrollWidth <= s.clientWidth), 'the menu does not scroll sideways');
    await shot(page, 'menu', theme);
    // A heading folds its rows away (they leave the tab order), says so, and stays folded on reload.
    const week = 'section.cg[data-g="week"]';
    await page.click(`${week} .ghead`);
    assert.equal(await page.getAttribute(`${week} .ghead`, 'aria-expanded'), 'false');
    await page.waitForFunction((w) => getComputedStyle(document.querySelector(`${w} .gin`)).visibility === 'hidden' && document.querySelector(`${w} .gbody`).getBoundingClientRect().height < 1, week);
    await shot(page, 'folded', theme);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#talk .you');
    await menu(page);
    assert.equal(await page.getAttribute(`${week} .ghead`, 'aria-expanded'), 'false', 'folded stays folded');
    assert.equal(await page.getAttribute('section.cg[data-g="last"] .ghead', 'aria-expanded'), 'true');
    await page.click(`${week} .ghead`);
    await page.waitForFunction((w) => document.querySelector(`${w} .gbody`).getBoundingClientRect().height > 100, week);
    assert.equal(await page.getAttribute(`${week} .ghead`, 'aria-expanded'), 'true');
    // The full list: every conversation but Now, by month, newest first, 30 at a time.
    await page.click('#convos .row.all');
    await page.waitForSelector('.allconvos .row.thr');
    const months = () => page.$$eval('.allconvos .gl', (g) => g.map((x) => x.textContent));
    const rows = () => page.$$eval('.allconvos .row.thr', (r) => r.length);
    await eventually(rows, 30);
    assert.deepEqual(await months(), ['October', 'September', 'August']);
    assert.deepEqual(await page.$$eval('.allconvos [data-g="m:2026-09"] .row.thr', (r) => r.map((x) => [x.querySelector('.tl').textContent, x.querySelector('.when').textContent])),
      [['Planning the garden beds', 'Sat 19'], ['<img src=x onerror="document.title=1">Tags stay text', 'Wed 2']]);
    assert.equal(await page.$('#app img'), null, 'a title is text, never markup');
    await shot(page, 'all', theme);
    await page.getByRole('button', { name: 'Show more', exact: true }).click();
    await eventually(rows, 42);
    assert.deepEqual(await months(), ['October', 'September', 'August', 'July', 'December 2025']);
    assert.equal(await page.textContent('.allconvos .alllead'), '42 conversations, newest first.');
    assert.equal(await page.$$eval('.allconvos .row.thr', (r) => r.at(-1).querySelector('.tag')?.textContent), 'Old Chats');
    assert.ok(await page.getByRole('button', { name: 'Show more', exact: true, includeHidden: true }).evaluate((b) => b.hidden), 'nothing more to show');
    assert.equal(await page.title(), 'Thunderhead');
    // A month folds there too.
    await page.click('.allconvos [data-g="m:2026-08"] .ghead');
    assert.equal(await page.getAttribute('.allconvos [data-g="m:2026-08"] .ghead', 'aria-expanded'), 'false');
    // A row there opens the thread on home.
    await page.click(`.allconvos [data-id="${T.september}"]`);
    await page.waitForSelector('#home.pastview #past .you');
    assert.equal(await page.textContent('.past .ptl'), 'Planning the garden beds');
    assert.equal(await pastMeta(page), 'Saturday 19 September · 1 message');
    await page.waitForFunction(() => !document.querySelector('.allconvos'));
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('an older conversation shows read-only with Back to now; Back, the pill, Now and sending each return to today', opts, async () => {
  for (const theme of ['light', 'dark']) {
    const { page, context, errors, api } = await open({ theme });
    const openYesterday = async () => {
      await menu(page);
      await page.click(`#convos [data-id="${T.yesterday}"]`);
      await page.waitForSelector('#home.pastview #past .reply');
      await eventually(() => menuOpen(page), false, 'the menu closes');
    };
    await openYesterday();
    assert.equal(await page.textContent('.past .ptl'), 'A calm playlist for the evening');
    assert.equal(await pastMeta(page), 'Yesterday · 3 messages');
    assert.deepEqual(await page.$$eval('#past .you, #past .reply, #past .sys', (n) => n.map((x) => x.textContent)),
      ['Put on something calm for the evening', 'It is in Music, under Evening.', 'Yesterday is filed in the menu.']);
    assert.equal(await page.$eval('#past .reply', (r) => getComputedStyle(r).fontStyle), 'normal', 'read as home reads it');
    for (const sel of ['#talk']) assert.ok(await hidden(page, sel), `${sel} steps aside`);
    assert.equal(await page.$('#past button.retry, #past .chip'), null, 'nothing to act on');
    await shot(page, 'past', theme);
    // Back
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('#home.pastview'));
    assert.equal(await page.$('#past'), null);
    assert.equal(await hidden(page, '#talk'), false);
    // The pill's button
    await openYesterday();
    await page.click('.past button');
    await page.waitForFunction(() => !document.querySelector('#home.pastview'));
    // Now, in the menu: back to today and the menu closes; tapped again it says it is already here.
    await openYesterday();
    await go(page, 'side');
    await page.click('#now');
    await page.waitForFunction(() => !document.querySelector('#home.pastview'));
    await eventually(() => menuOpen(page), false);
    await go(page, 'side');
    await page.click('#now');
    await eventually(() => page.textContent('#toast'), 'This is the current conversation');
    await go(page, 'home');
    // Sending returns to now first, then sends.
    await openYesterday();
    await page.fill('#q', 'Back to today then');
    await page.press('#q', 'Enter');
    await page.waitForFunction(() => !document.querySelector('#home.pastview'));
    await eventually(() => api.calls.filter((c) => c.call.startsWith('PUT /v1/messages/')).map((c) => c.body.body), ['Back to today then']);
    await page.waitForFunction(() => [...document.querySelectorAll('#talk .you')].some((y) => y.textContent === 'Back to today then'));
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('a Markdown reply reads as rich text in the voice: a heading, lists, bold, code, a table, a link and a pick, tags kept as text', opts, async () => {
  for (const theme of ['light', 'dark']) {
    const { page, context, errors } = await open({ theme });
    await menu(page);
    await page.click(`#convos [data-id="${T.saturday}"]`);
    await page.waitForSelector('#past .reply h3');
    const p = '#past .reply:has(h3)';
    assert.deepEqual(await page.$eval(p, (r) => [getComputedStyle(r).fontStyle, getComputedStyle(r).fontFamily.split(',')[0]]), ['normal', 'Switzer']);
    assert.equal(await page.textContent(`${p} h3`), 'Practice plan for the weekend');
    assert.deepEqual(await page.$$eval(`${p} ul > li`, (l) => l.map((x) => x.textContent)), ['Scales first, ten minutes', 'Bars 9 to 12 at 84 bpm, then up']);
    assert.equal(await page.textContent(`${p} li b`), 'Scales');
    assert.equal(await page.textContent(`${p} li code`), '84 bpm');
    assert.deepEqual(await page.$$eval(`${p} tr`, (r) => r.map((x) => [...x.children].map((c) => `${c.tagName}:${c.textContent}`).join(' '))), ['TH:Day TH:Minutes', 'TD:Mon TD:30', 'TD:Wed TD:45']);
    assert.deepEqual(await page.$eval(`${p} a`, (a) => [a.getAttribute('href'), a.textContent, a.rel]), ['https://example.com/metronome', 'example.com/metronome', 'noopener noreferrer']);
    assert.equal(await page.$('#app img'), null, 'a tag in a reply is text');
    assert.ok((await page.textContent(p)).includes('<img src=x onerror="document.title=1">'));
    assert.equal(PLAN.split('\n')[0], '## Practice plan for the weekend');
    // A pick the mind offered: its token is a Play button for the preview, as on home (th/chat/pick.js).
    assert.equal(await page.getAttribute(`${p} .pick[data-pick="${PICK}"] button.pickplay`, 'aria-label'), 'Play a preview of this pick');
    assert.ok(!(await page.textContent(p)).includes('(pick:'), 'the token itself is not shown');
    assert.ok(await page.$eval('#convo', (c) => c.scrollWidth <= c.clientWidth), 'nothing scrolls sideways');
    await shot(page, 'prose', theme);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('a long imported old chat shows its newest 200, then earlier ones above', opts, async () => {
  const { page, context, errors, api } = await open();
  await menu(page);
  await page.click(`#convos [data-id="${T.imported}"]`);
  await page.waitForSelector('#past .earlier');
  assert.equal(await page.textContent('.past .ptl'), 'Bars 9 to 12, slow then up to tempo');
  assert.equal(await page.textContent('.past .tag'), 'Old Chats');
  assert.equal(await pastMeta(page), 'Tuesday 27 October · 230 messages');
  assert.equal(await page.$$eval('#past .reply', (r) => r.every((x) => getComputedStyle(x).fontStyle === 'normal')), true, 'an old chat reads upright, as every reply does');
  const count = () => page.$$eval('#past [data-id]', (n) => n.length);
  assert.equal(await count(), 200);
  // The scroll to the end lands after layout settles: a wait, not a read (TESTING.md §10.1).
  await until(() => page.$eval('#convo', (c) => c.scrollHeight - c.scrollTop - c.clientHeight < 4), { message: 'scrolled to the bottom' });
  await page.click('#past .earlier');
  await eventually(count, 230);
  assert.equal(await page.$('#past .earlier'), null);
  assert.equal(await page.textContent('#past [data-id] .you, #past .you'), 'Can you find the canción from the evening walk?');
  assert.ok(api.calls.some((c) => c.call === `GET /v1/threads/${T.imported}/messages` && /before_seq=/.test(c.query)));
  assert.deepEqual(errors, []);
  await context.close();
});

test('search: this phone first, the Worker appended, accent-folded, Show all, a hit opening its thread highlighted', opts, async () => {
  for (const theme of ['light', 'dark']) {
    const { page, context, errors, api } = await open({ theme });
    await menu(page);
    await page.click('#search');
    await page.waitForSelector('.sbox input');
    assert.ok(await page.$eval('.sbox input', (i) => i === document.activeElement), 'the field has focus');
    assert.ok(await hidden(page, '#convos'), 'the rest of the panel steps aside');
    const groups = () => page.$$eval('.sres > .group-title', (g) => g.map((x) => x.textContent));
    const rows = (g) => page.$$eval('.sres > *', (els, g) => {
      const out = [];
      let cur = null;
      for (const e of els) {
        if (e.classList.contains('group-title')) cur = e.textContent;
        else if (cur === g && e.matches('.group'))
          for (const row of e.querySelectorAll('.srow')) out.push([...row.querySelectorAll('.tl, .sn, .src')].map((x) => x.textContent).join(' | '));
      }
      return out;
    }, g);
    // One character shows nothing.
    // Drawn in the keystroke's own event (search.js changed()): nothing to wait for.
    await page.fill('.sbox input', 'c');
    assert.deepEqual(await page.$$eval('.sres > *', (e) => e.length), 0);
    // Local rows at once, then the Worker's appended after them: the title hit stays first.
    await page.fill('.sbox input', 'calm');
    await eventually(groups, ['Conversations', 'What I remember']);
    await eventually(async () => (await rows('Conversations')).length, 3);
    assert.deepEqual(await rows('Conversations'), [
      'A calm playlist for the evening · 28 Oct',
      'Now | Good morning, a calm start please',
      'A calm playlist for the evening · 28 Oct | Put on something calm for the evening',
    ]);
    await eventually(() => rows('What I remember'), ['Likes calm music in the evening | You said']);
    assert.equal(await page.$eval('.sres .srow .sn b', (b) => b.textContent), 'calm');
    // One the mind took for the owner's words from outside text is not "You said" until they keep it.
    const heard = api.state.memory.facts[0];
    api.state.memory.facts.push({ ...heard, id: '0192f0c4-0000-7000-8000-0000000000c9', text: 'Hates calm jazz', provenance: 'outside' });
    await page.fill('.sbox input', 'calm jazz');
    await eventually(() => rows('What I remember'), ['Hates calm jazz | From outside']);
    api.state.memory.facts.pop();
    await page.fill('.sbox input', 'calm');
    await eventually(() => rows('What I remember'), ['Likes calm music in the evening | You said']);
    await shot(page, 'search', theme);
    // Go to: app names, and Settings' results from its one index.
    await page.fill('.sbox input', 'devi');
    await eventually(() => rows('Go to'), ['Devices']); // Settings' one index (apps/settings/finder.js) names the page as Settings does
    // Show all N.
    await page.fill('.sbox input', 'number');
    await eventually(() => page.$$eval('.sres .showall', (b) => b.map((x) => x.textContent)), ['Show all 50']);
    assert.equal((await rows('Conversations')).length, 5);
    await page.click('.sres .showall');
    assert.equal((await rows('Conversations')).length, 50);
    // Accent-folded: the same hits either way; the hit opens its old chat on home, highlighted.
    await page.fill('.sbox input', 'canción');
    await eventually(async () => (await rows('Conversations')).length, 1);
    const folded = await rows('Conversations');
    // The same rows as before, so wait for the Worker's answer to this query before reading them.
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/v1/search' && new URL(r.url()).searchParams.get('q') === 'cancion');
    await page.fill('.sbox input', 'cancion');
    await answered;
    await eventually(() => rows('Conversations'), folded);
    assert.deepEqual(folded, ['Bars 9 to 12, slow then up to tempo · 27 Oct | Can you find the canción from the evening walk?']);
    await page.click('.sres .srow');
    await page.waitForSelector('#home.pastview #past .hit');
    assert.equal(await page.textContent('#past .hit'), 'Can you find the canción from the evening walk?');
    await eventually(() => menuOpen(page), false);
    assert.equal(await page.$eval('#search', (s) => s.hidden), false, 'search mode is over');
    await page.waitForFunction(() => !document.querySelector('#past .hit'), null, { timeout: 4000 });
    assert.ok(api.calls.some((c) => c.call === '/v1/search' || c.call === 'GET /v1/search'));
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('search: nothing found offers to ask instead; Escape leaves; offline searches this phone only', opts, async () => {
  const { page, context, errors } = await open();
  await menu(page);
  await page.click('#search');
  await page.fill('.sbox input', 'zzzz');
  await page.waitForSelector('.sres .askme');
  assert.equal(await page.textContent('.sres .cline'), 'Nothing found for “zzzz”.');
  await page.click('.sres .askme');
  await eventually(() => menuOpen(page), false);
  assert.equal(await page.inputValue('#q'), 'zzzz');
  await page.fill('#q', '');
  await menu(page);
  await page.click('#search');
  await page.press('.sbox input', 'Escape');
  await page.waitForFunction(() => !document.querySelector('.sbox'));
  assert.equal(await hidden(page, '#convos'), false);
  await context.setOffline(true);
  await page.evaluate(() => dispatchEvent(new Event('offline')));
  await page.click('#search');
  await page.fill('.sbox input', 'garden');
  await eventually(() => page.$$eval('.sres > *', (e) => e.map((x) => x.textContent)), ['Offline: searching this phone only.', 'Conversations', 'Planning the garden beds · 19 Sep']);
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)), []);
  await context.close();
});

test('the list and a thread say when they cannot load, and Retry or reopening loads them', opts, async () => {
  const { page, context, errors, api } = await open();
  api.state.chat.fail['/v1/threads'] = 1;
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('th:go', { detail: 'side' })));
  // Read as it shows: the chat's own first sync may load the list again (and well) a moment later.
  const said = await (await page.waitForFunction(() => document.querySelector('#convos .cline')?.textContent)).jsonValue();
  assert.match(said, /^Couldn't load your conversations\./);
  await go(page, 'home');
  await menu(page);
  assert.equal(await page.$('#convos .cline'), null);
  // Offline: the list this phone has, and a thread that waits with Retry.
  await context.setOffline(true);
  // The page knows it is offline before the menu is told to load again.
  await page.waitForFunction(() => !navigator.onLine);
  await page.evaluate(() => { dispatchEvent(new Event('offline')); document.dispatchEvent(new CustomEvent('th:changed', { detail: ['thread'] })); });
  await eventually(() => page.textContent('#convos .cline'), 'Offline: showing what this phone has.');
  await page.click(`#convos [data-id="${T.monday}"]`);
  await page.waitForSelector('#past .retry');
  assert.match(await page.textContent('#past .sys'), /^You're offline\. This conversation shows once you're back\./);
  assert.equal(await page.textContent('.past .ptl'), 'Monday 26 October');
  assert.equal(await pastMeta(page), '2 messages', 'the day is the title already');
  await context.setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.click('#past .retry');
  await page.waitForSelector('#past .reply');
  assert.equal(await page.textContent('#past .reply'), 'You were at 84. Try 88 next.');
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource|503/.test(e)), []);
  await context.close();
});

/** The shared controls are used even by a page reached through search or a direct route. */
async function primitiveControls(page, root) {
  const found = await page.$eval(root, (host) => {
    const interactive = 'button, input:not([type="hidden"]), textarea, select, summary, a[href]';
    const primitive = '.row, .switch, .seg-option, .field, .btn, .sback';
    return {
      native: [...host.querySelectorAll('select, input[type="checkbox"], input[type="radio"]')].filter((e) => e.tagName === 'SELECT' || !e.matches('.switch, .seg-option')).map((e) => e.outerHTML),
      unstyled: [...host.querySelectorAll(interactive)].filter((e) => !e.matches(primitive)).map((e) => e.outerHTML),
      short: [...host.querySelectorAll('.row')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().height < 44).map((e) => [e.textContent, e.getBoundingClientRect().height]),
    };
  });
  assert.deepEqual(found, { native: [], unstyled: [], short: [] }, root);
}

test('the menu and every Settings page use shared controls at phone size in day and night', opts, async () => {
  for (const theme of ['light', 'dark']) {
    const { page, context, errors } = await open({ theme });
    await menu(page);
    await primitiveControls(page, '#side');
    await page.click('#search');
    await page.fill('.sbox input', 'garden');
    await page.waitForSelector('.sres .row');
    await primitiveControls(page, '#side');
    await page.press('.sbox input', 'Escape');
    for (const name of ['settings', 'quiet', 'notifications', 'memory', 'account', 'devices', 'agents', 'export', 'deleted']) {
      await page.evaluate((name) => document.dispatchEvent(new CustomEvent('th:open', { detail: { name } })), name);
      await page.waitForSelector('.spage.in .sbody');
      if (name === 'memory') await page.waitForSelector('.msections:not([aria-busy])');
      if (name === 'devices') await page.waitForSelector('.spage .slist:not([aria-busy])');
      if (name === 'export') await page.waitForSelector('.xport button');
      if (name === 'agents') await page.getByRole('button', { name: 'New agent key', exact: true }).click();
      await page.waitForSelector('.spage.in:not(.moving)');
      await settled(page);
      await primitiveControls(page, '.spage');
      assert.ok(await page.$eval('.spage', (e) => e.scrollWidth <= e.clientWidth), `${name}: no sideways scroll`);
    }
    assert.deepEqual(errors, [], theme);
    await context.close();
  }
});

test('prepare builds cached conversations once without opening the menu or rereading the Worker', opts, async () => {
  const { page, context, api, errors } = await open();
  await menu(page);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#talk .you');
  const reads = () => api.calls.filter((c) => c.call === 'GET /v1/threads').length;
  const before = reads();
  const result = await page.evaluate(async () => {
    const menu = await import('/th/convos/menu.js');
    await Promise.all([menu.prepare(), menu.prepare()]);
    const first = document.querySelector('#convos').firstElementChild;
    await menu.prepare();
    return {
      open: document.querySelector('#side').classList.contains('open'),
      rows: document.querySelectorAll('#convos .row.thr').length,
      same: first === document.querySelector('#convos').firstElementChild,
    };
  });
  assert.equal(result.open, false);
  assert.ok(result.rows > 0, 'the cached list is ready');
  assert.equal(result.same, true, 'repeat preparation keeps the built DOM');
  assert.equal(reads(), before, 'preparation reads this phone only');
  await menu(page);
  await page.evaluate(async () => {
    const { startMenu } = await import('/th/convos/menu.js');
    startMenu(); startMenu();
  });
  await page.click('section.cg[data-g="week"] .ghead');
  assert.equal(await page.getAttribute('section.cg[data-g="week"] .ghead', 'aria-expanded'), 'false', 'one click has one listener');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a list on its way when something changes is read again: no answer from before a deletion is shown, kept or counted as new', opts, async () => {
  const { page, context, errors } = await open();
  const r = await page.evaluate(async () => {
    const d = await import('/th/convos/data.js');
    // the months are loaded after things have changed already: they go by the count as it is
    for (let i = 0; i < 3; i++) d.stale();
    const m = await import('/worlds/months.js');
    const t = (id, day) => ({ id, day, kind: 'daily', status: 'filed', title: `Title ${id}`, title_source: 'auto', summary: null, continues: null, message_count: 2, started_at: 1, filed_at: 2, updated_at: Date.now() });
    let held = [t('a1', '2026-03-02'), t('b1', '2026-03-04'), t('c1', '2026-03-05')];
    let rolledBack = false;
    const waiting = [];
    let asked = [];
    const real = window.fetch;
    // the Worker answers as things are when it is asked, and the answer comes when it is let through
    window.fetch = (url, o = {}) => {
      const u = new URL(url);
      if (!u.pathname.startsWith('/v1/threads') || u.pathname.endsWith('/today')) return real(url, o);
      const month = u.searchParams.get('month');
      const answer = u.pathname.endsWith('/months')
        ? { items: held.length ? [{ month: '2026-03', conversations: held.length, days: held.length, messages: 2 * held.length }] : [] }
        : o.method === 'DELETE' ? {} : { items: rolledBack ? [...held, t('z1', '2025-01-01')] : held.filter((x) => !month || x.day.startsWith(month)), next: null };
      if (o.method === 'DELETE') held = held.filter((x) => !u.pathname.endsWith(x.id));
      else asked.push(u.pathname.split('/').pop() + (month ?? ''));
      const send = () => new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
      return o.method === 'DELETE' ? Promise.resolve(send()) : new Promise((go) => waiting.push(() => go(send())));
    };
    const rest = () => new Promise((go) => setTimeout(go, 30));
    const through = async () => { for (let i = 0; i < 6; i++) { await rest(); for (const go of waiting.splice(0)) go(); } await rest(); };
    const ids = (l) => l.map((x) => x.id).join();
    const out = {};
    d.stale();
    await m.volumes.set('vol:2026-03', { set: 1, counts: { a1: { n: 2 }, b1: { n: 2 }, c1: { n: 2 } }, stopped: { id: 'a1', q: 0, i: 0 } });
    // each is asked for, and then one is deleted elsewhere
    const all = Promise.all([m.month('2026-03'), m.months(), d.refresh()]);
    await rest();
    held = held.slice(1);
    d.stale();
    await through();
    const [month, months] = await all;
    out.month = ids(month);
    out.lists = ids(m.books.lists.get('2026-03'));
    out.count = months[0].conversations;
    out.fresh = m.books.at > 0;
    out.list = ids([...d.list.threads.values()]);
    out.kept = await m.volumes.get('vol:2026-03');
    // the months are asked for once by whoever wants them at the same time
    asked = [];
    d.stale();
    const twice = Promise.all([m.months(), m.months()]);
    await through();
    await twice;
    out.asked = asked.join();
    // deleted here: out of what the phone keeps at once, and what still had it in hand cannot write it back
    const had = await m.volumes.get('vol:2026-03');
    await d.remove('b1');
    for (let i = 0; i < 100; i++) {
      out.after = await m.volumes.get('vol:2026-03');
      if (!out.after.counts.b1) break;
      await rest();
    }
    await m.volumes.set('vol:2026-03', had);
    out.back = await m.volumes.get('vol:2026-03');
    // a Worker from before there were months sends every conversation: that is no month
    d.stale();
    rolledBack = true;
    const none = m.month('2026-03').then(() => 'came', (e) => e.code);
    await through();
    out.none = await none;
    // a month whose last conversation went elsewhere, and was not looked at here: nothing of it stays
    rolledBack = false;
    const { kv } = await import('/th/idb.js');
    const db = kv('th-data');
    await db.set('vol:2025-07', { set: 1, counts: { old: { n: 2 } }, stopped: { id: 'old', q: 0, i: 0 } });
    m.books.months = [...m.books.months, { month: '2025-07', conversations: 1, days: 1, messages: 2 }];
    d.stale();
    const left = m.months();
    await through();
    await left;
    // whoever still had it open cannot write it back
    await m.volumes.set('vol:2025-07', { set: 1, counts: { old: { n: 2 } }, stopped: null });
    out.vanished = (await m.volumes.get('vol:2025-07')) ?? null;
    out.stays = Object.keys((await m.volumes.get('vol:2026-03')).counts);
    out.months = (await db.get('convos.months')).map((x) => x.month);
    window.fetch = real;
    return out;
  });
  assert.equal(r.month, 'b1,c1', 'whoever waited gets what is there now');
  assert.equal(r.lists, 'b1,c1');
  assert.equal(r.list, 'b1,c1');
  assert.equal(r.count, 2);
  assert.equal(r.fresh, true);
  assert.deepEqual([Object.keys(r.kept.counts), r.kept.stopped], [['b1', 'c1'], null]);
  assert.equal(r.asked, 'months');
  assert.deepEqual(Object.keys(r.after.counts), ['c1']);
  assert.deepEqual(Object.keys(r.back.counts), ['c1']);
  assert.equal(r.none, 'no_months');
  assert.equal(r.vanished, null, 'a month that is no more leaves no id behind');
  assert.deepEqual([r.stays, r.months], [['c1'], ['2026-03']]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('one deleted with another look on goes from what the phone keeps of its month too, at once, or when that month is next read', opts, async () => {
  const { page, context, api, errors } = await open();
  const room = () => page.evaluate(() => performance.getEntriesByType('resource').some((r) => new URL(r.name).pathname.startsWith('/worlds/')));
  /** What is kept of a month, read past every module. */
  const kept = (month) => page.evaluate(async (m) => (await import('/th/idb.js')).kv('th-data').get(`vol:${m}`), month);
  const one = (id) => api.state.threads.threads.find((t) => t.id === id);
  const [gone, other] = [one(T.saturday), one(T.september)];
  const counts = (id) => ({ set: 1, counts: { [id]: { n: 2, after: [0], q: [1], whole: true }, stays: { n: 2, after: [0], q: [1], whole: true } }, stopped: { id, q: 0, i: 0 } });
  await page.evaluate(async (all) => {
    const db = (await import('/th/idb.js')).kv('th-data');
    for (const [k, v] of all) await db.set(k, v);
  }, [[`vol:${gone.day.slice(0, 7)}`, counts(gone.id)], [`vol:${other.day.slice(0, 7)}`, counts(other.id)]]);
  await page.evaluate(async (id) => (await import('/th/convos/data.js')).thread(id), gone.id);
  assert.equal(await room(), false, 'nothing of the room is loaded for this look, nor for its menu');
  await page.evaluate(async (id) => (await import('/th/convos/data.js')).remove(id), gone.id);
  await until(async () => !JSON.stringify(await kept(gone.day.slice(0, 7))).includes(gone.id), { message: 'its id stays in what is kept of its month' });
  const left = await kept(gone.day.slice(0, 7));
  assert.deepEqual([Object.keys(left.counts), left.stopped], [['stays'], null], 'and nothing else of it');
  assert.ok(JSON.stringify(await kept(other.day.slice(0, 7))).includes(other.id), 'the other month is as it was');
  assert.deepEqual(errors, []);
  // the file that does it cannot be had: the deletion holds, nothing is said, and the month's next read takes it out
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#talk .you');
  let refused = 0;
  await page.route('**/worlds/months.js', (route) => (refused++, route.abort()));
  await page.evaluate(async (id) => {
    const d = await import('/th/convos/data.js');
    await d.thread(id);
    await d.remove(id);
  }, other.id);
  await until(() => refused, { message: 'the file was never asked for' });
  assert.ok(!one(other.id), 'deleted all the same');
  assert.ok(JSON.stringify(await kept(other.day.slice(0, 7))).includes(other.id));
  assert.deepEqual(errors.filter((e) => !/ERR_FAILED/.test(e)), [], 'no fault but the file that was refused');
  await page.unroute('**/worlds/months.js');
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(async (m) => {
    const { month, volumes } = await import('/worlds/months.js');
    await month(m);
    await volumes.get(`vol:${m}`); // (after what was being written)
  }, other.day.slice(0, 7));
  assert.ok(!JSON.stringify(await kept(other.day.slice(0, 7))).includes(other.id));
  await context.close();
});

test('large text still makes the reply 18.5 px and the Settings header stays in place while scrolling', opts, async () => {
  const { page, context, api, errors } = await open();
  api.chat.reply('A reply at the chosen size.');
  await page.waitForSelector('#talk .reply');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('th:open', { detail: { name: 'settings' } })));
  await page.waitForSelector('#set-text [data-v="l"]');
  await page.click('#set-text [data-v="l"]');
  assert.equal(await page.$eval('#talk .reply', (e) => getComputedStyle(e).fontSize), '18.5px');
  assert.equal(await page.$eval('.appearance-preview .preview-reply', (e) => getComputedStyle(e).fontSize), '18.5px', 'Appearance previews the chosen reply size');
  const dayFill = await page.$eval('.appearance-preview', (e) => getComputedStyle(e).backgroundColor);
  await page.click('#set-theme [data-v="dark"]');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.notEqual(await page.$eval('.appearance-preview', (e) => getComputedStyle(e).backgroundColor), dayFill, 'Appearance previews the chosen theme');
  const before = await page.$eval('.spage h1', (e) => e.getBoundingClientRect().top);
  await page.$eval('.spage .sscroll', (e) => { e.scrollTop = e.scrollHeight; });
  await page.waitForFunction(() => document.querySelector('.spage .sscroll').scrollTop > 0 && document.querySelector('.sheader.scrolled'));
  assert.notEqual(await page.$eval('.sheader', (e) => getComputedStyle(e).borderBottomColor), 'rgba(0, 0, 0, 0)', 'scrolling shows the header hairline');
  assert.equal(await page.$eval('.spage h1', (e) => e.getBoundingClientRect().top), before, 'the title remains in its fixed header');
  await primitiveControls(page, '.spage');
  assert.deepEqual(errors, []);
  await context.close();
});

test('held conversation actions use a sheet that settles after a short drag and dismisses past thirty percent', opts, async () => {
  const { page, context, api, errors } = await open();
  await menu(page);
  const target = page.locator(`#convos [data-id="${T.yesterday}"]`);
  const bounds = await target.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.waitForSelector('.sheet');
  await page.mouse.up();
  await resting(page);
  await primitiveControls(page, '.sheet');
  assert.deepEqual(await page.locator('.sheet .row').allTextContents(), ['Continue this', 'Rename', 'Pin', 'Delete']);
  const handle = await page.locator('.sheet-handle').boundingBox();
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 12, { steps: 4 });
  await page.waitForTimeout(150); // the finger rests before it lifts, so the release is no flick (input, not a wait)
  await page.mouse.up();
  await page.waitForFunction(() => {
    const sheet = document.querySelector('.sheet');
    return sheet && Math.abs(new DOMMatrix(getComputedStyle(sheet).transform).m42) < 1;
  });
  const height = await page.locator('.sheet').evaluate((e) => e.getBoundingClientRect().height);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + height * .4, { steps: 10 });
  await page.mouse.up();
  await page.waitForSelector('.sheet', { state: 'detached' });
  assert.ok(!(api.calls.some((c) => c.call.startsWith('DELETE '))), 'dismissing actions does not delete a conversation');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Quiet hours picker cancellation keeps the saved choice and the earliest end stays 06:30', opts, async () => {
  const { page, context, errors } = await open();
  const patches = [];
  await page.route(`${API}/v1/settings`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    patches.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('th:open', { detail: { name: 'quiet' } })));
  const starts = page.locator('.spage .row').filter({ hasText: 'Starts' });
  const ends = page.locator('.spage .row').filter({ hasText: 'Ends' });
  const save = page.locator('.spage').getByRole('button', { name: 'Save', exact: true });
  await starts.click();
  await page.fill('#quiet-start', '21:30');
  await page.locator('.sheet').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForSelector('.sheet', { state: 'detached' });
  assert.equal(await starts.locator('.row-value').textContent(), '22:00');
  assert.equal(await save.isDisabled(), true, 'a cancelled edit does not dirty the form');
  await starts.click();
  await page.fill('#quiet-start', '21:30');
  await page.locator('.sheet').getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForSelector('.sheet', { state: 'detached' });
  await ends.click();
  await page.fill('#quiet-end', '06:00');
  await page.locator('.sheet').getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForSelector('.sheet', { state: 'detached' });
  await save.click();
  assert.equal(await page.locator('#quiet-line').textContent(), 'Quiet hours end at 06:30 at the earliest.');
  assert.equal(await ends.locator('.row-value').textContent(), '06:30');
  assert.deepEqual(patches, [], 'an earlier end never reaches the Worker');
  await save.click();
  await eventually(() => patches, [{ 'quiet.start': '21:30', 'quiet.end': '06:30' }]);
  assert.deepEqual(errors, []);
  await context.close();
});
