import { test, before, after } from 'node:test';
import { start, opened, sample, lum, photoRect, tap, layersNow, addLayer, until } from './helpers/layers.mjs';
let env;
before(async () => { env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });
test('dbg', { timeout: 300000 }, async () => {
  const { page, cdp } = await opened(env.browser, env.base, { photo: { name: 'IMG_0102.jpg', w: 1200, h: 800 } });
  await addLayer(page, 'Luminance range');
  console.log('before tap', await page.evaluate(() => [...document.querySelectorAll('[data-control]')].map((e) => e.getAttribute('data-control')).join(',')));
  const r = await photoRect(page);
  await tap(cdp, [r.left + r.width * 0.5, r.top + r.height * 0.5]);
  await until(async () => !!(await layersNow(page))[0].mask.items[0].pick, { message: 'picked' });
  await page.waitForTimeout(1500);
  console.log('after tap', await page.evaluate(() => [...document.querySelectorAll('[data-control]')].map((e) => e.getAttribute('data-control')).join(',')));
  console.log(await page.evaluate(() => (document.querySelector('.t2-pane[data-tab="layers"]')?.textContent || '').slice(0, 600)));
});
