import { test, before, after } from 'node:test';
import { start, opened, photoRect, tap, layersNow, addLayer } from './helpers/layers.mjs';
let env;
before(async () => { env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });
test('dbg', { timeout: 300000 }, async () => {
  const { page, cdp } = await opened(env.browser, env.base, { photo: { name: 'IMG_0102.jpg', w: 1200, h: 800 } });
  const ov = () => page.evaluate(() => [...document.querySelectorAll('.vw-overlay, .ly-touch, .ly-overlay')].map((e) => `${e.className}:${e.dataset.overlay}:${JSON.stringify(e.getBoundingClientRect())}:${getComputedStyle(e).pointerEvents}:${e.isConnected}`).join('\n'));
  console.log('A', await ov());
  await addLayer(page, 'Luminance range');
  console.log('B', await ov());
  console.log('secs', await page.evaluate(() => [...document.querySelectorAll('.t2-pane[data-tab="layers"] > section')].map((e) => e.dataset.section).join(',')));
});
