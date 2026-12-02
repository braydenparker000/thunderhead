import { test, before, after } from 'node:test';
import { start, opened, addLayer, typeValue, settled } from './helpers/layers.mjs';
let env; before(async () => { env = await start(); }); after(async () => { await env.browser.close(); env.server.close(); });
test('dbg', { timeout: 200000 }, async () => {
  const { page, errors } = await opened(env.browser, env.base);
  await addLayer(page, 'Linear gradient');
  console.log(await page.evaluate(async () => { const s = await import('/lab/editor/ui/layers/store.js'), d = await import('/lab/editor/ui/layers/deps.js'); return JSON.stringify({ chosen: s.chosenId(), item: s.chosenItem(), doc: !!d.doc(), n: s.layers().length, tool: document.querySelector('.ly-touch')?.dataset.tool, handles: document.querySelectorAll('[data-handle]').length, ov: [...document.querySelectorAll('[data-overlay]')].map((e) => e.dataset.overlay) }); }));
  console.log(errors.join('\n'));
});
