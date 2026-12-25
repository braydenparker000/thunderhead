// Enhance in the graph (graph/nodes/scene.js `DRAWN`, detail.js `DRAW`), on a software GPU, with a made-up photo and a
// made-up Supercell whose second end draws a known pattern: the network makes each end's block once and never again for a
// move of the slider; 0 is the faithful picture to the last bit; half way is half way; an XD Detail left from Anvil does nothing; only the brightness is drawn; Noise's
// grain is put back as it would be without it; an export is what the view showed. And a file whose second end does not
// prove itself, or that holds none: Supercell runs, and there is no Enhance.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { greyNet, superFile } from './helpers/super-net.mjs';
import { layersOf, weightsOf } from '../frontend/lab/engine/net-super.js';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (WebGPU software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0); base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

const GREY = { c: [16, 24], down: [1], mid: 1, up: [1], bend: 1 };
/** Every colour's number at a place of each 3 × 3, moved in the last layer. @param {Float32Array} w @param {number} site @param {number[]} by */
const move = (w, site, by) => { const { layers } = layersOf(GREY), end = layers[layers.length - 1]; by.forEach((v, c) => { w[end.at + weightsOf(end) + c * 9 + site] += v; }); return w; };
/** The faithful end: grey in, the same grey out, but for one site in nine a little under what was measured there, so that some grain is kept beside it. */
const one = move(greyNet(GREY), 4, [-0.004, -0.004, -0.004]);
/** The second end: the faithful one, and a mesh of its own drawn over it (up at one site in nine, down at another; red half as much again, which must never show as a tint). */
const mesh = move(move(Float32Array.from(one), 0, [0.009, 0.006, 0.006]), 8, [-0.005, -0.005, -0.005]);
const fileOf = (/** @type {Float32Array | null} */ two) => superFile({ ...GREY, ...(two ? { detail: 1 } : {}) }, (i) => (i < one.length ? one[i] : /** @type {Float32Array} */ (two)[i - one.length]));

/** A page of the engine whose phone holds the file, and a made-up photo opened in the graph. @param {ArrayBuffer} file */
async function phone(file) {
  const page = await browser.newPage({ serviceWorkers: 'block' }), errors = /** @type {string[]} */ ([]), sha256 = createHash('sha256').update(new Uint8Array(file)).digest('hex');
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/lab/engine/net-super-pin.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `export const SUPERCELL = ${JSON.stringify({ release: 'test-1', sha256, enhance: true })};` }));
  await page.goto(`${base}/lab/engine/graph/keys.js?readback`);
  await page.evaluate(async ([b64, name]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await (await caches.open('th-nets')).put(new URL(`/nets-kept/${name}.bin`, location.href).href, new Response(bytes));
    const cfa = '101121212010101121121101010212121101', W = 480, H = 420, black = 1000, white = 16000, mosaic = new Uint16Array(W * H);
    let s = 7; const rnd = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mosaic[y * W + x] = black + (white - black) * (0.08 + 0.4 * (x / W) + 0.2 * (y / H) + 0.01 * rnd());
    const meta = { fullWidth: W, fullHeight: H, black, white, wb: [1, 1, 1], iso: 400, cfaWidth: 6, cfa, noise: { a: [1e-4, 1e-4, 1e-4], b: [1e-6, 1e-6, 1e-6], floor: [1e-6, 1e-6, 1e-6] } };
    await import('/lab/engine/graph/nodes/sensor-all.js');
    const g = await import('/lab/engine/graph/index.js'), B = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js'), dv = await import('/lab/engine/graph/device.js');
    const V = await import('/lab/engine/graph/verify.js'), device = (await dv.acquire()).device, N = await import('/lab/engine/neural.js'), T = await import('/lab/engine/graph/which-net.js');
    await T.probeModel();
    const engine = g.createEngine({ backend: be.gpuBackend(device), budget: B.createBudget({ limit: 1500 << 20 }) });
    const photo = await g.openPhoto({ id: 'made-up', kind: 'raf', decoded: { meta, width: W >> 1, height: H >> 1, proxy: null, mosaic } }, { engine, sink: 'detail.l0' });
    const edit = (/** @type {number} */ enhance, noise = 100, sharp = 0) => ({ detail: { sharpen: { amount: sharp, radius: 1, detail: 25 }, noise: { luma: noise, color: 0, starfish: noise, enhance, xd: 70 } } });
    /** @type {any} */ (globalThis).K = { V, N, T, photo, edit, device, region: { x: 60, y: 60, w: 192, h: 192 },
      get: async (/** @type {string} */ node, /** @type {any} */ e, purpose = 'view') => (await V.collect(photo, { node, edit: e, region: { x: 60, y: 60, w: 192, h: 192 }, level: 0, tier: 'best', purpose, owner: 't' })).words,
      rgb: (/** @type {Uint32Array} */ w) => { const o = new Float64Array(w.length / 2 * 3); for (let i = 0, k = 0; i < w.length; i += 2) { o[k++] = w[i] & 65535; o[k++] = w[i] >>> 16; o[k++] = w[i + 1] & 65535; } return o; } };
  }, /** @type {const} */ ([Buffer.from(file).toString('base64'), `test-1.${sha256.slice(0, 8)}`]));
  return { page, errors };
}

