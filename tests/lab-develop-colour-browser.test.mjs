// The colour controls WP3 added (docs/design/EDITOR-ARCHITECTURE.md §2.2, §6): the advanced colour editor's ranges,
// skin tone and levels, beside the existing mixer, master wheel and per-channel curves. Each moves the picture, and the
// colour table (65 points; 33 for drafts) and the exact maths agree on it within the bound they keep at rest: the mean
// ΔE2000 between table and exact with the control set may exceed the rest's by 0.25 at most, and its worst by 3.
// Levels' output range holds; the "view selected range" mode shows the range's reach; and the edit reaches the frame
// through graph/params.js developParams (the same document the UI edits).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/?readback`, { waitUntil: 'load' });
});
after(async () => { await browser?.close(); server?.close(); });

export const CONTROLS = {
  ranges: { 'color.ranges': [{ id: 'R1', center: [0.12, 0.06], width: 35, smooth: 60, h: 40, s: 30, l: -20 }, { id: 'R2', center: [-0.05, -0.12], width: 25, smooth: 40, h: -30, s: -50, l: 25 }] },
  skin: { 'color.skin': { hue: 20, sat: -30, lum: 25, uniformity: { hue: 80, sat: 60, lum: 40 }, pick: [0.06, 0.05] } },
  levels: { levels: { black: 25, white: 230, gamma: 1.4, outBlack: 40, outWhite: 235 } },
  master: { 'color.grading.global.h': 30, 'color.grading.global.s': 60, 'color.grading.global.l': 10, 'color.grading.shadows.h': 220, 'color.grading.shadows.s': 50, 'color.grading.balance': 30 },
  channels: { curves: { r: [[0, 0], [0.5, 0.62], [1, 1]], g: [[0, 0], [0.5, 0.45], [1, 1]], b: [[0, 0.05], [0.5, 0.5], [1, 0.95]] } },
};

test('ranges, skin tone, levels, the master wheel and channel curves: they move the picture, and table and exact agree', opts, async () => {
  const r = await page.evaluate(async (CONTROLS) => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { frameArgs } = await import('/lab/engine/graph/params.js');
    const { deltaE } = await import('/lab/engine/graph/verify.js'), { emptyEdit } = await import('/lab/editor/app/doc/schema.js'), { setAt } = await import('/lab/editor/app/doc/paths.js');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const shot = async (/** @type {any} */ edit, /** @type {any} */ req) => { const a = frameArgs(edit, { shotEv: 0.25 }); await eng.render(a.ev, a.contrast, { ...a.more, dither: false, ...req }); return (await eng.snapshot()).data; };
    const rest = emptyEdit(), restT = await shot(rest, {}), restE = await shot(rest, { exact: true }), restD = await shot(rest, { draft: true }), base = deltaE(restT, restE), baseD = deltaE(restD, restE);
    const out = { base, baseD };
    for (const [name, o] of Object.entries(CONTROLS)) {
      const e = Object.entries(o).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), rest);
      const t = await shot(e, {}), x = await shot(e, { exact: true }), d = await shot(e, { draft: true });
      out[name] = { moved: deltaE(x, restE), table: deltaE(t, x), draft: deltaE(d, x) };
      if (name === 'levels') { let lo = 255, hi = 0; for (let i = 0; i < x.length; i += 4) for (let c = 0; c < 3; c++) { lo = Math.min(lo, x[i + c]); hi = Math.max(hi, x[i + c]); } out.levelsRange = [lo, hi]; }
    }
    const e = setAt(rest, 'color.ranges', CONTROLS.ranges['color.ranges'], () => ({}));
    const view = await shot(e, { maskView: 'range', rangeShown: 0 });
    let grey = true, lit = 0; for (let i = 0; i < view.length; i += 4) { if (view[i] !== view[i + 1] || view[i] !== view[i + 2]) grey = false; if (view[i] > 128) lit++; }
    out.view = { grey, lit: lit / (view.length / 4) };
    eng.dispose();
    return out;
  }, CONTROLS);
  console.log(JSON.stringify(r));
  for (const name of Object.keys(CONTROLS).filter((n) => !process.env.ONLY || n === process.env.ONLY)) {
    assert.ok(r[name].moved.mean > 0.5, `${name} moves the picture (mean ΔE ${r[name].moved.mean})`);
    assert.ok(r[name].table.mean <= r.base.mean + 0.25 && r[name].table.max <= r.base.max + 3, `${name}: table vs exact ${JSON.stringify(r[name].table)} against rest ${JSON.stringify(r.base)}`);
    assert.ok(r[name].draft.mean <= r.baseD.mean + 0.4, `${name}: draft table vs exact ${JSON.stringify(r[name].draft)} against rest ${JSON.stringify(r.baseD)}`);
  }
  assert.ok(r.levelsRange[0] >= 39 && r.levelsRange[1] <= 236, `levels' output range holds: ${r.levelsRange}`);
  assert.ok(r.view.grey && r.view.lit > 0.01 && r.view.lit < 0.9, `the range's reach shown in grey: ${JSON.stringify(r.view)}`);
});
