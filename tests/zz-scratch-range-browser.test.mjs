import { test, before, after } from 'node:test';
import { start, opened, addLayer } from './helpers/layers.mjs';
let env;
before(async () => { env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });
test('dbg', { timeout: 300000 }, async () => {
  const { page, errors } = await opened(env.browser, env.base, { photo: { name: 'IMG_0102.jpg', w: 1200, h: 800 } });
  await addLayer(page, 'Luminance range');
  await page.waitForTimeout(2000);
  console.log('errors', JSON.stringify(errors));
  console.log(await page.evaluate(() => [...document.querySelectorAll('.t2-pane[data-tab="layers"] > * , .t2-pane[data-tab="layers"] section')].map((e) => e.className + ':' + (e.textContent || '').slice(0, 80)).join('\n')));
});
