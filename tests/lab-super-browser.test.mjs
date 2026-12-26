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

for (const [name, shape, W, H, strengths = [0]] of /** @type {const} */ ([
  ['three scales, the evener scale, a whole window', { c: [16, 24, 40], down: [1, 2], mid: 2, up: [2, 1], bend: 1 }, 120, 120],
  ['three scales, the plain scale, a part-filled window', { c: [24, 16, 32], down: [2, 1], mid: 1, up: [1, 1] }, 90, 66],
  ['two scales, the evener scale, a part-filled window', { c: [16, 56], down: [1], mid: 3, up: [1], bend: 1 }, 102, 120],
  ['three scales, the evener scale, the last layer bent like the rest', { c: [16, 24, 40], down: [2, 1], mid: 1, up: [2, 1], bend: 1, lastBend: 1 }, 120, 90],
  ['the measured numbers\' own way to the picture, four gates, a part-filled window', { c: [16, 24], down: [1], mid: 1, up: [1], bend: 1, lastBend: 1, keep: 4 }, 102, 78],
  ['the same with two gates on the plain scale, a whole window', { c: [16, 24], down: [1], mid: 1, up: [1], keep: 2 }, 120, 120],
  ['XD Detail: its other end at three tenths, all of it, and none again', { c: [16, 24, 40], down: [1, 1], mid: 1, up: [1, 1], bend: 1, lastBend: 1, keep: 4, detail: 1 }, 120, 90, [0.3, 1, 0]],
]))
  test(`the GPU's network is the network: ${name}`, opts, async () => {
    const wants = /** @type {Float32Array[]} */ ([]);
    const w = madeUp(shape), to = madeUp(shape, 11).map((v, i) => 0.7 * w[i] + 0.3 * v), io = madeWindow(W, H);
    for (const by of strengths) wants.push(reference(shape, w, io, W, H, by ? { to, by } : undefined));
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.goto(`${base}/lab/engine/?readback`);
    const got = Buffer.from(await page.evaluate(async ([file, mos, sig, clp, W, H, strengths]) => {
      const un = (/** @type {string} */ s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer, { createSuperRunner, readSuper } = await import('/lab/engine/net-super.js');
      const device = await (await navigator.gpu.requestAdapter()).requestDevice(), WIN = 120, U = GPUBufferUsage, errors = /** @type {string[]} */ ([]);
      device.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
      const run = await createSuperRunner(device, readSuper(un(file)), { win: WIN, f16: false });
      const plane = (/** @type {string} */ s) => { const b = device.createBuffer({ size: WIN * WIN * 4, usage: U.STORAGE | U.COPY_DST }), a = new Float32Array(un(s)); device.queue.writeBuffer(b, 0, new Float32Array(WIN * WIN).fill(9)); for (let y = 0; y < H; y++) device.queue.writeBuffer(b, y * WIN * 4, a, y * W, W); return b; };
      const out = device.createBuffer({ size: 3 * WIN * WIN * 4, usage: U.STORAGE | U.COPY_SRC }), back = device.createBuffer({ size: out.size, usage: U.COPY_DST | U.MAP_READ });
      const { passes, destroy } = run.buildPasses({ mos: plane(mos), sig: plane(sig), clp: plane(clp), out }, W, H);
      const o = new Float32Array(3 * W * H * strengths.length);
      for (const [n, by] of strengths.entries()) {
        run.setXd(by);
        const enc = device.createCommandEncoder(), p = enc.beginComputePass();
        for (const [a, b, x, y, z] of passes) { p.setPipeline(a); p.setBindGroup(0, b); p.dispatchWorkgroups(x, y, z); }
        p.end(); enc.copyBufferToBuffer(out, 0, back, 0, out.size); device.queue.submit([enc.finish()]);
        await back.mapAsync(GPUMapMode.READ);
        const all = new Float32Array(back.getMappedRange());
        for (let c = 0; c < 3; c++) for (let y = 0; y < H; y++) o.set(all.subarray((c * WIN + y) * WIN, (c * WIN + y) * WIN + W), ((n * 3 + c) * H + y) * W);
        back.unmap();
      }
      destroy(); run.destroy();
      if (errors.length) throw new Error(errors[0]);
      let s = ''; const by = new Uint8Array(o.buffer); for (let i = 0; i < by.length; i += 8192) s += String.fromCharCode(...by.subarray(i, i + 8192));
      return btoa(s);
    }, /** @type {const} */ ([b64(superFile(shape, (i) => (i < w.length ? w[i] : to[i - w.length]))), b64(io.mos), b64(io.sig), b64(io.clp), W, H, strengths])), 'base64');
    await page.close();
    const o = new Float32Array(got.buffer, got.byteOffset, got.length / 4);
    wants.forEach((want, n) => {
      let off = 0, most = 0; for (let i = 0; i < want.length; i++) { off = Math.max(off, Math.abs(o[n * want.length + i] - want[i])); most = Math.max(most, Math.abs(want[i])); }
      assert.ok(most > 0.2 && off < 2e-4 * Math.max(1, most), `at ${strengths[n]}: off by ${off} at most, of answers up to ${most}`);
    });
    for (let n = 1; n < wants.length; n++) assert.ok(wants[n].some((v, i) => Math.abs(v - wants[n - 1][i]) > 0.01), 'the strengths draw different pictures');
  });

/** A phone signed in, whose app names a release, its file served as `body`; `leaves`: the session goes while the file is on its way. */
async function phone(/** @type {ArrayBuffer} */ named, body = named, leaves = false) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 412, height: 915 } }), page = await context.newPage(), asked = /** @type {string[]} */ ([]), said = /** @type {string[]} */ ([]);
  page.on('console', (m) => said.push(m.text()));
  await mockApi(page);
  await context.route('**/apps/home/boot.js*', async (r) => { const res = await r.fetch(), js = await res.text(); assert.match(js, /const NEXT_NET = (true|false);/); return r.fulfill({ response: res, body: js.replace('const NEXT_NET = false;', 'const NEXT_NET = true;') }); });
  await context.route('**/lab/engine/net-super-pin.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `export const SUPERCELL = ${JSON.stringify({ release: 'test-1', sha256: createHash('sha256').update(new Uint8Array(named)).digest('hex') })};` }));
  await page.route(`${API}/v1/photos/nets/**`, async (r) => { asked.push(`${new URL(r.request().url()).pathname} ${r.request().headers().authorization}`); if (leaves) await page.evaluate(() => new Promise((done) => { const q = indexedDB.open('th-auth', 1); q.onsuccess = () => { const tx = q.result.transaction('kv', 'readwrite'); tx.objectStore('kv').delete('session'); tx.oncomplete = () => { q.result.close(); done(undefined); }; }; })); return r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(body) }); });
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
const GREY = { c: [16, 24], down: [1], mid: 1, up: [1], bend: 1 }, keptAs = (/** @type {ArrayBuffer} */ b) => `/nets-kept/test-1.${createHash('sha256').update(new Uint8Array(b)).digest('hex').slice(0, 8)}.bin`;

