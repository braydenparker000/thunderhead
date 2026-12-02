import { start, opened, addLayer, typeValue, layersNow, settled } from './helpers/layers.mjs';
const env = await start();
const { page } = await opened(env.browser, env.base);
await addLayer(page, 'Linear gradient');
await typeValue(page, 'layer.exposure', -1.5);
console.log(await page.evaluate(() => ({ touch: !!document.querySelector('.ly-touch'), handles: [...document.querySelectorAll('[data-handle]')].map((g) => g.getAttribute('data-handle')), svg: document.querySelector('.ly-touch')?.outerHTML.slice(0, 400), route: location.href })));
console.log(JSON.stringify((await layersNow(page)).map((l) => [l.name, l.mask.items.map(i=>i.kind)])));
await page.screenshot({ path: '/tmp/claude-0/-home-user-thunderhead/cd793b04-f94f-5bc4-b822-357d3222ab20/scratchpad/dbg/layers.png' });
await env.browser.close(); env.server.close();
