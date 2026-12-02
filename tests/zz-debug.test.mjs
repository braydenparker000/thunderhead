import { test, before, after } from 'node:test';
import { start, opened, addLayer, typeValue, settled, undo, redo } from './helpers/layers.mjs';
let env; before(async () => { env = await start(); }); after(async () => { await env.browser.close(); env.server.close(); });
const H = (page) => page.evaluate(async () => { const O = await import('/lab/editor/app/doc/open.js'); return JSON.stringify(O.history()) + ' redo:' + O.canRedo() + ' btn:' + document.querySelector('.ly-bar [aria-label="Redo"]').disabled; });
test('dbg', { timeout: 200000 }, async () => {
  const { page, errors } = await opened(env.browser, env.base);
  await addLayer(page, 'Linear gradient');
  await typeValue(page, 'layer.exposure', -1.5);
  console.log('A', await H(page));
  await undo(page); console.log('B', await H(page));
  await redo(page); console.log('C', await H(page));
  console.log(errors.join('\n'));
});