test('the slider mixes a layer in: each end made once, 0 exactly the faithful picture, brightness alone, the grain untouched', opts, async () => {
  const { page, errors } = await phone(fileOf(mesh));
  const r = await page.evaluate(async () => {
    const K = /** @type {any} */ (globalThis).K, { edit, get, rgb } = K, S = await import('/lab/engine/net-super-store.js');
    // every run of the network, by the strength it is told
    const runs = /** @type {number[]} */ ([]), scene = await import('/lab/engine/graph/nodes/scene.js'), files = new Map();
    scene.keepBlocks({ get: async (key) => files.get(key)?.buffer ?? null, put: async (key, bytes) => { files.set(key, bytes); runs.push(runs.length); } });
    const before = { active: K.T.superActive, second: K.T.secondEnd };
    const kept = async () => { let n = -1; while (n !== files.size) { n = files.size; await new Promise((d) => setTimeout(d, 150)); } return n; };
    const l = [0], base = await get('detail.l0', edit(0)), plain = await get('scene.l0', edit(0)); l.push(await kept());
    const full = await get('detail.l0', edit(100)); l.push(await kept());
    const half = await get('detail.l0', edit(50)), few = await get('detail.l0', edit(3)); l.push(await kept());
    const again = await get('detail.l0', edit(0)), scene100 = await get('scene.l0', edit(100)), drawn = await get('drawn.l0', edit(100)); l.push(await kept());
    const out = await get('detail.l0', edit(50), 'export'); l.push(await kept());
    // with grain put back (Noise 0), what is put back is the same with Enhance as without
    const g0 = await get('detail.l0', edit(0, 0)), g1 = await get('detail.l0', edit(100, 0)); l.push(await kept());
    const same = (/** @type {Uint32Array} */ a, /** @type {Uint32Array} */ b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const A = rgb(base), B = rgb(full), H = rgb(half), G0 = rgb(g0), G1 = rgb(g1), D = rgb(drawn);
    let most = 0, mid = 0, tint = 0, grain = 0, put = 0, red = 0, extra = 0;
    for (let i = 0; i < A.length; i += 3) {
      const la = (A[i] + 2 * A[i + 1] + A[i + 2]) / 4, lb = (B[i] + 2 * B[i + 1] + B[i + 2]) / 4;
      most = Math.max(most, Math.abs(lb / la - 1)); red = Math.max(red, Math.abs((D[i] / D[i + 1]) / (A[i] / A[i + 1]) - 1));
      for (let c = 0; c < 3; c++) { mid = Math.max(mid, Math.abs(H[i + c] - (A[i + c] + B[i + c]) / 2)); tint = Math.max(tint, Math.abs(B[i + c] / A[i + c] - lb / la)); }
      const p0 = G0[i + 1] - A[i + 1], p1 = G1[i + 1] - B[i + 1]; put = Math.max(put, Math.abs(p0)); grain += Math.abs(p1 - p0); extra += Math.abs(p0);
    }
    return { before, name: K.N.compiledModelName(), second: K.T.secondEnd, told: K.N.compiledSecond(), offers: await S.enhances(), files: l, keys: files.size,
      zero: same(base, plain) && same(base, again), sceneStays: same(plain, scene100), few: !same(few, base), export: same(out, half), most, mid, tint, red, put, grain: grain / extra };
  });
  console.log(JSON.stringify(r));
  assert.deepEqual([r.before, r.name, r.second, r.told, r.offers], [{ active: true, second: true }, 'Supercell', true, true, true]);
  assert.deepEqual(r.files, [0, 1, 2, 2, 2, 2, 2], 'a block for each end, and never one more: not for a move of the slider, not for Noise, not for the export');
  assert.ok(r.zero, 'at 0 the picture is the faithful one, to the last bit'); assert.ok(r.sceneStays, 'and the scene under it never changes');
  assert.ok(r.most > 0.01 && r.few, `something is drawn: up to ${r.most}`);
  assert.ok(r.mid <= 1.01, `half way is half way: off by ${r.mid} of 65535`);
  assert.ok(r.red > 0.002 && r.tint < 2e-4, `the layer itself is tinted by ${r.red}, the picture by no more than ${r.tint}`);
  assert.ok(r.put > 20 && r.grain < 0.08, `the grain put back is the same with it as without: off by ${r.grain} of it`);
  assert.ok(r.export, 'an export is what the view showed');
  assert.deepEqual(errors, []);
  await page.close();
});

test('a second end that does not prove itself, or none in the file: Supercell without Enhance', opts, async () => {
  for (const [what, two] of /** @type {const} */ ([['a wrong one', one.map((v) => 0.8 * v)], ['none', null]])) {
    const { page, errors } = await phone(fileOf(two));
    const r = await page.evaluate(async () => {
      const K = /** @type {any} */ (globalThis).K, S = await import('/lab/engine/net-super-store.js'), told = /** @type {string[]} */ ([]);
      addEventListener('th-model', (e) => told.push(/** @type {CustomEvent} */ (e).detail.name));
      const before = await S.enhances(), a = await K.get('detail.l0', K.edit(0)), heard = told.length, b = await K.get('detail.l0', K.edit(100));
      return { before, heard, after: await S.enhances(), second: K.T.secondEnd, name: K.N.compiledModelName(), same: a.every((/** @type {number} */ v, /** @type {number} */ i) => v === b[i]) };
    });
    assert.deepEqual(r, { before: true, heard: r.heard, after: false, second: false, name: 'Supercell', same: true }, what);
    assert.ok(r.heard > 0, `${what}: the page is told, so that the slider goes`);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
