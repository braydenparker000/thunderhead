import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto } from './helpers/editor.mjs';
const OUT = '/tmp/claude-0/-home-user-thunderhead/cd793b04-f94f-5bc4-b822-357d3222ab20/scratchpad/wp10/shots/';
const server = await serve(0), base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(launchOptions());
const V = '/lab/editor/ui/viewer/';
try {
  const ed = await openEditor(browser, base, { query: '?tools=2&readback', context: { deviceScaleFactor: 2 } });
  const page = ed.page;
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text().slice(0, 300)); });
  const ids = await addDrawn(page, [{ name: 'DSCF0412.jpg', w: 1800, h: 1200 }, { name: 'DSCF0413.jpg', w: 1800, h: 1200, hue: 90 }, { name: 'DSCF0414.jpg', w: 1200, h: 1800, hue: 180 }, { name: 'DSCF0415.jpg', w: 1800, h: 1200, hue: 270 }]);
  await openPhoto(page, ids[0]);
  await page.waitForSelector('.vw');
  // an edit so original differs
  await page.evaluate(async () => { const s = await import('/lab/editor/app/session.js'); s.setValues?.({ Exposure: 0.8, Saturation: 40 }, 'x', 'Exposure'); for (let i = 0; i < 200 && s.busy(); i++) await new Promise((r) => setTimeout(r, 25)); });
  const waitStage = async (want) => { for (let i = 0; i < 60; i++) { const x = await page.evaluate(async (V) => { const d = await import(V + 'deps.js'); const c = await import(V + 'compare.js'); const s = d.stage(); const a = c.panes().a?.stage(); return `${s.stage} ${s.progress} | ${a ? a.stage + ' ' + a.progress : '-'}`; }, V); if (x === want) return x; await page.waitForTimeout(500); } return 'timeout'; };
  await page.evaluate(async (V) => { const c = await import(V + 'compare.js'); c.toggle(); }, V);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: OUT + 'compare-fit.png' });
  await page.evaluate(async (V) => { const v = await import(V + 'viewer.js'); v.zoomTo('100'); }, V);
  console.log('cmp100', await waitStage('full 1 | full 1'));
  await page.screenshot({ path: OUT + 'compare-split-100.png' });
  // the views
  await page.evaluate(async (V) => { const v = await import(V + 'viewer.js'); const t = v.elements(); }, V);
  console.log('errors', ed.errors);
} finally { await browser.close(); server.close(); }