test('home fetches its file signed in and keeps it; then it is the network Photos runs', opts, async () => {
  const w = greyNet(GREY), file = superFile(GREY, (i) => w[i]), p = await phone(file);
  await p.photos();
  assert.equal(await p.page.evaluate(async () => { const { tryCompileSuper } = await import('/lab/engine/net-super-bridge.js'); return tryCompileSuper(await (await navigator.gpu.requestAdapter()).requestDevice(), 'f32'); }), null);
  assert.deepEqual(p.asked, []);   // (not here yet: Anvil runs, and Photos asks nobody)
  await p.home();
  await until(async () => (await p.kept()).length > 0);
  assert.deepEqual([p.asked, await p.kept(), await p.page.evaluate(() => localStorage.getItem('th.editor.net.ran'))], [[`/v1/photos/nets/test-1/supercell.bin Bearer ${TOKEN}`], [keptAs(file)], null]);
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
  // a small picture Anvil cleaned before it came is made again; one it cleaned itself is taken, and so is the decoder's
  const copies = await p.page.evaluate(async () => {
    const K = await import('/photos/app/copy-kept.js'), S = await import('/lab/engine/net-super-store.js'), T = await import('/lab/engine/graph/which-net.js'), X = await import('/lab/engine/graph/export.js'), out = /** @type {any[]} */ ([]), copy = new Uint16Array(64).fill(7), z = new Uint8Array(16).fill(130);
    for (const grain of [{ z, a: 1, b: 2 }, { z, a: 1, b: 2, by: S.superId() }, { z, a: 1, b: 2, by: 'test-0.00000000' }, null]) { await K.saveCopy('made-up', copy, undefined, grain); const got = await K.loadCopy('made-up', 64); out.push(got && [got.proxy[9], got.grain?.z[3] ?? null, got.grain?.b ?? null]); }
    // an export's key names the network though nothing asked for it before
    T.forgetModel(); const plan = { sink: '', graph: { ctxOf: (/** @type {any} */ r) => r, current: async () => ({ ev: { planOf: () => ({ key: JSON.stringify(T.netTag()) }) } }) } };
    const a = await X.exportKey(/** @type {any} */ (plan), {}); const b = await X.exportKey(/** @type {any} */ (plan), {}); T.forgetModel(); T.noteModel({ isV4: true, modelName: 'Anvil' });
    return { out, same: a === b, other: a !== (await X.exportKey(/** @type {any} */ (plan), {})), now: await S.superNow() === S.superId() };
  });
  assert.deepEqual(copies, { out: [null, [7, 130, 2], null, [7, null, null]], same: true, other: true, now: true });
  // signed out and in again: its file is gone, what ran here last still remembered. What will run is Anvil, and an export's key says so
  await p.page.evaluate(() => caches.delete('th-nets')); await p.photos();
  const gone = await p.page.evaluate(async () => {
    const N = await import('/lab/engine/neural.js'), T = await import('/lab/engine/graph/which-net.js'), was = JSON.parse(localStorage.getItem('th.editor.net.ran') || '{}').model;
    await T.probeModel(); return { was, name: await N.probeModelName(), tag: T.netTag() };
  });
  assert.deepEqual(gone, { was: 'Supercell', name: 'Anvil', tag: { v4: 2 } });
  await p.close();
});

