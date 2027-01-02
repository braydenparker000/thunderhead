// The new frame's one router (docs/design/EDITOR-ARCHITECTURE.md §3, WP6) under real taps at a phone's size: every
// rung of the back ladder (§3.3) walked with the browser's Back and with the on-screen back; a cold start on a deep
// link reaches the Library, then Thunderhead home; Photos opened from home goes back to it; a reload keeps the place
// and its tab; no document ever loads again inside the app; reduced motion moves by cross-fade only; landscape docks
// the panel right. The screens are the packages' own (the Library, the editor, Export, Settings); photos are JPEGs drawn by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { EDITOR_URL, launchOptions, addDrawn } from './helpers/editor.mjs';
import { outlast } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 400_000 };
const Q = '?readback&cold';   // (another address than the one the photos were added on: a cold start's own entry)
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** A phone with the new frame, `n` drawn photos, every document load counted (sessionStorage `loads`). */
async function phone(o = {}) {
  const context = await browser.newContext({ viewport: o.viewport || { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block', reducedMotion: o.reduced ? 'reduce' : 'no-preference' });
  await context.addInitScript(() => { if (location.pathname.startsWith('/photos/')) { import('/photos/app/router.js').then((m) => { window.R = m; }); import('/photos/app/zoom.js').then((m) => { window.Z = m; }); } });
  await context.addInitScript(() => { sessionStorage.setItem('loads', String(Number(sessionStorage.getItem('loads') || 0) + 1)); });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}${EDITOR_URL}?readback`, { waitUntil: 'load' });
  const ids = await addDrawn(page, (o.photos || ['IMG_0011.jpg', 'IMG_0012.jpg']).map((name, i) => ({ name, hue: i * 120 })));
  const at = o.at ? o.at(ids) : Q;
  await page.goto(`${base}${EDITOR_URL}${at}`, { waitUntil: 'load' });
  await page.evaluate(() => sessionStorage.setItem('loads', '0'));   // from here on, inside the app
  await page.waitForSelector('.ed-screen:not([hidden]) :is(.lib-top, .t2-bar)');
  return { context, page, errors, ids };
}
const where = (page) => page.evaluate(async () => { const r = await import('/photos/app/router.js'); return { ...r.current(), layers: r.layers().map((l) => `${l.kind}:${l.id}`) }; });
const loads = (page) => page.evaluate(() => Number(sessionStorage.getItem('loads')));
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 30_000 });
// (the screen shown and not inert, and every other screen hidden and inert once the move has ended: nothing under the top one is drawn or reachable)
const atScreen = (page, name) => until(page, (n) => ((r) => { const el = document.querySelector(`.ed-screen[data-screen=${n}]`), others = [...document.querySelectorAll(`.ed-screen:not([data-screen=${n}])`)]; return !!r && r.current().screen === n && !!el && !el.hidden && !el.inert && others.every((o) => o.hidden && o.inert); })(window.R), name);
const shown = (page, sel) => page.locator(`.ed-screen:not([hidden]) ${sel}`).first();
/** The editor on the first tile, as a finger opens it. */
async function openFirst(page) {
  await page.locator('.lib-tile').first().tap();
  await atScreen(page, 'editor');
  await page.waitForSelector('.t2-ed .vw-slot');
}

test('the back ladder (§3.3), every rung with the browser\'s Back; no document loads', opts, async () => {
  const { context, page, errors } = await phone();
  await openFirst(page);
  // sheet: a shell sheet over the editor (the Library's menu is one; the editor's ⋯ pages are its own, ui/editor/pop.js)
  await shown(page, '.t2-bar-name').tap();
  await page.evaluate(async () => { const m = await import('/photos/ui/shell/sheet.js'); m.openSheet({ id: 'menu', title: 'More', items: [{ label: 'One', run: () => {} }] }); });
  await page.waitForSelector('.ed-layer[data-layer="sheet:menu"]');
  assert.deepEqual((await where(page)).layers, ['sheet:menu']);
  await page.goBack();
  await until(page, () => !document.querySelector('.ed-layer'));
  assert.equal((await where(page)).screen, 'editor');
  // sub: a tool's sub-panel over its sheet, then a confirm over that: Back closes the top one only
  await shown(page, '.t2-bar-name').tap();
  await page.evaluate(async () => { const m = await import('/photos/ui/shell/sheet.js'); m.openSheet({ id: 'curves', kind: 'sub', title: 'Curves', height: 'half', items: [{ label: 'RGB', run: () => {} }] }); });
  await page.waitForSelector('.ed-layer[data-layer="sub:curves"]');
  await page.locator('.ed-layer .ed-sheet-title').tap();
  const said = page.evaluate(async () => (await import('/photos/ui/shell/sheet.js')).confirmSheet({ id: 'reset', title: 'Reset the curve?', yes: 'Reset' }));
  await page.waitForSelector('.ed-layer[data-layer="sheet:reset"]');
  assert.deepEqual((await where(page)).layers, ['sub:curves', 'sheet:reset']);
  await page.goBack();
  assert.equal(await said, false, 'Back on a confirm is its Cancel');
  await until(page, () => !document.querySelector('[data-layer="sheet:reset"]'));
  assert.deepEqual((await where(page)).layers, ['sub:curves'], 'the sub-panel is still there');
  await page.goBack();
  await until(page, () => !document.querySelector('.ed-layer'));
  // zoom stays local viewer state (never pushes a history rung or traps Back)
  await shown(page, '.t2-bar-name').tap();
  await page.evaluate(() => { window.Z.toggle(); });
  await page.locator('.t2-ed .vw-slot').dispatchEvent('pointerup');
  await until(page, () => window.Z.info().on);
  await outlast(page, 450);
  assert.deepEqual((await where(page)).layers, [], 'zooming does not push a history overlay rung');
  await page.evaluate(() => { window.Z.toggle(); });
  await until(page, () => !window.Z.info().on);
  // compare mode (Y), then Back: edit mode on the same photo
  await page.keyboard.press('y');
  await until(page, () => ((r) => r.current().mode === 'compare')(window.R));
  await page.locator('.t2-done:visible').waitFor();   // (the compare's keys stand in the editor's own foot, its Done with them)
  await page.goBack();
  await until(page, () => ((r) => r.current().mode === 'edit')(window.R));
  // a tab is not a rung
  await page.locator('#t2-tab-crop').tap();
  await until(page, () => ((r) => r.current().tool === 'crop')(window.R));
  // export from the editor: Back is the editor, on its tab
  await shown(page, '.t2-bar-export').tap();
  await atScreen(page, 'export');
  await page.goBack();
  await atScreen(page, 'editor');
  assert.equal((await where(page)).tool, 'crop');
  // settings from the editor's menu, a recipe's page inside it: Back walks the pages, then is the editor (another part of Settings is no rung)
  await shown(page, '[aria-label=More]').tap();
  await page.locator('.t2-pop-layer').getByRole('button', { name: 'Settings', exact: true }).tap();
  await atScreen(page, 'settings');
  await page.locator('.ed-set-tab[data-page=export]').tap();
  await page.locator('.ed-recipe-main').first().tap();
  await until(page, () => document.querySelector('.ed-set-page[data-page^="recipe:"]') && document.querySelectorAll('.ed-set-page').length === 1);
  await page.goBack();
  await until(page, () => document.querySelector('.ed-set-page[data-page=export]') && document.querySelectorAll('.ed-set-page').length === 1);
  await page.goBack();
  await atScreen(page, 'editor');
  // the editor: Back is the Library
  await page.goBack();
  await atScreen(page, 'library');
  // the Library is the root: Back is Thunderhead home (a cold start: the guard sends it there)
  assert.equal(await loads(page), 0, 'no document loaded inside the app');
  assert.deepEqual(errors, []);
  await page.goBack();
  await page.waitForURL((u) => u.pathname === '/');
  await context.close();
});

test('the same ladder with the on-screen back; the Home arrow; Escape', opts, async () => {
  const { context, page, errors } = await phone();
  await openFirst(page);
  await shown(page, '[aria-label=More]').tap();
  await page.waitForSelector('.t2-pop-layer');
  await page.locator('.t2-pop-layer [aria-label=Close]').tap();
  await until(page, () => !document.querySelector('.t2-pop-layer'));
  await page.keyboard.press('y');
  await until(page, () => ((r) => r.current().mode === 'compare')(window.R));
  await page.locator('.t2-done:visible').tap();
  await until(page, () => ((r) => r.current().mode === 'edit')(window.R));
  await shown(page, '.t2-bar-export').tap();
  await atScreen(page, 'export');
  await shown(page, '.ed-bar-back').tap();
  await atScreen(page, 'editor');
  await page.keyboard.press('Escape');   // Escape walks the ladder too
  await atScreen(page, 'library');
  const depth = await page.evaluate(async () => (await import('/photos/app/router.js')).entry().depth);
  assert.equal(depth, 0, 'the stack never drifted: back at the root entry');
  assert.equal(await loads(page), 0);
  assert.deepEqual(errors, []);
  await shown(page, '.lib-home').tap();
  await page.waitForURL((u) => u.pathname === '/');
  await context.close();
});

test('a cold start on a deep link: Back is the Library, then home; a reload keeps the place and its tab', opts, async () => {
  const { context, page, errors } = await phone({ at: (ids) => `${Q}&open=${ids[1]}&tool=detail` });
  await atScreen(page, 'editor');
  const r = await where(page);
  assert.equal(r.tool, 'detail');
  await until(page, () => document.querySelector('#t2-tab-detail')?.getAttribute('aria-selected') === 'true');
  await shown(page, '.t2-bar-name').tap();   // the first tap: the Library and the guard go in under the editor
  await page.locator('#t2-tab-looks').tap();
  await until(page, () => ((r) => r.current().tool === 'looks')(window.R));
  await page.reload({ waitUntil: 'load' });
  await atScreen(page, 'editor');
  assert.equal((await where(page)).tool, 'looks', 'the reload kept the tab (the address and the entry)');
  await page.goBack();
  await atScreen(page, 'library');
  await page.goBack();
  await page.waitForURL((u) => u.pathname === '/');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a photo that is not on the phone lands on the Library; Photos opened from home goes back to home', opts, async () => {
  const { context, page } = await phone({ at: () => `${Q}&open=not-here` });
  await atScreen(page, 'library');
  await until(page, () => /not on this phone/.test(document.getElementById('ed-toasts')?.textContent || ''));
  // from home: the shell's page, then Photos from it (as the ring does)
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.evaluate((u) => location.assign(u), `${EDITOR_URL}${Q}`);
  await page.waitForSelector('.ed-screen:not([hidden]) .lib-top');
  assert.equal(await page.evaluate(async () => (await import('/photos/app/router.js')).opener()), 'home');
  await shown(page, '.lib-home').tap();
  await page.waitForURL((u) => u.pathname === '/');
  await context.close();
});

test('reduced motion: screen changes are a cross-fade of 150 ms at most, nothing slides', opts, async () => {
  const { context, page, errors } = await phone({ reduced: true });
  // every move the page starts, as it starts it
  await page.evaluate(() => { window.MOVES = []; const a = Element.prototype.animate; Element.prototype.animate = function (k, o) { const r = a.call(this, k, o); window.MOVES.push({ ms: r.effect.getTiming().duration, frames: r.effect.getKeyframes().map((f) => f.transform || '') }); return r; }; });
  await openFirst(page);   // Settings from the editor's ⋯ menu (the Library's menu has none)
  await shown(page, '[aria-label=More]').tap();
  await page.locator('.t2-pop-layer').getByRole('button', { name: 'Settings', exact: true }).tap();
  await atScreen(page, 'settings');
  await page.locator('.ed-set-tab[data-page=storage]').tap();
  await until(page, () => window.MOVES.length > 0);
  const moves = await page.evaluate(() => window.MOVES);
  assert.ok(moves.length, 'the change ran through the motion system');
  for (const m of moves) { assert.ok(m.ms <= 150, `${m.ms} ms`); assert.equal(new Set(m.frames).size, 1, 'no transform moves'); }
  assert.deepEqual(errors, []);
  await context.close();
});

test('landscape docks the panel right (the tabs along its top); 390 wide clips nothing', opts, async () => {
  const wide = await phone({ viewport: { width: 915, height: 412 } });
  await openFirst(wide.page);
  await until(wide.page, () => document.querySelector('.t2-ed')?.dataset.layout === 'docked');
  const sheet = await wide.page.locator('.t2-ed .t2-sheet').boundingBox(), tabs = await wide.page.locator('.t2-ed .t2-tabs').boundingBox();
  assert.equal(Math.round(sheet.x + sheet.width), 915, 'the panel is on the right');
  assert.ok(tabs.x >= sheet.x - 1 && tabs.y < 412 / 2, 'its tabs are along its top');
  const bar = await shown(wide.page, '.t2-bar').boundingBox();
  assert.ok(bar.x + bar.width <= sheet.x + 1, 'the bar spans the photo only');
  await wide.context.close();
  const small = await phone({ viewport: { width: 390, height: 844 } });
  await openFirst(small.page);
  const out = await small.page.evaluate(() => [...document.querySelectorAll('.ed-screen:not([hidden]) .t2-bar *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map((e) => e.outerHTML.slice(0, 60)));
  assert.deepEqual(out, []);
  const keys = await small.page.evaluate(() => [...document.querySelectorAll('.ed-screen:not([hidden]) .t2-bar button')].filter((b) => !b.hidden && b.getBoundingClientRect().width).map((b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }));
  assert.ok(keys.every((s) => s >= 36), `the bar's keys are finger-sized (${keys})`);
  await small.context.close();
});
