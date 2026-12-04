// The render graph's sensor nodes (graph/nodes/{raw,scene,detail,proxy}.js) on the real X-E5 RAF, on a software GPU:
// I2 (seamCheck: a rectangle whole against cut many ways, every node above made again for each piece) per node at the
// strongest settings (Noise 100/100, Sharpening 150 at radius 3, detail 100, a heal spot, the lens's fringe table as the
// photo has it); the graph's scene-linear output against what full.js's steps make for the same region (the same
// demosaic, denoise and sharpening calls on an r16uint texture, as full.js has them), at the middle, an edge and a corner;
// Starfish on one small block (seams, and equal to the network made the classic way); `twice`; the Starfish fallback when
// its reservation fails; a cancel mid-Starfish leaves no tile; a lost device makes the same pictures again; a kept copy
// reopens without the mosaic. Regions are small: SwiftShader is slow, and Starfish slower (one block of 960).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { sampleRaf } from './fixtures/sample-raf.mjs';

const raf = sampleRaf();
const opts = { skip: (Boolean(process.env.SITE_URL) && 'local only (a software GPU)') || raf.why || false, timeout: 1_800_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage();
  page.on('pageerror', (e) => console.log('page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('page:', m.text()); });
  const bytes = readFileSync(raf.file);
  await page.route('**/sample.raf', (r) => r.fulfill({ body: bytes, contentType: 'application/octet-stream' }));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js?readback`);
  await page.evaluate(async () => {   // decoded once for the page: the graph is given the answer, the classic steps keep the mosaic
    const { decode, metaOf } = await import('/lab/engine/graph/nodes/sensor-photo.js');
    const d = await decode({ raw: async () => (await fetch('/sample.raf')).arrayBuffer() });
    /** @type {any} */ (globalThis).D = { d, meta: metaOf(d), mosaic: d.mosaic.slice() };
  });
});
after(async () => { await browser?.close(); server?.close(); });

/** Runs `fn` in the page with a helper kit at hand. */
const inPage = (fn, arg) => page.evaluate(async ([src, a]) => {
  const G = /** @type {any} */ (globalThis);
  G.kit ??= await (async () => {
    await import('/lab/engine/graph/nodes/sensor-all.js');
    const g = await import('/lab/engine/graph/index.js'), b = await import('/lab/engine/graph/budget.js'), be = await import('/lab/engine/graph/backend.js');
    const dv = await import('/lab/engine/graph/device.js'), v = await import('/lab/engine/graph/verify.js'), sp = await import('/lab/engine/graph/nodes/sensor-photo.js');
    const dem = await import('/lab/engine/demosaic.js'), dn = await import('/lab/engine/denoise.js'), dco = await import('/lab/engine/denoise-coarse.js'), dc = await import('/lab/engine/deconv.js'), net = await import('/lab/engine/neural.js');
    const scene = await import('/lab/engine/graph/nodes/scene.js');
    const device = (await dv.acquire()).device, meta = G.D.meta;
    const engine = (limit = 1500 << 20) => g.createEngine({ backend: be.gpuBackend(device), budget: b.createBudget({ limit }) });
    let n = 0;
    const open = async (o = {}) => g.openPhoto({ id: `xe5-${++n}`, kind: 'raf', decoded: { ...G.D.d, mosaic: G.D.mosaic.slice() }, ...o }, { engine: o.engine || engine(o.limit), sink: 'detail.l0' });
    const tex = device.createTexture({ size: [meta.width, meta.height], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: tex }, G.D.mosaic, { bytesPerRow: meta.width * 2 }, [meta.width, meta.height]);
    const readBuf = async (buf, bytes) => { const r = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); const e = device.createCommandEncoder(); e.copyBufferToBuffer(buf, 0, r, 0, bytes); device.queue.submit([e.finish()]); await r.mapAsync(GPUMapMode.READ); const out = new Uint32Array(r.getMappedRange().slice(0)); r.destroy(); return out; };
    /** full.js's steps over a sensor rectangle R (demosaic or network, noise, sharpening), on the texture, read back. */
    const classic = async (R, edit, producer, ctx) => {
      const a = sp.sensorArgs(edit), info = { phase: meta.phase, black: meta.black, white: meta.white, wb: meta.wb, chroma: meta.chroma || null, opposed: meta.opposed !== false, quick: producer === 'classic1', iso: meta.iso || 100, noise: sp.toldOf(meta, G.D.mosaic), fringe: sp.fringe(meta) };
      const spots = sp.spotsOf(edit, ctx), enc = device.createCommandEncoder();
      const m = producer === 'starfish' ? await net.demosaicer(device, tex, info, R.w, R.h) : await dem.demosaicer(device, tex, info, R.w, R.h);
      if (producer === 'starfish') m.run(enc, R.x, R.y, R.w, R.h, spots, ...sp.asked(a.dial, meta)); else m.run(enc, R.x, R.y, R.w, R.h, spots);
      const d = producer !== 'starfish' && (a.luma > 0 || a.color > 0) ? await dn.denoiser(device, m.out, true) : null;
      // as full.js: the photo's own noise scale, the coarse colour steps by ISO, the wavelet chain with noise reduction on (§9.2),
      // mirrored on the pattern past the frame's edge; sharpening told the noise left (deconv.js `gateLeft`, as graph/nodes/detail.js `sharpNoise`)
      const coarse = a.color > 0 ? dco.coarseAt(((meta.iso || 200) * 100) / Math.max(25, meta.dr || 100)) : 0;
      d?.run(enc, R.w, R.h, sp.detailNoise(meta), a.luma, a.color, coarse, { x: R.x, y: R.y }, d ? { detail: a.noiseDetail, contrast: a.noiseContrast, wb: meta.wb?.slice(0, 3) || null, frame: { w: meta.width, h: meta.height, phase: meta.phase } } : null);
      const nz = sp.detailNoise(meta), left = dc.gateLeft(producer === 'starfish' ? 1 : d ? Math.min(1, Math.max(0, a.luma)) : 0);
      const c = await dc.sharpener(device, m.out, d ? d.spare : producer === 'starfish' ? m.spare.filter((x) => x.size >= m.out.size / 2) : []);
      c.run(enc, R.w, R.h, meta.wb, a.amount, a.radius, a.detail, undefined, { rx: R.x, ry: R.y, W: meta.width, H: meta.height, fNumber: meta.fNumber || 0, masking: a.amount > 0 ? a.masking : 0, noise: { a: nz.a[1], b: nz.b[1], left } });
      device.queue.submit([enc.finish()]);
      const out = await readBuf(m.out, R.w * R.h * 8); m.destroy(); d?.destroy(); c.destroy(); return out;
    };
    /** Words of `inner` (inside R) out of a dense R. */
    const cut = (words, R, inner) => { const o = new Uint32Array(inner.w * inner.h * 2); for (let y = 0; y < inner.h; y++) o.set(words.subarray(((inner.y - R.y + y) * R.w + inner.x - R.x) * 2, ((inner.y - R.y + y) * R.w + inner.x - R.x + inner.w) * 2), y * inner.w * 2); return o; };
    /** Differences between packed pictures: pixels differing, the largest step of a colour (of 65535), mean. */
    const diff = (a, b) => { let n = 0, most = 0, sum = 0; for (let i = 0; i < a.length; i += 2) { const d = Math.max(Math.abs((a[i] & 65535) - (b[i] & 65535)), Math.abs((a[i] >>> 16) - (b[i] >>> 16)), Math.abs((a[i + 1] & 65535) - (b[i + 1] & 65535))); if (d || (a[i + 1] >>> 16) !== (b[i + 1] >>> 16)) n++; most = Math.max(most, d); sum += d; } return { px: a.length / 2, differ: n, most, mean: sum / (a.length / 2) }; };
    return { g, b, v, sp, scene, device, meta, engine, open, classic, cut, diff };
  })();
  // eslint-disable-next-line no-new-func
  return new Function('k', 'a', `return (${src})(k, a)`)(G.kit, a);
}, [fn.toString(), arg]);

/** The strongest settings, a heal spot (mask units) in the middle region. */
const MAX = { detail: { sharpen: { amount: 150, radius: 3, detail: 100 }, noise: { luma: 100, color: 100 } },
  retouch: [{ x: 0.52, y: 0.35, r: 0.01, sx: 0.55, sy: 0.35, feather: 0.5, opacity: 1, tool: 'Heal' }] };
const PLAIN = { detail: { sharpen: { amount: 40, radius: 1, detail: 25 }, noise: { luma: 0, color: 25 } } };

test('seams: scene (classic2, classic1) and detail at the strongest settings, each piece made by the node itself', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const p = await k.open(), out = [], cuts = [{ size: 97, ox: 5, oy: 29 }, { size: 240, ox: 3, oy: 1 }];
    const mid = { x: 3996, y: 1764, w: 220, h: 200 };   // the heal spot is in it (0.52 × 7725, 0.35 × 7725)
    for (const [node, tier, rect] of [['scene.l0', 'full', mid], ['scene.l0', 'preview', { x: 0, y: 0, w: 150, h: 130 }], ['detail.l0', 'full', mid], ['detail.l0', 'full', { x: k.meta.width - 160, y: k.meta.height - 140, w: 160, h: 140 }]]) {
      const s = await k.v.seamCheck(p, node, rect, { edit, tier, cuts });   // (not `deep`: that makes the resident mosaic again in scratch for each piece; each node makes its own pieces itself, and the halo has its own test)
      out.push({ node, tier, rect, ok: s.ok, cuts: s.cuts.map((c) => `${c.cut}: ${c.max}`) });
    }
    return { fringe: !!k.sp.fringe(k.meta), out };
  }, MAX);
  console.log(JSON.stringify(r));
  for (const x of r.out) assert.ok(x.ok, JSON.stringify(x));
});

test('process 3 (denoise n2): the wavelet levels, alone and after the coarse colour steps, seamless on the 240 grid; view = export', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const p = await k.open(), d = await import('/lab/engine/graph/nodes/detail.js'), out = [], mid = { x: 3996, y: 1764, w: 220, h: 200 };
    for (const coarse of [false, true]) {
      const e = { ...edit, process: { v: 3 }, detail: { ...edit.detail, noise: { ...edit.detail.noise, detail: 0, contrast: 0, coarse } } };
      const ctx = p.graph.ctxOf({ edit: e, tier: 'full', purpose: 'view', level: 0 }), dd = d.detailOf(e, ctx);
      const s = await k.v.seamCheck(p, 'detail.l0', mid, { edit: e, tier: 'full', cuts: [{ size: 97, ox: 5, oy: 29 }, { size: 240, ox: 3, oy: 1 }] });
      const view = await k.v.collect(p, { node: 'detail.l0', edit: e, region: mid, level: 0, tier: 'full', purpose: 'view', owner: 't' });
      const exp = await k.v.collect(p, { node: 'detail.l0', edit: e, region: mid, level: 0, tier: 'full', purpose: 'export', owner: 't' });
      out.push({ coarse, wave: !!dd.wave, reach: d.reachOf(e, ctx), halo: d.DETAIL_HALO, ok: s.ok, cuts: s.cuts.map((c) => `${c.cut}: ${c.max}`), export: k.diff(view.words, exp.words) });
    }
    // a 100 % view's worth of tiles (3 × 3 of 240: the software GPU here is too slow for a whole phone screen) on the phone's
    // 480 MB budget: the budget's peak, process 2 against 3 (each cell is made within the budget, so a screenful peaks the same)
    const MB = 1 << 20, view = { x: 2400, y: 1200, w: 720, h: 720 }, peaks = {};
    for (const v of [2, 3]) {
      const q = await k.open({ limit: 480 * MB }), e = { ...edit, process: { v } };
      await k.v.collect(q, { node: 'detail.l0', edit: e, region: view, level: 0, tier: 'full', purpose: 'view', owner: 't' });
      peaks[v] = Math.round(q.graph.engine.budget.stats.peak / MB);
    }
    return { out, peaks };
  }, MAX);
  console.log(JSON.stringify(r));
  for (const x of r.out) { assert.ok(x.wave && x.ok, JSON.stringify(x)); assert.ok(x.reach <= x.halo, JSON.stringify(x)); assert.equal(x.export.differ, 0, JSON.stringify(x)); }
  assert.ok(r.peaks[3] <= 480, JSON.stringify(r.peaks));
});

test('Method and Starfish strength do what they say: Classic keeps the network off at best; Starfish strength moves the network', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const p = await k.open(), [ox, oy] = (await import('/lab/engine/graph/grid.js')).sensorOrigin(k.meta.phase);
    const inner = { x: ox + 960 * 3 + 400, y: oy + 960 + 400, w: 96, h: 96 };
    const at = async (e, tier) => (await k.v.collect(p, { node: 'scene.l0', edit: e, region: inner, level: 0, tier, purpose: 'view', owner: 't' })).words;
    const rough = (w) => { let s = 0; for (let y = 0; y < 96; y++) for (let x = 0; x < 95; x++) { const i = (y * 96 + x) * 2; s += Math.abs(((w[i] >>> 16) & 65535) - ((w[i + 2] >>> 16) & 65535)); } return s; };   // green's steps along rows
    const e3 = (n) => ({ ...edit, process: { v: 3 }, detail: { ...edit.detail, noise: { ...edit.detail.noise, starfish: n } } });
    const classicBest = await at({ ...e3(40), detail: { ...e3(40).detail, noise: { ...e3(40).detail.noise, method: 'classic' } } }, 'best'), classicFull = await at(e3(40), 'full');
    const s0 = await at(e3(0), 'best'), s100 = await at(e3(100), 'best');
    return { classic: k.diff(classicBest, classicFull), strength: k.diff(s0, s100), rough: [rough(s0), rough(s100)] };
  }, MAX);
  console.log(JSON.stringify(r));
  assert.equal(r.classic.differ, 0, 'Method Classic at best is the classic scene'); assert.ok(r.strength.differ > 0 && r.rough[1] < r.rough[0], JSON.stringify(r));
});

test('the halo: the reach detail reads is the least that is bit-exact at the strongest settings', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const p = await k.open(), d = await import('/lab/engine/graph/nodes/detail.js'), ctx = p.graph.ctxOf({ edit, tier: 'full', purpose: 'view', level: 0 });
    const reach = d.reachOf(edit, ctx), core = { x: 3000, y: 2400, w: 60, h: 60 };
    // the classic steps over the core and `m` each way, against over core + 240: m = reach must be exact, m = reach − 12 not
    const big = { x: core.x - 240, y: core.y - 240, w: core.w + 480, h: core.h + 480 }, truth = k.cut(await k.classic(big, edit, 'classic2', ctx), big, core);
    const at = async (m) => { const R = { x: core.x - m, y: core.y - m, w: core.w + 2 * m, h: core.h + 2 * m }; return k.diff(truth, k.cut(await k.classic(R, edit, 'classic2', ctx), R, core)); };
    const scan = {}; for (const m of [24, 36, 48, 60, 72, 84, 96]) scan[m] = (await at(m)).differ;   // pixels of the core that differ with only m round it
    const plain = { ...edit, detail: { ...edit.detail, noise: { luma: 0, color: 0 } } }, sharpOnly = {};   // sharpening alone (Starfish's case)
    const t2 = k.cut(await k.classic(big, plain, 'classic2', ctx), big, core);
    for (const m of [24, 36, 48, 54]) { const R = { x: core.x - m, y: core.y - m, w: core.w + 2 * m, h: core.h + 2 * m }; sharpOnly[m] = k.diff(t2, k.cut(await k.classic(R, plain, 'classic2', ctx), R, core)).differ; }
    return { reach, halo: d.DETAIL_HALO, atReach: await at(reach), scan, sharpOnly, sharpReach: d.sharpenReach(3) };
  }, MAX);
  console.log(JSON.stringify(r));
  assert.equal(r.atReach.differ, 0, JSON.stringify(r)); assert.equal(r.sharpOnly[r.sharpReach], 0, JSON.stringify(r));
});

test('equal to the classic steps (full.js) at the middle, an edge and a corner, classic2 and classic1', opts, async () => {
  const r = await inPage(async (k, [edits]) => {
    const p = await k.open(), out = [], W = k.meta.width, H = k.meta.height;
    for (const [name, edit] of Object.entries(edits)) for (const [tier, producer] of [['full', 'classic2'], ['preview', 'classic1']]) {
      if (name === 'plain' && tier === 'preview') continue;
      for (const [where, inner] of [['middle', { x: 3996, y: 1764, w: 200, h: 180 }], ['top edge', { x: 2400, y: 0, w: 200, h: 120 }], ['corner', { x: W - 150, y: H - 130, w: 150, h: 130 }]]) {
        const ctx = p.graph.ctxOf({ edit, tier, purpose: 'view', level: 0 }), m = 240;
        // full.js's rectangle reaches 36 past what it shows and is held inside the sensor (warp.js `reach`); here 240, held the same way
        const R = { x: Math.max(0, inner.x - m), y: Math.max(0, inner.y - m) }; Object.assign(R, { w: Math.min(W, inner.x + inner.w + m) - R.x, h: Math.min(H, inner.y + inner.h + m) - R.y });
        const c = k.cut(await k.classic(R, edit, producer, ctx), R, inner), gr = await k.v.collect(p, { node: 'detail.l0', edit, region: inner, level: 0, tier, purpose: 'view', owner: 't' });
        out.push({ name, producer, where, ...k.diff(c, gr.words) });
      }
    }
    return out;
  }, [{ max: MAX, plain: PLAIN }]);
  console.log(JSON.stringify(r));
  for (const x of r.filter((y) => y.where === 'middle')) assert.equal(x.differ, 0, JSON.stringify(x));
});

test('Starfish (f32 here): one block, seams and equal to the network made the classic way; twice the same', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const p = await k.open(), [ox, oy] = (await import('/lab/engine/graph/grid.js')).sensorOrigin(k.meta.phase);
    const blk = { x: ox + 960 * 3, y: oy + 960, w: 960, h: 960 }, inner = { x: blk.x + 400, y: blk.y + 400, w: 96, h: 96 };
    const t0 = performance.now(), whole = await k.v.collect(p, { node: 'scene.l0', edit, region: inner, level: 0, tier: 'best', purpose: 'view', owner: 't' }), ms = performance.now() - t0;
    const s = await k.v.seamCheck(p, 'scene.l0', inner, { edit, tier: 'best', cuts: [{ size: 40, ox: 7, oy: 3 }] });   // (the block is held: the cuts copy from it)
    const tw = await k.v.twice(p, { node: 'scene.l0', edit, region: inner, level: 0, tier: 'best', purpose: 'view' });
    // full.js's network over a rectangle that starts elsewhere (its windows follow the rectangle): the pixels in the middle
    const R = { x: inner.x - 300, y: inner.y - 200, w: 700, h: 500 }, ctx = p.graph.ctxOf({ edit, tier: 'best', purpose: 'view', level: 0 });
    const noSharp = { ...edit, detail: { ...edit.detail, sharpen: { amount: 0, radius: 1, detail: 0 } } };
    const c = k.cut(await k.classic(R, noSharp, 'starfish', ctx), R, inner);
    const mem = (await import('/lab/engine/gpu-memory.js')).memory, MB = 1 << 20;
    return { gpuPeakMB: Math.round(mem.peak / MB), budgetPeakMB: Math.round(p.graph.engine.budget.stats.peak / MB), ms: Math.round(ms), seams: s.ok, cuts: s.cuts.map((x) => x.max), twice: tw.ok, vsClassic: k.diff(c, whole.words) };
  }, MAX);
  console.log(JSON.stringify(r));
  assert.ok(r.seams && r.twice, JSON.stringify(r));
});

test('Starfish Ultra: every block all four views, so a block of two never meets a block of four (no export seam)', opts, async () => {
  // An Ultra export's block at its edge against the same block made directly the fixed four-view way (neural.js `runExport`
  // `all`), and the content-adaptive way it was made before 2026-12-03 (two views here: the first two agree), whose step
  // against the four-view block beside it was the seam. (The hand-over, net-clip.js, off: the network's pixels alone.)
  const r = await inPage(async (k, edit) => {
    const C = (await import('/lab/engine/net-clip.js')).clipping, nn = await import('/lab/engine/neural.js'), [ox, oy] = (await import('/lab/engine/graph/grid.js')).sensorOrigin(k.meta.phase);
    C.on = false; k.scene.forgetBlocks();
    try {
      const blk = { x: ox + 960 * 3, y: oy + 960, w: 960, h: 960 }, inner = { x: blk.x, y: blk.y + 400, w: 16, h: 48 };   // (the block's left edge: its neighbour's border)
      const p = await k.open(), g = await p.render({ edit, region: inner, level: 0, tier: 'best', purpose: 'export', produce: { tta: 4 }, node: 'scene.l0' });
      const m = k.meta, tex = k.device.createTexture({ size: [m.width, m.height], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      k.device.queue.writeTexture({ texture: tex }, /** @type {any} */ (globalThis).D.mosaic, { bytesPerRow: m.width * 2 }, [m.width, m.height]);
      const net = await nn.demosaicer(k.device, tex, { phase: m.phase, black: m.black, white: m.white, wb: m.wb, iso: m.iso || 100, noise: k.sp.toldOf(m, /** @type {any} */ (globalThis).D.mosaic), fringe: k.sp.fringe(m) }, 960, 960);
      const spots = k.sp.spotsOf(edit, p.graph.ctxOf({ edit, tier: 'best', purpose: 'export', level: 0 })), ask = k.sp.asked(k.sp.sensorArgs(edit).dial, m);
      const read = async () => { const r = k.device.createBuffer({ size: 960 * 960 * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); const e = k.device.createCommandEncoder(); e.copyBufferToBuffer(net.out, 0, r, 0, 960 * 960 * 8); k.device.queue.submit([e.finish()]); await r.mapAsync(GPUMapMode.READ); const o = new Uint32Array(r.getMappedRange().slice(0)); r.destroy(); return k.cut(o, blk, inner); };
      await net.runExport(blk.x, blk.y, blk.w, blk.h, spots, ...ask, 4, { all: true }); const all = await read();
      const wins = /** @type {any[]} */ ([]); await net.runExport(blk.x, blk.y, blk.w, blk.h, spots, ...ask, 4, { onWindow: (w) => wins.push(w) }); const adaptive = await read();
      net.destroy(); tex.destroy();
      return { tier: g.tier, rect: g.rect, ultra: k.diff(g.words, all), adaptiveViews: wins.map((w) => w.views), adaptiveVsAll: k.diff(adaptive, all) };
    } finally { C.on = true; k.scene.forgetBlocks(); }
  }, MAX);
  console.log(JSON.stringify(r));
  assert.equal(r.tier, 'best');
  assert.equal(r.ultra.differ, 0, `the Ultra block is the four-view picture: ${JSON.stringify(r.ultra)}`);
  if (r.adaptiveViews[0] === 2) assert.ok(r.adaptiveVsAll.differ > 0, 'the two-view block was a different picture at the border (the seam this removes)');
});

test('Starfish falls back to full when its 210 MB cannot be had; a cancel mid-block leaves no tile', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const p = await k.open({ limit: 160 << 20 }), region = { x: 3000, y: 2000, w: 64, h: 64 };
    const res = await p.render({ edit, region, level: 0, tier: 'best', purpose: 'view', node: 'detail.l0' });
    const q = await k.open(), ac = new AbortController();
    const go = q.render({ edit, region: { x: 4000, y: 1200, w: 64, h: 64 }, level: 0, tier: 'best', purpose: 'view', node: 'scene.l0', signal: ac.signal, owner: 'c', generation: 1 });
    setTimeout(() => q.cancel('c', 2), 1500);
    let why = ''; try { await go; } catch (e) { why = e.name; }
    const eng = q.graph.engine; let tiles = 0;
    for (const pool of eng.pools.values()) tiles += pool.stats.entries;
    return { tier: res.tier, why: res.why, cancelled: why, tilesLeft: tiles, inflight: eng.inflight.size };
  }, MAX);
  console.log(JSON.stringify(r));
  assert.equal(r.tier, 'full'); assert.match(r.why, /not enough memory/);
  assert.equal(r.cancelled, 'AbortError'); assert.equal(r.tilesLeft, 0); assert.equal(r.inflight, 0);
});

test('a lost device: the same pictures again on a new one; the L1 copies (bin, kept) and L2', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const p = await k.open(), region = { x: 1000, y: 1000, w: 100, h: 90 }, req = { edit, region, level: 0, tier: 'full', purpose: 'view', node: 'detail.l0' };
    const a = await p.render(req); p.graph.engine.lose(); const b = await p.render(req).catch((e) => ({ err: String(e) }));
    let same = !!b.words && a.words.length === b.words.length; for (let i = 0; same && i < a.words.length; i++) same = a.words[i] === b.words[i];
    const bin = await p.render({ edit, region: 'all', level: 1, tier: 'preview', purpose: 'view', node: 'proxy' });
    const l2 = await p.render({ edit, region: 'all', level: 2, tier: 'preview', purpose: 'view', node: 'proxy' });
    const kept = new Uint16Array(bin.words.buffer.slice(0)); kept[0] ^= 1;   // a "kept copy" told apart from the decoder's by one bit
    const src = { id: 'kept-1', kind: 'raf', kept: { l1: kept, meta: { ...k.meta, copyKept: true } } };
    k.sp.remember(src.id, src);   // (copy-kept.js `graphSource` does this: openPhoto skips the open for a kept copy)
    const q = await k.g.openPhoto(src, { engine: k.engine(), sink: 'proxy' });
    const back = await q.render({ edit, region: 'all', level: 1, tier: 'preview', purpose: 'view', node: 'proxy' });
    return { same, b: b.err || '', bin: [bin.rect.w, bin.rect.h], l2: [l2.rect.w, l2.rect.h], keptUsed: new Uint16Array(back.words.buffer)[0] === kept[0] };
  }, PLAIN);
  console.log(JSON.stringify(r));
  assert.ok(r.same, JSON.stringify(r)); assert.ok(r.keptUsed); assert.deepEqual(r.l2, [1288, 859]);
});

test('a Starfish block kept (scene.js `keepBlocks`) is read back by another opening of the photo, not made again: the same pixels', opts, async () => {
  const r = await inPage(async (k, edit) => {
    const files = new Map(), asked = /** @type {string[]} */ ([]);
    k.scene.forgetBlocks();
    k.scene.keepBlocks({ get: async (key) => { asked.push(key); return files.get(key)?.buffer ?? null; }, put: async (key, bytes) => { files.set(key, bytes); } });
    try {
      const region = { x: 3000, y: 2000, w: 64, h: 64 }, ask = { edit, region, level: 0, tier: 'best', purpose: 'view', node: 'scene.l0' };
      const t0 = performance.now(), a = await (await k.open({ id: 'xe5-kept' })).render(ask), first = performance.now() - t0;
      for (let i = 0; i < 200 && !files.size; i++) await new Promise((res) => setTimeout(res, 25));
      const kept = files.size, bytes = [...files.values()][0]?.byteLength || 0;
      k.scene.forgetBlocks();
      const t1 = performance.now(), b = await (await k.open({ id: 'xe5-kept' })).render(ask), second = performance.now() - t1;
      return { tier: a.tier, kept, bytes, puts: files.size, gets: asked.length, same: k.diff(a.words, b.words), first, second };
    } finally { k.scene.keepBlocks(null); k.scene.forgetBlocks(); }
  }, MAX);
  console.log(JSON.stringify(r));
  assert.equal(r.tier, 'best');
  assert.equal(r.kept, 1, 'the block was kept');
  assert.equal(r.bytes, 960 * 960 * 8);
  assert.equal(r.puts, 1, 'and not made (and kept) again');
  assert.ok(r.gets >= 2, 'it was looked for both times');
  assert.equal(r.same.differ, 0, `the same pixels: ${JSON.stringify(r.same)}`);
});
