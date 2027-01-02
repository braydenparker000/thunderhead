// Every control of the new editor's tools drives the real engine (frontend/photos/ui/tools; docs/design/
// EDITOR-ARCHITECTURE.md §6 "no dead controls"): on a JPEG drawn by the test, each slider the sheet shows in
// each tab is moved through the editor's own path (the tools' document, ui/editor/deps.js) and the developed picture's
// pixels change; reset, they are what they were. The curve editor's channels and points do too; the colour wheels;
// copy and paste with the group picker; the History list goes back. A control the engine cannot draw is not on the sheet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto, SESSION } from './helpers/editor.mjs';
import { until as waitUntil } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

async function tools() {
  const ed = await openEditor(browser, base, { query: '?readback' });
  const [id] = await addDrawn(ed.page, [{ name: 'DSCF0412.jpg', w: 1260, h: 840 }]);
  await openPhoto(ed.page, id);
  await ed.page.waitForSelector('.t2-ed .t2-sl');
  return ed;
}
/** A tool's room, in the strip's place, and back to the strip (ui/editor/sheet.js). */
const room = async (page, tab, section) => { await page.evaluate(async ([tab, section]) => { (await import('/photos/ui/editor/sheet.js')).toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab, section } })); }, [tab, section]); await page.locator('.t2-done:visible').waitFor(); await page.waitForTimeout(500); };
const leave = async (page) => { await page.locator('.t2-done:visible').click(); await page.locator('.t2-done').waitFor({ state: 'hidden' }); };
/** In the page: the picture's hash once the engine rests. */
const HASH = `async () => { const s = await import('${SESSION}'); for (let i = 0; i < 400 && s.busy(); i++) await new Promise((r) => setTimeout(r, 25)); const im = await s.pixels(); let h = 0x811c9dc5; for (let i = 0; i < im.data.length; i += 7) h = Math.imul(h ^ im.data[i], 0x01000193); return (h >>> 0).toString(36); }`;

/** What a control needs on before it shows (a hue with no saturation, sharpening's radius at amount 0, or halation/bloom on addDrawn's 55%-lightness midtone checkerboard whose pixels sit below the default highlight threshold 70/75). */
const PRE = { 'color.grading.shadows.h': ['color.grading.shadows.s', 60], 'color.grading.blending': ['color.grading.shadows.s', 60], 'color.grading.balance': ['color.grading.shadows.s', 60],
  'detail.sharpen.radius': ['detail.sharpen.amount', 120], 'detail.sharpen.detail': ['detail.sharpen.amount', 120], 'effects.grain.size': ['effects.grain.amount', 60],
  // (shown since the switch-over: the vignette's shape and the grain's roughness act on a vignette or grain there)
  'effects.vignette.midpoint': ['effects.vignette.amount', -60], 'effects.vignette.roundness': ['effects.vignette.amount', -60], 'effects.vignette.feather': ['effects.vignette.amount', -60],
  'effects.vignette.highlights': ['effects.vignette.amount', -60], 'effects.grain.roughness': ['effects.grain.amount', 60],
  'effects.halation.amount': ['effects.halation.threshold', 15], 'effects.halation.threshold': ['effects.halation.amount', 80], 'effects.halation.radius': [['effects.halation.amount', 80], ['effects.halation.threshold', 15]],
  'effects.bloom.amount': ['effects.bloom.threshold', 15], 'effects.bloom.threshold': ['effects.bloom.amount', 80], 'effects.bloom.radius': [['effects.bloom.amount', 80], ['effects.bloom.threshold', 15]] };
/** Drawn at 100 % and in export only (the fitted view is made smaller than the noise and the fringes): checked by the engine's own tests. */
const AT_FULL = ['detail.noise.luma', 'detail.noise.color', 'optics.defringe.amount', 'detail.sharpen.radius',
  'optics.defringe.purpleHue.0', 'optics.defringe.purpleHue.1', 'optics.defringe.greenAmount', 'optics.defringe.greenHue.0', 'optics.defringe.greenHue.1'];   // (the defringe hues, shown since the switch-over, with defringe)

