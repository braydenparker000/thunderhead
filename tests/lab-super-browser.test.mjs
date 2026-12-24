// Supercell on a GPU (software): its passes against the whole network in plain JavaScript (helpers/super-net.mjs), on the
// plain and the evener scale, whole and part-filled windows; then its way into Photos with a made-up network: fetched by
// home, signed in, and kept (a wrong file never is), run under its own name with the read noise held up, and Anvil before
// it is there and where it fails its proof.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { API, mockApi, TOKEN } from './fixtures/mock-api.mjs';
import { until } from './fixtures/waits.mjs';
import { greyNet, madeUp, madeWindow, reference, superFile } from './helpers/super-net.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (WebGPU software GPU)', timeout: 180_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0, { api: API }); base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });
const b64 = (/** @type {ArrayBuffer | ArrayBufferView} */ a) => Buffer.from(ArrayBuffer.isView(a) ? a.buffer : a).toString('base64');

for (const [name, shape, W, H] of /** @type {const} */ ([
  ['three scales, the evener scale, a whole window', { c: [16, 24, 40], down: [1, 2], mid: 2, up: [2, 1], bend: 1 }, 120, 120],
  ['three scales, the plain scale, a part-filled window', { c: [24, 16, 32], down: [2, 1], mid: 1, up: [1, 1] }, 90, 66],
  ['two scales, the evener scale, a part-filled window', { c: [16, 56], down: [1], mid: 3, up: [1], bend: 1 }, 102, 120],
]))
  test(`the GPU's network is the network: ${name}`, opts, async () => {
    const w = madeUp(shape), io = madeWindow(W, H), want = reference(shape, w, io, W, H);
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.goto(`${base}/lab/engine/?readback`);
    const got = Buffer.from(await page.evaluate(async ([file, mos, sig, clp, W, H]) => {
      const un = (/** @type {string} */ s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer, { createSuperRunner, readSuper } = await import('/lab/engine/net-super.js');
      const device = await (await navigator.gpu.requestAdapter()).requestDevice(), WIN = 120, U = GPUBufferUsage, errors = /** @type {string[]} */ ([]);
      device.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
      const run = await createSuperRunner(device, readSuper(un(file)), { win: WIN, f16: false });
      const plane = (/** @type {string} */ s) => { const b = device.createBuffer({ size: WIN * WIN * 4, usage: U.STORAGE | U.COPY_DST }), a = new Float32Array(un(s)); device.queue.writeBuffer(b, 0, new Float32Array(WIN * WIN).fill(9)); for (let y = 0; y < H; y++) device.queue.writeBuffer(b, y * WIN * 4, a, y * W, W); return b; };
      const out = device.createBuffer({ size: 3 * WIN * WIN * 4, usage: U.STORAGE | U.COPY_SRC }), back = device.createBuffer({ size: out.size, usage: U.COPY_DST | U.MAP_READ });
      const { passes, destroy } = run.buildPasses({ mos: plane(mos), sig: plane(sig), clp: plane(clp), out }, W, H);
      const enc = device.createCommandEncoder(), p = enc.beginComputePass();
      for (const [a, b, x, y, z] of passes) { p.setPipeline(a); p.setBindGroup(0, b); p.dispatchWorkgroups(x, y, z); }
      p.end(); enc.copyBufferToBuffer(out, 0, back, 0, out.size); device.queue.submit([enc.finish()]);
      await back.mapAsync(GPUMapMode.READ);
      const all = new Float32Array(back.getMappedRange()), o = new Float32Array(3 * W * H);
      for (let c = 0; c < 3; c++) for (let y = 0; y < H; y++) o.set(all.subarray((c * WIN + y) * WIN, (c * WIN + y) * WIN + W), (c * H + y) * W);
      destroy(); run.destroy();
      if (errors.length) throw new Error(errors[0]);
      let s = ''; const by = new Uint8Array(o.buffer); for (let i = 0; i < by.length; i += 8192) s += String.fromCharCode(...by.subarray(i, i + 8192));
      return btoa(s);
    }, /** @type {const} */ ([b64(superFile(shape, (i) => w[i])), b64(io.mos), b64(io.sig), b64(io.clp), W, H])), 'base64');
    await page.close();
    const o = new Float32Array(got.buffer, got.byteOffset, got.length / 4);
    let off = 0, most = 0; for (let i = 0; i < want.length; i++) { off = Math.max(off, Math.abs(o[i] - want[i])); most = Math.max(most, Math.abs(want[i])); }
    assert.ok(most > 0.2 && off < 2e-4 * Math.max(1, most), `off by ${off} at most, of answers up to ${most}`);
  });

/** A phone signed in, whose app names a release, its file served as `body`. */
async function phone(/** @type {ArrayBuffer} */ named, body = named) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 412, height: 915 } }), page = await context.newPage(), asked = /** @type {string[]} */ ([]), said = /** @type {string[]} */ ([]);
  page.on('console', (m) => said.push(m.text()));
  await mockApi(page);
  await context.route('**/lab/engine/net-super-pin.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `export const SUPERCELL = ${JSON.stringify({ release: 'test-1', sha256: createHash('sha256').update(new Uint8Array(named)).digest('hex') })};` }));
  await page.route(`${API}/v1/photos/nets/**`, (r) => { asked.push(`${new URL(r.request().url()).pathname} ${r.request().headers().authorization}`); return r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(body) }); });
  await page.goto(`${base}/no-such-page`);
  await page.evaluate((token) => new Promise((done) => {
    const q = indexedDB.open('th-auth', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => { const tx = q.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ session_id: 's1', token, signed_in_at: Date.now(), username: 'example-owner' }, 'session'); tx.oncomplete = () => { q.result.close(); done(undefined); }; };
    localStorage.setItem('th.editor.net.ran', '{}');
  }), TOKEN);
  /** Home, a while after it opened. */
  const home = async () => { await page.clock.install(); await page.goto(`${base}/`); await page.waitForFunction(() => 'signedIn' in document.documentElement.dataset); await page.clock.fastForward(30_000); };
  const photos = () => page.goto(`${base}/lab/engine/?readback`);   // (the engine's own page: its rules, like Photos', let it reach no server)
  return { page, asked, said, home, photos, kept: () => page.evaluate(async () => (await (await caches.open('th-nets')).keys()).map((r) => new URL(r.url).pathname)), close: () => context.close() };
}
const GREY = { c: [16, 24], down: [1], mid: 1, up: [1], bend: 1 }, KEPT = '/nets-kept/test-1/supercell.bin';

