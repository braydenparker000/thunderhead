import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto } from './helpers/editor.mjs';
const OUT = '/tmp/claude-0/-home-user-thunderhead/cd793b04-f94f-5bc4-b822-357d3222ab20/scratchpad/wp10/shots/';
const server = await serve(0), base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(launchOptions());
const ed = await openEditor(browser, base, { query: '?tools=2&readback', context: { deviceScaleFactor: 2 } });
const page = ed.page;
const [id] = await addDrawn(page, [{ name: 'DSCF0420.jpg', w: 1800, h: 1200 }]); await openPhoto(page, id); await page.waitForSelector('.vw');
await page.evaluate(async () => { const s = await import('/lab/editor/app/session.js'); s.setValues({ Exposure: 1.6, Contrast: 40 }, 'x', 'Exposure'); for (let i = 0; i < 400 && s.busy(); i++) await new Promise((r) => setTimeout(r, 25)); });
await page.click('.vw-view-key'); await page.waitForTimeout(300); await page.screenshot({ path: OUT + 'view-menu.png' });
for (const n of [/^Scopes/, /^Clipping/, /^Focus mask/]) { await page.getByRole('menuitemcheckbox', { name: n }).click(); await page.waitForTimeout(200); }
await page.getByRole('radio', { name: 'Thirds' }).click();
await page.keyboard.press('Escape'); await page.waitForTimeout(3000);
await page.screenshot({ path: OUT + 'aids-fit.png' });
for (const k of ['Wave', 'Parade', 'Vector']) { await page.getByRole('tab', { name: k }).click(); await page.waitForTimeout(400); await page.locator('.vw-scope').screenshot({ path: OUT + `scope-${k}.png` }); }
await page.evaluate(async () => (await import('/lab/editor/ui/viewer/viewer.js')).zoomTo('100'));
await page.waitForTimeout(9000); await page.screenshot({ path: OUT + 'aids-100.png' });
await page.evaluate(async () => (await import('/lab/editor/ui/viewer/verify.js')).verifyAndShow());
await page.waitForSelector('.vw-vf-layer', { timeout: 120000 }); await page.waitForTimeout(500); await page.screenshot({ path: OUT + 'verify-sheet.png' });
console.log('errors', ed.errors);
await browser.close(); server.close();
