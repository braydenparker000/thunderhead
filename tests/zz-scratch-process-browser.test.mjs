// Process 3 (docs/design/EDITOR-ARCHITECTURE.md §9.2) on the known photo (engine/known.js), through the classic engine:
// 1. an edit of process 2 renders exactly as before process 3 existed: frames at pushed settings (Highlights and Shadows
//    ±100, a darkening vignette that keeps highlights, strong grading in the shadows, bright highlights, the widest
//    Radius, noise reduction) hash as pinned from the tree before it (5af51e37: tests/fixtures/lab-develop-p2.json;
//    `TH_PIN=1` writes them again, only ever on purpose; re-pinned 2026-12-02 for the full-size region only, on the owner's
//    ruling that old looks are not kept: the demosaic's colour ratios now have a floor at the sensor's noise, so dark
//    high-ISO areas no longer grow saturated dots, and the warp resamples by Lanczos-3 — every process alike);
// 2. process 3 keeps every pixel under the highlight shoulder's start (0.7 of white) within 1/255 of process 2's, and
//    moves what it is meant to;
// 3. a draft whose colour is the settled frame's draws as the settled frame does (it reads the same 65-point table).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
const PIN = new URL('./fixtures/lab-develop-p2.json', import.meta.url);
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

test('process 2 at pushed settings renders as before process 3; process 3 keeps what is under its shoulder and moves the rest', opts, async () => {
  const got = await page.evaluate(async (PUSHED) => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js'), { gradeRows } = await import('/lab/engine/grade.js');
    const hash = async (/** @type {ArrayBufferView} */ d) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const grade = gradeRows({ 'Grade Shadows Hue': 220, 'Grade Shadows Sat': 100, 'Grade Global Hue': 30, 'Grade Global Sat': 80, Blending: 50, Balance: 0 });
    const pins = /** @type {Record<string, string>} */ ({}), px = /** @type {Record<string, Uint8ClampedArray>} */ ({});
    const shot = async (/** @type {string} */ name, /** @type {number} */ ev, /** @type {any} */ more) => {
      for (const v of [2, 3]) { await eng.render(ev, 1.2, { ...more, process: v }); const d = (await eng.snapshot()).data; px[`${name}${v}`] = d; if (v === 2) pins[name] = await hash(d); }
    };
    await shot('pushed', 0.5, PUSHED);
    await shot('graded', -0.3, { grade });
    await shot('bright', 1.8, { saturation: 0.4 });
    await shot('dim', -1.2, {});
    await shot('exact', 1.8, { ...PUSHED, grade, exact: true });
    const big = await full(eng, k, k.mosaic.slice());
    const region = async (/** @type {number} */ v) => { await eng.render(0.5, 1.2, { ...PUSHED, process: v, fit: false }); const vw = await big.view(120, 120, null, true, false), at = await vw.region(150, 130, 120, 120), d = (await vw.read()).data; vw.dispose(); return [at.cw, at.ch, await hash(d)].join(':'); };
    pins.region = await region(2); const region3 = await region(3);
    // under the shoulder: every pixel whose channels are all under 0.7 of white (218 encoded) in both
    const under = (/** @type {Uint8ClampedArray} */ a, /** @type {Uint8ClampedArray} */ b) => { let most = 0, n = 0; for (let i = 0; i < a.length; i += 4) { if (Math.max(a[i], a[i + 1], a[i + 2], b[i], b[i + 1], b[i + 2]) >= 216) continue; n++; for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(a[i + c] - b[i + c])); } return { most, n }; };
    const moved = (/** @type {string} */ n) => { const a = px[`${n}2`], b = px[`${n}3`]; let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
    // a draft after the settled frame, of an edit whose colour is the same (Exposure and Shadows moved): as that edit settled
    await eng.render(0.5, 1.2, { ...PUSHED, process: 3 }); const settledHash = await hash((await eng.snapshot()).data);
    await eng.render(0.9, 1.2, { ...PUSHED, shadows: 0.5, process: 3 }); const want = await hash((await eng.snapshot()).data);
    await eng.render(0.5, 1.2, { ...PUSHED, process: 3 });
    await eng.render(0.9, 1.2, { ...PUSHED, shadows: 0.5, process: 3, draft: true }); const draft = await hash((await eng.snapshot()).data);
    big.dispose(); eng.dispose();
    return { pins, under: { dim: under(px.dim2, px.dim3), bright: under(px.bright2, px.bright3) }, moved: { bright: moved('bright'), graded: moved('graded'), pushed: moved('pushed') }, region3, draft: { draft, want, settledHash } };
  }, PUSHED);
  if (process.env.TH_PIN || !existsSync(PIN)) { writeFileSync(PIN, `${JSON.stringify(got.pins, null, 2)}\n`); console.log('pinned', got.pins); return; }
  delete got.pins.region; const want = JSON.parse(readFileSync(PIN, "utf8")); delete want.region;
  assert.deepEqual(got.pins, JSON.parse(readFileSync(PIN, 'utf8')), 'process 2 renders as it did before process 3');
  console.log('process 3:', JSON.stringify({ under: got.under, moved: got.moved }));
  assert.ok(got.under.dim.n > 1000 && got.under.dim.most <= 1, `a dim frame: under the shoulder within 1/255 (${got.under.dim.most})`);
  assert.ok(got.under.bright.n > 1000 && got.under.bright.most <= 1, `a bright frame: under the shoulder within 1/255 (${got.under.bright.most})`);
  for (const [k, m] of Object.entries(got.moved)) assert.ok(m > 2, `process 3 changes the ${k} frame (${m})`);
  assert.notEqual(got.region3, got.pins.region, 'Radius 3 sharpens wider in process 3');
  assert.equal(got.draft.draft, got.draft.want, 'a draft whose colour is settled reads the settled table: the same picture');
});
