import { chromium } from 'playwright';
import { serve } from '/home/user/thunderhead/scripts/serve.mjs';
import { launchOptions, addDrawn } from '/home/user/thunderhead/tests/helpers/editor.mjs';
const server = await serve(0), base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(launchOptions());
const page = await (await browser.newContext({ viewport: { width: 412, height: 915 } })).newPage();
await page.goto(`${base}/lab/editor/?shell=2&readback`, { waitUntil: 'load' }); await page.waitForTimeout(3000); await page.waitForSelector('#ed-shell');
const [id] = await addDrawn(page, [{ name: 'IMG_0042.jpg', w: 900, h: 600 }]);
console.log(await page.evaluate(async (id) => {
  const s = await import('/lab/editor/app/save.js'); await s.openFor(id);
  const d = await import('/lab/editor/ui/export/deps.js'), r = await import('/lab/editor/ui/export/recipes.js');
  const st = await import('/lab/editor/app/settings.js'); await st.ready;
  const infos = await d.photoInfos('open'); const jobs = r.allJobs(st.setting('export.recipes').slice(0, 1), infos, {});
  try { const m = await s.save(jobs.map(r.toPreset), () => {}, { deliver: false }); return JSON.stringify(m.map((x) => [x.width, x.height])); } catch (e) { return String(e.stack); }
}, id));
await browser.close(); server.close();
