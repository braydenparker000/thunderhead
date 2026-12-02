// The Retouch tab on the real engine (frontend/lab/editor/ui/tools/retouch.js, ui/layers/spots.js; `?layers=2`): a tap
// makes a clone spot whose pixels become its source's when the source is dragged onto another colour; the spot list
// deletes one, Undo brings it back as one step; two fingers zoom and never place a spot; the spots saved are the ones
// shown; and at 390 × 844 the tab fits.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, opened, sample, lum, photoRect, swipe, tap, pinch, saved, shot, undo, settled, until } from './helpers/layers.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let env;
before(async () => { if (!opts.skip) env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });

test('clone moves pixels from its source to its spot; delete and undo; pinch places nothing', opts, async () => {
  const { page, errors, cdp } = await opened(env.browser, env.base, { tab: 'retouch', photo: { name: 'IMG_0201.jpg', w: 1200, h: 800 } });
  await page.click('.ly-seg-key:has-text("Clone")');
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
  await page.locator('.ly-row.spot .ly-more').nth(1).click(); await settled(page);
  assert.equal((await saved(page)).spots.length, 1);
  await undo(page);
  assert.equal((await saved(page)).spots.length, 2, 'one Undo step brings it back');
  await shot(page, 'retouch-list');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('the Retouch tab fits a 390 × 844 phone, and the dust view lays its filter on the photo', opts, async () => {
  const { page, errors } = await opened(env.browser, env.base, { tab: 'retouch', viewport: { width: 390, height: 844 } });
  const box = await page.locator('.ly-host').boundingBox();
  assert.ok(Math.abs(box.width - 390) < 1 && Math.abs(box.height - 844) < 1, `the host fills the screen: ${box.width} × ${box.height}`);
  const overflow = await page.evaluate(() => [...document.querySelectorAll('.ly-host .ly-sheet *')].filter((e) => !String(e.className?.baseVal ?? e.className).startsWith('t2-') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName}.${e.className?.baseVal ?? e.className}`));
  assert.deepEqual(overflow, [], 'nothing runs off the right edge');
  await page.click('.ly-check:has-text("Dust view") input'); await settled(page);
  assert.match(await page.evaluate(() => document.querySelector('.ly-window').style.filter), /contrast/);
  await shot(page, 'retouch-390-dust');
  await page.click('.ly-check:has-text("Dust view") input');
  assert.deepEqual(errors, []);
  await page.context().close();
});
void lum;
