// Drag on the photo (frontend/photos/ui/editor/target.js) under a real pointer: its line in the
// menu of Light and of Color can be pressed, a drag up on a part of the photo lifts the tone that part is
// made of as one step, a second finger gives back what the first had moved, and another tool puts it away.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto, SESSION } from './helpers/editor.mjs';
import { until } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => { if (opts.skip) return; server = await serve(0); base = `http://127.0.0.1:${server.address().port}`; browser = await chromium.launch(launchOptions()); });
after(async () => { await browser?.close(); server?.close(); });

const TONES = ['light.blacks', 'light.shadows', 'light.brightness', 'light.highlights', 'light.whites'];

test('its line in the menu can be pressed, a drag on the photo changes that part as one step, and a second finger gives it back', opts, async () => {
  const { context, page, errors } = await openEditor(browser, base, { query: '?readback' });
  const [id] = await addDrawn(page, [{ name: 'DSCF0412.jpg', w: 1200, h: 800 }]);
  await openPhoto(page, id);
  await page.waitForSelector('.t2-ed .t2-sl');
  const rest = () => page.evaluate(async (S) => { const s = await import(S); for (let i = 0; i < 400 && s.busy(); i++) await new Promise((r) => setTimeout(r, 25)); }, SESSION);
  const tones = () => page.evaluate(async (t) => { const d = (await import('/photos/ui/editor/deps.js')).doc(); return t.map((p) => Number(d.get(p))); }, TONES);
  const steps = () => page.evaluate(async (S) => (await import(S)).history().steps.length, SESSION);
  await rest();
  // (the photo's pixels are not there the first two times, as over a photo still being drawn: they are asked for again)
  await page.evaluate(async () => { const { engine } = await import('/photos/ui/editor/deps.js'), real = engine.pixels, near = engine.near; let none = 2; engine.pixels = async () => { await globalThis.held_; return none-- > 0 ? null : real(); }; engine.near = async () => (globalThis.held_ ? near() : null); });
  await page.click('#t2-tab-light', { timeout: 10_000 });   // real presses, the word again and the line in its menu: whatever lies over them would take them
  await page.click('.t2-more [data-door="aim"]', { timeout: 10_000 });
  await page.waitForSelector('.t2-ed.aiming');
  await page.waitForSelector('.t2-aim-layer[data-ready]');   // (the photo's pixels are read ahead of a finger)

  const n0 = await steps(), [x, y] = await until(() => page.evaluate(async () => {   // the middle of the photo, once it stands where it stays
    const r = (await import('/photos/ui/viewer/viewer.js')).elements().slot.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const p = (await import('/photos/ui/editor/deps.js')).viewer()?.toPicture?.(x, y), k = `${x}|${y}`, same = globalThis.__at === k; globalThis.__at = k;
    return same && r.height && p && Math.abs(p.u - 0.5) < 0.1 && Math.abs(p.v - 0.5) < 0.1 && [x, y];
  }), { message: 'the photo is laid out' });
  await page.mouse.move(x, y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x, y - 4 * i);
  await until(() => page.locator('.t2-aim-tag').isVisible(), { message: 'the tag over the finger says what moves' });
  await page.mouse.up();
  const moved = await until(async () => { const t = await tones(); return (await steps()) > n0 && t; }, { message: 'the drag is a step' });
  assert.equal(moved.filter(Boolean).length, 1, `one tone moved (${moved})`);
  assert.ok(Math.max(...moved) > 10, `a drag up lifts it (${moved})`);
  assert.equal(await steps(), n0 + 1, 'and it is one step for Undo');
  await rest();

  // a pinch: the first finger has moved something by the time the second comes down
  const finger = (/** @type {string} */ type, /** @type {number} */ n, /** @type {number} */ px, /** @type {number} */ py) => page.evaluate(([type, n, px, py]) => document.querySelector('.t2-aim-layer').dispatchEvent(new PointerEvent(String(type), { pointerId: Number(n), pointerType: 'touch', isPrimary: n === 21, clientX: Number(px), clientY: Number(py), bubbles: true })), /** @type {const} */ ([type, n, px, py]));
  await finger('pointerdown', 21, x, y); await finger('pointermove', 21, x, y - 30);
  await until(async () => String(await tones()) !== String(moved), { message: 'the first finger moves it' });
  await finger('pointerdown', 22, x - 60, y);
  await until(async () => String(await tones()) === String(moved), { message: 'the second gives it back' });
  await finger('pointermove', 21, x, y - 80); await finger('pointerup', 22, x - 60, y); await finger('pointerup', 21, x, y - 80); await rest();
  assert.deepEqual(await tones(), moved, 'and nothing more moves');
  assert.equal(await steps(), n0 + 1, 'nor is there a step for it');

  // in Color, where two colours meet: both faders move, and it is still one step
  // (the whole frame is kept back, as behind other work on a slow phone: what is on the screen is enough to begin)
  await page.evaluate(() => { globalThis.held_ = new Promise((r) => { globalThis.go_ = r; }); });
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'color' })));
  await page.click('#t2-tab-color', { timeout: 10_000 }); await page.click('.t2-more [data-door="aim"]', { timeout: 10_000 });
  await page.waitForSelector('.t2-aim-layer[data-ready]');
  await page.evaluate(() => globalThis.go_()); await rest();
  // (zoomed in by those two fingers, the screen holds a part of the photo: a place of it has the colour the whole frame has there)
  const off = await page.evaluate(async () => {
    const { engine } = await import('/photos/ui/editor/deps.js'), { colourAt, seenAt } = await import('/photos/ui/editor/pick.js'), s = await engine.near(), im = await engine.pixels();
    const at = [0.2, 0.35, 0.5, 0.65, 0.8].flatMap((a) => [0.25, 0.5, 0.75].map((b) => [s.x + a * s.w, s.y + b * s.h])), by = at.map(([u, v]) => { const p = seenAt(s, u, v), q = colourAt(im, u, v); return Math.max(...p.map((c, i) => Math.abs(c - q[i]))); });
    return { part: s.w, beyond: seenAt(s, s.x - 0.01, 0.5), worst: by.sort((a, b) => a - b)[Math.floor(by.length * 0.8)] };
  });
  assert.ok(off.part < 1 && off.beyond === null, `a part of the photo, and nothing said beyond it (${JSON.stringify(off)})`);
  assert.ok(off.worst < 0.04, `the same colours (${JSON.stringify(off)})`);
  const [u, v] = await page.evaluate(async () => {
    const im = await (await import('/photos/ui/editor/deps.js')).engine.pixels(), { bandsAt } = await import('/photos/ui/editor/part.js'), { colourAt } = await import('/photos/ui/editor/pick.js');
    for (let u = 0.1; u < 0.9; u += 0.01) for (const v of [0.45, 0.5, 0.55]) if (bandsAt(colourAt(im, u, v)).length === 2) return [u, v];
    return [];
  });
  const at = await page.evaluate(async ([u, v]) => {   // (a share of the photo as a place on the screen: the nearest the viewer answers with)
    const view = (await import('/photos/ui/editor/deps.js')).viewer(), r = document.querySelector('.t2-aim-layer').getBoundingClientRect(); let best = [0, 0, 9];
    for (let x = r.x; x < r.right; x += 2) for (let y = r.y; y < r.bottom; y += 4) { const p = view.toPicture(x, y); if (!p) continue; const d = Math.hypot(p.u - u, p.v - v); if (d < best[2]) best = [x, y, d]; }
    return best;
  }, [u, v]);
  const n1 = await steps();
  await page.mouse.move(at[0], at[1]); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(at[0], at[1] - 4 * i);
  await page.mouse.up(); await rest();
  const bands = await page.evaluate(async () => { const m = (await import('/photos/ui/editor/deps.js')).doc().get('color.mixer'); return Object.values(m).filter((b) => Object.values(b).some(Boolean)).length; });
  assert.equal(bands, 2, 'both colours of that part moved');
  assert.equal(await steps(), n1 + 1, 'in one step');

  await page.evaluate(() => document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'crop' })));
  await until(async () => !(await page.locator('.t2-aim-layer').count()), { message: 'another tool puts it away' });
  assert.equal(await page.locator('.t2-ed.aiming').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
