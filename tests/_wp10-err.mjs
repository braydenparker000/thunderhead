import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions } from './helpers/editor.mjs';
const server = await serve(0), base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(launchOptions());
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('ERR', e.message, e.stack?.split('\n')[1]));
page.on('response', (r) => { if (r.status() >= 400) console.log(r.status(), r.url()); });
await page.goto(`${base}/lab/editor/?tools=2&readback`); await page.waitForTimeout(6000);
await browser.close(); server.close();
