import { test, before, after } from 'node:test';
import { start, opened, sample, lum, photoRect, tap, layersNow, addLayer, until } from './helpers/layers.mjs';
let env;
before(async () => { env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });
test('dbg', { timeout: 300000 }, async () => {
  const { page, cdp, errors } = await opened(env.browser, env.base, { photo: { name: 'IMG_0102.jpg', w: 1200, h: 800 } });
  await addLayer(page, 'Luminance range');
  const r = await photoRect(page); console.log('rect', JSON.stringify(r));
  const x = r.left + r.width * 0.3, y = r.top + r.height * 0.5;
  console.log('at', await page.evaluate(([x, y]) => document.elementsFromPoint(x, y).slice(0, 4).map((e) => e.className?.baseVal ?? e.className).join(' | '), [x, y]));
  await tap(cdp, [x, y]); await page.waitForTimeout(2000);
  console.log('pick', JSON.stringify((await layersNow(page))[0].mask.items[0]), 'errors', JSON.stringify(errors));
  console.log('route', await page.evaluate(async () => JSON.stringify((await import('/photos/app/router.js')).current())));
});
