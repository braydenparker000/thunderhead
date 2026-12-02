// Process 3's grain (docs/design/EDITOR-ARCHITECTURE.md §9.2; grade.js `grain3`) on the known photo (engine/known.js):
// 1. resolution-referred: the fitted frame (a pixel spans one editing-copy pixel) shows the grain of the full-size export
//    seen from that far, i.e. the full-size grain averaged over 3 × 3 pixels has the fitted frame's spread (process 2's
//    did not: its cells were the same size in every frame's own pixels, so a fitted frame showed it three times coarser);
// 2. it is a change of density: one factor on all three channels of linear light, so a pixel's colour holds;
// 3. strongest in the midtones: its spread in density there is several times that near black and near white;
// 4. Size makes its cells larger (neighbouring pixels more alike); Roughness changes it.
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

test('process 3 grain looks the same fitted and at full size, keeps colour, lives in the midtones', opts, async () => {
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js'), { frameArgs } = await import('/lab/engine/graph/params.js');
    const { emptyEdit } = await import('/photos/app/doc/schema.js'), { setAt } = await import('/photos/app/doc/paths.js');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const base = { 'detail.sharpen.amount': 0, 'detail.noise.color': 0 };
    const set = (/** @type {any} */ o) => Object.entries({ ...base, ...o }).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), emptyEdit());
    const dec = (/** @type {number} */ v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    /** The fitted frame as linear [r, g, b] per pixel (8-bit, no dither). */
    const fitted = async (/** @type {any} */ e) => { const a = frameArgs(e, { shotEv: 0.25 }); await eng.render(a.ev, a.contrast, { ...a.more, dither: false }); const d = (await eng.snapshot()).data, out = new Float32Array((d.length / 4) * 3); for (let i = 0; i < d.length / 4; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = dec(d[i * 4 + c] / 255); return out; };
    const big = await full(eng, k, k.mosaic.slice());
    /** A full-size region as linear [r, g, b] per pixel (16-bit codes), and its size. */
    const region = async (/** @type {any} */ e) => { const a = frameArgs(e, { shotEv: 0.25 }); await eng.render(a.ev, a.contrast, { ...a.more, fit: false }); const v = await big.view(198, 198, null, true, true), at = await v.region(120, 120, 198, 198), px = await v.halves(); v.dispose(); const out = new Float32Array(at.cw * at.ch * 3); for (let i = 0; i < at.cw * at.ch; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = dec(px[i * 4 + c] / 65535); return { px: out, w: at.cw, h: at.ch }; };
    const Y = (/** @type {Float32Array} */ p, /** @type {number} */ i) => 0.2126 * p[i * 3] + 0.7152 * p[i * 3 + 1] + 0.0722 * p[i * 3 + 2];
    const enc = (/** @type {number} */ v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    /** The grain's density at each pixel: log10 of the frame without over the frame with. */
    const density = (/** @type {Float32Array} */ off, /** @type {Float32Array} */ on) => { const n = off.length / 3, d = new Float32Array(n), y = new Float32Array(n); for (let i = 0; i < n; i++) { const a = Y(off, i), b = Y(on, i); y[i] = enc(a); d[i] = a > 1e-4 && b > 1e-4 ? Math.log10(a / b) : NaN; } return { d, y }; };
    const spread = (/** @type {number[]} */ v) => { const m = v.reduce((t, x) => t + x, 0) / v.length; return Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / v.length); };
    const mids = (/** @type {{ d: Float32Array, y: Float32Array }} */ g, lo = 0.35, hi = 0.65) => Array.from(g.d).filter((x, i) => g.y[i] >= lo && g.y[i] <= hi && Number.isFinite(x));
    const out = /** @type {Record<string, any>} */ ({});
    for (const v of [3, 2]) {
      const off = set({ 'process.v': v }), on = set({ 'process.v': v, 'effects.grain.amount': 80 });
      const fit = density(await fitted(off), await fitted(on));
      const A = await region(off), B = await region(on), g = density(A.px, B.px);
      // the full-size grain seen from the fitted frame's distance: its linear light averaged over 3 × 3 pixels
      const w3 = Math.floor(A.w / 3), h3 = Math.floor(A.h / 3), a3 = new Float32Array(w3 * h3 * 3), b3 = new Float32Array(w3 * h3 * 3);
      for (let y = 0; y < h3; y++) for (let x = 0; x < w3; x++) for (let j = 0; j < 9; j++) { const s = ((y * 3 + Math.floor(j / 3)) * A.w + x * 3 + (j % 3)) * 3, t = (y * w3 + x) * 3; for (let c = 0; c < 3; c++) { a3[t + c] += A.px[s + c] / 9; b3[t + c] += B.px[s + c] / 9; } }
      const g3 = density(a3, b3);
      out[`p${v}`] = { fitted: spread(mids(fit)), full: spread(mids(g)), full3: spread(mids(g3)), n: [mids(fit).length, mids(g3).length] };
      if (v === 3) {
        // near black and near white: the same photo three stops down and three up
        const at = async (/** @type {number} */ ev) => density(await fitted(set({ 'light.exposure': ev })), await fitted(set({ 'light.exposure': ev, 'effects.grain.amount': 80 })));
        out.dark = spread(mids(await at(-3), 0, 0.1)); out.bright = spread(mids(await at(3), 0.9, 0.99)); out.mid = out.p3.fitted;
        // colour holds: each channel moved by the same factor (where none is near 0 or clipped)
        let hue = 0; for (let i = 0; i < A.w * A.h; i++) { const f = [0, 1, 2].map((c) => B.px[i * 3 + c] / A.px[i * 3 + c]); if ([0, 1, 2].some((c) => A.px[i * 3 + c] < 0.02 || B.px[i * 3 + c] > 0.98)) continue; hue = Math.max(hue, Math.abs(f[0] - f[1]), Math.abs(f[2] - f[1])); }
        out.hue = hue;
        // Size: neighbouring pixels' grain alike (correlation at one pixel), small and large
        const corr = async (/** @type {number} */ size) => { const G = density(A.px, (await region(set({ 'process.v': 3, 'effects.grain.amount': 80, 'effects.grain.size': size }))).px); let sxy = 0, sxx = 0; for (let y = 0; y < A.h; y++) for (let x = 0; x + 1 < A.w; x++) { const p = G.d[y * A.w + x], q = G.d[y * A.w + x + 1]; if (Number.isFinite(p) && Number.isFinite(q)) { sxy += p * q; sxx += p * p; } } return sxy / sxx; };
        out.size = [await corr(5), await corr(90)];
        const R = density(A.px, (await region(set({ 'process.v': 3, 'effects.grain.amount': 80, 'effects.grain.roughness': 100 }))).px);
        let moved = 0; for (let i = 0; i < R.d.length; i++) if (Number.isFinite(R.d[i]) && Number.isFinite(g.d[i])) moved = Math.max(moved, Math.abs(R.d[i] - g.d[i]));
        out.rough = moved;
      }
    }
    big.dispose(); eng.dispose();
    return out;
  });
  console.log(JSON.stringify(r));
  const ratio = r.p3.fitted / r.p3.full3, was = r.p2.fitted / r.p2.full3;
  assert.ok(r.p3.n[0] > 500 && r.p3.n[1] > 300, `enough midtone pixels measured (${r.p3.n})`);
  assert.ok(ratio > 0.7 && ratio < 1.45, `the fitted frame's grain is the full-size grain seen from its distance (spread ${r.p3.fitted} against ${r.p3.full3}: ${ratio.toFixed(2)}; process 2 ${was.toFixed(2)})`);
  assert.ok(Math.abs(ratio - 1) < Math.abs(was - 1), `nearer than process 2's (${ratio.toFixed(2)} against ${was.toFixed(2)})`);
  assert.ok(r.hue < 0.01, `one factor on all three channels: colour holds (${r.hue})`);
  // (near black one 8-bit code is itself a large step of density, so the dark measure holds the frame's rounding as well)
  assert.ok(r.mid > 2.2 * r.dark && r.mid > 3 * r.bright, `strongest in the midtones (${r.mid} against ${r.dark} dark, ${r.bright} bright)`);
  assert.ok(r.size[1] > r.size[0] + 0.2, `a larger Size makes larger cells (correlation at one pixel ${r.size})`);
  assert.ok(r.rough > 0.01, `Roughness changes it (${r.rough})`);
});
