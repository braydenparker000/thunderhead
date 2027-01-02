// Zoomed in while editing (frontend/photos/ui/viewer over ui/editor), by real touches on a 390 × 844 phone: in the strip, in a
// tool's room, over a mask and in Heal two fingers zoom into the photo and never edit it; a control moved there leaves the zoom
// as it is; the photo comes to its full detail at 100 % with a tool up. And a sheet is put away by a finger: pulled a little it
// springs back, pulled far it closes, a range inside it takes its own drag.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, opened, addLayer, leave, photoRect, pinch, room, settled, swipe, until } from './helpers/layers.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let env;
before(async () => { if (!opts.skip) env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });

const V = '/photos/ui/viewer/';
const zoomed = (page) => page.evaluate(async (V) => (await import(V + 'viewer.js')).zoomed(), V);
const fit = async (page) => { await page.evaluate(async (V) => (await import(V + 'viewer.js')).zoomTo('fit'), V); await until(async () => !(await zoomed(page)).on, { message: 'fitted again' }); };
const steps = (page) => page.evaluate(async () => (await import('/photos/app/doc/open.js')).history().items.length);
const tab = async (page, id) => { await page.evaluate((id) => document.dispatchEvent(new CustomEvent('tools:tab', { detail: id })), id); await settled(page); };

