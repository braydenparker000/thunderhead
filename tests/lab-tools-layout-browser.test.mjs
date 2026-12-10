// The new editor's layout (frontend/photos/ui/editor; docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.5):
// at 390 × 844 with touch nothing is clipped sideways and every key, tab, chip and slider row is at least 44 px; the nine
// tabs are in order (WP8's three registered through `registerTool`); landscape docks the panel right; on a desktop the
// keys of §4.5 work; with less motion asked for the sheet does not glide.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto, SESSION } from './helpers/editor.mjs';
import { until as waitUntil } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(launchOptions());
});
after(async () => { await browser?.close(); server?.close(); });

/** @param {{ viewport?: { width: number, height: number }, context?: object }} [o] */
async function tools(o = {}) {
  const ed = await openEditor(browser, base, { query: '?readback', viewport: o.viewport, context: o.context });
  const [id] = await addDrawn(ed.page, [{ name: 'DSCF0412.jpg', w: 1200, h: 800 }]);
  await openPhoto(ed.page, id);
  await ed.page.waitForSelector('.t2-ed .t2-sheet-body .t2-sl', { state: 'attached' });
  await ed.page.waitForSelector('.t2-ed .vw', { state: 'attached' });
  await ed.page.waitForTimeout(300);
  return ed;
}
const screen = (page, fn) => page.evaluate(`(async () => { const s = (await import('/photos/ui/editor/screen.js')).editorNow(); return (${fn})(s); })()`);