test('every slider on every tab moves the picture, and its reset puts it back', opts, async () => {
  const { context, page, errors } = await tools();
  const result = await page.evaluate(async ([HASH, PRE, AT_FULL]) => {
    const hash = (0, eval)(HASH), deps = await import('/photos/ui/editor/deps.js'), screen = await import('/photos/ui/editor/screen.js');
    const ed = screen.editorNow(), out = { moved: [], still: [], back: [], notBack: [], tabs: {} };
    for (const tab of ['light', 'color', 'detail', 'effects', 'optics', 'looks']) {
      ed.route({ tool: tab }); ed.setHeight('full');
      for (const t of document.querySelectorAll('.t2-pane:not([hidden]) .t2-sec-toggle[aria-expanded="false"]')) t.click();   // every section open
      await new Promise((r) => setTimeout(r, 200));
      const paths = [...new Set([...document.querySelectorAll('.t2-pane:not([hidden]) .t2-sl[data-path]')].filter((e) => e.checkVisibility()).map((e) => e.dataset.path))];
      out.tabs[tab] = paths;
      for (const p of paths) {
        if (AT_FULL.includes(p)) continue;
        const d = deps.doc(), c = deps.controlAt(p), start = Number(d.startOf(p));
        const rawPre = PRE[p];
        const pres = rawPre ? (Array.isArray(rawPre[0]) ? rawPre : [rawPre]) : [];
        for (const [pp, pv] of pres) d.commit(pp, pv, 'test pre');
        const base = await hash();
        const to = start + (c.max - start > start - c.min ? 1 : -1) * Math.max(c.step, (c.max - c.min) * 0.6);
        d.commit(p, Math.max(c.min, Math.min(c.max, to)), 'test');
        const moved = await hash();
        (moved !== base ? out.moved : out.still).push(p);
        d.reset([p], 'test reset');
        (await hash()) === base ? out.back.push(p) : out.notBack.push(p);
        if (pres.length) d.reset(pres.map(([pp]) => pp), 'test pre reset');
      }
    }
    return out;
  }, [HASH, PRE, AT_FULL]);
  console.log(JSON.stringify(result.tabs));
  assert.deepEqual(result.still, [], 'no dead control on the sheet');
  assert.ok(result.moved.length >= 30, `many controls drive the engine (${result.moved.length})`);
  assert.deepEqual(result.notBack, [], 'each reset puts the picture back');
  assert.deepEqual(errors, []);
  await context.close();
});

