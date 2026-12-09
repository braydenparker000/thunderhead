// The graph's develop nodes (WP3, docs/design/EDITOR-ARCHITECTURE.md §1.2 G1 A1 M1 D1 D2 O1, §9.1): warp, analysis, masks,
// develop, finish and output run the classic frame pass's own shaders (graph/wgsl/frame.js makes theirs from wgsl.js,
// warp.js and finish.js by exact replacements) with the settings graph/params.js makes from the edit. On the known photo
// (engine/known.js), its editing copy handed in as the scene: the graph's fitted picture (L1) equals the classic fitted
// frame to the bit, by the table (preview) and by the exact maths (full), at rest and strongly edited with layers; every
// node passes seamCheck at maximum settings (L1, and at L0 on a scene made from the copy); and the 100 % view equals the
// export of the same region (I1). On the public X-E5 RAF the same comparison is a harness check (it takes some nine minutes
// on a software GPU, past the slow suite's five-minute watchdog): tests/harness/graph-develop-xe5-browser.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 900_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js`, { waitUntil: 'load' });   // (a page with no CSP: the edits are built from their text)
  await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), G = await import('/lab/engine/graph/index.js');
    for (const n of ['warp', 'analysis', 'masks', 'develop', 'finish', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    // the scene: the editing copy at L1 (packed, as gpu.js holds it), and at L0 the same three times as large (a scene to cut, not a real one)
    const up = new Uint16Array(480 * 480 * 4);
    for (let y = 0; y < 480; y++) for (let x = 0; x < 480; x++) up.set(k.proxy.subarray(((Math.floor(y / 3) * 160) + Math.floor(x / 3)) * 4, ((Math.floor(y / 3) * 160) + Math.floor(x / 3)) * 4 + 4), (y * 480 + x) * 4);
    G.registerNode({ id: 'wp3.scene', domain: 'sensor', cache: 'resident', cost: 'A', words: 2, precision: 'packed', extent: (ctx) => (ctx.level === 0 ? [480, 480] : [160, 160]), keyFields: () => ({ known: 480 }),
      run: async (job) => { const d = job.level === 0 ? up : k.proxy; job.device.queue.writeBuffer(job.out.store.buffer, job.out.offset, d.buffer, d.byteOffset, d.byteLength); await job.submit(() => {}); } });
    const meta = { width: 480, height: 480, fullWidth: 480, fullHeight: 480, orientation: 'Horizontal', lens: null, copy: { proxy: k.proxy, width: 160, height: 160 }, colour: () => eng.colour(), shotEv: 0.25, scene: (/** @type {number} */ level) => ({ id: 'wp3.scene', level }) };
    const photo = await G.openPhoto({ id: 'known', kind: 'raf', kept: { meta } });
    Object.assign(window, { W: { eng, photo, k } });
  });
});
after(async () => { await browser?.close(); server?.close(); });

