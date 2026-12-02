// The graph's fitted picture against the classic frame on the public CC0 X-E5 sample (the made-up photo's case, and the
// whole of what is checked, is tests/lab-graph-develop-browser.test.mjs). A harness check, not part of `npm test` or CI's
// slow suite: it takes some nine minutes on a software GPU, silent all the while (the slow suite's watchdog ends a run
// silent for five: CI's part 1 stalled on it, 2026-12-02). Run by hand: `npm run test:harness` (CHROMIUM_PATH as for the
// browser tests).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../../scripts/serve.mjs';
import { sampleRaf } from '../fixtures/sample-raf.mjs';

const opts = { skip: (Boolean(process.env.SITE_URL) && 'local only (a software GPU)') || sampleRaf().why || false, timeout: 1_800_000 };
let server, browser;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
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
test('on the public X-E5 RAF: the graph\'s fitted picture against the classic frame', opts, async () => {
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
    const S = await import('/photos/app/doc/schema.js'), P = await import('/photos/app/doc/paths.js');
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
