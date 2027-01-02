// The new editor's frame and its slider (frontend/photos/ui/editor, ui/controls/slider.js; docs/design/
// EDITOR-ARCHITECTURE.md §4.1–§4.5) on the real engine, a JPEG drawn by the test, at 412 × 915 with touch:
// a drag moves the value by the finger's travel (no jump to where it touched), one history step a drag and at most one
// draft frame a display frame; a slow finger is finer; two taps on the label reset; a typed value; the ± keys; the keyboard; the
// value's text and aria. Tabs change by a tap only (a sideways swipe on the sheet changes nothing); the sheet's three
// heights, remembered per tab. An edit made with a slider is kept: back to the Library and opened again, and after a reload.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto, shellReady, SESSION } from './helpers/editor.mjs';
import { until as waitUntil, outlast } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** The new editor with a drawn JPEG open. @param {{ viewport?: { width: number, height: number }, query?: string, context?: object }} [o] */
export async function tools(o = {}) {
  const ed = await openEditor(browser, base, { query: `?readback${o.query || ''}`, viewport: o.viewport, context: o.context });
  const [id] = await addDrawn(ed.page, [{ name: 'DSCF0412.jpg', w: 1200, h: 800 }]);
  await openPhoto(ed.page, id);
  await ed.page.waitForSelector('.t2-ed .t2-sl');
  await rest(ed.page);
  return ed;
}
const rest = (page) => page.evaluate(async (S) => { const s = await import(S); for (let i = 0; i < 400 && s.busy(); i++) await new Promise((r) => setTimeout(r, 25)); await new Promise((r) => setTimeout(r, 120)); }, SESSION);
const value = (page, name) => page.evaluate(async ([S, n]) => (await import(S)).value(n), [SESSION, name]);
const steps = (page) => page.evaluate(async (S) => (await import(S)).history().steps.length, SESSION);
/** All of Light's controls, its Exposure slider's row box. */
async function exposureRow(page) {
  await page.evaluate(async () => (await import('/photos/ui/editor/screen.js')).editorNow().setHeight('full'));
  await page.waitForTimeout(500);
  const row = page.locator('.t2-sheet-body .t2-sl[data-path="light.exposure"]');
  await row.scrollIntoViewIfNeeded();
  // (two to a row, but a finger's travel is a whole line's: ui/tools/kit.js)
  const travel = await row.evaluate((e) => Math.max(300, /** @type {HTMLElement} */ (e.parentElement).clientWidth * 0.9));
  return { row, travel, box: /** @type {{ x: number, y: number, width: number, height: number }} */ (await row.boundingBox()) };
}

