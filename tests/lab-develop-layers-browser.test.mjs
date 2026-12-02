// Layers in the engine (WP3, docs/design/EDITOR-ARCHITECTURE.md §2.2): the frame pass's mask for a layer equals
// editor/app/doc/layers.js `combine` (the reference maths) for random stacks of items of every kind, added, subtracted
// and intersected, inverted, at their own amounts, under the layer's invert and density: each item is drawn alone (its
// weight, as an export band's 32-bit floats read as 16-bit codes, in the Layers tab's greyscale view), the stack is
// combined on the CPU, and the stack drawn by the shader must agree within 1/255. Then: opacity lays a layer's
// adjustments at its share; 16 layers and 8 brushes draw; a frozen AI raster is a mask; the feather blurs; the display
// modes; a layer's vibrance and one-wheel grade.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { combine } from '../frontend/lab/editor/app/doc/layers.js';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 900_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const big = await full(eng, k, k.mosaic.slice()), vw = await big.view(160, 160, null, true, true);
    const layer = (/** @type {any[]} */ items, o = {}) => ({ id: 'L', name: 'L', on: true, opacity: 100, mask: { items, invert: false, feather: 0, density: 100, ...o }, adjust: {} });
    /** The shown layer's mask (greyscale view) over a region, as 0..1 from an export band's 16-bit codes. */
    const maskOf = async (/** @type {any[]} */ layers, /** @type {number} */ shown) => {
      await eng.render(0.4, 1, { layers: (await import('/lab/engine/local.js')).fromEdit(layers), showMaskNo: shown, maskView: 'grey', dither: false, fit: false });
      await vw.region(150, 150, 160, 160); const h = await vw.halves(), w = new Float32Array(h.length / 4);
      for (let i = 0; i < w.length; i++) w[i] = h[i * 4] / 65535;
      return Array.from(w);
    };
    const frame = async (/** @type {any[]} */ layers, more = {}) => { await eng.render(0.4, 1, { layers: (await import('/lab/engine/local.js')).fromEdit(layers), dither: false, ...more }); return Array.from((await eng.snapshot()).data); };
    Object.assign(window, { T: { eng, vw, layer, maskOf, frame } });
  });
});
after(async () => { await browser?.close(); server?.close(); });

/** A seeded random number (the same stacks every run). */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function randomItem(r, i) {
  const kinds = ['linear', 'radial', 'all', 'luma', 'color', 'brush'], kind = kinds[Math.floor(r() * kinds.length)];
  const base = { id: `I${i}`, kind, op: ['add', 'subtract', 'intersect'][Math.floor(r() * 3)], invert: r() < 0.3, amount: Math.round(30 + r() * 70), feather: Math.round(r() * 100), range: Math.round(10 + r() * 80) };
  if (kind === 'linear') return { ...base, a: [r(), r() * 0.66, r(), r() * 0.66] };
  if (kind === 'radial') return { ...base, a: [0.3 + r() * 0.4, 0.2 + r() * 0.3, 0.1 + r() * 0.3, 0.1 + r() * 0.2, (r() - 0.5) * 3] };
  if (kind === 'luma') return { ...base, pick: [0.2 + r() * 0.6] };
  if (kind === 'color') return { ...base, pick: [(r() - 0.5) * 0.4, (r() - 0.5) * 0.4] };
  if (kind === 'brush') return { ...base, strokes: [{ id: i + 1, r: 0.05 + r() * 0.1, feather: r(), flow: 0.5 + r() * 0.5, erase: false, pts: [r(), r() * 0.66, r(), r() * 0.66, r(), r() * 0.66] }] };
  return base;
}

test('the shader\'s mask equals doc/layers.js combine() for random item stacks, within 1/255', opts, async () => {
  const r = rng(20261202);
  let worst = 0, stacks = 0;
  for (let s = 0; s < 14; s++) {
    const n = 1 + Math.floor(r() * 5), items = Array.from({ length: n }, (_, i) => randomItem(r, i + 1)), mask = { invert: r() < 0.3, density: Math.round(40 + r() * 60) };
    const alone = [];
    for (const it of items) alone.push(await page.evaluate(([it]) => T.maskOf([T.layer([{ ...it, op: 'add', invert: false, amount: 100 }])], 0), [it]));
    const got = await page.evaluate(([items, mask]) => T.maskOf([T.layer(items, mask)], 0), [items, mask]);
    for (let p = 0; p < got.length; p++) {
      const want = combine(items, alone.map((a) => a[p]), mask);
      worst = Math.max(worst, Math.abs(want - got[p]));
    }
    stacks++;
  }
  console.log(`combine vs shader over ${stacks} stacks: worst ${(worst * 255).toFixed(4)} / 255`);
  assert.ok(worst <= 1 / 255, `worst ${worst * 255} levels`);
});

