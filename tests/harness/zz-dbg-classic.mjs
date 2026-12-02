import { serve } from '../../scripts/serve.mjs';
import * as flip from '../helpers/flip.mjs';
import { cropOf, importCrop, install, launch, rafPath } from '../helpers/real-crop.mjs';
const server = await serve(0), base = `http://127.0.0.1:${server.address().port}`, browser = await launch();
const { page } = await flip.editor({ browser, base });
page.on('console', (m) => { const t = m.text(); if (/warn|error/i.test(m.type()) || /decod|full|sensor/i.test(t)) console.log('page', m.type(), t.slice(0, 200)); });
const raf = rafPath(), fx = await cropOf({ file: raf.file, log: () => {} });
await install(page, fx); const id = await importCrop(page, fx, raf.file);
await page.evaluate(async (id) => { const s = await import('/photos/app/settings.js'); await s.ready; await s.set('render.starfish', 'off'); await s.set('render.pipeline', 'classic'); (await import('/photos/app/bus.js')).emit('library:open', { id }); }, id);
for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 10000));
  console.log(i, JSON.stringify(await page.evaluate(async () => { const S = await import('/photos/app/session.js'); return { ready: S.ready, pipe: S.pipeline(), whole: !!S.whole(), busy: S.busy(), status: S.current()?.status, notes: JSON.parse(localStorage.getItem('th.editor.timings') || '[]').slice(-3).map((t) => `${t.kind}:${t.left ?? ''}`) }; })));
}
await browser.close(); server.close();