test('a file that is not the one named is never kept, and one that fails its proof leaves Anvil to run', opts, async () => {
  const w = greyNet(GREY), good = superFile(GREY, (i) => w[i]), bad = superFile(GREY, (i) => 0.9 * w[i]);
  const p = await phone(good, bad);
  await p.home();
  await until(() => p.said.some((t) => t.includes('Supercell was not fetched')));
  assert.deepEqual([p.asked.length, await p.kept()], [1, []]);
  await p.close();
  // signed out while it comes: what the wipe took away is not put back
  const s = await phone(good, good, true);
  await s.page.route('**/still', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Still</title>' }));   // (a page that does not leave for the sign-in page, as home does)
  await s.page.goto(`${base}/still`);
  assert.deepEqual(await s.page.evaluate(async () => [await (await import('/lab/engine/net-super-store.js')).fetchSuper(), await caches.has('th-nets')]), [false, false]);
  assert.deepEqual([s.asked.length, s.said.some((t) => t.includes('Supercell was not fetched'))], [1, false]);
  await s.close();
  const q = await phone(bad);
  await q.home();
  await until(async () => (await q.kept()).length > 0);
  await q.photos();
  const ran = await q.page.evaluate(async () => {
    const N = await import('/lab/engine/neural.js'), device = await (await navigator.gpu.requestAdapter()).requestDevice(), faults = /** @type {string[]} */ ([]);
    addEventListener('th-fault', (e) => faults.push(/** @type {CustomEvent} */ (e).detail.err.message));
    // its file is here, so the name looked up is Supercell's; an export that begins finds out first that Anvil is what runs
    const T = await import('/lab/engine/graph/which-net.js'); await T.probeModel(); const looked = T.netTag(); await T.settleModel(device); const settled = T.netTag();
    const net = await N.compile(device);
    return { name: net.modelName, faults, status: await N.modelStatus(), looked: Object.keys(looked), settled };
  });
  assert.deepEqual([ran.looked, ran.settled], [['v5'], { v4: 2 }]);
  assert.deepEqual([ran.name, ran.status.shipped, ran.status.ran, ran.status.fell], ['Anvil', 'Supercell', 'Anvil', true]);
  assert.equal(ran.faults.length, 1); assert.match(ran.faults[0], /^Supercell did not start: .*proof failed/);
  await q.close();
});
