// The graph's develop nodes (WP3, docs/design/EDITOR-ARCHITECTURE.md §1.2 G1 A1 M1 D1 D2 O1, §9.1): warp, analysis, masks,
// develop, finish and output run the classic frame pass's own shaders (graph/wgsl/frame.js makes theirs from wgsl.js,
// warp.js and finish.js by exact replacements) with the settings graph/params.js makes from the edit. On the known photo
// (engine/known.js), its editing copy handed in as the scene: the graph's fitted picture (L1) equals the classic fitted
// frame to the bit, by the table (preview) and by the exact maths (full), at rest and strongly edited with layers; every
// node passes seamCheck at maximum settings (L1, and at L0 on a scene made from the copy); and the 100 % view equals the
// export of the same region (I1). On the public X-E5 RAF (tests/fixtures/sample-raf.mjs) the same comparison, measured.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { serve } from '../scripts/serve.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';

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
  const S = await import('/lab/editor/app/doc/schema.js'), P = await import('/lab/editor/app/doc/paths.js'), V = await import('/lab/engine/graph/verify.js'), { frameArgs } = await import('/lab/engine/graph/params.js');
  // eslint-disable-next-line no-new-func
  const E = new Function('S', 'P', `return ${edits}`)(S, P);
  // eslint-disable-next-line no-new-func
  return new Function('m', 'a', `return (${src})(m, a)`)({ W, V, E, frameArgs }, a);
}, [fn.toString(), EDITS, arg]);

test('the graph\'s fitted picture equals the classic fitted frame, to the bit, by the table and by the exact maths', opts, async () => {
  const r = await inPage(async ({ W, E, frameArgs }) => {
    const out = {};
    for (const [name, edit] of Object.entries(E)) for (const tier of ['preview', 'full']) {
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

test('on the public X-E5 RAF: the graph\'s fitted picture against the classic frame', { ...opts, skip: opts.skip || sampleRaf().why || false }, async () => {
  const p2 = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  p2.on('pageerror', (e) => console.log('page error:', e.message));
  const raf = readFileSync(/** @type {string} */ (sampleRaf().file));
  await p2.route('**/sample.raf', (r) => r.fulfill({ body: raf, contentType: 'application/octet-stream' }));
  await p2.goto(`http://127.0.0.1:${server.address().port}/lab/engine/NOTICES.txt`, { waitUntil: 'load' });
  const r = await p2.evaluate(async (EDITS) => {
    const buf = await (await fetch('/sample.raf')).arrayBuffer(), w = new Worker('/lab/engine/decode-worker.js', { type: 'module' }), img = /** @type {any} */ ({});
    await new Promise((done, fail) => { w.onerror = (e) => fail(new Error(e.message)); w.onmessage = (e) => { if (e.data.error) fail(new Error(e.data.error)); if (e.data.proxy) { Object.assign(img, { proxy: e.data.proxy, width: e.data.width, height: e.data.height, meta: e.data.meta }); done(); } }; w.postMessage({ buf, full: false, tag: 1 }, [buf]); });
    w.terminate();
    const { engine } = await import('/lab/engine/gpu.js'), G = await import('/lab/engine/graph/index.js'), { frameArgs } = await import('/lab/engine/graph/params.js');
    const S = await import('/lab/editor/app/doc/schema.js'), P = await import('/lab/editor/app/doc/paths.js');
    for (const n of ['warp', 'analysis', 'masks', 'develop', 'finish', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const eng = await engine(document.createElement('canvas'), img, true);
    eng.setProfile(null);
    G.registerNode({ id: 'wp3.xe5', domain: 'sensor', cache: 'resident', cost: 'A', words: 2, precision: 'packed', extent: () => [img.width, img.height], keyFields: () => ({ xe5: 1 }),
      run: async (job) => { job.device.queue.writeBuffer(job.out.store.buffer, job.out.offset, img.proxy.buffer, img.proxy.byteOffset, img.proxy.byteLength); await job.submit(() => {}); } });
    const meta = { ...img.meta, width: img.meta.fullWidth, height: img.meta.fullHeight, copy: { proxy: img.proxy, width: img.width, height: img.height }, colour: () => eng.colour(), shotEv: 0.25, scene: (/** @type {number} */ level) => ({ id: 'wp3.xe5', level }) };
    const photo = await G.openPhoto({ id: 'xe5', kind: 'raf', kept: { meta } });
    // eslint-disable-next-line no-new-func
    const E = new Function('S', 'P', `return ${EDITS}`)(S, P), out = {};
    for (const [name, edit] of Object.entries(E)) for (const tier of ['preview', 'full']) {
      const a = frameArgs(edit, { shotEv: 0.25 });
      eng.setGeometry(a.geometry); await eng.render(a.ev, a.contrast, { ...a.more, exact: tier === 'full', fitSharpen: true });
      const classic = (await eng.snapshot()).data, t0 = performance.now();
      const g = await photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      const b = new Uint8Array(g.words.buffer, g.words.byteOffset, g.words.byteLength);
      let most = 0, diff = 0, sum = 0;
      for (let i = 0; i < classic.length; i++) { const d = Math.abs(classic[i] - b[i]); if (d) diff++; sum += d; most = Math.max(most, d); }
      out[`${name}/${tier}`] = { size: [g.rect.w, g.rect.h], classic: [eng.size()[0], eng.size()[1]], most, diff, mean: sum / classic.length, ms: Math.round(performance.now() - t0) };
    }
    eng.dispose();
    return out;
  }, EDITS);
  console.log('X-E5', JSON.stringify(r));
  for (const [k, v] of Object.entries(r)) { assert.deepEqual(v.size, v.classic, k); assert.equal(v.most, 0, `${k}: ${JSON.stringify(v)}`); }
  await p2.close();
});
