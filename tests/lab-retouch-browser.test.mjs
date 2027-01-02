// The Retouch tab on the real engine (frontend/photos/ui/tools/retouch.js, ui/layers/spots.js): a tap
// makes a clone spot whose pixels become its source's when the source is dragged onto another colour; the spot list
// deletes one, Undo brings it back as one step; two fingers zoom and never place a spot; the spots saved are the ones
// shown; a drag across an empty place paints a stroke (a spot with a path) healed as one; and at 390 × 844 the tab
// fits, and Visualize spots lays its high-pass threshold filter on the photo, its slider moving the threshold.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, opened, sample, lum, photoRect, swipe, tap, pinch, saved, shot, undo, settled, until, room, leave } from './helpers/layers.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let env;
before(async () => { if (!opts.skip) env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });

test('clone moves pixels from its source to its spot; delete and undo; pinch places nothing', opts, async () => {
  const { page, errors, cdp } = await opened(env.browser, env.base, { tab: 'retouch', photo: { name: 'IMG_0201.jpg', w: 1200, h: 800 } });
  await page.click('.t2-act[data-id="Clone"]');
  const r = await photoRect(page), T = [0.3, 0.5], S = [0.75, 0.5], px = (p) => [r.left + r.width * p[0], r.top + r.height * p[1]];
  const [t0, s0] = await sample(page, [T, S]);
  assert.ok(Math.abs(t0[0] - s0[0]) + Math.abs(t0[1] - s0[1]) + Math.abs(t0[2] - s0[2]) > 60, 'the two places differ to start with');
  await tap(cdp, px(T));
  await until(async () => (await saved(page)).spots.length === 1, { message: 'a spot was made' });
  // its source dragged onto S (the dashed circle: wherever the engine put it)
  const src = await page.evaluate(() => { const g = document.querySelector('[data-handle="s0"]'), m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(g.getAttribute('transform')), o = document.querySelector('.ly-touch').getBoundingClientRect(); return [o.left + Number(m[1]), o.top + Number(m[2])]; });
  const to = px(S);
  await swipe(cdp, Array.from({ length: 12 }, (_, i) => [src[0] + ((to[0] - src[0]) * i) / 11, src[1] + ((to[1] - src[1]) * i) / 11]));
  await settled(page);
  const sp = (await saved(page)).spots[0];
  assert.equal(sp.tool, 'Clone');
  const [t1] = await sample(page, [T]);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(t1[k] - s0[k]) < 14, `the spot took its source's colour: ${t1} vs ${s0}`);
  await shot(page, 'retouch-spot');
  // two fingers: no spot
  await pinch(cdp, r.left + r.width * 0.5, r.top + r.height * 0.3); await settled(page);
  assert.equal((await saved(page)).spots.length, 1, 'a pinch places nothing');
  // a second spot, then deleted from the list, then back with Undo
  await tap(cdp, px([0.6, 0.2]));
  await until(async () => (await saved(page)).spots.length === 2);
  await room(page, 'retouch', 'spots');
  assert.equal(await page.locator('.ly-part:visible').count(), 2, 'the list has both');
  await page.click('[aria-label="Delete Clone 2"]'); await settled(page);
  assert.equal((await saved(page)).spots.length, 1);
  await leave(page);
  await undo(page);
  assert.equal((await saved(page)).spots.length, 2, 'one Undo step brings it back');
  await shot(page, 'retouch-list');
  // a drag across an empty place: one stroke, its path along the drag, one source for it all
  const n0 = (await saved(page)).spots.length, a = px([0.2, 0.8]), b = px([0.45, 0.8]);
  await swipe(cdp, Array.from({ length: 16 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / 15, a[1]]));
  await until(async () => (await saved(page)).spots.length === n0 + 1, { message: 'a stroke was made' });
  const st = (await saved(page)).spots[n0];
  assert.ok(Array.isArray(st.path) && st.path.length >= 6, `a stroke keeps its path: ${st.path}`);
  assert.ok(Math.abs(st.path[st.path.length - 2] - st.path[0]) > 4 * st.r, 'the path runs along the drag');
  await room(page, 'retouch', 'spots');
  assert.match(await page.locator('.ly-part:visible').last().textContent(), /stroke/, 'the list calls it a stroke');
  await leave(page);
  await shot(page, 'retouch-stroke');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('the Retouch tab fits a 390 × 844 phone, and the dust view lays its filter on the photo', opts, async () => {
  const { page, errors } = await opened(env.browser, env.base, { tab: 'retouch', viewport: { width: 390, height: 844 } });
  const box = await page.locator('.t2-ed').boundingBox();
  assert.ok(Math.abs(box.width - 390) < 1 && Math.abs(box.height - 844) < 1, `the editor fills the screen: ${box.width} × ${box.height}`);
  const overflow = await page.evaluate(() => [...document.querySelectorAll('.t2-ed .t2-sheet *')].filter((e) => !String(e.className?.baseVal ?? e.className).startsWith('t2-') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName}.${e.className?.baseVal ?? e.className}`));
  assert.deepEqual(overflow, [], 'nothing runs off the right edge');
  await page.click('.t2-act[data-id="dust"]'); await settled(page);
  assert.match(await page.evaluate(() => document.querySelector('.vw-slot').style.filter), /url\(["']?#ly-dust/);
  const t0 = await page.evaluate(() => document.getElementById('ly-dust-svg').dataset.t);
  await until(async () => (await page.getByText('Threshold').count()) > 0, { message: 'the threshold slider shows' });
  await page.evaluate(async () => { const v = await import('/photos/ui/layers/view.js'); v.setView({ retouch: { ...v.view.retouch, level: 80 } }); });
  await until(async () => (await page.evaluate(() => document.getElementById('ly-dust-svg').dataset.t)) !== t0, { message: 'the threshold moves the filter' });
  await shot(page, 'retouch-390-dust');
  await page.click('.t2-act[data-id="dust"]');
  await until(async () => (await page.evaluate(() => document.querySelector('.vw-slot').style.filter)) === '', { message: 'the filter goes with the box' });
  assert.deepEqual(errors, []);
  await page.context().close();
});
void lum;
