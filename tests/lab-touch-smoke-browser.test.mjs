// Real-touch 390×844 phone smoke test: exercises every core mobile gesture through real CDP touch events
// (Input.dispatchTouchEvent, hasTouch: true, deviceScaleFactor: 2) so touch deadlocks, hold-for-Before regressions,
// zoom/crop Back-button traps, mask painting breaks, and export regressions cannot silently ship.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, sample, lum, swipe, pinch, settled, until, addLayer, photoRect } from './helpers/layers.mjs';
import { openEditor, addDrawn, openPhoto, SESSION } from './helpers/editor.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let env;
before(async () => { if (!opts.skip) env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });

test('390×844 real-touch smoke: slider drag, hold-for-Before, pinch+pan+Crop+Back, style+slider, brush mask, export', opts, async () => {
  const { context, page, errors } = await openEditor(env.browser, env.base, {
    viewport: { width: 390, height: 844 },
    query: '?readback',
    context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2, acceptDownloads: true },
  });
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  const [id] = await addDrawn(page, [{ name: 'SMOKE_0001.jpg', w: 900, h: 600 }]);
  await openPhoto(page, id, 'light');
  await page.waitForSelector('.t2-ed .vw', { state: 'attached' });
  await settled(page);
  const cdp = await context.newCDPSession(page);

  // 1. Touch-drag Exposure slider and verify value & canvas pixels brighten
  const beforeExp = lum((await sample(page, [[0.5, 0.5]]))[0]);
  const track = page.locator('.t2-sl[data-path="light.exposure"] [role=slider]').first();
  await track.scrollIntoViewIfNeeded();
  const tb = await track.boundingBox();
  assert.ok(tb && tb.width > 40, 'Exposure slider visible');
  await swipe(cdp, Array.from({ length: 10 }, (_, i) => [tb.x + tb.width * 0.5 + i * 11, tb.y + tb.height / 2]), 20);   // (11 px a step whatever the tile's width: a slower finger is a finer one)
  await settled(page);
  const expVal = await page.evaluate(async (S) => (await import(S)).value('Exposure'), SESSION);
  assert.ok(expVal > 0.4, `Exposure moved by touch drag: ${expVal}`);
  const afterExp = lum((await sample(page, [[0.5, 0.5]]))[0]);
  assert.ok(afterExp > beforeExp + 15, `canvas brightened after Exposure drag: ${beforeExp} -> ${afterExp}`);

  // 2. Hold on the photo for Before and confirm Before pane renders original pixels, then hides on release
  const vwBox = await page.locator('.vw').boundingBox();
  assert.ok(vwBox && vwBox.width > 100, 'viewer visible');
  const cx = vwBox.x + vwBox.width / 2, cy = vwBox.y + vwBox.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
  await until(async () => page.evaluate(() => {
    const p = document.querySelector('.vw-pane-before');
    return !!p && !p.hidden;
  }), { timeout: 5000, message: 'Before pane became visible while holding photo' });
  const beforePaneBright = await until(async () => page.evaluate(() => {
    const c = document.querySelector('.vw-pane-before .vw-pane-fit');
    if (!(c instanceof HTMLCanvasElement) || c.width < 10) return null;
    const g = c.getContext('2d');
    if (!g) return null;
    const d = g.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data;
    return (d[0] + d[1] + d[2]) / 3;
  }).then((v) => (v !== null && v > 0 ? v : false)), { timeout: 8000, message: 'Before pane drew pixels while finger held' });
  assert.ok(beforePaneBright < afterExp - 10, `Before pane (${beforePaneBright}) shows darker original than edited (${afterExp})`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(() => page.evaluate(() => !!document.querySelector('.vw-pane-before')?.hidden), { timeout: 5000, message: 'Before pane hid on release' });

  // 3. Pinch zoom, pan, tap Crop, pinch inside Crop, and confirm Back is NOT deadlocked
  await pinch(cdp, cx, cy);
  await until(() => page.evaluate(async () => (await import('/photos/ui/viewer/viewer.js')).zoomed().on), { timeout: 5000, message: 'pinch zoomed photo in' });
  await swipe(cdp, [[cx, cy], [cx - 40, cy - 20], [cx - 80, cy - 40]], 16);
  await page.click('#t2-tab-crop');
  await page.waitForSelector('.ly-crop-frame');
  await settled(page);
  await pinch(cdp, cx, cy);
  await page.waitForTimeout(450);   // let any delayed zoom rung settle
  await page.click('.t2-bar-back');
  await until(() => page.evaluate(() => {
    const lib = document.querySelector('.ed-screen[data-screen="library"]');
    return !!lib && !lib.hidden;
  }), { timeout: 10_000, message: 'Back from Crop returned to Library without zoom deadlock' });

  // Reopen the photo for style + slider, brush mask, and export checks
  await openPhoto(page, id, 'light');
  await settled(page);

  // 4. Open Looks (tapping active tab toggles peek -> half on 390×844), return to Light and verify sliders still drive pixels
  await page.click('#t2-tab-looks');
  await page.waitForSelector('#t2-tab-looks[aria-selected="true"]');
  await page.click('#t2-tab-looks');
  await page.waitForSelector('.t2-pane[data-tab="looks"]:not([hidden])');
  await page.click('#t2-mode-edit');   // (Light is one of Edit's own: back where Edit was left)
  await page.waitForSelector('#t2-tab-light[aria-selected="true"]');
  await page.click('#t2-tab-light');
  await page.waitForSelector('.t2-pane[data-tab="light"]:not([hidden])');
  const contrastTrack = page.locator('.t2-pane[data-tab="light"] .t2-sl[data-path="light.contrast"] [role=slider]').first();
  await contrastTrack.waitFor({ state: 'visible' });
  await contrastTrack.scrollIntoViewIfNeeded();
  const cb = await contrastTrack.boundingBox();
  await swipe(cdp, Array.from({ length: 8 }, (_, i) => [cb.x + cb.width * (0.5 + i * 0.04), cb.y + cb.height / 2]), 20);
  await settled(page);
  const contrastVal = await page.evaluate(async (S) => (await import(S)).value('Contrast'), SESSION);
  assert.ok(contrastVal > 10, `Contrast moved after switching through Looks: ${contrastVal}`);

  // 5. Paint a brush mask stroke with real touch and confirm layer exists
  await page.click('#t2-tab-layers');
  await page.waitForSelector('.ly-tile');
  await addLayer(page, 'Brush');
  const pr = await photoRect(page);
  await swipe(cdp, Array.from({ length: 8 }, (_, i) => [pr.left + pr.width * (0.3 + i * 0.05), pr.top + pr.height * 0.5]), 20);
  await settled(page);
  const layerCount = await page.evaluate(async () => (await import('/photos/ui/layers/store.js')).layers().length);
  assert.equal(layerCount, 1, 'brush mask layer created');

  // 6. Export one JPEG and verify clean completion + download
  await page.evaluate(async () => {
    const s = await import('/photos/app/settings.js');
    await s.set('export.recipes', [{
      id: 'smoke', name: 'Smoke JPEG', on: true, format: 'jpeg', quality: 85, depth: 8, space: 'srgb',
      size: { mode: 'long', value: 400 }, sharpen: { for: 'none', amount: 'standard' }, metadata: 'none',
      location: false, sidecar: false, file: '{name}_smoke',
    }]);
  });
  await page.click('.t2-bar-export');
  await page.waitForSelector('.ed-screen[data-screen="export"]:not([hidden]) .xp-go');
  await page.click('.ed-screen[data-screen="export"] .xp-go');
  await until(() => page.evaluate(async () => (await import('/photos/ui/export/runner.js')).run.status === 'done'), { timeout: 120_000, message: 'export completed cleanly' });
  const exportErrors = await page.evaluate(async () => (await import('/photos/ui/export/runner.js')).run.rows.filter((r) => r.state === 'error'));
  assert.deepEqual(exportErrors, [], 'no export row errors');
  await until(() => downloads.includes('SMOKE_0001_smoke.jpg'), { timeout: 10_000, message: 'exported file downloaded' });

  assert.deepEqual(errors, [], `zero page/navigation errors: ${errors.join('; ')}`);
  await cdp.detach();
  await context.close();
});
