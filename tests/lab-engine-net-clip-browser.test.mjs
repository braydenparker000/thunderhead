// Starfish where the sensor clipped (engine/net-clip.js): the standard demosaic's pixels mixed into the network's by a
// weight made from the mosaic alone. On a made-up mosaic (mid grey, one clipped spot), with made-up "network" and
// "standard" pictures (two flat colours), on a software GPU: the weight is whole at the spot and within NEAR of it, none
// from REACH on, never rises going away from the spot (no visible boundary: no step larger than the ramp allows), and
// the pixels of a place are the same whichever rectangle they were made in (a function of the global site: tiles and a
// whole render agree, the view equals the export). A block with nothing clipped near is told so and left alone. And the
// low-signal hand-over: on a made-up ISO 6400 mosaic dark on the left and lit on the right, the standard demosaic's
// pixels deep in the dark, the network's on the lit side, between them a ramp with no step and no rise, the same in any
// rectangle; a rectangle wholly lit is left alone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: (Boolean(process.env.SITE_URL) && 'local only (a software GPU)') || false, timeout: 300_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js?readback`);
});
after(async () => { await browser?.close(); server?.close(); });

test('the clip blend: whole at a clipped spot, none far off, falling smoothly, the same in any rectangle', opts, async () => {
  const r = await page.evaluate(async () => {
    const C = await import('/lab/engine/net-clip.js'), dv = await import('/lab/engine/graph/device.js');
    const device = (await dv.acquire()).device, W = 240, H = 120, black = 1000, white = 16000;
    const mos = new Uint16Array(W * H).fill(black + 0.4 * (white - black));
    const spot = { x: 100, y: 60 };
    for (let y = spot.y - 2; y <= spot.y + 2; y++) for (let x = spot.x - 2; x <= spot.x + 2; x++) mos[y * W + x] = white;
    const mbuf = device.createBuffer({ size: mos.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(mbuf, 0, mos);
    const mosaic = { buffer: mbuf, width: W, height: H }, A = [10000, 20000, 30000], B = [50000, 40000, 30000];
    const fill = (/** @type {any} */ rc, /** @type {number[]} */ c) => { const u = new Uint32Array(rc.w * rc.h * 2); for (let i = 0; i < rc.w * rc.h; i++) { u[2 * i] = c[0] | (c[1] << 16); u[2 * i + 1] = c[2]; } return u; };
    const buf = (/** @type {Uint32Array} */ u) => { const b = device.createBuffer({ size: u.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, u); return b; };
    const submit = async (/** @type {(e: GPUCommandEncoder) => void} */ build) => { const e = device.createCommandEncoder(); build(e); device.queue.submit([e.finish()]); await device.queue.onSubmittedWorkDone(); };
    const read = async (/** @type {GPUBuffer} */ b, /** @type {number} */ n) => { const m = device.createBuffer({ size: n, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); await submit((e) => e.copyBufferToBuffer(b, 0, m, 0, n)); await m.mapAsync(GPUMapMode.READ); const o = new Uint32Array(m.getMappedRange().slice(0)); m.destroy(); return o; };
    /** The red channel's weight toward B over a rectangle made as one. */
    const make = async (/** @type {any} */ rect) => {
      const net = buf(fill(rect, A)), at = { x: rect.x - 4, y: rect.y - 4, w: rect.w + 8, h: rect.h + 8 }, std = buf(fill(at, B));
      const cb = await C.clipBlend(device, mosaic, { black, white }, rect, net, submit);
      const wanted = await cb.wanted();
      if (wanted) await submit((e) => cb.mix(e, std, at));
      const u = await read(net, rect.w * rect.h * 8); cb.destroy(); net.destroy(); std.destroy();
      return { wanted, at: (/** @type {number} */ x, /** @type {number} */ y) => ((u[((y - rect.y) * rect.w + (x - rect.x)) * 2] & 65535) - A[0]) / (B[0] - A[0]), flags: u[1] >>> 16 };
    };
    const whole = await make({ x: 40, y: 20, w: 140, h: 80 }), part = await make({ x: 93, y: 31, w: 37, h: 23 }), far = await make({ x: 160, y: 0, w: 60, h: 40 });
    const row = []; for (let x = spot.x; x < spot.x + C.REACH + 6; x++) row.push(whole.at(x, spot.y));
    let same = 0, n = 0; for (let y = 31; y < 54; y++) for (let x = 93; x < 130; x++) { n++; if (Math.abs(whole.at(x, y) - part.at(x, y)) < 1e-9) same++; }
    let step = 0; for (let k = 1; k < row.length; k++) step = Math.max(step, row[k] - row[k - 1], row[k - 1] - row[k]);
    return { row, same, n, step, wantedWhole: whole.wanted, wantedFar: far.wanted, near: C.NEAR, reach: C.REACH };
  });
  console.log(JSON.stringify(r));
  assert.ok(r.wantedWhole, 'a rectangle with a clipped site near is blended');
  assert.equal(r.wantedFar, false, 'a rectangle with nothing clipped within REACH is left alone');
  for (let k = 0; k <= r.near + 2; k++) assert.ok(r.row[k] > 0.999, `whole within NEAR of the spot's edge (${k}: ${r.row[k]})`);
  for (let k = r.reach + 2; k < r.row.length; k++) assert.ok(r.row[k] < 1e-4, `none from REACH on (${k}: ${r.row[k]})`);
  for (let k = 1; k < r.row.length; k++) assert.ok(r.row[k] <= r.row[k - 1] + 1e-4, `never rises going away (${k})`);
  assert.ok(r.step < 0.2, `no step larger than a smooth ramp makes: ${r.step}`);
  assert.equal(r.same, r.n, 'the same pixels whichever rectangle they were made in');
});

test('the low-signal hand-over: the standard where the signal to noise is low, the network where it is not, smoothly', opts, async () => {
  const r = await page.evaluate(async () => {
    const C = await import('/lab/engine/net-clip.js'), dv = await import('/lab/engine/graph/device.js');
    const device = (await dv.acquire()).device, W = 300, H = 90, black = 1000, white = 16000, edge = 150;
    const noise = { a: [0.0014, 0.0014, 0.0014], b: [2e-6, 2e-6, 2e-6] };   // (an X-T4 at ISO 6400, as the photo's fit gives it)
    const mos = new Uint16Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mos[y * W + x] = black + (x < edge ? 0.002 : 0.3) * (white - black);
    const mbuf = device.createBuffer({ size: mos.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(mbuf, 0, mos);
    const mosaic = { buffer: mbuf, width: W, height: H }, A = [10000, 20000, 30000], B = [50000, 40000, 30000];
    const fill = (/** @type {any} */ rc, /** @type {number[]} */ c) => { const u = new Uint32Array(rc.w * rc.h * 2); for (let i = 0; i < rc.w * rc.h; i++) { u[2 * i] = c[0] | (c[1] << 16); u[2 * i + 1] = c[2]; } return u; };
    const buf = (/** @type {Uint32Array} */ u) => { const b = device.createBuffer({ size: u.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, u); return b; };
    const submit = async (/** @type {(e: GPUCommandEncoder) => void} */ build) => { const e = device.createCommandEncoder(); build(e); device.queue.submit([e.finish()]); await device.queue.onSubmittedWorkDone(); };
    const read = async (/** @type {GPUBuffer} */ b, /** @type {number} */ n) => { const m = device.createBuffer({ size: n, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); await submit((e) => e.copyBufferToBuffer(b, 0, m, 0, n)); await m.mapAsync(GPUMapMode.READ); const o = new Uint32Array(m.getMappedRange().slice(0)); m.destroy(); return o; };
    const make = async (/** @type {any} */ rect) => {
      const net = buf(fill(rect, A)), at = { x: rect.x - 4, y: rect.y - 4, w: rect.w + 8, h: rect.h + 8 }, std = buf(fill(at, B));
      const cb = await C.clipBlend(device, mosaic, { black, white, iso: 6400, noise }, rect, net, submit);
      const wanted = await cb.wanted();
      if (wanted) await submit((e) => cb.mix(e, std, at));
      const u = await read(net, rect.w * rect.h * 8); cb.destroy(); net.destroy(); std.destroy();
      return { wanted, at: (/** @type {number} */ x, /** @type {number} */ y) => ((u[((y - rect.y) * rect.w + (x - rect.x)) * 2] & 65535) - A[0]) / (B[0] - A[0]) };
    };
    const whole = await make({ x: 20, y: 10, w: 260, h: 70 }), part = await make({ x: 121, y: 23, w: 41, h: 29 }), lit = await make({ x: 220, y: 0, w: 70, h: 50 });
    const row = []; for (let x = 20; x < 280; x++) row.push(whole.at(x, 45));
    let same = 0, n = 0; for (let y = 23; y < 52; y++) for (let x = 121; x < 162; x++) { n++; if (Math.abs(whole.at(x, y) - part.at(x, y)) < 1e-9) same++; }
    let step = 0, rise = 0; for (let k = 1; k < row.length; k++) { step = Math.max(step, Math.abs(row[k] - row[k - 1])); rise = Math.max(rise, row[k] - row[k - 1]); }
    return { dark: row.slice(0, 100), litSide: row.slice(160), step, rise, same, n, wantedWhole: whole.wanted, wantedLit: lit.wanted, ramp: row.slice(100, 160).map((v) => +v.toFixed(3)) };
  });
  console.log(JSON.stringify({ ramp: r.ramp, step: r.step, same: r.same, n: r.n }));
  assert.ok(r.wantedWhole, 'a rectangle with a dark part is handed over there');
  assert.equal(r.wantedLit, false, 'a rectangle wholly lit is left alone');
  assert.ok(r.dark.every((/** @type {number} */ v) => v > 0.999), 'the standard demosaic deep in the dark');
  assert.ok(r.litSide.every((/** @type {number} */ v) => v < 1e-4), 'the network on the lit side');
  assert.ok(r.rise < 1e-4, `never rises going toward the light (${r.rise})`);
  assert.ok(r.step < 0.2, `no step larger than a smooth ramp makes: ${r.step}`);
  assert.equal(r.same, r.n, 'the same pixels whichever rectangle they were made in');
});

test('clipBlend tight bounding box (cb.box()) + ready=true matches full-rect blend bit-for-bit, and snr:false skips dark shadows', opts, async () => {
  const r = await page.evaluate(async () => {
    const C = await import('/lab/engine/net-clip.js'), dv = await import('/lab/engine/graph/device.js');
    const device = (await dv.acquire()).device, W = 240, H = 140, black = 1000, white = 16000;
    const noise = { a: [0.0014, 0.0014, 0.0014], b: [2e-6, 2e-6, 2e-6] };
    const mos = new Uint16Array(W * H).fill(black + 0.002 * (white - black));   // deep dark ISO 6400 shadow everywhere
    for (let y = 68; y <= 72; y++) for (let x = 118; x <= 122; x++) mos[y * W + x] = white;   // one tiny clipped spot
    const mbuf = device.createBuffer({ size: mos.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(mbuf, 0, mos);
    const mosaic = { buffer: mbuf, width: W, height: H }, rect = { x: 20, y: 10, w: 200, h: 120 };
    const fill = (/** @type {any} */ rc, /** @type {number[]} */ c) => { const u = new Uint32Array(rc.w * rc.h * 2); for (let i = 0; i < rc.w * rc.h; i++) { u[2 * i] = c[0] | (c[1] << 16); u[2 * i + 1] = c[2]; } return u; };
    const buf = (/** @type {Uint32Array} */ u) => { const b = device.createBuffer({ size: u.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, u); return b; };
    const submit = async (/** @type {(e: GPUCommandEncoder) => void} */ build) => { const e = device.createCommandEncoder(); build(e); device.queue.submit([e.finish()]); await device.queue.onSubmittedWorkDone(); };
    const read = async (/** @type {GPUBuffer} */ b, /** @type {number} */ n) => { const m = device.createBuffer({ size: n, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); await submit((e) => e.copyBufferToBuffer(b, 0, m, 0, n)); await m.mapAsync(GPUMapMode.READ); const o = new Uint32Array(m.getMappedRange().slice(0)); m.destroy(); return o; };
    // 1. Dark-only rect with snr:false -> wanted === false, box === null
    const darkRect = { x: 0, y: 0, w: 60, h: 60 }, netDark = buf(fill(darkRect, [10000, 20000, 30000]));
    const cbDark = await C.clipBlend(device, mosaic, { black, white, iso: 6400, noise }, darkRect, netDark, submit, darkRect, { snr: false });
    const wantedDarkNoSnr = await cbDark.wanted(), boxDark = cbDark.box();
    cbDark.destroy(); netDark.destroy();
    // 2. Full rect with tiny clipped spot and snr:false -> tight box << rect, ready=true bit-exact with full-rect blend
    const A = [10000, 20000, 30000], B = [50000, 40000, 30000];
    const netTight = buf(fill(rect, A)), netFull = buf(fill(rect, A));
    const cbTight = await C.clipBlend(device, mosaic, { black, white, iso: 6400, noise }, rect, netTight, submit, rect, { snr: false });
    const wantedSpot = await cbTight.wanted(), boxSpot = cbTight.box();
    const stdTight = buf(fill(boxSpot, B));
    await submit((e) => cbTight.mix(e, stdTight, boxSpot, rect, true));
    const cbFull = await C.clipBlend(device, mosaic, { black, white, iso: 6400, noise }, rect, netFull, submit, rect, { snr: false });
    const stdFull = buf(fill(rect, B));
    await submit((e) => cbFull.mix(e, stdFull, rect, rect, false));
    const uTight = await read(netTight, rect.w * rect.h * 8), uFull = await read(netFull, rect.w * rect.h * 8);
    let diff = 0; for (let i = 0; i < uTight.length; i++) if (uTight[i] !== uFull[i]) diff++;
    cbTight.destroy(); cbFull.destroy(); netTight.destroy(); netFull.destroy(); stdTight.destroy(); stdFull.destroy(); mbuf.destroy();
    return { wantedDarkNoSnr, boxDark, wantedSpot, boxSpot, rectArea: rect.w * rect.h, boxArea: boxSpot ? boxSpot.w * boxSpot.h : 0, diff };
  });
  assert.equal(r.wantedDarkNoSnr, false, 'snr:false leaves deep ISO 6400 shadows untouched');
  assert.equal(r.boxDark, null);
  assert.equal(r.wantedSpot, true, 'snr:false still catches clipped spot');
  assert.ok(r.boxSpot && r.boxArea < r.rectArea / 5, `tight box (${r.boxArea} px) should be much smaller than full rect (${r.rectArea} px)`);
  assert.equal(r.diff, 0, 'tight-box ready=true blend must be bit-exact with full-rect blend');
});
