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
/** The second end: the faithful one with two sites of every nine shown in each other's place, so that the photo's own unevenness gives it a texture of
 * its own, and a mesh laid over that, the same in every nine sites (up at one, down at another), which must not be seen: a sensor's grid is what repeats.
 * Red is moved half as much again, which must never show as a tint. */
const swapped = (() => {
  const w = Float32Array.from(one), { layers } = layersOf(GREY), end = layers[layers.length - 1], row = end.ci * 9;
  for (let c = 0; c < 3; c++) { const a = end.at + (c * 9 + 1) * row, b = end.at + (c * 9 + 6) * row; w.copyWithin(a, b, b + row); w.set(one.subarray(a, a + row), b); }
  return w;
})();
const mesh = move(move(swapped, 0, [0.009, 0.006, 0.006]), 8, [-0.005, -0.005, -0.005]);
const fileOf = (/** @type {Float32Array | null} */ two) => superFile({ ...GREY, ...(two ? { detail: 1 } : {}) }, (i) => (i < one.length ? one[i] : /** @type {Float32Array} */ (two)[i - one.length]));

/** A page of the engine whose phone holds the file, and a made-up photo opened in the graph. @param {ArrayBuffer} file @param {number} [W] @param {number} [H] @param {number} [top] how bright its brightest corner is */
async function phone(file, W = 480, H = 420, top = 1) {
  const page = await browser.newPage({ serviceWorkers: 'block' }), errors = /** @type {string[]} */ ([]), sha256 = createHash('sha256').update(new Uint8Array(file)).digest('hex');
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/lab/engine/net-super-pin.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `export const SUPERCELL = ${JSON.stringify({ release: 'test-1', sha256, enhance: true })};` }));
  await page.goto(`${base}/lab/engine/graph/keys.js?readback`);
  await page.evaluate(async ([b64, name, W, H, top]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await (await caches.open('th-nets')).put(new URL(`/nets-kept/${name}.bin`, location.href).href, new Response(bytes));
    const cfa = '101121212010101121121101010212121101', black = 1000, white = 16000, mosaic = new Uint16Array(W * H);
    let s = 7; const rnd = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mosaic[y * W + x] = black + (white - black) * (0.08 + (0.4 * (x / W) + 0.2 * (y / H)) * top + 0.01 * rnd()) / [1.8, 1, 1.5][+cfa[(y % 6) * 6 + (x % 6)]];   // (grey once balanced)
    const meta = { fullWidth: W, fullHeight: H, black, white, wb: [1.8, 1, 1.5], iso: 400, cfaWidth: 6, cfa, noise: { a: [1e-4, 1e-4, 1e-4], b: [1e-6, 1e-6, 1e-6], floor: [1e-6, 1e-6, 1e-6] } };
    await import('/lab/engine/graph/nodes/sensor-all.js');
    const g = await import('/lab/engine/graph/index.js'), B = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js'), dv = await import('/lab/engine/graph/device.js');
    const V = await import('/lab/engine/graph/verify.js'), device = (await dv.acquire()).device, N = await import('/lab/engine/neural.js'), T = await import('/lab/engine/graph/which-net.js');
    const engine = g.createEngine({ backend: be.gpuBackend(device), budget: B.createBudget({ limit: 1500 << 20 }) });
    const photo = await g.openPhoto({ id: 'made-up', kind: 'raf', decoded: { meta, width: W >> 1, height: H >> 1, proxy: null, mosaic } }, { engine, sink: 'detail.l0' });
    const edit = (/** @type {number} */ enhance, noise = 100, sharp = 0) => ({ detail: { sharpen: { amount: sharp, radius: 1, detail: 25 }, noise: { luma: noise, color: 0, starfish: noise, enhance, xd: 70 } } });
    /** @type {any} */ (globalThis).K = { V, N, T, photo, edit, device, region: { x: 60, y: 60, w: 192, h: 192 },
      get: async (/** @type {string} */ node, /** @type {any} */ e, purpose = 'view') => (await V.collect(photo, { node, edit: e, region: { x: 60, y: 60, w: 192, h: 192 }, level: 0, tier: 'best', purpose, owner: 't' })).words,
      rgb: (/** @type {Uint32Array} */ w) => { const o = new Float64Array(w.length / 2 * 3); for (let i = 0, k = 0; i < w.length; i += 2) { o[k++] = w[i] & 65535; o[k++] = w[i] >>> 16; o[k++] = w[i + 1] & 65535; } return o; } };
  }, /** @type {const} */ ([Buffer.from(file).toString('base64'), `test-1.${sha256.slice(0, 8)}`, W, H, top]));
  return { page, errors };
}

