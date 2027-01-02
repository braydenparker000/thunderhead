// The Crop tab on the real engine (frontend/photos/ui/tools/crop.js, ui/layers/cropframe.js): an aspect
// preset makes the output that shape (the size read out in pixels), a corner dragged with the shape locked keeps it, a
// quarter turn stands the output up, a flip mirrors the developed picture, the straighten ruler and a drawn horizon
// set the angle, each one step of Undo; the photo shows whole and dimmed outside the frame while the tab is up; and a
// photo's earlier masks, spots and crop (saved by the old boards) draw exactly as before once the new tabs open it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, opened, sample, saved, swipe, shot, undo, settled, until } from './helpers/layers.mjs';
import { SESSION } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let env;
before(async () => { if (!opts.skip) env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });
/** The crop's size as the export has it (ui/layers/cropmath.js `outSize`, what the Frame room says). */
const size = (page) => page.evaluate(async () => { const M = await import('/photos/ui/layers/cropmath.js'), { engine } = await import('/photos/ui/layers/deps.js'), F = await import('/photos/ui/layers/cropframe.js'), [w, h] = engine.uncropped(); return M.outSize(F.geo(), w, h, engine.cell()); });

test('aspect, lock, turn, flip, straighten and a drawn horizon, each one step', opts, async () => {
  const { page, errors, cdp } = await opened(env.browser, env.base, { tab: 'crop' });
  const s0 = await size(page); assert.ok(s0[0] === 1200 && Math.abs(s0[1] - 800) <= 3, `the whole picture, in whole editing-copy pixels (app/shown.js outSize): ${s0}`);
  await shot(page, 'crop-whole');
  await page.click('.ly-shapes [data-shape="1:1"]'); await settled(page);
  let [w, h] = await size(page); assert.equal(w, h, 'square');
  assert.equal((await saved(page)).geo.aspect, '1:1');
  // a corner dragged in: still square
  const f = await page.locator('.ly-crop-frame').boundingBox();
  await swipe(cdp, Array.from({ length: 10 }, (_, i) => [f.x + f.width - 2 - i * 8, f.y + f.height - 2 - i * 3]));
  await settled(page);
  [w, h] = await size(page); assert.ok(Math.abs(w - h) <= 3 && w < 800, `still square, smaller: ${w} × ${h}`);
  await shot(page, 'crop-square-thirds');
  await page.click('.ly-shapes [data-shape="Original"]'); await settled(page);
  // a quarter turn stands it up
  await page.click('[aria-label="Rotate right 90°"]'); await settled(page);
  [w, h] = await size(page); assert.ok(h > w, `upright: ${w} × ${h}`);
  await undo(page);
  [w, h] = await size(page); assert.ok(w > h, 'one Undo step lays it down again');
  // a flip mirrors the developed picture
  const [l0, r0] = await sample(page, [[0.1, 0.5], [0.9, 0.5]]);
  await page.click('[aria-label="Flip horizontally"]'); await settled(page);
  const [l1] = await sample(page, [[0.1, 0.5]]);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(l1[k] - r0[k]) < 12, `flipped: left now as the right was ${l1} vs ${r0}`);
  await undo(page); void l0;
  // the ruler: a drag straightens; undo, one step
  const rb = await page.locator('.t2-peek .ly-ang .t2-sl-track').boundingBox();
  await swipe(cdp, Array.from({ length: 10 }, (_, i) => [rb.x + rb.width / 2 + i * 4, rb.y + rb.height / 2]));
  await settled(page);
  const a = (await saved(page)).geo.angle; assert.ok(a < -0.5 && a > -3, `straightened by the drag: ${a}`);
  await shot(page, 'crop-straighten');
  await undo(page);
  assert.ok(!(await saved(page)).geo?.angle, 'one step');
  // a horizon drawn 3° down to the right levels it: −3°
  await page.click('.t2-act[aria-label="Draw a level line on the photo"]');
  const box = await page.locator('.ly-crop').boundingBox(), y = box.y + box.height / 2, len = 200, dy = Math.tan((3 * Math.PI) / 180) * len;
  await swipe(cdp, Array.from({ length: 10 }, (_, i) => [box.x + 80 + (i * len) / 9, y + (i * dy) / 9]));
  await settled(page);
  const a2 = (await saved(page)).geo.angle; assert.ok(Math.abs(a2 + 3) < 0.3, `levelled: ${a2}`);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('earlier masks, spots and a crop draw exactly as before once the new tabs open the photo; landscape docks the panel', opts, async () => {
  const { page, errors } = await opened(env.browser, env.base, { tab: 'layers', viewport: { width: 915, height: 412 }, photo: { name: 'IMG_0301.jpg', w: 1200, h: 800 } });
  // the old boards' shapes, put on as an earlier edit (app/session.js `lay`): invented values
  const old = { masks: [{ kind: 'Radial', n: 1, vals: { Exposure: 0.8 }, invert: false, a: [0.5, 0.33, 0.15, 0.1], pick: null }, { kind: 'Linear', n: 1, vals: { Saturation: -60, Feather: 80 }, invert: true, a: [0.2, 0.1, 0.2, 0.4], pick: null }],
    spots: [{ x: 0.3, y: 0.3, r: 0.03, sx: 0.4, sy: 0.3, tool: 'Clone', feather: 0.5, opacity: 1 }],
    geo: { quarter: 0, flipH: false, flipV: false, angle: 2.5, vertical: 0, horizontal: 0, scale: 0, rect: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }, aspect: 'Free', portrait: false } };
  // the edit put on from outside the tabs (as the old boards would): the document is made from it again
  await page.evaluate(async ([S, old]) => { const p = await import(S); p.lay({ ...p.state(), ...old }, 'Earlier edit'); }, [SESSION, old]);
  await settled(page);
  await until(async () => page.evaluate(async () => (await import('/photos/ui/layers/store.js')).layers().length === 2), { message: 'the tabs read the earlier masks' });
  const pts = [[0.5, 0.33], [0.2, 0.2], [0.3, 0.3], [0.8, 0.8]];
  const px0 = await sample(page, pts), s0 = await saved(page);
  assert.deepEqual(s0.masks, old.masks, 'the masks are kept as they were, not rewritten');
  // the tabs worked through: the Crop tab shows it whole, then back on Layers; nothing changed
  await page.click('#t2-tab-crop'); await settled(page);
  await shot(page, 'landscape-crop');
  await page.click('#t2-tab-layers'); await settled(page);
  await page.locator('.t2-ed .ly-row:visible, .t2-ed .ly-m:visible').first().click(); await settled(page);
  await shot(page, 'landscape-layers');
  const px1 = await sample(page, pts), s1 = await saved(page);
  assert.deepEqual(s1, s0, 'saved as before');
  px1.forEach((c, i) => c.forEach((v, k) => assert.ok(Math.abs(v - px0[i][k]) < 1, `pixel ${i} unchanged`)));
  const docked = await page.evaluate(() => document.querySelector('.t2-ed').dataset.layout === 'docked');
  assert.ok(docked, 'landscape docks the panel right');
  assert.deepEqual(errors, []);
  await page.context().close();
});