test('curves: channels and points move the picture; the editor keeps its points; reset straightens', opts, async () => {
  const { context, page } = await tools();
  const hash = () => page.evaluate(`(${HASH})()`);
  await page.evaluate(async () => { const s = (await import('/photos/ui/editor/screen.js')).editorNow(); s.route({ tool: 'light' }); });
  await room(page, 'light', 'curves');
  const sec = page.locator('.t2-sec[data-section="curves"]');
  const base = await hash();
  const box = await sec.locator('.t2-cv-box').boundingBox();
  // a tap on the line adds a point; a drag moves it by its travel
  const px = box.x + box.width * (6 + 0.5 * 256) / 268, py = box.y + box.height * (6 + 0.5 * 256) / 268;
  // (down, moves and up in one task: the editor's hold-for-fine timer, 350 ms, cannot fire between them however loaded the
  // runner; with the mouse's own steps on a loaded CI machine it did, and the drag went at a quarter of its travel)
  await page.evaluate(([px, py]) => {
    const el = /** @type {HTMLElement} */ (document.querySelector('.t2-sec[data-section="curves"] .t2-cv-box'));
    const fire = (/** @type {string} */ type, /** @type {number} */ y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, isPrimary: true, pointerType: 'mouse', clientX: px, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
    fire('pointerdown', py); for (let k = 1; k <= 6; k++) fire('pointermove', py - 5 * k); fire('pointerup', py - 30);
  }, [px, py]);
  const after = await hash();
  assert.notEqual(after, base, 'the curve moved the picture');
  const pts = await page.evaluate(async () => (await import('/photos/ui/editor/deps.js')).doc().get('curves.rgb'));
  assert.equal(pts.length, 3); assert.ok(pts[1][1] > 0.55, `the point went up (${pts[1][1]})`);
  // the selected point's output, typed
  const out = sec.locator('input[aria-label^="Out"]');
  await out.fill('200'); await out.press('Enter');
  const curveRgb = () => page.evaluate(async () => (await import('/photos/ui/editor/deps.js')).doc().get('curves.rgb'));
  await waitUntil(async () => Math.abs((await curveRgb())[1][1] * 255 - 200) < 0.6, { message: 'the typed output reached the curve' });
  const typed = await curveRgb();
  assert.ok(Math.abs(typed[1][1] * 255 - 200) < 0.6);
  // the red channel is its own; a preset; reset per channel
  await sec.getByRole('radio', { name: 'Red' }).click();
  await sec.getByRole('button', { name: 'Reset the curve: Linear' }).click();
  await sec.getByRole('radio', { name: 'RGB' }).click();
  await sec.getByRole('button', { name: 'Reset the curve: Linear' }).click();
  assert.equal(await hash(), base, 'straight again, the picture as it was');
  await context.close();
});

test('the curve and the levels opened while the photo is still being drawn get their histogram once there is one', opts, async () => {
  const { context, page } = await tools();
  // none for the first two times it is asked, as over a photo on its way
  await page.evaluate(async () => { const { engine } = await import('/photos/ui/editor/deps.js'), real = engine.histogram; /** @type {any} */ (window).late = 0; engine.histogram = async () => (/** @type {any} */ (window).late-- > 0 ? null : real()); });
  for (const [id, title] of [['curves', 'Curve'], ['levels', 'Levels']]) {
    await page.evaluate(() => { /** @type {any} */ (window).late = 2; });
    await room(page, 'light', id);
    const inked = () => page.evaluate((id) => { let n = 0; for (const c of /** @type {NodeListOf<HTMLCanvasElement>} */ (document.querySelectorAll(`.t2-sec[data-section="${id}"] canvas`))) { if (!c.width || !c.getClientRects().length) continue; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++; } return n; }, id);
    const was = await inked();
    await waitUntil(async () => (await inked()) > was + 500, { message: `${title}: its histogram came` });
    await page.locator('.t2-done:visible').click(); await page.locator('.t2-done').waitFor({ state: 'hidden' });
  }
  await context.close();
});

test('a grading wheel, copy with the group picker, paste, and the History list', opts, async () => {
  const { context, page } = await tools();
  const hash = () => page.evaluate(`(${HASH})()`);
  const deps = (expr) => page.evaluate(`(async () => { const deps = await import('/photos/ui/editor/deps.js'); return ${expr}; })()`);
  await page.evaluate(async () => { const s = (await import('/photos/ui/editor/screen.js')).editorNow(); s.route({ tool: 'color' }); });
  await room(page, 'color', 'grading');
  const sec = page.locator('.t2-sec[data-section="grading"]');
  const base = await hash();
  const disc = await sec.locator('.t2-wh').boundingBox(), cx = disc.x + disc.width / 2, cy = disc.y + disc.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 50, cy, { steps: 6 }); await page.mouse.up();
  assert.notEqual(await hash(), base, 'the wheel tinted the shadows');
  const sat = await deps(`deps.doc().get('color.grading.shadows.s')`);
  const all = (50 / (disc.width / 2)) * 100;
  assert.ok(sat > all * 0.4 && sat < all * 1.15, `moved by its travel (${sat}, ${all.toFixed(0)} at a quick finger's pace)`);
  await leave(page);
  // copy (Color only) → reset → paste
  await page.locator('.t2-bar-k[aria-label="More"]').click();
  await page.locator('.t2-tb [data-id="copy"]').click();
  const groups = page.locator('.t2-tb.four');
  for (const [id, on] of await groups.locator('[data-id]').evaluateAll((l) => l.map((b) => [b.dataset.id, b.getAttribute('aria-pressed') === 'true']))) if (on !== (id === 'color')) await groups.locator(`[data-id="${id}"]`).click();
  await page.getByRole('button', { name: 'Copy 1', exact: true }).click();
  await deps(`deps.doc().reset(['color.grading.shadows.h', 'color.grading.shadows.s'], 'x')`);
  assert.equal(await deps(`deps.doc().get('color.grading.shadows.s')`), 0);
  await page.keyboard.press('Control+v');
  await waitUntil(async () => (await deps(`deps.doc().get('color.grading.shadows.s')`)) === sat, { message: 'the paste landed' });
  assert.equal(await deps(`deps.doc().get('color.grading.shadows.s')`), sat, 'pasted');
  // the History, a strip of film: back to as opened
  await page.locator('.t2-bar-k[aria-label="More"]').click();
  await page.locator('.t2-tb [data-id="history"]').click();
  await page.locator('.t2-fs [role=option]').first().click();
  assert.equal(await deps(`deps.doc().get('color.grading.shadows.s')`), 0);
  assert.equal(await hash(), base);
  await context.close();
});