test('home fetches its file signed in and keeps it; then it is the network Photos runs', opts, async () => {
  const w = greyNet(GREY), p = await phone(superFile(GREY, (i) => w[i]));
  await p.photos();
  assert.equal(await p.page.evaluate(async () => { const { tryCompileSuper } = await import('/lab/engine/net-super-bridge.js'); return tryCompileSuper(await (await navigator.gpu.requestAdapter()).requestDevice(), 'f32'); }), null);
  assert.deepEqual(p.asked, []);   // (not here yet: Anvil runs, and Photos asks nobody)
  await p.home();
  await until(async () => (await p.kept()).length > 0);
  assert.deepEqual([p.asked, await p.kept(), await p.page.evaluate(() => localStorage.getItem('th.editor.net.ran'))], [[`/v1/photos/nets/test-1/supercell.bin Bearer ${TOKEN}`], [KEPT], null]);
  await p.photos();
  const made = await p.page.evaluate(async () => {
    const N = await import('/lab/engine/neural.js'), S = await import('/lab/engine/graph/nodes/scene.js'), device = await (await navigator.gpu.requestAdapter()).requestDevice();
    const probed = await N.probeModelName(), W = 96, H = 96, black = 1000, white = 16000, light = 0.3;
    const tex = device.createTexture({ size: [W, H], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: tex }, new Uint16Array(W * H).fill(black + light * (white - black)), { bytesPerRow: W * 2 }, [W, H]);
    const info = { phase: [0, 0], black, white, wb: [1, 1, 1], iso: 6400, noise: { a: [1e-3, 1e-3, 1e-3], b: [0, 0, 0], floor: [4e-4, 4e-4, 4e-4] } }, n = await N.demosaicer(device, tex, info, 48, 48);
    const write = device.queue.writeBuffer.bind(device.queue); let told = /** @type {number[]} */ ([]);
    device.queue.writeBuffer = (/** @type {any[]} */ ...a) => { if (a[2] instanceof ArrayBuffer && a[2].byteLength > 128) { const f = new Float32Array(a[2]); told = [f[20], f[24], f[25]]; } return write(...a); };
    await n.pace(24, 24, 48, 48, null);
    const back = device.createBuffer({ size: 48 * 48 * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = device.createCommandEncoder(); enc.copyBufferToBuffer(n.out, 0, back, 0, back.size); device.queue.submit([enc.finish()]);
    await back.mapAsync(GPUMapMode.READ); const u = new Uint32Array(back.getMappedRange()), v = [u[2000] & 65535, u[2000] >>> 16, u[2001] & 65535];
    return { probed, name: n.modelName, v4: n.isV4, status: await N.modelStatus(), told: told.map((x) => +x.toFixed(6)), v: v.map((x) => x / 65535), scene: typeof S.forgetModel };
  });
  assert.deepEqual([made.probed, made.name, made.v4, made.status.shipped, made.status.fell], ['Supercell', 'Supercell', true, 'Supercell', false]);
  assert.deepEqual(made.told, [0.001, 0.0004, 0.0004]);   // (read noise fitted as none: told the least the sensor has)
  for (const v of made.v) assert.ok(Math.abs(v - 0.3) < 1e-3, String(v));
  assert.equal(p.asked.length, 1);   // (kept: not asked for again)
  await p.close();
});

test('a file that is not the one named is never kept, and one that fails its proof leaves Anvil to run', opts, async () => {
  const w = greyNet(GREY), good = superFile(GREY, (i) => w[i]), bad = superFile(GREY, (i) => 0.9 * w[i]);
  const p = await phone(good, bad);
  await p.home();
  await until(() => p.said.some((t) => t.includes('Supercell was not fetched')));
  assert.deepEqual([p.asked.length, await p.kept()], [1, []]);
  await p.close();
  const q = await phone(bad);
  await q.home();
  await until(async () => (await q.kept()).length > 0);
  await q.photos();
  const ran = await q.page.evaluate(async () => {
    const N = await import('/lab/engine/neural.js'), device = await (await navigator.gpu.requestAdapter()).requestDevice(), faults = /** @type {string[]} */ ([]);
    addEventListener('th-fault', (e) => faults.push(/** @type {CustomEvent} */ (e).detail.err.message));
    const net = await N.compile(device);
    return { name: net.modelName, faults, status: await N.modelStatus() };
  });
  assert.deepEqual([ran.name, ran.status.shipped, ran.status.ran, ran.status.fell], ['Anvil', 'Supercell', 'Anvil', true]);
  assert.equal(ran.faults.length, 1); assert.match(ran.faults[0], /^Supercell did not start: .*proof failed/);
  await q.close();
});
