import { start, opened, addLayer, typeValue } from './helpers/layers.mjs';
const env = await start();
for (let i = 0; i < 3; i++) {
  const { page, context } = await opened(env.browser, env.base);
  const early = await page.evaluate(() => [...document.querySelectorAll('.ly-touch')].map((e) => e.className + '|' + (e.parentElement?.className ?? 'detached')));
  await addLayer(page, 'Linear gradient');
  const late = await page.evaluate(() => [...document.querySelectorAll('.ly-touch')].map((e) => e.className + '|' + (e.parentElement?.className ?? 'detached')));
  console.log(i, JSON.stringify(early), JSON.stringify(late));
  await context.close();
}
await env.browser.close(); env.server.close();