test('opacity, 16 layers, 8 brushes, a frozen raster, feather, display modes, vibrance and grade in a layer', opts, async () => {
  const r = await page.evaluate(async () => {
    const all = (/** @type {any} */ adjust, o = {}) => ({ ...T.layer([{ id: 'I1', kind: 'all', op: 'add', invert: false, amount: 100 }]), ...o, adjust });
    const mean = (/** @type {number[]} */ d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length * 0.75); };
    const diff = (/** @type {number[]} */ a, /** @type {number[]} */ b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
    const none = await T.frame([]);
    const half = await T.frame([all({ exposure: 1 }, { opacity: 50 })]), plusHalf = await T.frame([all({ exposure: 0.5 })]);
    const sixteen = await T.frame(Array.from({ length: 16 }, () => all({ exposure: 0.05 }))), plus08 = await T.frame([all({ exposure: 0.8 })]);
    const fifteen = await T.frame(Array.from({ length: 15 }, () => all({ exposure: 0.05 })));
    // 8 brush layers, each a dab in its own column: every column brighter than without
    const dab = (/** @type {number} */ i) => ({ ...T.layer([{ id: 'I1', kind: 'brush', op: 'add', invert: false, amount: 100, strokes: [{ id: i + 1, r: 0.03, feather: 0.2, flow: 1, erase: false, pts: [(i + 0.5) / 8, 0.33] }] }]), adjust: { exposure: -2 } });
    const brushed = await T.frame(Array.from({ length: 8 }, (_, i) => dab(i)));
    const [w, h] = T.eng.size(), lit = Array.from({ length: 8 }, (_, i) => { const x = Math.floor(((i + 0.5) / 8) * w), y = Math.floor(0.33 * w), at = (y * w + x) * 4; return none[at] + none[at + 1] + none[at + 2] - brushed[at] - brushed[at + 1] - brushed[at + 2]; });
    // a frozen AI raster: its left half white
    const data = new Uint8Array(64 * 43); for (let y = 0; y < 43; y++) for (let x = 0; x < 32; x++) data[y * 64 + x] = 255;
    const rastered = await T.frame([{ ...T.layer([{ id: 'I1', kind: 'subject', op: 'add', invert: false, amount: 100, raster: { blob: 'b', model: 'm', w: 64, h: 43, data } }]), adjust: { exposure: 2 } }]);
    const side = (/** @type {number[]} */ d, /** @type {number} */ x) => { const y = Math.floor(h / 2), at = (y * w + Math.floor(x * w)) * 4; return d[at + 1]; };
    // the feather blurs: the greyscale view's steepest step is gentler
    const lin = [{ id: 'I1', kind: 'linear', op: 'add', invert: false, amount: 100, feather: 0, a: [0.2, 0.3, 0.8, 0.3] }];
    const steep = async (/** @type {number} */ feather) => { await T.eng.render(0.4, 1, { layers: (await import('/lab/engine/local.js')).fromEdit([T.layer(lin, { feather })]), showMaskNo: 0, maskView: 'grey', dither: false }); const d = (await T.eng.snapshot()).data, y = Math.floor(h / 2); let m = 0; for (let x = 1; x < w; x++) m = Math.max(m, Math.abs(d[(y * w + x) * 4] - d[(y * w + x - 1) * 4])); return m; };
    const hard = await steep(0), soft = await steep(60);
    const views = {};
    for (const v of ['red', 'grey', 'edges']) { await T.eng.render(0.4, 1, { layers: (await import('/lab/engine/local.js')).fromEdit([T.layer(lin)]), showMaskNo: 0, maskView: v, dither: false }); views[v] = Array.from((await T.eng.snapshot()).data); }
    const vib = await T.frame([all({ vibrance: 80 })]), graded = await T.frame([all({ grade: { h: 220, s: 80 } })]);
    return { half: diff(half, plusHalf), sixteen: diff(sixteen, plus08), fifteen: diff(fifteen, plus08), lit, left: side(rastered, 0.25) - side(none, 0.25), right: side(rastered, 0.75) - side(none, 0.75), hard, soft,
      viewsDiffer: diff(views.red, views.grey) > 50 && diff(views.grey, views.edges) > 50, vib: diff(vib, none), graded: diff(graded, none), meanNone: mean(none) };
  });
  console.log(JSON.stringify(r));
  assert.ok(r.half <= 1, `a layer at 50 % opacity with +1 EV is +0.5 EV (within a level): ${r.half}`);
  assert.ok(r.sixteen <= 1, `16 layers of +0.05 EV are +0.8 EV: ${r.sixteen}`);
  assert.ok(r.fifteen > 1, 'and the sixteenth is not dropped');
  assert.ok(r.lit.every((d) => d > 20), `all 8 brushes draw: ${r.lit}`);
  assert.ok(r.left > 20 && r.right === 0, `the raster masks its white half only: ${r.left}, ${r.right}`);
  assert.ok(r.soft < r.hard * 0.7, `the layer's feather blurs the mask: steepest step ${r.hard} → ${r.soft}`);
  assert.ok(r.viewsDiffer, 'red, grey and edges are three views');
  assert.ok(r.vib > 5 && r.graded > 5, 'a layer\'s vibrance and grade change the picture');
});
