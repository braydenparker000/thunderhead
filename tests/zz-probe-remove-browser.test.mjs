import { test } from 'node:test';
import { start, opened } from './helpers/layers.mjs';
test('probe', { timeout: 1_500_000 }, async () => {
  const s = await start(); const e = await opened(s.browser, s.base, { tab: 'retouch', photo: { name: 'IMG_0399.jpg', w: 900, h: 600 } });
  e.page.on('console', (m) => console.log('PAGE', m.type(), m.text().slice(0, 300)));
  const r = await e.page.evaluate(async () => {
    const seg = await import('/lab/engine/seg/index.js'); await seg.downloadNet(seg.BEST.find((n) => n.id === 'lama'));
    const deps = await import('/photos/ui/layers/deps.js'), out = {};
    try { out.crop = (() => { const c = deps.engine.removeCrop({ x: 0.4, y: 0.33, r: 0.03, path: [0.3, 0.33, 0.5, 0.33] }); return c && { x: c.x, y: c.y, w: c.w, h: c.h }; })(); } catch (x) { out.cropErr = String(x.stack || x); }
    const t = performance.now();
    try {
      const patch = await import('/lab/engine/patch.js'), c = deps.engine.removeCrop({ x: 0.4, y: 0.33, r: 0.03, path: [0.3, 0.33, 0.5, 0.33] });
      console.log('STEP crop', c.w, c.h, c.cell, c.rgba.length, Math.max(...c.rgba.subarray(0, 4000)));
      const { picture, white } = patch.toPicture(c); console.log('STEP pic', picture.width, picture.height, white, picture.data[0], picture.data[1000]);
      const r = await seg.fill(picture, c.hole); console.log('STEP fill', r.way, r.ms, r.rgb.length);
    } catch (x) { console.log('STEP err', String(x.stack || x)); }
    try { const p = await deps.removeFill({ x: 0.4, y: 0.33, r: 0.03, path: [0.3, 0.33, 0.5, 0.33] }); out.p = p; } catch (x) { out.err = String(x.stack || x); }
    out.ms = performance.now() - t; return out;
  });
  console.log(JSON.stringify(r).slice(0, 1500));
  await s.browser.close(); s.server.close();
});
