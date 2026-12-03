// Swipe to the next or previous photo while editing (frontend/photos/ui/viewer/swipe.js; docs/design/EDITOR-ARCHITECTURE.md
// §9.2): a one-finger swipe across the photo at fit opens the next photo of the Library's order (left) or the one before
// (right), the photo's edit written first; it is not a swipe from the screen's edge (the phone's Back), on the Crop tab
// (its handles), zoomed past fit (a pan), or a drag that goes more down than across; at the last photo it springs back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto, SESSION } from './helpers/editor.mjs';
import { until, resting } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

test('a swipe at fit goes to the next or previous photo, the edit kept; edge, crop, zoom and a vertical drag do not', opts, async () => {
  const { page, errors } = await openEditor(browser, base, { query: '?readback' });
  const ids = await addDrawn(page, [{ name: 'SW_A.jpg', hue: 0 }, { name: 'SW_B.jpg', hue: 120 }, { name: 'SW_C.jpg', hue: 240 }]);
  const order = await page.evaluate(async () => (await import('/photos/ui/viewer/swipe.js')).order());
  const mine = order.filter((id) => ids.includes(id)), at = order.indexOf(mine[1]);   // the middle one of the three
  await openPhoto(page, order[at]);
  await page.waitForSelector('.vw .vw-slot');
  /** One finger from (x0, y0) to (x1, y1) over the photo, in steps; the current photo's id afterwards once it settles. */
  const swipe = (x0, y0, x1, y1, goes = false) => page.evaluate(async ([S, x0, y0, x1, y1, goes]) => {
    const s = await import(S), was = s.current()?.id, root = /** @type {HTMLElement} */ (document.querySelector('.vw'));
    const fire = (/** @type {string} */ type, /** @type {number} */ x, /** @type {number} */ y) => (document.elementFromPoint(x, y) || root).dispatchEvent(new PointerEvent(type, { pointerId: 41, isPrimary: true, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 }));
    fire('pointerdown', x0, y0);
    for (let k = 1; k <= 8; k++) { await new Promise((r) => setTimeout(r, 12)); fire('pointermove', x0 + ((x1 - x0) * k) / 8, y0 + ((y1 - y0) * k) / 8); }
    fire('pointerup', x1, y1);
    // a swipe that goes opens another photo (once the one before has written its edit and tile); one that does not leaves it
    for (let i = 0; i < (goes ? 1200 : 60) && s.current()?.id === was; i++) await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < 600 && !(s.ready && !s.busy()); i++) await new Promise((r) => setTimeout(r, 50));
    return s.current()?.id;
  }, [SESSION, x0, y0, x1, y1, goes]);
  const box = await page.locator('.vw').boundingBox();
  const midY = box.y + box.height / 2, from = box.x + box.width * 0.7, to = box.x + box.width * 0.15;
  // an edit on this photo, then the swipe: it is written, and the next photo opens
  await page.evaluate(async () => { const o = await import('/photos/app/doc/open.js'); o.set('light.exposure', 1.25, { label: 'Exposure' }); });
  assert.equal(await swipe(from, midY, to, midY + 6, true), order[at + 1], 'left: the next photo');
  assert.equal(await swipe(to, midY, from, midY - 4, true), order[at], 'right: back to the one before');
  assert.equal(await page.evaluate(async () => (await import('/photos/app/doc/open.js')).get('light.exposure')), 1.25, 'its edit was kept');
  // not swipes
  assert.equal(await swipe(box.x + 8, midY, box.x + box.width * 0.6, midY), order[at], 'from the screen\'s edge: the phone\'s Back, not a swipe');
  assert.equal(await swipe(from, box.y + box.height * 0.2, from - 40, box.y + box.height * 0.8), order[at], 'more down than across: not a swipe');
  await page.evaluate(async () => (await import('/photos/app/router.js')).replace({ tool: 'crop' }));
  await until(() => page.evaluate(async () => (await import('/photos/app/router.js')).current()?.tool === 'crop'), { message: 'the Crop tab is open' });
  await resting(page);
  assert.equal(await swipe(from, midY, to, midY), order[at], 'on the Crop tab one finger is the crop\'s');
  await page.evaluate(async () => (await import('/photos/app/router.js')).replace({ tool: 'light' }));
  await page.evaluate(async () => (await import('/photos/ui/viewer/viewer.js')).zoomTo('100'));
  await until(() => page.evaluate(async () => (await import('/photos/ui/viewer/viewer.js')).zoomed().on), { message: 'zoomed past fit' });
  await resting(page);
  assert.equal(await swipe(from, midY, to, midY), order[at], 'zoomed in: a pan, not a swipe');
  await page.evaluate(async () => (await import('/photos/ui/viewer/viewer.js')).zoomTo('fit'));
  await until(() => page.evaluate(async () => !(await import('/photos/ui/viewer/viewer.js')).zoomed().on), { message: 'back at fit' });
  await resting(page);
  // the last photo: it springs back
  const last = order.at(-1);
  await openPhoto(page, last);
  assert.equal(await swipe(from, midY, to, midY), last, 'past the last photo: nothing');
  assert.equal(await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.vw-slot')).style.transform), '', 'it sprang back');
  // synthetic pointers are not the browser's own, so its pointer capture refuses them (the viewer's other listeners)
  assert.deepEqual(errors.filter((e) => !/setPointerCapture/.test(e)), []);
});
