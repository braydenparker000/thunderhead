// The new Library's grid (frontend/photos/ui/library/, EDITOR-ARCHITECTURE.md §4.6, WP9), with
// invented photos written into the phone's storage: 5,000 of them keep the page small (only the tiles near the screen
// are in it) and the scroll free of long tasks; the sorts, the tile size (remembered), Find and the filter chips; a
// change to one photo repaints its tile alone; a missing original is shown and can be removed; and coming back (a reload,
// or Back from the editor) finds the grid where it was, with the selection.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { addDrawn } from './helpers/editor.mjs';
import { PHONES, launchOptions, longTasks, openLibrary, reload, seed, settled, tileAt } from './lab-library-helpers.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 240_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

const tiles = (page) => page.evaluate(() => [...document.querySelectorAll('.lib-tile')].filter((t) => t.dataset.id).map((t) => t.dataset.id));
const sortKey = (page, by) => page.getByRole('button', { name: `Sort: ${by}`, exact: true });
const firstTile = (page) => page.evaluate(() => { const top = document.querySelector('.lib-scroll').getBoundingClientRect().top; return [...document.querySelectorAll('.lib-tile')].filter((t) => t.dataset.id).map((t) => [t.dataset.id, t.getBoundingClientRect()]).filter(([, r]) => r.bottom > top + 44).sort((a, b) => a[1].top - b[1].top || a[1].left - b[1].left)[0]?.[0]; });

test('5,000 photos: a bounded page, a scroll without long tasks, the last photo reached by the scrubber', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  await seed(page, 5000);
  await page.waitForSelector('.lib-tile[data-id="p0"]');
  assert.match(await page.textContent('.lib-sub'), /^5,000 photos$/);
  const count = () => page.evaluate(() => ({ tiles: document.querySelectorAll('.lib-tile').length, nodes: document.querySelectorAll('.lib *').length }));
  const at0 = await count();
  assert.ok(at0.tiles <= 120, `tiles in the page: ${at0.tiles}`);
  assert.ok(at0.nodes <= 2500, `elements in the Library: ${at0.nodes}`);
  // a long scroll, a frame at a time, as a finger's fling would make it
  await longTasks.mark(page);
  const frames = await page.evaluate(async () => {
    const sc = document.querySelector('.lib-scroll'), gaps = [];
    let t = performance.now();
    for (let k = 0; k < 120; k++) { sc.scrollTop += 140; await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); gaps.push(n - t); t = n; }
    return gaps;
  });
  const long = await longTasks.read(page);
  assert.ok(long.length <= 3 && Math.max(0, ...long) < 250, `long tasks while scrolling: ${long.map(Math.round)}`);
  assert.ok(frames.filter((g) => g > 100).length <= 4, `frames over 100 ms: ${frames.filter((g) => g > 100).map(Math.round)}`);
  const mid = await count();
  assert.ok(mid.tiles <= 120 && mid.nodes <= 2500, `still bounded after scrolling: ${JSON.stringify(mid)}`);
  // the scrubber to the bottom: the oldest photo
  const sb = await page.locator('.lib-scrub').boundingBox();
  await page.mouse.move(sb.x + sb.width / 2, sb.y + 40); await page.mouse.down(); await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height - 2, { steps: 6 }); await page.mouse.up();
  await page.waitForSelector('.lib-tile[data-id="p4999"]');
  assert.ok((await count()).tiles <= 120);
  assert.deepEqual(errors, []);
  await context.close();
});

