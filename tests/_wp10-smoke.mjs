// scratch smoke (deleted later)
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addDrawn, openPhoto } from './helpers/editor.mjs';
const OUT = '/tmp/claude-0/-home-user-thunderhead/cd793b04-f94f-5bc4-b822-357d3222ab20/scratchpad/wp10/shots/';
const server = await serve(0), base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(launchOptions());
try {
  const ed = await openEditor(browser, base, { query: '?tools=2&readback', context: { deviceScaleFactor: 2 } });
  ed.page.on('response', (r) => { if (r.status() >= 400) console.log('404', r.url()); }); ed.page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text().slice(0, 300)); });
  const [id] = await addDrawn(ed.page, [{ name: 'DSCF0412.jpg', w: 1800, h: 1200 }]);
  await openPhoto(ed.page, id);
  await ed.page.waitForSelector('.vw', { timeout: 20000 });
  await ed.page.waitForTimeout(1500);
  await ed.page.screenshot({ path: OUT + 'fit.png' });
  const st = await ed.page.evaluate(async () => { const v = await import('/lab/editor/ui/viewer/viewer.js'); return { t: v.transform(), z: v.zoomed() }; });
  console.log(JSON.stringify(st));
  await ed.page.evaluate(async () => { const v = await import('/lab/editor/ui/viewer/viewer.js'); v.zoomTo('100'); });
  for (let i = 0; i < 30; i++) { await ed.page.waitForTimeout(1000); const x = await ed.page.evaluate(async () => { const z = await import('/lab/editor/app/zoom-note.js'); return z.stage() + ' ' + z.progress(); }); console.log(i, x); if (x.startsWith('full 1')) break; }
  console.log(JSON.stringify(await ed.page.evaluate(async () => { const v = await import('/lab/editor/ui/viewer/viewer.js'); const z = await import('/lab/editor/app/zoom-note.js'); return { t: v.transform(), z: v.zoomed(), st: z.stage(), p: z.progress() }; })));
  await ed.page.screenshot({ path: OUT + '100.png' });
  console.log('errors', ed.errors);
} finally { await browser.close(); server.close(); }
