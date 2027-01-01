// The new Library's select mode, batch keys and cull view (frontend/photos/ui/library/, EDITOR-ARCHITECTURE.md §4.6,
// §4.8, WP9) on invented photos: a hold then a drag paints a run, a section's Select takes it whole, a
// shift-click takes a range; rate, flag and label with Undo; albums and smart collections; stack and unstack; compare
// (`library:survey`); delete, asked plainly, and undone; and the cull view's keys with auto-advance.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { PHONES, holdAndDrag, launchOptions, openLibrary, seed, tileAt } from './lab-library-helpers.mjs';
import { outlast } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only', timeout: 240_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

const rec = (page, id) => page.evaluate(async (id) => { const s = await import('/photos/app/store.js'); return JSON.parse(JSON.stringify(s.photos().find((p) => p.id === id) || null)); }, id);
const sel = (page) => page.evaluate(async () => (await import('/photos/ui/library/index.js')).selection());
/** Polls the page until `fn()` is true (an async check, which waitForFunction would take as true at once). */
const until = async (page, fn, ms = 20_000) => { const end = Date.now() + ms; while (!(await page.evaluate(fn))) { if (Date.now() > end) throw new Error(`not so after ${ms} ms: ${fn}`); await page.waitForTimeout(100); } };
const key = (page, name) => page.getByRole('button', { name, exact: true });