test('the slider mixes a layer in: each end made once, 0 exactly the faithful picture, brightness alone, the grain untouched', opts, async () => {
  const { page, errors } = await phone(fileOf(mesh));
  const r = await page.evaluate(async () => {
    const K = /** @type {any} */ (globalThis).K, { edit, get, rgb } = K, S = await import('/lab/engine/net-super-store.js');
    // every run of the network, by the strength it is told
    const runs = /** @type {number[]} */ ([]), scene = await import('/lab/engine/graph/nodes/scene.js'), files = new Map();
    scene.keepBlocks({ get: async (key) => files.get(key)?.buffer ?? null, put: async (key, bytes) => { files.set(key, bytes); runs.push(runs.length); } });
    const kept = async () => { let n = -1; while (n !== files.size) { n = files.size; await new Promise((d) => setTimeout(d, 150)); } return n; };
    const ran = () => runs.length, l = [0], base = await get('detail.l0', edit(0)), plain = await get('scene.l0', edit(0)); l.push(await kept());
    const full = await get('detail.l0', edit(100)); l.push(await kept());
    const half = await get('detail.l0', edit(50)), few = await get('detail.l0', edit(3)); l.push(await kept());
    const again = await get('detail.l0', edit(0)), scene100 = await get('scene.l0', edit(100)), drawn = await get('drawn.l0', edit(100)); l.push(await kept());
    const out = await get('detail.l0', edit(50), 'export'); l.push(await kept());
    // with grain put back (Noise 0), what is put back is the same with Enhance as without
    const g0 = await get('detail.l0', edit(0, 0)), g1 = await get('detail.l0', edit(100, 0)); l.push(await kept());
    const same = (/** @type {Uint32Array} */ a, /** @type {Uint32Array} */ b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const A = rgb(base), B = rgb(full), H = rgb(half), G0 = rgb(g0), G1 = rgb(g1), D = rgb(drawn);
    let most = 0, mid = 0, tint = 0, grain = 0, put = 0, red = 0, extra = 0; const W = K.region.w, H6 = K.region.h, by = new Float64Array(A.length / 3), raw = new Float64Array(A.length / 3);
    for (let i = 0; i < A.length; i += 3) {
      const la = (1.8 * A[i] + 2 * A[i + 1] + 1.5 * A[i + 2]) / 4, lb = (1.8 * B[i] + 2 * B[i + 1] + 1.5 * B[i + 2]) / 4;   // (the brightness as the network balanced it)
      by[i / 3] = lb / la - 1; raw[i / 3] = (1.8 * D[i] + 2 * D[i + 1] + 1.5 * D[i + 2]) / 4 / la - 1; most = Math.max(most, Math.abs(lb / la - 1)); red = Math.max(red, Math.abs((D[i] / D[i + 1]) / (A[i] / A[i + 1]) - 1));
      for (let c = 0; c < 3; c++) { mid = Math.max(mid, Math.abs(H[i + c] - (A[i + c] + B[i + c]) / 2)); tint = Math.max(tint, Math.abs(B[i + c] / A[i + c] - lb / la)); }
      const p0 = G0[i + 1] - A[i + 1], p1 = G1[i + 1] - B[i + 1]; put = Math.max(put, Math.abs(p0)); grain += Math.abs(p1 - p0); extra += Math.abs(p0);
    }
    // what repeats every six pixels, less the mean: in the layer as the network drew it, and in the picture
    const grid = (/** @type {Float64Array} */ v) => { const m = new Float64Array(36), n = v.length / 36; let all = 0; for (let y = 0; y < H6; y++) for (let x = 0; x < W; x++) { m[(y % 6) * 6 + (x % 6)] += v[y * W + x] / n; all += v[y * W + x] / v.length; } return Math.max(...m.map((u) => Math.abs(u - all))); };
    return { gridRaw: grid(raw), grid: grid(by), even: by.reduce((t, v) => t + v, 0) / by.length, name: K.N.compiledModelName(), second: K.T.secondEnd, told: K.N.compiledSecond(), offers: await S.enhances(), files: l, runs: ran(), keys: files.size,
      zero: same(base, plain) && same(base, again), sceneStays: same(plain, scene100), few: !same(few, base), export: same(out, half), most, mid, tint, red, put, grain: grain / extra };
  });
  console.log(JSON.stringify(r));
  assert.deepEqual([r.name, r.second, r.told, r.offers], ['Supercell', true, true, true]);
  assert.deepEqual(r.files, [0, 1, 2, 2, 2, 2, 2], 'a block for each end, and never one more: not for a move of the slider, not for Noise, not for the export');
  assert.equal(r.runs, 2, 'nor made a second time under the same name');
  assert.ok(r.zero, 'at 0 the picture is the faithful one, to the last bit'); assert.ok(r.sceneStays, 'and the scene under it never changes');
  assert.ok(r.most > 0.01 && r.few, `something is drawn: up to ${r.most}`);
  assert.ok(r.gridRaw > 0.01 && r.grid < 0.05 * r.gridRaw, `the network's own mesh is gone: ${r.gridRaw} in its layer, ${r.grid} in the picture`); assert.ok(Math.abs(r.even) < 5e-4, `no lighter or darker as a whole: ${r.even}`);
  assert.ok(r.mid <= 1.01, `half way is half way: off by ${r.mid} of 65535`);
  assert.ok(r.red > 0.002 && r.tint < 2e-4, `the layer itself is tinted by ${r.red}, the picture by no more than ${r.tint}`);
  assert.ok(r.put > 20 && r.grain < 0.08, `the grain put back is the same with it as without: off by ${r.grain} of it`);
  assert.ok(r.export, 'an export is what the view showed');
  assert.deepEqual(errors, []);
  await page.close();
});

test('a photo kept with Enhance on is drawn with it from the page\'s very first picture, before anything has said which network runs', opts, async () => {
  const { page, errors } = await phone(fileOf(mesh));
  const r = await page.evaluate(async () => {
    const K = /** @type {any} */ (globalThis).K, ask = async (/** @type {number} */ enhance) => (await K.photo.render({ edit: K.edit(enhance), region: K.region, level: 0, tier: 'best', purpose: 'export', degrade: false, owner: 't' })).words;
    const known = K.T.superActive, first = await ask(100), then = await ask(100), none = await ask(0);
    const same = (/** @type {Uint32Array} */ a, /** @type {Uint32Array} */ b) => a.every((v, i) => v === b[i]);
    return { known, same: same(first, then), drawn: !same(first, none), name: K.N.compiledModelName() };
  });
  assert.deepEqual(r, { known: false, same: true, drawn: true, name: 'Supercell' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('over the edge between two of the network\'s blocks, at the picture\'s own edge, sharpened, up to white: no seam, no tint', opts, async () => {
  const { page, errors } = await phone(fileOf(mesh), 1140, 264, 1.6);
  const r = await page.evaluate(async () => {
    const K = /** @type {any} */ (globalThis).K, { edit, rgb } = K, cuts = [{ size: 97, ox: 5, oy: 29 }, { size: 240, ox: 3, oy: 1 }];
    const seams = async (/** @type {any} */ rect, /** @type {any} */ e) => (await K.V.seamCheck(K.photo, 'detail.l0', rect, { edit: e, tier: 'best', cuts })).cuts.map((/** @type {any} */ c) => c.max);
    const across = { x: 900, y: 40, w: 140, h: 130 }, corner = { x: 1010, y: 154, w: 130, h: 110 };
    const out = { across: await seams(across, edit(60, 40)), corner: await seams(corner, edit(60, 40)) };
    // the top right, where red, green and blue near white: with it on, every pixel's colours keep the faithful picture's proportions
    const get = async (/** @type {string} */ node, /** @type {any} */ e) => (await K.V.collect(K.photo, { node, edit: e, region: { x: 560, y: 0, w: 580, h: 264 }, level: 0, tier: 'best', purpose: 'view', owner: 't' })).words;
    const wa = await get('detail.l0', edit(0)), wb = await get('detail.l0', edit(100)), A = rgb(wa), B = rgb(wb); let tint = 0, top = 0, flagged = 0, moved = 0;
    for (let i = 0; i < A.length; i += 3) {
      const mark = (wa[i / 3 * 2 + 1] >>> 16) & 255; top = Math.max(top, B[i], B[i + 1], B[i + 2]);
      if (mark) { flagged++; for (let c = 0; c < 3; c++) moved = Math.max(moved, Math.abs(B[i + c] - A[i + c])); continue; }
      const f = B[i + 1] / A[i + 1]; tint = Math.max(tint, Math.abs(B[i] / A[i] - f), Math.abs(B[i + 2] / A[i + 2] - f));
    }
    const plain = await get('detail.l0', edit(0, 100, 50)), crisp = await get('detail.l0', edit(100, 100, 50));
    return { ...out, tint, top, flagged, moved, sharp: !crisp.every((/** @type {number} */ v, /** @type {number} */ i) => v === plain[i]) };
  });
  console.log(JSON.stringify(r));
  assert.deepEqual([r.across, r.corner], [[0, 0, 0], [0, 0, 0]], 'the same pixels however it is cut');
  assert.ok(r.flagged > 0 && r.top === 65535 && r.tint < 2e-4, `up to ${r.top} of 65535, tinted by no more than ${r.tint}`);
  assert.equal(r.moved, 0, 'a pixel with a clipped colour is left as it was'); assert.ok(r.sharp, 'sharpened, it is there too');
  assert.deepEqual(errors, []);
  await page.close();
});

test('the sensor\'s grid goes from the layer right up to the picture\'s edges, a clipped patch and a black one, and nothing drawn moves nothing', opts, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.goto(`${base}/lab/engine/graph/keys.js?readback`);
  const r = await page.evaluate(async () => {
    const { drawOver } = await import('/lab/engine/graph/nodes/detail.js'), { fold1, foldResidue } = await import('/lab/engine/graph/grid.js'), device = (await (await import('/lab/engine/graph/device.js')).acquire()).device;
    const W = 78, H = 67, B = 40, n = { x: -B, y: -B, w: W + 2 * B, h: H + 2 * B }, wb = [1.8, 1, 1.5], [rx, ry] = foldResidue([0, 0]), m6 = (/** @type {number} */ v) => ((v % 6) + 6) % 6;
    let s = 3; const rnd = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
    const mesh = Float64Array.from({ length: 36 }, () => 0.05 * rnd()), none = new Float64Array(36), black = (/** @type {number} */ x, /** @type {number} */ y) => x >= 20 && x < 33 && y >= 25 && y < 40, blown = (/** @type {number} */ x, /** @type {number} */ y) => x >= 50 && y < 21;
    const dot = { x: 40, y: 48 }, corner = { x: 1, y: 65 };   // (two lone places drawn 4 % up: far from everything, and in a corner of the picture)
    /** The picture with its surroundings as the engine gathers them, a share of every site's light drawn on. @param {Float64Array} by @param {boolean} [dots] */
    const scene = (by, dots) => { const o = new Uint32Array(n.w * n.h * 2); for (let y = 0; y < n.h; y++) for (let x = 0; x < n.w; x++) {
      const px = fold1(x - B, W, rx), py = fold1(y - B, H, ry), lit = dots && [dot, corner].some((d) => d.x === px && d.y === py) ? 0.04 : 0, v = blown(px, py) ? wb.map(() => 65535) : wb.map((g) => (black(px, py) ? 0 : Math.round(30000 / g * (1 + by[m6(py) * 6 + m6(px)] + lit)))), i = (y * n.w + x) * 2;
      o[i] = v[0] | (v[1] << 16); o[i + 1] = v[2] | (blown(px, py) ? 7 << 16 : 0); } return o; };
    const buffer = (/** @type {Uint32Array} */ d) => { const b = device.createBuffer({ size: d.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, d); return b; };
    const job = { device, meta: { wb, width: W, height: H }, uniform: (/** @type {Uint32Array} */ d) => { const b = device.createBuffer({ size: d.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, d); return b; },
      submit: async (/** @type {(e: GPUCommandEncoder) => void} */ f) => { const e = device.createCommandEncoder(); f(e); device.queue.submit([e.finish()]); } };
    const mixed = async (/** @type {Uint32Array} */ over) => { const raw = buffer(scene(none)), back = device.createBuffer({ size: n.w * n.h * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); await drawOver(/** @type {any} */ (job), raw, buffer(over), n, 1);
      const e = device.createCommandEncoder(); e.copyBufferToBuffer(raw, 0, back, 0, n.w * n.h * 8); device.queue.submit([e.finish()]); await back.mapAsync(GPUMapMode.READ); return new Uint32Array(back.getMappedRange().slice(0)); };
    const plain = scene(none), still = await mixed(plain), meshed = await mixed(scene(mesh)), dotted = await mixed(scene(none, true)), green = (/** @type {Uint32Array} */ a, /** @type {number} */ x, /** @type {number} */ y) => a[((y + B) * n.w + x + B) * 2] >>> 16;
    let left = 0, out = 0, dark = 0, moved = 0; const was = Math.max(...mesh.map(Math.abs));
    for (let y = -B; y < H + B; y++) for (let x = -B; x < W + B; x++) {
      const px = fold1(x, W, rx), py = fold1(y, H, ry), i = ((y + B) * n.w + x + B) * 2;
      if (black(px, py)) { dark = Math.max(dark, meshed[i], meshed[i + 1]); continue; } if (blown(px, py)) { moved += Number(meshed[i] !== plain[i] || meshed[i + 1] !== plain[i + 1]); continue; }
      const d = Math.abs(green(meshed, x, y) / 30000 - 1); if (x >= 0 && y >= 0 && x < W && y < H) left = Math.max(left, d); else out = Math.max(out, d);
    }
    return { was, left, out, dark, moved, still: still.every((v, i) => v === plain[i]), dot: green(dotted, dot.x, dot.y) / 30000 - 1, beside: green(dotted, dot.x + 6, dot.y) / 30000 - 1, corner: green(dotted, corner.x, corner.y) / 30000 - 1 };
  });
  console.log(JSON.stringify(r));
  assert.ok(r.still, 'where the second end drew just what is there, not a bit changes');
  assert.ok(r.was > 0.02 && r.left < 2e-4 && r.out < 2e-4, `a mesh of up to ${r.was}: ${r.left} left anywhere in the picture, ${r.out} in what is mirrored round it`);
  assert.deepEqual([r.dark, r.moved], [0, 0], 'black stays black, and what is blown stays as it was');
  assert.ok(Math.abs(r.dot - 0.04 * 24 / 25) < 2e-4 && Math.abs(r.beside + 0.04 / 25) < 2e-4, `a lone place keeps all but a twenty-fifth: ${r.dot}, ${r.beside}`);
  assert.ok(Math.abs(r.corner - 0.04 * 8 / 9) < 2e-4, `and in a corner all but a ninth: ${r.corner}`);
  await page.close();
});

test('a second end that does not prove itself, or none in the file: Supercell without Enhance', opts, async () => {
  for (const [what, two] of /** @type {const} */ ([['a wrong one', one.map((v) => 0.8 * v)], ['none', null]])) {
    const { page, errors } = await phone(fileOf(two));
    const r = await page.evaluate(async () => {
      const K = /** @type {any} */ (globalThis).K, S = await import('/lab/engine/net-super-store.js'), told = /** @type {string[]} */ ([]);
      let filed = 0; (await import('/lab/engine/graph/nodes/scene.js')).keepBlocks({ get: async () => null, put: async () => { filed++; } });
      addEventListener('th-model', (e) => told.push(/** @type {CustomEvent} */ (e).detail.name));
      const before = await S.enhances(), b = await K.get('detail.l0', K.edit(100)), heard = told.length, a = await K.get('detail.l0', K.edit(0));   // (asked for first: planned with it, and found out on the way)
      await new Promise((d) => setTimeout(d, 300));
      return { filed, before, heard, after: await S.enhances(), second: K.T.secondEnd, name: K.N.compiledModelName(), same: a.every((/** @type {number} */ v, /** @type {number} */ i) => v === b[i]) };
    });
    assert.deepEqual(r, { filed: 1, before: true, heard: r.heard, after: false, second: false, name: 'Supercell', same: true }, what);
    assert.ok(r.heard > 0, `${what}: the page is told, so that the slider goes`);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
