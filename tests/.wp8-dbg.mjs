import { start, opened, photoRect, tap, saved, until } from './helpers/layers.mjs';
const env = await start();
try {
  const { page, cdp } = await opened(env.browser, env.base, { tab: 'retouch' });
  page.on('console', (m) => { if (/adopt/.test(m.text())) console.log(m.text()); });
  await page.evaluate(() => { globalThis.__lyDebug = 1; });
  const r = await photoRect(page);
  await tap(cdp, [r.left + r.width * 0.3, r.top + r.height * 0.5]); await until(async () => (await saved(page)).spots.length === 1);
  await page.waitForTimeout(1500);
} finally { await env.browser.close(); env.server.close(); }
