import { start, opened, addLayer, typeValue } from './helpers/layers.mjs';
const env = await start();
for (let i = 0; i < 2; i++) {
  const { page, context } = await opened(env.browser, env.base);
  const early = await page.evaluate(() => [...document.querySelectorAll('.ly-touch')].map((e) => e.className + '|' + (e.parentElement?.className ?? 'detached')));
  await addLayer(page, 'Linear gradient');
  const late = await page.evaluate(() => [...document.querySelectorAll('.ly-touch')].map((e) => e.className + '|' + (e.parentElement?.className ?? 'detached')));
  await page.evaluate(() => { window.__m = []; const ob = new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) if (n.classList?.contains('ly-touch') || n.classList?.contains('vw')) window.__m.push(n.className + ' removed from ' + m.target.className + ' ' + new Error().stack); }); ob.observe(document.body, { childList: true, subtree: true }); });
  await typeValue(page, 'layer.exposure', -1.5);
  const after = await page.evaluate(() => [...document.querySelectorAll('.ly-touch')].map((e) => e.className + '|' + (e.parentElement?.className ?? 'detached')));
  console.log('after type', JSON.stringify(after), await page.evaluate(() => window.__m));
  console.log(i, JSON.stringify(early), JSON.stringify(late));
  await context.close();
}
await env.browser.close(); env.server.close();