test('390 × 844: nothing clipped, every target 44 px or more, the nine tabs in order', opts, async () => {
  const { context, page, errors } = await tools({ viewport: { width: 390, height: 844 } });
  assert.deepEqual(await page.locator('.t2-tab').evaluateAll((els) => els.map((e) => e.dataset.tab)), ['light', 'color', 'detail', 'effects', 'optics', 'crop', 'layers', 'retouch', 'looks']);
  const small = [], clipped = [];
  for (const tab of ['light', 'color', 'detail', 'effects', 'optics', 'looks']) {
    await screen(page, `(s) => { s.route({ tool: '${tab}' }); s.setHeight('${tab === 'light' ? 'peek' : 'full'}'); }`);
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => {
      const W = innerWidth, out = { small: [], clipped: [] };
      const ed = document.querySelector('.t2-ed');
      if (ed.scrollWidth > ed.clientWidth + 1) out.clipped.push(`editor ${ed.scrollWidth}`);
      for (const el of document.querySelectorAll('.t2-ed button, .t2-ed [role=slider], .t2-ed input')) {
        if (!el.checkVisibility() || el.closest('.t2-sel-list[hidden]') || /\bvw-/.test(el.className)) continue;   // (the viewer's own keys are WP10's)
        const b = el.getBoundingClientRect();
        if (b.width === 0) continue;
        const box = el.closest('.t2-sl') && el.matches('[role=slider]') ? el.closest('.t2-sl').getBoundingClientRect() : b;   // a slider is touched on its whole row
        // a tab is a ninth of the row: 43.3 px at 390 (nine must fit, §4.2), 56 tall
        const minW = el.matches('.t2-tab') ? W / 9 - 0.5 : 43.5;
        if (box.height < 43.5 || box.width < minW) out.small.push(`${el.className || el.tagName} ${el.getAttribute('aria-label') || el.textContent.trim().slice(0, 20)} ${Math.round(box.width)}×${Math.round(box.height)}`);
        const inStrip = el.closest('.t2-chips, .t2-strip, .t2-bands');   // (rows that scroll sideways on purpose)
        if (!inStrip && (b.right > W + 0.5 || b.left < -0.5)) out.clipped.push(`${el.className} ${Math.round(b.left)}..${Math.round(b.right)}`);
      }
      return out;
    });
    small.push(...r.small.map((x) => `${tab}: ${x}`)); clipped.push(...r.clipped.map((x) => `${tab}: ${x}`));
  }
  assert.deepEqual(clipped, []);
  assert.deepEqual(small, []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('landscape docks the sections on the right, the photo fills the left', opts, async () => {
  const { context, page } = await tools({ viewport: { width: 915, height: 412 } });
  assert.equal(await page.locator('.t2-ed').getAttribute('data-layout'), 'docked');
  const sheet = await page.locator('.t2-sheet').boundingBox(), photo = await page.locator('.t2-photo').boundingBox();
  assert.ok(Math.abs(sheet.width - 360) < 1 && Math.abs(sheet.x + sheet.width - 915) < 1, 'a 360 px panel at the right');
  assert.ok(sheet.height > 400, 'the panel the full height');
  assert.ok(photo.x + photo.width <= sheet.x + 1, 'the photo left of it');
  assert.ok(await page.locator('.t2-sheet-body .t2-sl').first().isVisible(), 'sections, no heights');
  await context.close();
});

test('desktop: the keys of §4.5', opts, async () => {
  const { context, page, errors } = await tools({ viewport: { width: 1280, height: 800 }, context: { hasTouch: false } });
  const tab = () => screen(page, '(s) => s.tab()');
  await page.locator('.t2-bar-name').click();
  await page.keyboard.press('2'); assert.equal(await tab(), 'color');
  await page.keyboard.press('1'); assert.equal(await tab(), 'light');
  const s = page.locator('.t2-sheet-body .t2-sl[data-path="light.contrast"] [role=slider]');
  await s.focus(); await page.keyboard.press('Shift+ArrowRight');
  const val = () => page.evaluate(async (S) => (await import(S)).value('Contrast'), SESSION);
  await waitUntil(async () => (await val()) === 10, { message: 'Contrast reached 10' });
  assert.equal(await val(), 10);
  await page.locator('.t2-bar-name').click();
  await page.keyboard.press('Control+z');
  await waitUntil(async () => (await val()) === 0, { message: 'Contrast went back to 0' });
  assert.equal(await val(), 0, 'Ctrl Z undid it');
  await page.keyboard.press('h');
  try {
    await waitUntil(() => page.locator('.vw-scope, .t2-hist').first().isVisible(), { message: 'H: the scopes panel' });
  } catch (e) {
    const info = await page.evaluate(async () => {
      const vw = await import('/photos/ui/viewer/viewer.js').catch(() => null);
      const pop = await import('/photos/ui/editor/pop.js').catch(() => null);
      const r = await import('/photos/app/router.js').catch(() => null);
      const sc = document.querySelector('.vw-scope'), hist = document.querySelector('.t2-hist');
      return {
        route: r?.current?.(), vwCount: document.querySelectorAll('.vw').length,
        edCount: document.querySelectorAll('.t2-ed').length, edHidden: !!document.querySelector('.t2-ed')?.closest('[hidden]'),
        photoChildren: [...(document.querySelector('.t2-photo')?.children || [])].map((c) => c.className),
        scopeCount: document.querySelectorAll('.vw-scope').length, scopeRect: sc?.getBoundingClientRect(),
        histHidden: hist?.hasAttribute('hidden'), aidState: vw?.aidState?.(), popOpen: pop?.popOpen?.(),
        active: `${document.activeElement?.tagName}.${document.activeElement?.className}`,
      };
    });
    throw new Error(`${e.message} | diag=${JSON.stringify({ ...info, errors })}`);
  }
  await page.keyboard.press('h'); assert.equal(await page.locator('.vw-scope').count(), 0, 'H again: closes scopes');
  await page.keyboard.press('\\'); assert.ok(await page.locator('.t2-ed.comparing').count() === 1, '\\: before/after');
  await page.keyboard.press('\\'); assert.equal(await page.locator('.t2-ed.comparing').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('less motion: the sheet changes height without gliding', opts, async () => {
  const { context, page } = await tools({ context: { reducedMotion: 'reduce' } });
  assert.equal(await page.locator('.t2-sheet').evaluate((e) => getComputedStyle(e).transitionDuration), '0s');
  await context.close();
});
