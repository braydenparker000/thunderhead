// The one process (docs/design/EDITOR-ARCHITECTURE.md §9.2) on the known photo (engine/known.js), through the classic
// engine. (Until 2026-12-02 this pinned process 2's frames from the tree before process 3; the owner ruled old looks need
// not be kept and process 3 became the only rendering, so those pins, tests/fixtures/lab-develop-p2.json, are retired.)
// 1. the highlight shoulder keeps every pixel under its start (0.7 of white) exactly where the frame without the roll-off
//    has it (within 1/255), at four exposures from dim to past white, and moves what is over it; it keeps the hue order
//    of what it rolls off (the strongest channel stays the strongest: no orange turned yellow);
// 2. Sharpening's Radius has travel: 3 is not 2, 2 is not 1 (a 100 % region of the whole photo);
// 3. a draft whose colour is the settled frame's draws as the settled frame does (it reads the same 65-point table).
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

/** The pushed settings (the session's `dials` shape). */
const PUSHED = { highlights: -1, shadows: 1, whites: 0.2, saturation: 0.3, vignette: -0.6, vignetteShape: { midpoint: 40, roundness: 0, feather: 50, highlights: 80 }, sharpen: 1.5, radius: 3, detail: 0.5, noise: 0.4, colorNoise: 0.5 };

test('the shoulder keeps what is under it and rolls off what is over it, hue kept; Radius has travel; a settled draft is the settled frame', opts, async () => {
  const got = await page.evaluate(async (PUSHED) => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js'), { gradeRows } = await import('/lab/engine/grade.js');
    const hash = async (/** @type {ArrayBufferView} */ d) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const grade = gradeRows({ 'Grade Shadows Hue': 220, 'Grade Shadows Sat': 100, 'Grade Global Hue': 30, 'Grade Global Sat': 80, Blending: 50, Balance: 0 });
    // each frame with the roll-off and without it (`edge: false`, as an HDR rendition has it: values over white clipped)
    const pair = async (/** @type {number} */ ev, /** @type {any} */ more) => {
      await eng.render(ev, 1.2, more); const on = (await eng.snapshot()).data.slice();
      await eng.render(ev, 1.2, { ...more, edge: false }); const off = (await eng.snapshot()).data.slice();
      return { on, off };
    };
    const S0 = 216;   // 0.7 of white, encoded, less a step
    const judge = (/** @type {{ on: Uint8ClampedArray, off: Uint8ClampedArray }} */ { on, off }) => {
      let most = 0, n = 0, over = 0, moved = 0, order = 0, swapped = 0;
      for (let i = 0; i < on.length; i += 4) {
        const a = [on[i], on[i + 1], on[i + 2]], b = [off[i], off[i + 1], off[i + 2]], hi = Math.max(...a, ...b);
        if (hi < S0) { n++; for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(a[c] - b[c])); continue; }
        over++; moved = Math.max(moved, ...a.map((x, c) => Math.abs(x - b[c])));
        // the strongest channel of the frame without roll-off, where it is clearly the strongest and not clipped, stays so
        const top = b.indexOf(Math.max(...b)), rest = Math.max(...b.filter((_, c) => c !== top));
        if (b[top] < 250 && b[top] - rest > 12) { order++; if (Math.max(...a.filter((_, c) => c !== top)) > a[top]) swapped++; }
      }
      return { most, n, over, moved, order, swapped };
    };
    const frames = { dim: await pair(-1.2, {}), mid: await pair(0.5, PUSHED), graded: await pair(-0.3, { grade }), bright: await pair(1.8, { saturation: 0.4 }), exact: await pair(1.8, { ...PUSHED, grade, exact: true }) };
    const judged = Object.fromEntries(Object.entries(frames).map(([n, f]) => [n, judge(f)]));
    const big = await full(eng, k, k.mosaic.slice());
    const region = async (/** @type {number} */ radius) => { await eng.render(0.5, 1.2, { ...PUSHED, radius, fit: false }); const vw = await big.view(120, 120, null, true, false), at = await vw.region(150, 130, 120, 120), d = (await vw.read()).data; vw.dispose(); return [at.cw, at.ch, await hash(d)].join(':'); };
    const radii = [await region(1), await region(2), await region(3)];
    // a draft after the settled frame, of an edit whose colour is the same (Exposure and Shadows moved): as that edit settled
    await eng.render(0.5, 1.2, PUSHED); const settledHash = await hash((await eng.snapshot()).data);
    await eng.render(0.9, 1.2, { ...PUSHED, shadows: 0.5 }); const want = await hash((await eng.snapshot()).data);
    await eng.render(0.5, 1.2, PUSHED);
    await eng.render(0.9, 1.2, { ...PUSHED, shadows: 0.5, draft: true }); const draft = await hash((await eng.snapshot()).data);
    big.dispose(); eng.dispose();
    return { judged, radii, draft: { draft, want, settledHash } };
  }, PUSHED);
  console.log('shoulder:', JSON.stringify(got.judged));
  for (const [k, j] of Object.entries(got.judged)) {
    assert.ok(j.n > 1000, `${k}: pixels under the shoulder (${j.n})`);
    assert.ok(j.most <= 1, `${k}: under the shoulder within 1/255 of the frame without roll-off (${j.most})`);
    assert.equal(j.swapped, 0, `${k}: the roll-off keeps each colour's strongest channel (${j.swapped} of ${j.order} swapped)`);
  }
  assert.ok(got.judged.bright.over > 1000 && got.judged.bright.moved > 2, `a bright frame: the roll-off moves what is over its start (${got.judged.bright.moved})`);
  assert.ok(got.judged.bright.order > 100, `a bright frame has strongly coloured pixels over the shoulder to judge (${got.judged.bright.order})`);
  assert.equal(new Set(got.radii).size, 3, `Radius 1, 2 and 3 each sharpen differently (${got.radii.join(' ')})`);
  assert.equal(got.draft.draft, got.draft.want, 'a draft whose colour is settled reads the settled table: the same picture');
});