/** The edits: at rest, and strongly edited (tone, colour, curves, effects, layers of several kinds). */
const EDITS = `(() => {
  const { emptyEdit } = S; const set = (o) => Object.entries(o).reduce((x, [p, v]) => P.setAt(x, p, v, () => ({})), emptyEdit());
  const layer = (items, adjust, o = {}) => ({ id: 'L' + Math.random(), name: 'L', on: true, opacity: 80, mask: { items, invert: false, feather: 0, density: 100, ...o }, adjust });
  return { rest: emptyEdit(), strong: set({ 'light.exposure': 0.4, 'light.contrast': 30, 'light.highlights': -50, 'light.shadows': 40, 'light.whites': 10, 'light.blacks': -10, 'presence.clarity': 30, 'presence.texture': 20, 'presence.dehaze': 25, 'presence.vibrance': 30, 'presence.saturation': 10,
    'color.mixer.red.h': 30, 'color.grading.shadows.h': 220, 'color.grading.shadows.s': 40, 'color.chrome': 50, curves: { rgb: [[0, 0], [0.4, 0.35], [1, 1]], b: [[0, 0], [0.5, 0.55], [1, 1]] },
    'effects.vignette.amount': -40, 'effects.vignette.roundness': 30, 'effects.grain.amount': 40, 'effects.grain.roughness': 70, levels: { black: 10, white: 245, gamma: 1.1, outBlack: 0, outWhite: 255 },
    'color.ranges': [{ id: 'R1', center: [0.1, 0.05], width: 30, smooth: 50, h: 30, s: 20, l: 0 }],
    layers: [layer([{ id: 'I1', kind: 'radial', op: 'add', invert: false, amount: 100, feather: 60, a: [0.5, 0.4, 0.3, 0.2, 0.4] }, { id: 'I2', kind: 'luma', op: 'intersect', invert: false, amount: 90, range: 50, pick: [0.5] }], { exposure: 0.6, temp: 20, vibrance: 30 }),
      layer([{ id: 'I1', kind: 'brush', op: 'add', invert: false, amount: 100, strokes: [{ id: 1, r: 0.08, feather: 0.5, flow: 1, erase: false, pts: [0.2, 0.2, 0.6, 0.5] }] }], { saturation: -50, clarity: 40, sharpness: 50 }, { feather: 30 })] }) };
})()`;
const inPage = (fn, arg) => page.evaluate(async ([src, edits, a]) => {
  const S = await import('/photos/app/doc/schema.js'), P = await import('/photos/app/doc/paths.js'), V = await import('/lab/engine/graph/verify.js'), { frameArgs } = await import('/lab/engine/graph/params.js');
  // eslint-disable-next-line no-new-func
  const E = new Function('S', 'P', `return ${edits}`)(S, P);
  // eslint-disable-next-line no-new-func
  return new Function('m', 'a', `return (${src})(m, a)`)({ W, V, E, frameArgs }, a);
}, [fn.toString(), EDITS, arg]);

test('the graph\'s fitted picture equals the classic fitted frame, to the bit, by the table and by the exact maths', opts, async () => {
  const r = await inPage(async ({ W, E, frameArgs }) => {
    const out = {};
    // Graph L1 runs finish.js (layer Sharpness/Noise, Defringe) which classic gpu.js skips on the fitted frame;
    // compare bit-for-bit on all edits classic supports at L1 (including grain, curves, levels, ranges, masks, clarity).
    const classicStrong = { ...E.strong, layers: E.strong.layers.map((l) => ({ ...l, adjust: { ...l.adjust, sharpness: 0 } })) };
    for (const [name, edit] of [['rest', E.rest], ['strong', classicStrong]]) for (const tier of ['preview', 'full']) {
      const a = frameArgs(edit, { shotEv: 0.25 });
      W.eng.setGeometry(a.geometry); await W.eng.render(a.ev, a.contrast, { ...a.more, exact: tier === 'full', fitSharpen: true });   // (the settled frame as the session draws it: with its fitted sharpening, which the graph's output node does too)
      const classic = (await W.eng.snapshot()).data;
      const g = await W.photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      const b = new Uint8Array(g.words.buffer, g.words.byteOffset, g.words.byteLength);
      let most = 0, diff = 0;
      for (let i = 0; i < classic.length; i++) { const d = Math.abs(classic[i] - b[i]); if (d) diff++; most = Math.max(most, d); }
      out[`${name}/${tier}`] = { size: [g.rect.w, g.rect.h], same: b.length === classic.length, most, diff };
    }
    return out;
  });
  console.log(JSON.stringify(r));
  for (const [k, v] of Object.entries(r)) { assert.ok(v.same, `${k}: sizes ${v.size}`); assert.equal(v.most, 0, `${k}: graph vs classic, ${v.diff} values differ, by ${v.most} at most`); }
});