test('two fingers zoom into the photo in every tool, nothing is edited by them, and a control moved there keeps the zoom', opts, async () => {
  const { page, cdp, errors } = await opened(env.browser, env.base, { tab: 'layers', viewport: { width: 390, height: 844 } });
  await addLayer(page, 'Radial gradient');
  const n = await steps(page), places = /** @type {[string, string, string?][]} */ ([['a mask', 'layers'], ['Heal', 'retouch'], ['Light', 'light'], ['the curves', 'light', 'curves'], ['the mixer', 'color', 'mixer'], ['white balance', 'color', 'wb'], ['Detail', 'detail']]);
  for (const [name, id, section] of places) {
    await tab(page, id); if (section) await room(page, id, section);
    await page.waitForTimeout(400);
    const r = await photoRect(page);
    await pinch(cdp, r.left + r.width / 2, r.top + r.height / 2);
    await until(async () => (await zoomed(page)).on, { message: `${name}: zoomed in`, timeout: 10_000 });
    assert.equal(await steps(page), n, `${name}: two fingers edit nothing`);
    if (section) { await page.locator('.t2-done:visible').click(); await page.locator('.t2-done').waitFor({ state: 'hidden' }); }
    await fit(page);
  }
  // Light, zoomed: a stroke on Exposure is the edit, and the photo stays where it was looked at
  await tab(page, 'light');
  const r = await photoRect(page);
  await pinch(cdp, r.left + r.width / 2, r.top + r.height / 2);
  await until(async () => (await zoomed(page)).on, { message: 'zoomed in' });
  const was = (await zoomed(page)).pct, t = await page.locator('.t2-peek .t2-tl[data-path="light.exposure"]').boundingBox();
  await swipe(cdp, Array.from({ length: 10 }, (_, i) => [t.x + 30 + i * 9, t.y + t.height / 2]));
  await settled(page);
  assert.equal(await steps(page), n + 1, 'one step');
  assert.equal((await zoomed(page)).pct, was, 'zoomed as before');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('at 100 % with a tool up the photo comes to its full detail', opts, async () => {
  const { page, errors } = await opened(env.browser, env.base, { tab: 'crop', viewport: { width: 390, height: 844 } });
  await tab(page, 'light'); await room(page, 'light', 'curves');
  await page.evaluate(async (V) => (await import(V + 'viewer.js')).zoomTo('100'), V);
  await until(() => page.evaluate(async (V) => { const s = (await import(V + 'deps.js')).stage(); return s.stage === 'full' && s.progress === 1; }, V), { message: 'full detail', timeout: 120_000 });
  assert.equal((await zoomed(page)).pct, 100);
  await leave(page);
  assert.equal((await zoomed(page)).pct, 100, 'and Done leaves it there');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('a sheet under a finger: a little down and it springs back, far down and it closes; a range in it has its own drag', opts, async () => {
  const { page, cdp, errors } = await opened(env.browser, env.base, { tab: 'crop', viewport: { width: 390, height: 844 } });
  await page.goBack();
  await page.waitForSelector('.ed-screen[data-screen="library"]:not([hidden]) .lib-tile');
  await page.getByRole('button', { name: 'Menu' }).click();
  const sheet = page.locator('.lib-sheet'), down = (/** @type {number[]} */ [x, y], /** @type {number} */ d) => Array.from({ length: 12 }, (_, i) => [x, y + (d * i) / 11]);
  await page.waitForTimeout(500);
  const h = await sheet.locator('.lib-sheet-title').boundingBox(), at = [h.x + 20, h.y + h.height / 2], y0 = (await sheet.boundingBox()).y;
  await swipe(cdp, down(at, 40), 60);   // (slowly: no flick)
  await until(async () => Math.abs((await sheet.boundingBox()).y - y0) < 1, { message: 'it springs back' });
  // the size's range across, a little down with it: the size changes, the sheet stays
  const size = page.getByRole('slider', { name: 'Photo size' }), was = await size.inputValue(), b = await size.boundingBox();
  const dir = Number(was) >= 2 ? -1 : 1, x0 = b.x + b.width / 2;
  await swipe(cdp, Array.from({ length: 12 }, (_, i) => [x0 + dir * i * 12, b.y + b.height / 2 + i]));
  assert.notEqual(await size.inputValue(), was, 'the range moved by its own drag');
  assert.ok(await sheet.isVisible(), 'the sheet stays');
  await page.evaluate(() => { const g = /** @type {any} */ (globalThis); g.touches_ = []; for (const k of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) addEventListener(k, (e) => g.touches_.push(`${k.slice(5)}${e.cancelable ? '' : ' (the browser’s)'} ${Math.round(/** @type {TouchEvent} */ (e).changedTouches[0].clientY)}${k === 'touchstart' ? ` on ${/** @type {Element} */ (e.target).className || /** @type {Element} */ (e.target).tagName}` : ''}${e.defaultPrevented ? ' taken' : ''}`), { passive: true }); });
  await swipe(cdp, down(at, 320), 30);
  await until(async () => (await sheet.count()) === 0, { message: 'far down closes it', timeout: 5_000 }).catch(async (e) => { throw new Error(`${e.message}; ${await page.evaluate(() => { const l = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.lib-sheet'))]; return `${l.length} sheet(s) ${l.map((x) => `[${x.parentElement?.className} style="${x.style.cssText}" top ${Math.round(x.getBoundingClientRect().top)} moves ${x.getAnimations().map((m) => `${m.playState} ${m.currentTime}`).join('/')}]`).join(' ')}; touches: ${/** @type {any} */ (globalThis).touches_.join(', ')}`; })}; errors: ${errors.join(' | ')}`); });
  // a touch the browser would not give up (the list still gliding as the finger lands on the title) pulls it all the same
  await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForTimeout(500);
  await page.evaluate(() => {
    const t = /** @type {Element} */ (document.querySelector('.lib-sheet-title')), r = t.getBoundingClientRect(), x = r.x + 20, y = r.y + 10;
    const fire = (/** @type {string} */ type, /** @type {number} */ d) => { const p = new Touch({ identifier: 5, target: t, clientX: x, clientY: y + d }); t.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: false, touches: type === 'touchend' ? [] : [p], changedTouches: [p] })); };
    fire('touchstart', 0); for (let d = 20; d <= 300; d += 40) fire('touchmove', d); fire('touchend', 300);
  });
  await until(async () => (await sheet.count()) === 0, { message: 'and so does a touch that cannot be taken from the browser', timeout: 5_000 });
  assert.deepEqual(errors, []);
  await page.context().close();
});
