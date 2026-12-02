// The Layers tab on the real engine (frontend/lab/editor/ui/tools/layers.js, ui/layers/*; `?layers=2`), at 412 × 915 with
// touch, on a photo drawn by the test: each mask kind made from the Add menu and worked by gesture changes the picture
// inside its mask and not outside (pixels sampled in and out); a layer hidden draws nothing and shown again draws the
// same; opacity halves the change; layers reorder by their handle; a brush stroke is one Undo step and two fingers
// never paint; a range mask picks the tone under a tap; every action is one step of Undo and Redo; what is saved
// opens again exactly; and with the switch off the old Masks board is unchanged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, opened, sample, lum, photoRect, typeValue, swipe, tap, pinch, saved, shot, layersNow, undo, redo, addLayer, settled, until } from './helpers/layers.mjs';
import { openEditor, addDrawn, openPhoto } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let env;
before(async () => { if (!opts.skip) env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });

test('radial, linear, opacity, on/off, reorder and undo on the real engine', opts, async () => {
  const { page, errors, cdp } = await opened(env.browser, env.base);
  const C = [0.5, 0.5], CORNER = [0.04, 0.95], TOP = [0.5, 0.04];
  const before0 = await sample(page, [C, CORNER, TOP]);
  await shot(page, 'layers-empty');

  // a radial gradient, its exposure up: brighter inside, the corner untouched
  await addLayer(page, 'Radial gradient');
  assert.equal((await layersNow(page)).length, 1);
  await typeValue(page, 'layer.exposure', 1.5);
  const radial = await sample(page, [C, CORNER, TOP]);
  assert.ok(lum(radial[0]) > lum(before0[0]) + 25, `centre brighter: ${lum(before0[0])} → ${lum(radial[0])}`);
  assert.ok(Math.abs(lum(radial[1]) - lum(before0[1])) < 2, 'corner unchanged');
  await shot(page, 'layers-radial');

  // opacity 50 %: about half the change
  await typeValue(page, 'layer.opacity', 50);
  const half = await sample(page, [C]);
  assert.ok(lum(half[0]) > lum(before0[0]) + 5 && lum(half[0]) < lum(radial[0]) - 5, `half: ${lum(before0[0])} < ${lum(half[0])} < ${lum(radial[0])}`);

  // hidden: as before; shown: as it was
  await page.click('.ly-row:not(.bg) .ly-eye'); await settled(page);
  assert.ok(Math.abs(lum((await sample(page, [C]))[0]) - lum(before0[0])) < 1.5, 'hidden draws nothing');
  await page.click('.ly-row:not(.bg) .ly-eye'); await settled(page);
  assert.ok(Math.abs(lum((await sample(page, [C]))[0]) - lum(half[0])) < 1.5, 'shown again draws the same');

  // a linear gradient: darker at the top, the bottom untouched
  await addLayer(page, 'Linear gradient');
  await typeValue(page, 'layer.exposure', -1.5);
  const lin = await sample(page, [TOP, CORNER]);
  assert.ok(lum(lin[0]) < lum(before0[2]) - 15, 'top darker'); assert.ok(Math.abs(lum(lin[1]) - lum(before0[1])) < 2, 'bottom unchanged');
  const ls = await layersNow(page);
  assert.deepEqual(ls.map((l) => l.name), ['Radial gradient', 'Linear gradient']);

  // the linear gradient dragged by its middle pin with a finger: it moves (one step)
  const r = await photoRect(page), a0 = ls[1].mask.items[0].a;
  const pin = await page.evaluate(() => { const g = document.querySelector('[data-handle="pin"]'); const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(g.getAttribute('transform')); const o = document.querySelector('.ly-touch').getBoundingClientRect(); return [o.left + Number(m[1]), o.top + Number(m[2])]; });
  await swipe(cdp, Array.from({ length: 8 }, (_, i) => [pin[0], pin[1] + i * 8]));
  await settled(page);
  const a1 = (await layersNow(page))[1].mask.items[0].a;
  assert.ok(a1[1] > a0[1] + 0.02 && Math.abs(a1[0] - a0[0]) < 0.01, `moved down: ${a0} → ${a1}`);
  await shot(page, 'layers-linear');
  await undo(page);
  assert.deepEqual((await layersNow(page))[1].mask.items[0].a, a0, 'the drag was one step');
  await redo(page);
  assert.deepEqual((await layersNow(page))[1].mask.items[0].a, a1);
  void r;

  // reorder by the handle: the top row (Linear) dragged below the Radial
  const rows = page.locator('.ly-row:not(.bg)');
  await rows.nth(1).scrollIntoViewIfNeeded();
  const g0 = await rows.nth(0).locator('.ly-grip').boundingBox(), h = (await rows.nth(0).boundingBox()).height;
  await swipe(cdp, Array.from({ length: 10 }, (_, i) => [g0.x + g0.width / 2, g0.y + g0.height / 2 + (i * h * 1.1) / 9]));
  await settled(page);
  assert.deepEqual((await layersNow(page)).map((l) => l.name), ['Linear gradient', 'Radial gradient']);
  await undo(page);
  assert.deepEqual((await layersNow(page)).map((l) => l.name), ['Radial gradient', 'Linear gradient'], 'undo puts the order back');

  // delete with undo
  await page.locator('.ly-row:not(.bg) .ly-more').first().click(); await page.click('.ly-pop-item:has-text("Delete")'); await settled(page);
  assert.equal((await layersNow(page)).length, 1);
  await page.click('.ly-toast-act'); await settled(page);
  assert.equal((await layersNow(page)).length, 2, 'Undo in the line brings it back');

  // rename
  await page.locator('.ly-row:not(.bg) .ly-more').first().click(); await page.click('.ly-pop-item:has-text("Rename")');
  await page.fill('.ly-rename', 'Sky'); await page.press('.ly-rename', 'Enter'); await settled(page);
  assert.ok((await layersNow(page)).some((l) => l.name === 'Sky'));

  // saved: the photo's edit document holds the layers whole (since the switch-over; no encoding onto today's masks)
  const kept = await page.evaluate(async () => JSON.parse(JSON.stringify((await import('/lab/editor/app/doc/open.js')).current().edit.layers)));
  assert.equal(kept.length, 2); assert.ok(kept.some((l) => l.name === 'Sky'));
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('a brush stroke paints only where it went, is one step, and two fingers never paint', opts, async () => {
  const { page, errors, cdp } = await opened(env.browser, env.base);
  await addLayer(page, 'Brush');
  await typeValue(page, 'layer.exposure', 2);
  const r = await photoRect(page), y = r.top + r.height * 0.3, at = (u) => [r.left + r.width * u, y];
  const before0 = await sample(page, [[0.5, 0.3], [0.5, 0.8]]);
  await swipe(cdp, Array.from({ length: 12 }, (_, i) => at(0.3 + i * 0.04)));
  await settled(page);
  const l = (await layersNow(page))[0], strokes = l.mask.items[0].strokes;
  assert.equal(strokes.length, 1, 'one stroke'); assert.ok(strokes[0].pts.length >= 6);
  const after0 = await sample(page, [[0.5, 0.3], [0.5, 0.8]]);
  assert.ok(lum(after0[0]) > lum(before0[0]) + 20, 'painted: brighter'); assert.ok(Math.abs(lum(after0[1]) - lum(before0[1])) < 2, 'unpainted: unchanged');
  await shot(page, 'layers-brush');
  // two fingers: a pinch, no stroke
  await pinch(cdp, r.left + r.width / 2, r.top + r.height * 0.6);
  await settled(page);
  assert.equal((await layersNow(page))[0].mask.items[0].strokes.length, 1, 'a pinch paints nothing');
  // the stroke is one step; saved and opened again it is the same, point for point
  const was = (await saved(page)).masks[0].strokes;
  await undo(page);
  assert.equal((await layersNow(page))[0].mask.items[0].strokes.length, 0, 'undo takes the whole stroke');
  await redo(page);
  assert.deepEqual((await saved(page)).masks[0].strokes, was);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('a luminance range picks the brightness under a tap; mask display modes draw', opts, async () => {
  const { page, errors, cdp } = await opened(env.browser, env.base, { photo: { name: 'IMG_0102.jpg', w: 1200, h: 800 } });
  await addLayer(page, 'Luminance range');
  const r = await photoRect(page);
  // the chequer's light and dark cells: find one of each along a row, then pick the light one
  const pts = Array.from({ length: 30 }, (_, i) => [0.05 + i * 0.03, 0.5]), s0 = await sample(page, pts);
  const li = s0.map(lum), hi = li.indexOf(Math.max(...li)), lo = li.indexOf(Math.min(...li));
  await tap(cdp, [r.left + r.width * pts[hi][0], r.top + r.height * pts[hi][1]]);
  await until(async () => !!(await layersNow(page))[0].mask.items[0].pick, { message: 'a tone was picked' });
  await typeValue(page, 'item.range', 15);
  await typeValue(page, 'layer.exposure', -2);
  const s1 = await sample(page, [pts[hi], pts[lo]]);
  assert.ok(lum(s1[0]) < li[hi] - 15, `the picked brightness changed: ${li[hi]} → ${lum(s1[0])}`);
  assert.ok(lum(s1[1]) > lum(s1[0]) - 60 && Math.abs(lum(s1[1]) - li[lo]) < Math.abs(lum(s1[0]) - li[hi]), 'the far brightness changed less');
  for (const mode of ['Mask', 'Edges', 'Overlay']) {
    await page.click(`.ly-display .ly-seg-key:has-text("${mode}")`); await settled(page);
    await shot(page, `layers-display-${mode.toLowerCase()}`);
  }
  const painted = await page.evaluate(() => { const c = document.querySelector('.ly-maskcanvas'); return c.width > 0; });
  assert.ok(painted);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('with the switch off the old Masks board is as it was', opts, async () => {
  const { page, errors } = await openEditor(env.browser, env.base, { query: '?readback&layers=1' });
  const [id] = await addDrawn(page, [{ name: 'IMG_0103.jpg' }]);
  await openPhoto(page, id, 'Masks');
  await page.waitForSelector('#stage [aria-label="Add mask"]');
  assert.equal(await page.locator('.ly-host').count(), 0);
  assert.deepEqual(errors, []);
  await page.context().close();
});
