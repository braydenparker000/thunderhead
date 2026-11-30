// The network made a little at a time (net-pace.js: strips fused, several to a submission, one queued behind the
// other) is the network made in one go, to the last bit: on the Winograd path, at the photo's corner (where the
// mosaic is mirrored past its edge), with the lens's fringing undone, and with Ultra's four symmetric views (compiled
// the first time they are asked for). On a software GPU, so only the pictures are compared, not the times. Local only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: process.env.SITE_URL ? 'local only (a software GPU)' : false, timeout: 600_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

test('paced, fused and queued: the same picture as one submission, at the corner, with fringing and four views', opts, async () => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');
  const r = await page.evaluate(async () => {
    const { engine } = await import('/lab/engine/gpu.js'), { phaseOf } = await import('/lab/engine/demosaic.js'), { demosaicer } = await import('/lab/engine/neural.js');
    const { CAMERA, known } = await import('/lab/engine/known.js'), { noiseAt } = await import('/lab/engine/noise.js');
    const N = 600, k = known(N, 3200, true), eng = await engine(document.createElement('canvas'), known(48), true), device = eng.gpu.device;
    const tex = device.createTexture({ size: [N, N], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: tex }, k.mosaic, { bytesPerRow: N * 2 }, [N, N]);
    const info = { phase: phaseOf(k.meta), black: CAMERA.black, white: CAMERA.white, wb: CAMERA.wb, iso: 3200, noise: noiseAt(3200), fringe: k.fringe };
    const net = await demosaicer(device, tex, info, 300, 300), R = [0, 0, 180, 168];
    const read = async () => { const bytes = R[2] * R[3] * 8, b = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = device.createCommandEncoder(); enc.copyBufferToBuffer(net.out, 0, b, 0, bytes); device.queue.submit([enc.finish()]); await b.mapAsync(GPUMapMode.READ); const out = new Uint32Array(b.getMappedRange().slice(0)); b.destroy(); return out; };
    const clear = async () => { const enc = device.createCommandEncoder(); enc.clearBuffer(net.out); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); };
    const whole = async (tta = 1) => { await clear(); const enc = device.createCommandEncoder(); net.run(enc, ...R, null, 1, 0, 0, tta); device.queue.submit([enc.finish()]); return read(); };
    const paced = async (aim, tta = 1) => { await clear(); const ms = []; const ok = await net.pace(...R, null, 1, 0, 0, { aim, tta, note: (m) => ms.push(m) }); return { ok, px: await read(), parts: ms.length }; };
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const one = await whole(), slow = await paced(0.2), again = await paced(0.2), fast = await paced(12);
    // four views: an export's way (a submission a view), paced, and in one go once they are compiled
    await clear(); await net.runExport(...R, null, 1, 0, 0, 4); const ex4 = await read();
    const p4 = await paced(0.5, 4), one4 = await whole(4);
    const lit = one.filter((v) => (v & 65535) > 2000).length;
    eng.dispose();
    return { wino: net.parts.wino, words: one.length, lit, slow: [slow.ok, same(one, slow.px), slow.parts], again: [again.ok, same(one, again.px), again.parts], fast: [fast.ok, same(one, fast.px), fast.parts],
      four: [same(ex4, p4.px), same(ex4, one4), p4.parts, same(one, ex4)] };
  });
  console.log(`# ${JSON.stringify(r)}`);
  assert.equal(r.wino, true, 'the Winograd path, as the editor runs it');
  assert.ok(r.lit > r.words / 4, 'the window is a picture');
  assert.deepEqual(r.slow.slice(0, 2), [true, true], 'made in many small submissions: the same to the last bit');
  assert.ok(r.slow[2] > 10, `in many submissions (${r.slow[2]})`);
  assert.deepEqual(r.again.slice(0, 2), [true, true], 'again, with what was learnt kept');
  assert.deepEqual(r.fast.slice(0, 2), [true, true], 'and in few');
  assert.deepEqual(r.four.slice(0, 2), [true, true], 'four views: paced and in one go as an export makes them');
  assert.ok(r.four[2] > 4 && r.four[3] === false, 'and they are four views, not one');
  assert.deepEqual(errors, []);
  await context.close();
});