test('a drag moves Exposure by its travel, as one step, at most a draft frame a display frame', opts, async () => {
  const { context, page, errors } = await tools();
  const { row, box, travel } = await exposureRow(page);
  const before = await steps(page);
  // touching the track far right of the thumb does not jump the value
  const y = box.y + box.height - 8, x0 = box.x + box.width * 0.85;
  await page.evaluate(() => { window.__raf = 0; const f = () => { window.__raf++; window.__rid = requestAnimationFrame(f); }; f(); });
  await page.evaluate(async () => { const p = await import('/photos/app/pace.js'); p.fresh(); });
  await page.mouse.move(x0, y); await page.mouse.down();
  await outlast(page, 60);
  assert.equal(await value(page, 'Exposure'), 0, 'no jump to the touch');
  // taken as a drag at 3 px (counted from there), then a quarter of the travel to the right: a quarter of the range
  // (10 EV) is +2.5 EV at a quick finger's full gain and 0.3 of that at a slow one's (slider.js `glide`; the exact gain for
  // a speed is tests/photos-slider-glide.test.mjs's), and how quick these moves are is the machine's
  await page.mouse.move(x0 + 3, y);
  for (let i = 1; i <= 20; i++) { await page.mouse.move(x0 + 3 + (travel / 4) * (i / 20), y); }
  await page.mouse.up();
  await rest(page);
  const v = await value(page, 'Exposure');
  assert.ok(v >= 2.5 * 0.3 - 0.1 && v <= 2.5 + 0.15, `moved by its travel times the gain, 0.3 to 1 (${v})`);
  const counts = await page.evaluate(async () => { cancelAnimationFrame(window.__rid); const p = await import('/photos/app/pace.js'); return { drawn: p.count.drawn, asked: p.count.asked, raf: window.__raf }; });
  assert.ok(counts.drawn <= counts.raf, `drafts ${counts.drawn} ≤ display frames ${counts.raf}`);
  assert.ok(counts.asked <= counts.raf + 2, `one draw asked a display frame at most (${counts.asked} for ${counts.raf})`);
  assert.equal(await steps(page), before + 1, 'one history step for the drag');
  assert.equal(await row.locator('.t2-sl-value').textContent(), `+${v.toFixed(2)}`);
  assert.equal(await row.locator('[role=slider]').getAttribute('aria-valuetext'), `+${v.toFixed(2)} EV`);
  assert.ok(await row.evaluate((el) => el.classList.contains('edited')), 'the edited dot');
  // two taps on the label: back to where it starts
  const label = row.locator('.t2-sl-label');
  await label.click(); await label.click();
  await rest(page);
  assert.equal(await value(page, 'Exposure'), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the strip at peek: a finger on any tile has it at once and moves it in the same stroke; a hold shows the photo without it, two taps put it back', opts, async () => {
  const { context, page, errors } = await tools();
  await page.evaluate(async () => (await import('/photos/ui/editor/screen.js')).editorNow().setHeight('peek'));
  const tile = page.locator('.t2-peek .t2-tl[data-path="light.contrast"]'), wide = () => tile.evaluate((e) => e.classList.contains('on'));
  await outlast(page, 500);
  assert.equal(await wide(), false, 'Exposure is in hand to start with');
  const n0 = await steps(page), a = await tile.boundingBox(), y = a.y + a.height / 2;
  await page.mouse.move(a.x + a.width / 2, y); await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + a.width / 2 + i * 5, y);
  await page.mouse.up(); await rest(page);
  const v = await value(page, 'Contrast'), n = await steps(page);
  assert.ok(v > 0, `the stroke that took it moved it (${v})`);
  assert.equal(n, n0 + 1, 'one step');
  assert.equal(await wide(), true, 'and it stays in hand, open');
  assert.equal(await value(page, 'Exposure'), 0, 'the tile that gave way kept its value');
  assert.equal(await tile.locator('.t2-sl-value').textContent(), `+${v}`);
  // held: the photo without it, while the value stays; the hold's own end is no tap
  const comparing = () => page.evaluate(async () => (await import('/photos/ui/editor/deps.js')).doc().comparing());
  await outlast(page, 500);   // (past the two taps' time, and the tile's opening)
  const b = await tile.locator('.t2-sl-label').boundingBox(), at = /** @type {[number, number]} */ ([b.x + b.width / 2, b.y + b.height / 2]);
  await page.mouse.move(...at); await page.mouse.down();
  await waitUntil(comparing, { message: 'the hold shows it' });
  await page.mouse.up(); await rest(page);
  assert.equal(await comparing(), false, 'let go, the edit is back');
  assert.equal(await value(page, 'Contrast'), v);
  assert.equal(await steps(page), n);
  await outlast(page, 400);
  await page.mouse.click(...at); await page.mouse.click(...at); await rest(page);
  assert.equal(await value(page, 'Contrast'), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('an edit made with a slider is kept: back to the Library, opened again, and after a reload', opts, async () => {
  const { context, page, errors } = await tools();
  const { row, box, travel } = await exposureRow(page);
  const y = box.y + box.height - 8, x0 = box.x + box.width * 0.5;
  await page.mouse.move(x0, y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x0 + (travel / 10) * (i / 10), y);
  await page.mouse.up();
  await rest(page);
  const v = await value(page, 'Exposure');
  assert.ok(v >= 0.25, `moved, by at least the slow gain of a tenth of the travel (${v})`);
  const id = await page.evaluate(async (S) => (await import(S)).current().id, SESSION);
  const reopen = async () => {
    await page.waitForSelector(`.lib-tile[data-id="${id}"]`);
    await page.click(`.lib-tile[data-id="${id}"]`);
    await page.waitForSelector('.t2-ed .t2-sl[data-path="light.exposure"]', { state: 'attached' });
    await rest(page);
    await waitUntil(() => page.evaluate(async ([S, id]) => { const p = await import(S); return p.current()?.id === id && p.ready; }, [SESSION, id]), { message: 'the photo open again' });
  };
  // back to the Library with the bar's back key, and the photo opened again from its tile
  await page.click('.t2-bar-back');
  await reopen();
  assert.equal(await value(page, 'Exposure'), v, 'kept on going back and opening it again');
  // the page loaded anew (the session's write on leaving): the Library, the tile, the same value
  await page.evaluate(async (S) => (await import(S)).saveNow(), SESSION);
  await page.goto(page.url().replace(/[?].*$/, '?readback'), { waitUntil: 'load' });
  await shellReady(page);
  await reopen();
  assert.equal(await value(page, 'Exposure'), v, 'kept after a reload');
  assert.equal(await page.locator('.t2-sheet-body .t2-sl[data-path="light.exposure"] .t2-sl-value').textContent(), `+${v.toFixed(2)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a slow finger, typing, the ± keys and the keyboard', opts, async () => {
  const { context, page } = await tools();
  const { row, box, travel } = await exposureRow(page);
  const y = box.y + box.height - 8, x0 = box.x + box.width * 0.5;
  // held still first changes nothing now (no fine mode); dragged slowly, a quarter of the travel moves 0.3 of it
  await page.mouse.move(x0, y); await page.mouse.down();
  await outlast(page, 450);   // (longer than the old hold: nothing may change in it)
  assert.equal(await row.locator('.t2-sl-fine').isHidden(), true, 'no fine mode on a hold');
  await page.mouse.move(x0 + 3, y);
  for (let i = 1; i <= 40; i++) { await page.waitForTimeout(40); await page.mouse.move(x0 + 3 + (travel / 4) * (i / 40), y); }
  await page.mouse.up(); await rest(page);
  const slow = await value(page, 'Exposure');
  assert.ok(Math.abs(slow - 0.75) < 0.08, `a slow quarter of the travel moves 0.3 as far (${slow})`);
  // typed: clamped into the range
  await row.locator('.t2-sl-value').click();
  const input = row.locator('input');
  await input.fill('9'); await input.press('Enter'); await rest(page);
  assert.equal(await value(page, 'Exposure'), 5, 'out of range clamps');
  await row.locator('.t2-sl-value').click();
  await row.locator('input').fill('−1.2'); await row.locator('input').press('Enter'); await rest(page);
  assert.equal(await value(page, 'Exposure'), -1.2);
  // the ± keys: one step each
  await row.locator('.t2-sl-step[data-by="1"]').click(); await rest(page);
  assert.equal(await value(page, 'Exposure'), -1.19);
  // the keyboard on the focused slider
  const s = row.locator('[role=slider]');
  await s.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowRight'); await rest(page);
  assert.equal(await value(page, 'Exposure'), -1.08);
  await page.keyboard.press('End'); await rest(page); assert.equal(await value(page, 'Exposure'), 5);
  await page.keyboard.press('Delete'); await rest(page); assert.equal(await value(page, 'Exposure'), 0);
  assert.equal(await s.getAttribute('aria-valuenow'), '0');
  await context.close();
});

test('tabs change by a tap only; the sheet’s heights are kept per tab', opts, async () => {
  const { context, page } = await tools();
  const tab = () => page.evaluate(async () => (await import('/photos/ui/editor/screen.js')).editorNow().tab());
  const height = () => page.evaluate(async () => (await import('/photos/ui/editor/screen.js')).editorNow().height());
  await page.click('#t2-tab-light'); await page.click('#t2-tab-light');   // (a tap on the active tab: peek ↔ half)
  await page.locator('#t2-tab-light').click();
  const h0 = await height();
  // a sideways swipe over the sheet's body and over the tab row changes no tab
  const sheet = await page.locator('.t2-sheet').boundingBox();
  for (const yy of [sheet.y + 40, sheet.y + sheet.height - 30]) { await page.mouse.move(sheet.x + sheet.width - 20, yy); await page.mouse.down(); await page.mouse.move(sheet.x + 20, yy, { steps: 8 }); await page.mouse.up(); }
  assert.equal(await tab(), 'light', 'a swipe changes no tab');
  await page.click('#t2-tab-color');
  assert.equal(await tab(), 'color');
  assert.equal(await page.locator('#t2-tab-color').getAttribute('aria-selected'), 'true');
  // the grabber: tapped it steps up; Color at full, Light kept its own
  await page.evaluate(async () => (await import('/photos/ui/editor/screen.js')).editorNow().setHeight('full'));
  await page.click('#t2-tab-light'); assert.equal(await height(), h0, 'Light kept its height');
  await page.click('#t2-tab-color'); assert.equal(await height(), 'full', 'Color kept its height');
  await waitUntil(async () => ((await page.locator('.t2-sheet').boundingBox())?.height ?? 0) > 915 * 0.7, { message: 'the sheet reached full height' });
  const full = (await page.locator('.t2-sheet').boundingBox()).height;
  assert.ok(full > 915 * 0.7 && full < 915 * 0.76, `full is as tall as Color's tools, up to 74 % (${full})`);
  await page.locator('.t2-grab').click();
  await waitUntil(async () => (await height()) === 'peek' && ((await page.locator('.t2-sheet').boundingBox())?.height ?? 999) <= 270, { message: 'the sheet came down to peek' });
  assert.equal(await height(), 'peek');
  const peek = (await page.locator('.t2-sheet').boundingBox()).height;
  assert.ok(peek >= 240 && peek <= 270, `peek (${peek})`);
  const photo = await page.locator('.t2-photo').boundingBox();
  assert.ok(photo.y + photo.height <= (await page.locator('.t2-sheet').boundingBox()).y + 1, 'the photo stands above the sheet, never under it');
  // the keyboard's digits
  await page.locator('.t2-bar-name').click();
  await page.keyboard.press('3'); assert.equal(await tab(), 'detail');
  await context.close();
});

test('a slider made on its own (as WP8 makes them, outside the sheet) works with no editor around it', opts, async () => {
  const { context, page, errors } = await openEditor(browser, base, { query: '?readback' });
  const got = await page.evaluate(async () => {
    const { slider } = await import('/photos/ui/controls/slider.js');
    const seen = [];
    const s = slider({ control: { id: 'layer.opacity', label: 'Opacity', min: 0, max: 100, step: 1, def: 100, unit: '%', format: (v) => `${Math.round(v)}%` }, value: 40, onInput: (v) => seen.push(['in', v]), onCommit: (v) => seen.push(['out', v]) });
    document.body.append(s.el); s.el.style.cssText = 'position:fixed;left:0;top:0;width:390px';
    s.track.focus(); s.track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const ring = getComputedStyle(s.track).outlineStyle;
    return { seen, text: s.el.querySelector('.t2-sl-value').textContent, aria: s.track.getAttribute('aria-valuetext'), ring };
  });
  assert.deepEqual(got.seen, [['out', 41]]);
  assert.equal(got.text, '41%'); assert.equal(got.aria, '41%');
  assert.equal(got.ring, 'none', 'one focus ring: the row’s, not the track’s outline too');
  assert.deepEqual(errors, []);
  await context.close();
});