test('select: paint a run, a section, a range; rate, flag, label with Undo; albums, smart collections, stacks', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  await seed(page, 120);
  // a hold on p1, dragged to p6: p1 … p6 in the grid's order
  await holdAndDrag(page, await tileAt(page, 'p1'), await tileAt(page, 'p6'));
  assert.deepEqual(await sel(page), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
  assert.match(await page.textContent('.lib-batch-n'), /^6 selected$/);
  // a tap takes one out; shift-click takes the range from the last
  await page.click('.lib-tile[data-id="p3"]');
  assert.deepEqual(await sel(page), ['p1', 'p2', 'p4', 'p5', 'p6']);
  await page.click('.lib-tile[data-id="p9"]', { modifiers: ['Shift'] });
  assert.deepEqual(await sel(page), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'], 'p3 … p9 from p3, the last tapped');
  // rate them all 3, then Undo puts each back as it was
  await key(page, 'Rate').click();
  await page.getByRole('button', { name: '3 stars' }).click();
  await until(page, async () => (await import('/photos/app/store.js')).photos().find((p) => p.id === 'p5').rating === 3);
  assert.match(await page.getAttribute('.lib-tile[data-id="p8"]', 'aria-label'), /3 stars/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(page, async () => (await import('/photos/app/store.js')).photos().find((p) => p.id === 'p5').rating === 5);
  assert.equal((await rec(page, 'p8')).rating, 2);
  // flag, label
  await key(page, 'Flag').click(); await page.locator('.lib-sheet').getByRole('button', { name: 'Reject' }).click();
  await key(page, 'Label').click(); await page.getByRole('button', { name: 'green' }).click();
  await until(page, async () => (await import('/photos/app/store.js')).photos().find((p) => p.id === 'p9').label === 'green');
  assert.equal((await rec(page, 'p2')).flag, 'reject');
  // an album made from the selection
  await key(page, 'Add to').click();
  await page.getByRole('textbox', { name: 'New collection’s name' }).fill('Harbour walk');
  await page.getByRole('button', { name: 'Create' }).click();
  await until(page, async () => (await import('/photos/ui/library/collections.js')).list().some((c) => c.name === 'Harbour walk' && c.ids.length === 9));
  // the section's Select: all of the day; again: none of it
  await key(page, 'None').click();
  await page.getByRole('button', { name: /^Select all of Tuesday, October 20/ }).first().click();
  assert.equal((await sel(page)).length, 40);
  await page.getByRole('button', { name: /^Select all of Tuesday, October 20/ }).first().click();
  assert.equal((await sel(page)).length, 0);
  // stack p10 … p12 (one tile, a count of 3), then unstack
  for (const id of ['p10', 'p11', 'p12']) await page.click(`.lib-tile[data-id="${id}"]`);
  await key(page, 'More').click(); await page.getByRole('button', { name: 'Stack', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.lib-tile[data-id="p11"]') && document.querySelector('.lib-tile[data-id="p10"] .lib-b-count')?.textContent === '3');
  await key(page, 'None').click(); await page.click('.lib-tile[data-id="p10"]');   // the stack's top alone
  await until(page, async () => (await import('/photos/ui/library/index.js')).selection().length === 1);
  await key(page, 'More').click(); await page.getByRole('button', { name: /^Unstack/ }).click();
  await page.waitForSelector('.lib-tile[data-id="p11"]');
  await key(page, 'Done selecting').click();
  // the album as the view; a filter saved as a smart collection
  await page.getByRole('button', { name: 'Collection: Photos' }).click();
  await page.getByRole('button', { name: /^Harbour walk/ }).click();
  assert.match(await page.textContent('.lib-sub'), /^9 of 120 photos$/);
  assert.equal(await page.textContent('.lib-title'), 'Harbour walk');
  await page.getByRole('button', { name: 'Collection: Harbour walk' }).click();
  await page.getByRole('button', { name: /^All photos/ }).click();
  await page.getByRole('button', { name: /^Picks/ }).click();
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('button', { name: /^Save as smart collection/ }).click();
  await page.getByRole('textbox', { name: 'Smart collection’s name' }).fill('Keepers');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.lib-title')?.textContent === 'Keepers');
  assert.match(await page.textContent('.lib-sub'), /^\d+ of 120 photos$/);
  const keepers = await page.evaluate(async () => (await import('/photos/ui/library/collections.js')).list().find((c) => c.name === 'Keepers'));
  assert.deepEqual([keepers.kind, keepers.rule], ['smart', { flag: ['pick'] }]);
  // a new pick joins it by itself
  await page.evaluate(async () => (await import('/photos/app/store.js')).update('p0', { flag: 'pick' }));
  await page.waitForSelector('.lib-tile[data-id="p0"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('compare and delete: library:survey with the chosen photos; delete asks plainly and Undo brings them back', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.small });
  await seed(page, 60);
  await page.evaluate(async () => { const bus = await import('/photos/app/bus.js'); bus.on('library:survey', (d) => { /** @type {any} */ (window).SURVEY = d.ids; }); });
  await key(page, 'Select').click();
  for (const id of ['p0', 'p1', 'p2']) await page.click(`.lib-tile[data-id="${id}"]`);
  await key(page, 'More').click(); await page.getByRole('button', { name: /^Compare/ }).click();
  // the editor's survey mode (ui/viewer/survey.js): the shell is always there now, so the Library's own survey is not shown
  await page.waitForSelector('.vw-survey .vw-sv-pane');
  assert.deepEqual(await page.evaluate(() => /** @type {any} */ (window).SURVEY), ['p0', 'p1', 'p2']);
  assert.equal(await page.locator('.vw-survey .vw-sv-pane').count(), 3, 'the three chosen, side by side');
  assert.equal(await page.locator('.lib-survey').count(), 0, 'not the Library’s own survey as well');
  await page.keyboard.press('4');   // the first pane chosen: rated 4
  await until(page, async () => (await import('/photos/app/store.js')).photos().find((p) => p.id === 'p0').rating === 4);
  await page.keyboard.press('Escape');   // leaves the survey: Back to the Library, the three still selected
  await page.waitForFunction(() => !document.querySelector('.vw-survey') && document.querySelector('.ed-screen[data-screen="editor"]')?.hidden);   // (the editor's screen, under it, gone once the move back is over)
  // delete
  await key(page, 'More').click(); await page.getByRole('button', { name: /^Delete/ }).click();
  const said = await page.textContent('.lib-sheet.confirm');
  assert.match(said, /Delete 3 photos\?/);
  assert.match(said, /Their originals are only on this phone/);
  assert.match(said, /bring them back for 7 days/);
  await page.waitForFunction(() => document.activeElement?.textContent === 'Keep');   // the safe answer is focused
  await page.locator('.lib-sheet.confirm').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.lib-tile[data-id="p1"]'));
  assert.match(await page.textContent('.lib-snack'), /Deleted 3 photos/);
  assert.equal(await page.evaluate(async () => (await import('/photos/app/store.js')).deleted().length), 3);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForSelector('.lib-tile[data-id="p1"]');
  assert.equal(await page.evaluate(async () => (await import('/photos/app/store.js')).deleted().length), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('cull: keys rate, flag and label, auto-advance steps on, arrows go back, Escape returns to the grid', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  await seed(page, 30);
  await key(page, 'Cull').click();
  await page.waitForSelector('.lib-cull');
  assert.equal(await page.textContent('.lib-cull-pos'), '1 of 30');
  await page.keyboard.press('3');
  await page.waitForFunction(() => document.querySelector('.lib-cull-pos')?.textContent === '2 of 30');
  assert.equal((await rec(page, 'p0')).rating, 3);
  await page.keyboard.press('p'); await page.waitForFunction(() => document.querySelector('.lib-cull-pos')?.textContent === '3 of 30');
  await page.keyboard.press('x'); await page.waitForFunction(() => document.querySelector('.lib-cull-pos')?.textContent === '4 of 30');
  await page.keyboard.press('7'); await page.waitForFunction(() => document.querySelector('.lib-cull-pos')?.textContent === '5 of 30');
  assert.deepEqual([(await rec(page, 'p1')).flag, (await rec(page, 'p2')).flag, (await rec(page, 'p3')).label], ['pick', 'reject', 'yellow']);
  // the keys for a thumb: a star tapped again comes off; Reject and Pick likewise; the filmstrip goes to a photo
  const at = (/** @type {number} */ n) => page.waitForFunction((t) => document.querySelector('.lib-cull-pos')?.textContent === t, `${n} of 30`);
  assert.equal(await page.locator('.lib-strip-cell[aria-selected="true"]').count(), 1, 'the photo on screen is ringed in the strip');
  await page.locator('.lib-strip-cell').nth(0).click(); await at(1);
  assert.equal(await page.locator('.lib-mark-star.on').count(), 3, 'p0’s three stars lit');
  await page.getByRole('button', { name: '3 stars' }).click(); await at(2);
  assert.equal((await rec(page, 'p0')).rating, 0, 'tapped again: no stars');
  await page.locator('.lib-strip-cell').nth(0).click(); await at(1);
  await page.getByRole('button', { name: '3 stars' }).click(); await at(2);
  assert.equal(await key(page, 'Pick').getAttribute('aria-pressed'), 'true');
  await key(page, 'Pick').click(); await at(3);
  assert.equal((await rec(page, 'p1')).flag, 'none', 'Pick tapped again: no flag');
  await key(page, 'Reject').click(); await at(4);
  await page.keyboard.press('ArrowRight'); await at(5);
  // auto-advance off (the ⋯ menu, which opens over the cull view): a mark stays on the photo
  await page.locator('.lib-cull').getByRole('button', { name: 'More' }).click();
  await page.getByRole('switch', { name: 'Next photo after each mark' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('u');
  await outlast(page, 300);   // the 160 ms advance timer, had there been one, has run
  assert.equal(await page.textContent('.lib-cull-pos'), '5 of 30');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  assert.equal(await page.textContent('.lib-cull-pos'), '3 of 30');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.textContent('.lib-cull-pos'), '4 of 30');
  // a swipe left steps on
  const st = await page.locator('.lib-cull-stage').boundingBox();
  await page.mouse.move(st.x + st.width * 0.8, st.y + st.height / 2); await page.mouse.down(); await page.mouse.move(st.x + st.width * 0.2, st.y + st.height / 2, { steps: 5 }); await page.mouse.up();
  assert.equal(await page.textContent('.lib-cull-pos'), '5 of 30');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.lib-cull'));
  assert.match(await page.getAttribute('.lib-tile[data-id="p0"]', 'aria-label'), /3 stars/, 'the grid shows the marks');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Back ends select mode before it leaves the Library; coming back from Export keeps what was selected', opts, async () => {
  const { context, page, errors } = await openLibrary(browser, base, { viewport: PHONES.a15 });
  await seed(page, 30);
  const mode = () => page.evaluate(() => [location.pathname, !!document.querySelector('.lib.selecting')].join());
  const soon = (/** @type {string} */ want) => page.waitForFunction((w) => [location.pathname, !!document.querySelector('.lib.selecting')].join() === w, want);
  const at = await mode(), place = at.split(',')[0];
  await key(page, 'Select').click(); await page.click('.lib-tile[data-id="p2"]');
  await soon(`${place},true`); await page.goBack(); await soon(`${place},false`);
  assert.equal(await page.evaluate(async () => (await import('/photos/ui/library/index.js')).state().sel.length), 0);
  // a hold begins it too, with the finger still down
  await holdAndDrag(page, await tileAt(page, 'p1'), await tileAt(page, 'p3'));
  await soon(`${place},true`); await page.goBack(); await soon(`${place},false`);
  await key(page, 'Select').click(); for (const id of ['p4', 'p5']) await page.click(`.lib-tile[data-id="${id}"]`);
  await key(page, 'Export').click(); await page.waitForFunction(() => /screen=export|export/.test(location.search + location.hash) || document.querySelector('[data-screen=export] .xp-body'));
  await page.goBack(); await soon(`${place},true`);
  assert.deepEqual(await sel(page), ['p4', 'p5']);
  await page.keyboard.press('Escape'); await soon(`${place},false`);
  assert.deepEqual(errors, []);
  await context.close();
});