test('seamCheck passes for every develop node at maximum settings, at L1 and at L0; the 100 % view equals the export (I1)', opts, async () => {
  const r = await inPage(async ({ W, V, E }) => {
    const out = {}, edit = E.strong;
    for (const [node, level, rect] of [['warp', 1, { x: 3, y: 5, w: 150, h: 140 }], ['develop', 1, { x: 3, y: 5, w: 150, h: 140 }], ['finish', 1, { x: 0, y: 0, w: 160, h: 160 }], ['output', 1, { x: 0, y: 0, w: 160, h: 160 }],
      ['develop', 0, { x: 100, y: 90, w: 300, h: 280 }], ['finish', 0, { x: 100, y: 90, w: 300, h: 280 }], ['output', 0, { x: 100, y: 90, w: 300, h: 280 }]]) {
      const s = await V.seamCheck(W.photo, node, rect, { edit, level, tier: 'full', output: { space: 'srgb', depth: 8, dither: true }, cuts: [{ size: 64, ox: 13, oy: 7 }, { size: 97, ox: 5, oy: 29 }, { size: 41, ox: 0, oy: 0 }] });
      out[`${node}@L${level}`] = { ok: s.ok, worst: Math.max(...s.cuts.map((c) => c.max)), first: s.cuts.find((c) => !c.ok)?.first };
    }
    for (const tier of ['full', 'preview']) { const i1 = await V.viewEqualsExport(W.photo, edit, { x: 120, y: 100, w: 200, h: 180 }, tier); out[`I1/${tier}`] = { ok: i1.ok, develop: i1.develop.same, encoded: i1.encoded.max }; }
    return out;
  });
  console.log(JSON.stringify(r));
  for (const [k, v] of Object.entries(r)) assert.ok(v.ok, `${k}: ${JSON.stringify(v)}`);
});

test('a layer\'s Noise (finish.js, at 100 %): smooths inside its mask, leaves the rest, seamless, view = export', opts, async () => {
  const r = await inPage(async ({ W, V, E }) => {
    const base = E.rest, mask = { items: [{ id: 'I1', kind: 'radial', op: 'add', invert: false, amount: 100, feather: 0, a: [0.25, 0.5, 0.2, 0.45, 0] }], invert: false, feather: 0, density: 100 };
    const edit = { ...base, layers: [{ id: 'LN', name: 'N', on: true, opacity: 100, mask, adjust: { noise: 100 } }] };
    const rect = { x: 0, y: 0, w: 480, h: 480 }, out = /** @type {any} */ ({});
    const get = async (e) => (await W.photo.render({ edit: e, region: rect, level: 0, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: false } })).words;
    const [a, b] = [new Uint8Array((await get(base)).buffer), new Uint8Array((await get(edit)).buffer)];
    // the difference of each pixel's green from its right neighbour, summed, inside the mask (left middle) and outside it (right middle)
    const rough = (px, x0) => { let s = 0; for (let y = 200; y < 280; y++) for (let x = x0; x < x0 + 80; x++) s += Math.abs(px[(y * 480 + x) * 4 + 1] - px[(y * 480 + x + 1) * 4 + 1]); return s; };
    out.inside = [rough(a, 80), rough(b, 80)]; out.outside = [rough(a, 380), rough(b, 380)];
    const s = await V.seamCheck(W.photo, 'finish', { x: 60, y: 150, w: 260, h: 200 }, { edit, level: 0, tier: 'full', output: { space: 'srgb', depth: 8, dither: true }, cuts: [{ size: 97, ox: 5, oy: 29 }] });
    out.seams = s.ok; out.i1 = (await V.viewEqualsExport(W.photo, edit, { x: 60, y: 150, w: 200, h: 180 }, 'full')).ok;
    return out;
  });
  console.log(JSON.stringify(r));
  assert.ok(r.inside[1] < 0.8 * r.inside[0], JSON.stringify(r)); assert.equal(r.outside[1], r.outside[0], JSON.stringify(r)); assert.ok(r.seams && r.i1, JSON.stringify(r));
});
