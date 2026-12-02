import { start, opened, swipe, layersNow, addLayer, settled } from './helpers/layers.mjs';
const env = await start();
try {
  const { page, cdp } = await opened(env.browser, env.base);
  page.on('console', (m) => { if (!/404/.test(m.text())) console.log('console:', m.text()); });
  await addLayer(page, 'Radial gradient'); await addLayer(page, 'Linear gradient');
  await page.evaluate(() => { for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) document.addEventListener(t, (e) => { if (t !== 'pointermove') console.log(t, e.target.className?.baseVal ?? e.target.className, e.clientY); }, true); });
  const rows = page.locator('.ly-row:not(.bg)'), g0 = await rows.nth(0).locator('.ly-grip').boundingBox(), h = (await rows.nth(0).boundingBox()).height;
  console.log('grip', g0, h);
  await swipe(cdp, Array.from({ length: 10 }, (_, i) => [g0.x + g0.width / 2, g0.y + g0.height / 2 + (i * h * 1.1) / 9]));
  await settled(page);
  console.log((await layersNow(page)).map((l) => l.name));
} finally { await env.browser.close(); env.server.close(); }
