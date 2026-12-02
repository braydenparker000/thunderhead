// scratch (not a test): opens the host and screenshots
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { openEditor, addDrawn, openPhoto, launchOptions } from './helpers/editor.mjs';
const OUT = '/tmp/claude-0/-home-user-thunderhead/cd793b04-f94f-5bc4-b822-357d3222ab20/scratchpad/wp8/shots/';
const server = await serve(0), base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(launchOptions());
try {
  const { page, errors } = await openEditor(browser, base, { query: '?readback&layers=2', context: { deviceScaleFactor: 2 } });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('console:', m.text()); });
  const [id] = await addDrawn(page, [{ name: 'IMG_0101.jpg', w: 1200, h: 800 }]);
  await openPhoto(page, id, 'Masks');
  await page.waitForSelector('.ly-host', { timeout: 20000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + 'smoke-layers-empty.png' });
  console.log('errors', errors);
} finally { await browser.close(); server.close(); }
