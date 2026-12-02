// The render graph on a real WebGPU device (a software GPU, SwiftShader): the device's limits and features read once;
// the GPU gather and the synthetic nodes' kernels agree with the CPU backend bit for bit; seamCheck passes on the GPU
// and catches the wrong nodes there too; a viewport on the GPU engine shows whole layers up the ladder (read back equal
// to a render); a lost device makes a new one (a generation more), the caches start again, and the pictures are the same.
// (Not here: the copy onto a WebGPU canvas. On this software GPU, headless, presenting any WebGPU canvas destroys the
// device, a bare copyBufferToTexture to getCurrentTexture() included; the editor's own browser tests run `?readback`
// for the same reason. The canvas path is the phone self-test's.)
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
  page = await browser.newPage();
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js`);
});
after(async () => { await browser?.close(); server?.close(); });

/** Runs `fn` in the page with the graph's modules at hand. */
const inPage = (fn, arg) => page.evaluate(async ([src, a]) => {
  const g = await import('/lab/engine/graph/index.js'), b = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js');
  const d = await import('/lab/engine/graph/device.js'), v = await import('/lab/engine/graph/verify.js'), n = await import('/lab/engine/graph/nodes/_test-nodes.js');
  // eslint-disable-next-line no-new-func
  return new Function('m', 'a', `return (${src})(m, a)`)({ g, b, be, d, v, n }, a);
}, [fn.toString(), arg]);

test('the device: limits and features read once; a 128 MB binding at least; generation counted', opts, async () => {
  const r = await inPage(async ({ d }) => { const x = await d.acquire(); return { limits: x.limits, f16: x.f16, timestamps: x.timestamps, gen: x.generation, again: (await d.acquire()) === x }; });
  assert.ok(r.limits.maxStorageBufferBindingSize >= 128 * 2 ** 20, JSON.stringify(r.limits));
  assert.ok(r.limits.maxBufferSize >= r.limits.maxStorageBufferBindingSize);
  assert.equal(typeof r.f16, 'boolean'); assert.equal(typeof r.timestamps, 'boolean');
  assert.equal(r.gen, 1); assert.equal(r.again, true, 'made once');
});

test('the GPU equals the CPU bit for bit (gather, folds at the frame, every synthetic kernel, every tier and level)', opts, async () => {
  const r = await inPage(async ({ g, b, be, d, n }) => {
    n.registerTestNodes();
    const dev = (await d.acquire()).device, src = { id: 'gc', kind: 'raf', w: 700, h: 500, phase: [1, 2] };
    const gpu = await g.openPhoto(src, { engine: g.createEngine({ backend: be.gpuBackend(dev), budget: b.createBudget({ limit: 480 << 20 }) }), sink: 't.output' });
    const cpu = await g.openPhoto(src, { engine: g.createEngine({ backend: 'cpu', budget: b.createBudget({ limit: 480 << 20 }) }), sink: 't.output' });
    const out = [];
    for (const [tier, level, region] of [['preview', 0, { x: 0, y: 0, w: 700, h: 500 }], ['full', 0, { x: 13, y: 7, w: 333, h: 222 }], ['best', 0, { x: 400, y: 300, w: 300, h: 200 }], ['full', 1, 'all'], ['preview', 2, 'all']]) {
      const req = { edit: { gain: 3, sharp: 2 }, region, level, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } };
      const [a, c] = [await gpu.render(req), await cpu.render(req)];
      let diff = 0; for (let i = 0; i < a.words.length; i++) if (a.words[i] !== c.words[i]) diff++;
      out.push({ tier, level, n: a.words.length, same: a.words.length === c.words.length && diff === 0, diff });
    }
    return out;
  });
  for (const x of r) assert.ok(x.same && x.n > 0, JSON.stringify(x));
});

test('seamCheck on the GPU: the right nodes pass, the wrong ones are caught', opts, async () => {
  const r = await inPage(async ({ g, b, be, d, v, n }) => {
    const out = {};
    for (const [name, wrong] of [['right', {}], ['anchor', { anchor: true }], ['halo', { halo: true }]]) {
      n.registerTestNodes({ wrong });
      const dev = (await d.acquire()).device;
      const photo = await g.openPhoto({ id: `s${name}`, kind: 'raf', w: 700, h: 500, phase: [3, 5] }, { engine: g.createEngine({ backend: be.gpuBackend(dev), budget: b.createBudget({ limit: 480 << 20 }) }), sink: 't.output' });
      const cuts = [{ size: 97, ox: 5, oy: 29 }, { size: 240, ox: 3, oy: 1 }];
      out[name] = {};
      for (const node of ['t.cfa', 't.blur', 't.output']) out[name][node] = (await v.seamCheck(photo, node, { x: 3, y: 5, w: 400, h: 300 }, { edit: { gain: 2 }, cuts })).ok;
      out[name].deep = (await v.seamCheck(photo, 't.output', { x: 0, y: 0, w: 300, h: 200 }, { deep: true, cuts: [cuts[0]] })).ok;
      if (name === 'right') out[name].i1 = (await v.viewEqualsExport(photo, { gain: 2 }, { x: 10, y: 10, w: 200, h: 150 }, 'full', { develop: 't.finish' })).ok;
    }
    n.registerTestNodes();
    return out;
  });
  assert.deepEqual(r.right, { 't.cfa': true, 't.blur': true, 't.output': true, deep: true, i1: true });
  assert.equal(r.anchor['t.cfa'], false); assert.equal(r.anchor.deep, false);
  assert.equal(r.halo['t.blur'], false); assert.equal(r.halo.deep, false);
});

test('a viewport on the GPU: whole layers up the ladder, read back equal to a render; a lost device starts again on a new one', opts, async () => {
  const r = await inPage(async ({ g, d, n }) => {
    n.registerTestNodes();
    const drawn = [], canvas = { draw: (l) => { drawn.push([l.rect.w, l.rect.h]); } };
    const photo = await g.openPhoto({ id: 'vp', kind: 'raf', w: 700, h: 500, phase: [0, 0] }, { sink: 't.output' });   // the page's engine on the graph's device
    const seen = [], vp = photo.viewport(canvas, { onStage: (s) => seen.push(s.shown) });
    const view = { zoom: 1, cx: 350, cy: 250, w: 300, h: 200 }, edit = { gain: 1 };
    const wait = async (ok) => { for (let k = 0; k < 2000 && !ok(); k++) await new Promise((res) => setTimeout(res, 10)); };
    vp.show(edit, view, 'best');
    await wait(() => vp.stage().shown === 'best');
    const img = await vp.readback(), layer = vp.layer;
    const ref = await photo.render({ edit, region: layer.region, level: 0, tier: 'best', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    const same = img.data.length === ref.words.length * 4 && new Uint32Array(img.data.buffer).every((w, i) => w === ref.words[i]);
    const gen = d.deviceGeneration();
    photo.graph.engine.gpu.device.destroy();   // as if the chip reset
    await wait(() => d.deviceGeneration() > gen && vp.stage().shown === 'best');
    const after = await photo.render({ edit, region: layer.region, level: 0, tier: 'best', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
    vp.dispose();
    return { same, size: drawn.at(-1), order: seen.filter((s, i, a) => s !== a[i - 1]), gen: d.deviceGeneration() - gen, sameAfter: after.words.every((w, i) => w === ref.words[i]), shown: vp.stage() };
  });
  assert.equal(r.same, true); assert.deepEqual(r.size, [301, 201], 'the layer\'s own pixels');
  assert.deepEqual(r.order.slice(0, 4), [null, 'preview', 'full', 'best']);
  assert.ok(r.order.lastIndexOf('preview') > 1, 'climbed again from preview after the loss');
  assert.equal(r.gen, 1, 'a new device'); assert.equal(r.sameAfter, true);
});
