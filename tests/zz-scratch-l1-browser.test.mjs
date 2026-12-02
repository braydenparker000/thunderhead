import { test, before, after } from 'node:test';
import { start, opened, layersNow, addLayer, typeValue, settled } from './helpers/layers.mjs';
let env;
before(async () => { env = await start(); });
after(async () => { await env?.browser.close(); env?.server.close(); });
test('dbg', { timeout: 300000 }, async () => {
  const { page } = await opened(env.browser, env.base);
  await addLayer(page, 'Radial gradient');
  await typeValue(page, 'layer.exposure', 1.5);
  await addLayer(page, 'Linear gradient');
  await settled(page);
  console.log('L', JSON.stringify((await layersNow(page)).map((l) => [l.name, l.mask.items.map((i) => i.kind)])));
  console.log('H', await page.evaluate(() => [...document.querySelectorAll('[data-handle]')].map((e) => e.getAttribute('data-handle')).join(',') + ' tool=' + document.querySelector('.ly-touch')?.dataset.tool));
  console.log('secs', await page.evaluate(() => [...document.querySelectorAll('.t2-pane[data-tab="layers"] > section')].map((e) => e.dataset.section + (e.hidden ? '(h)' : '')).join(',')));
});