test('sorts both ways, tile size remembered, Find and the chips', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.small });
  await seed(page, 240);
  assert.equal(await firstTile(page), 'p0', 'newest first');
  // capture time, oldest first
  await sortKey(page, 'Capture time').click();
  await page.getByRole('button', { name: 'Oldest first' }).click();
  await page.keyboard.press('Escape');
  assert.equal(await firstTile(page), 'p239');
  // by name, A to Z / Z to A
  await sortKey(page, 'Capture time').click();
  await page.getByRole('button', { name: 'File name' }).click();
  assert.equal(await firstTile(page), 'p0', 'DSCF1000 first, A to Z');
  await sortKey(page, 'Name').click();
  await page.getByRole('button', { name: 'Z to A' }).click();
  await page.keyboard.press('Escape');
  assert.equal(await firstTile(page), 'p239');
  // rating: most stars first, sections by stars
  await sortKey(page, 'Name').click();
  await page.getByRole('button', { name: 'Rating', exact: true }).click();
  await sortKey(page, 'Rating').click();
  await page.getByRole('button', { name: 'Most stars first' }).click();
  await page.keyboard.press('Escape');
  const top = await firstTile(page);
  assert.equal(Number(top.slice(1)) % 6, 5, 'a five-star photo first');
  assert.match(await page.textContent('.lib-head'), /★★★★★/);
  // import time
  await sortKey(page, 'Rating').click();
  await page.getByRole('button', { name: 'Import time' }).click();
  assert.match(await page.textContent('.lib-head'), /^Imported/);
  await sortKey(page, 'Import time').click();
  await page.getByRole('button', { name: 'Capture time', exact: true }).click();
  await sortKey(page, 'Capture time').click();
  await page.getByRole('button', { name: 'Newest first' }).click();
  await page.keyboard.press('Escape');
  // tile size: the slider in the menu, remembered over a reload
  const width = () => page.evaluate(() => document.querySelector('.lib-tile').getBoundingClientRect().width);
  const w0 = await width();
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('slider', { name: 'Tile size' }).press('ArrowLeft');
  await page.keyboard.press('Escape');
  const w1 = await width();
  assert.ok(w1 < w0 * 0.8, `denser: ${w0} → ${w1}`);
  await reload(page);
  // (the grid may lay out once at the default before the remembered size is read: the size it comes to rest at is the claim)
  await page.waitForFunction((w) => Math.abs(/** @type {HTMLElement} */ (document.querySelector('.lib-tile')).getBoundingClientRect().width - w) < 1, w1, { timeout: 15_000 }).catch(() => {});
  assert.ok(Math.abs((await width()) - w1) < 1, `the size is kept (${await width()} for ${w1}, from ${w0})`);
  assert.equal(await firstTile(page), 'p0', 'and the sort');
  // Find: a camera and an ISO
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Find photos' }).fill('x100vi iso 800');
  const found = await page.evaluate(() => (/** @type {any} */ (window)).document.querySelector('.lib-sub').textContent);
  assert.match(found, /^16 of 240 photos$/, found);   // i % 3 === 2 and i % 5 === 2: i ≡ 2 (mod 15), 16 of 240
  for (const id of await tiles(page)) { const i = Number(id.slice(1)); assert.ok(i % 15 === 2, id); }
  await page.getByRole('searchbox', { name: 'Find photos' }).fill('');
  // the quick row, and another part of the filter with its ×
  await page.getByRole('button', { name: /^Rejects/ }).click();
  for (const id of await tiles(page)) assert.equal(Number(id.slice(1)) % 9, 4, id);
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('button', { name: 'Green', exact: true }).click();
  await page.getByRole('button', { name: /^Show \d/ }).click();
  await page.getByRole('button', { name: /^Green.*: remove$/ }).click();
  for (const id of await tiles(page)) assert.equal(Number(id.slice(1)) % 9, 4, id);
  await page.getByRole('button', { name: /^All/ }).click();
  assert.match(await page.textContent('.lib-sub'), /^240 photos$/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a change to one photo repaints its tile alone; a missing original shows and can be removed', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  await seed(page, 120);
  await page.evaluate(async () => { const raw = await (await navigator.storage.getDirectory()).getDirectoryHandle('raw'); await raw.removeEntry('p2.raf'); });
  await reload(page);
  await page.waitForFunction(() => !document.querySelector('.lib-tile[data-id="p2"] .lib-b-missing')?.hidden);
  assert.match(await page.getAttribute('.lib-tile[data-id="p2"]', 'aria-label'), /original missing/);
  const touched = await page.evaluate(async () => {
    const store = await import('/photos/app/store.js'), seen = new Set();
    const mo = new MutationObserver((l) => { for (const m of l) { const t = /** @type {Element} */ (m.target.nodeType === 1 ? m.target : m.target.parentElement); seen.add(t.closest('.lib-tile')?.getAttribute('data-id') || t.className); } });
    mo.observe(document.querySelector('.lib-space'), { subtree: true, attributes: true, childList: true, characterData: true });
    await store.update('p5', { rating: 1, label: 'green' });
    await new Promise((r) => setTimeout(r, 100));
    mo.disconnect();
    return [...seen];
  });
  assert.deepEqual(touched, ['p5'], 'only p5’s tile was written');
  assert.match(await page.getAttribute('.lib-tile[data-id="p5"]', 'aria-label'), /1 star, pick, green label/);
  // the missing one: filtered, its info says so and removes it (recoverable)
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('button', { name: 'Original missing' }).click();
  await page.getByRole('button', { name: /^Show 1$/ }).click();
  assert.deepEqual(await tiles(page), ['p2']);
  await page.evaluate(() => import('/photos/ui/library/info.js').then((m) => m.infoSheet('p2')));
  await page.getByRole('button', { name: 'Remove from the Library' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.lib-tile[data-id="p2"]'));
  assert.ok(await page.evaluate(async () => (await import('/photos/app/store.js')).deleted().some((p) => p.id === 'p2')), 'in the deleted photos, for a week');
  assert.deepEqual(errors, []);
  await context.close();
});

test('coming back: a reload keeps the place and the selection; Back from the editor lands on the photo just left', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  await seed(page, 400);
  const [drawn] = await addDrawn(page, [{ name: 'IMG_0420.jpg', lastModified: Date.UTC(2026, 6, 1) }]);   // the oldest: last in the grid
  await reload(page);
  // select three, scroll down, reload
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  for (const id of ['p0', 'p1', 'p4']) await page.click(`.lib-tile[data-id="${id}"]`);
  await page.evaluate(() => { document.querySelector('.lib-scroll').scrollTop = 4000; });
  await page.waitForTimeout(150);
  const was = await firstTile(page);
  await page.waitForTimeout(400);
  await reload(page);
  await page.waitForFunction((id) => document.querySelector(`.lib-tile[data-id="${id}"]`), was);
  assert.equal(await firstTile(page), was, 'the same photo at the top');
  assert.match(await page.textContent('.lib-batch-n'), /^3 photos selected$/);
  assert.equal(await page.evaluate(async () => (await import('/photos/ui/library/index.js')).selection().join()), 'p0,p1,p4');
  await page.getByRole('button', { name: 'Done selecting' }).click();
  // the drawn photo at the bottom: open it, then Back
  await page.evaluate(() => { const sc = document.querySelector('.lib-scroll'); sc.scrollTop = sc.scrollHeight; });
  await page.waitForSelector(`.lib-tile[data-id="${drawn}"]`);
  const before = (await tileAt(page, drawn)).y;
  await page.click(`.lib-tile[data-id="${drawn}"]`);
  await page.waitForFunction(() => /** @type {any} */ (history.state)?.ph?.route?.screen === 'editor');
  assert.equal(await page.evaluate(() => /** @type {any} */ (history.state)?.ph?.route?.photo), drawn);
  await page.goBack();
  await page.waitForFunction(() => /** @type {any} */ (history.state)?.ph?.route?.screen === 'library');
  await page.waitForSelector(`.lib-tile[data-id="${drawn}"]`);
  await settled(page);
  assert.ok(Math.abs((await tileAt(page, drawn)).y - before) < 4, 'its tile where it was');
  assert.deepEqual(errors, []);
  await context.close();
});
