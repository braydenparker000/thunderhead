// AI masks in the editor (frontend/lab/engine/seg/), end to end in headless Chromium on a software WebGPU: the Layers
// tab's add menu offers Subject and Sky because the package is on the site; the networks download (checked by hash) into
// their own cache, which Settings › Storage can size and empty; the sky network runs in the worker on WebGPU and agrees
// with the CPU; a mask is r8 at the picture's size; adding a Sky layer freezes a raster item (blob + model) into the
// document with its PNG beside the photo, which the engine draws (brighter inside the mask, unchanged outside: through
// rasters.js `attach`, the hook graph/params.js takes) and which is there again after a reload, byte for byte.
// The high quality: the kernels it added agree with the CPU on a small graph (half weights, transposed convolution,
// nearest resize, broadcasts, patch softmax and sum); the people network agrees with the CPU; IS-Net (SEG_HIGH=1,
// slow on a software GPU) finds a figure. Skips when scripts/seg-model.mjs has not fetched the networks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, opened, settled, until } from './helpers/layers.mjs';
import { SESSION, shellReady } from './helpers/editor.mjs';
import { NETS } from '../frontend/lab/engine/seg/nets.js';
import { present } from '../scripts/seg-model.mjs';

const have = (await Promise.all(NETS.map(present))).every((s) => s === 'ok');
const opts = { skip: (process.env.SITE_URL && 'local only (a software GPU)') || (!have && 'the networks are not fetched (node scripts/seg-model.mjs)'), timeout: 900_000 };
const SEG = '/lab/engine/seg/index.js';
let s, ed;
before(async () => { if (opts.skip) return; s = await start(); ed = await opened(s.browser, s.base, { photo: { name: 'IMG_0301.jpg', w: 900, h: 600 } }); });
after(async () => { await s?.browser.close(); s?.server.close(); });

test('the add menu offers Subject and Sky; the networks download into their own cache, sized and removable', opts, async () => {
  const { page } = ed;
  await until(() => page.evaluate(async () => (await import('/photos/ui/layers/store.js')).segmentation()), { message: 'the package was found' });
  await page.click('.ly-add');
  const words = await page.locator('.ly-pop-item').allTextContents();
  assert.ok(words.some((w) => /Subject/.test(w)) && words.some((w) => /Sky/.test(w)), words.join(' | '));
  // (Escape closes the menu. A click at the screen's corner came after it until 3 Dec 2026: with the menu already shut it landed on
  // the editor's own top-left key, and the next test then found no Layers tab, about one run in two on GitHub.)
  await page.keyboard.press('Escape'); await page.waitForSelector('.ly-pop', { state: 'detached', timeout: 10_000 });
  const r = await page.evaluate(async (SEG) => {
    const seg = await import(SEG), steps = [];
    const before = await seg.ready();
    await seg.ensure({ onProgress: (d, t) => steps.push([d, t]) });
    const size = await seg.size(), ready = await seg.ready();
    await seg.remove(); const gone = [await seg.ready(), await seg.size()];
    await seg.ensure();
    return { before, ready, size, gone, steps: steps.length, last: steps[steps.length - 1], total: seg.download.bytes };
  }, SEG);
  assert.equal(r.before, false); assert.equal(r.ready, true);
  assert.equal(r.size, r.total); assert.deepEqual(r.gone, [false, 0]);
  assert.ok(r.steps > 2); assert.deepEqual(r.last, [r.total, r.total]);
});

test('the sky network on WebGPU in the worker agrees with the CPU; the mask is r8 at the picture\'s size and finds the sky', opts, async () => {
  const r = await ed.page.evaluate(async (SEG) => {
    const seg = await import(SEG), W = 240, H = 160, data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const n = ((x * 7 + y * 13) % 11) * 3; data.set(y < H * 0.55 - 6 * Math.sin(x / 9) ? [90 + y / 2, 150 + y / 3, 235, 255] : [40 + n, 90 + n, 30 + n, 255], (y * W + x) * 4); }
    const pic = { width: W, height: H, data }, gpu = await seg.sky(pic);
    seg.configure({ cpu: true }); const cpu = await seg.sky(pic); seg.configure({ cpu: false });
    let worst = 0, top = 0, bottom = 0; for (let i = 0; i < gpu.raster.data.length; i++) worst = Math.max(worst, Math.abs(gpu.raster.data[i] - cpu.raster.data[i]));
    for (let x = 0; x < W; x++) { top += gpu.raster.data[10 * W + x]; bottom += gpu.raster.data[(H - 10) * W + x]; }
    const ctl = new AbortController(), p = seg.sky(pic, { signal: ctl.signal }); ctl.abort();
    const cancelled = await p.then(() => 'finished', (e) => e.name);
    return { way: gpu.way, cpuWay: cpu.way, w: gpu.raster.width, h: gpu.raster.height, n: gpu.raster.data.length, type: gpu.raster.data.constructor.name, model: gpu.model, label: gpu.label, worst, top: top / W, bottom: bottom / W, ms: [gpu.ms, cpu.ms], cancelled };
  }, SEG);
  console.log('sky ms (webgpu, cpu):', r.ms);
  assert.equal(r.way, 'webgpu'); assert.equal(r.cpuWay, 'cpu');
  assert.deepEqual([r.w, r.h, r.n, r.type], [240, 160, 240 * 160, 'Uint8Array']);
  assert.equal(r.model.id, 'deeplab-edgetpu-ade32'); assert.match(r.label, /^deeplab-edgetpu-ade32@[0-9a-f]{8}$/);
  assert.ok(r.worst <= 3, `GPU and CPU differ by ${r.worst}/255`);
  assert.ok(r.top > 200 && r.bottom < 30, `sky ${r.top}, ground ${r.bottom}`);
  assert.equal(r.cancelled, 'AbortError');
});

test('a Sky layer added from the menu is a frozen raster item, kept beside the photo, drawn by the engine, there after a reload', opts, async () => {
  const { page } = ed;
  await page.click('.ly-add'); await page.click('.ly-pop-item:has-text("Sky")');
  const item = await until(() => page.evaluate(async () => {
    const it = (await import('/photos/ui/layers/store.js')).layers().flatMap((l) => l.mask.items).find((m) => m.kind === 'sky');
    return it ? JSON.parse(JSON.stringify(it)) : null;
  }), { timeout: 300_000, message: 'the Sky layer was added' });
  assert.match(item.raster.blob, /^ai-[0-9a-f]{20}$/); assert.match(item.raster.model, /^deeplab-edgetpu-ade32@/);
  assert.ok(item.raster.w > 0 && item.raster.h > 0 && Math.max(item.raster.w, item.raster.h) <= 2048);
  assert.equal(item.raster.data, undefined, 'the document holds no pixels');
  // the engine draws a raster item: a known mask (left half on) on a layer with +1.5 EV, through `attach`
  const drawn = await page.evaluate(async ([SEG, S]) => {
    const seg = await import(SEG), photo = await import(S), open = await import('/photos/app/doc/open.js');
    const W = 64, H = 32, data = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) data[y * W + x] = 255;
    const id = photo.current().id, blob = await seg.save(id, { width: W, height: H, data }), back = await seg.load(id, blob);
    const e = open.current().edit, layer = { id: 'LT', name: 'T', on: true, opacity: 100, mask: { items: [{ id: 'I1', kind: 'subject', op: 'add', invert: false, amount: 100, raster: { blob, model: 'test@1', w: W, h: H } }], invert: false, feather: 0, density: 100 }, adjust: { exposure: 1.5 } };
    seg.forget();
    const at = async (layers) => { const im = await photo.render({ ...e, layers }, { fit: true }); const v = (u) => { const x = Math.round(u * (im.width - 1)), y = Math.round(0.5 * (im.height - 1)), i = (y * im.width + x) * 4; return im.data[i] + im.data[i + 1] + im.data[i + 2]; }; return [v(0.2), v(0.8)]; };
    const none = await at([]), notYet = await at(seg.attach([layer], id));
    for (let i = 0; i < 100 && seg.attach([layer], id)[0].mask.items[0].raster.data === undefined; i++) await new Promise((r) => setTimeout(r, 30));
    const withIt = await at(seg.attach([layer], id));
    return { same: Array.from(back.data).every((v, i) => v === data[i]) && back.width === W, none, notYet, withIt };
  }, [SEG, SESSION]);
  assert.ok(drawn.same, 'the PNG gives the mask back exactly');
  assert.deepEqual(drawn.notYet, drawn.none, 'not loaded yet: drawn as no mask');
  assert.ok(drawn.withIt[0] > drawn.none[0] + 30, `inside the mask: ${drawn.none[0]} → ${drawn.withIt[0]}`);
  assert.ok(Math.abs(drawn.withIt[1] - drawn.none[1]) <= 3, `outside: ${drawn.none[1]} → ${drawn.withIt[1]}`);
  // a reload: the item in the document and its pixels beside the photo
  await page.reload({ waitUntil: 'load' });
  await shellReady(page);
  const again = await page.evaluate(async ([SEG, S, blob]) => {
    const photo = await import(S), seg = await import(SEG), id = (await import('/photos/app/store.js')).photos()[0]?.id || '';
    await photo.open(id);
    for (let i = 0; i < 600 && !photo.ready; i++) await new Promise((r) => setTimeout(r, 50));
    const e = (await import('/photos/app/doc/open.js')).current()?.edit, it = e?.layers.flatMap((l) => l.mask.items).find((m) => m.kind === 'sky');
    const r = await seg.load(id, blob);
    return { blob: it?.raster?.blob, model: it?.raster?.model, w: r?.width, h: r?.height };
  }, [SEG, SESSION, item.raster.blob]);
  assert.deepEqual(again, { blob: item.raster.blob, model: item.raster.model, w: item.raster.w, h: item.raster.h });
  await settled(page);
});

test('the GPU kernels the high quality added agree with the CPU: half weights, transposed convolution, nearest resize, broadcasts, patch softmax and sum', opts, async () => {
  const r = await ed.page.evaluate(async () => {
    const { Graph, node } = await import('/lab/engine/seg/ir.js'), { half } = await import('/lab/engine/seg/f16.js'), { runCpu } = await import('/lab/engine/seg/cpu.js'), { gpuRunner } = await import('/lab/engine/seg/gpu.js');
    const rnd = (n, s = 1) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 12.9898 + s) * 0.5);
    const g = new Graph(); g.input = 'x'; g.shapes.set('x', [4, 8, 8]);
    g.add(node('conv', ['x'], 'c', [8, 8, 8], { w: null, w16: Uint16Array.from(rnd(8 * 4 * 9, 1), half), b: null, b16: Uint16Array.from(rnd(8, 2), half), O: 8, I: 4, kh: 3, kw: 3, sh: 1, sw: 1, dh: 1, dw: 1, pt: 1, pl: 1, groups: 1, lo: 0 }));
    g.add(node('deconv', ['c'], 'd', [4, 16, 16], { O: 4, I: 8, groups: 1, kh: 2, kw: 2, sh: 2, sw: 2, w: rnd(4 * 8 * 4, 3), b: rnd(4, 4) }));
    g.add(node('resize', ['d'], 'n', [4, 24, 24], { nearest: true, mode: 'half' }));
    g.add(node('resize', ['n'], 'm', [4, 16, 16], { nearest: true, mode: 'asym' }));
    g.add(node('slice', ['m'], 's', [1, 16, 16], { c0: 2 }));
    g.add(node('add', ['m', 's'], 'a', [4, 16, 16], { bc: 'chan' }));
    g.add(node('psoftmax', ['a'], 'p', [4, 16, 16], { bh: 4, bw: 4 }));
    g.add(node('psum', ['a'], 'q', [4, 4, 4], { bh: 4, bw: 4 }));
    g.add(node('mul', ['p', 'q'], 'o', [4, 16, 16], { bc: 'tile' }));
    g.output = 'o';
    const x = rnd(4 * 64, 5), cpu = await runCpu(g, x);
    const a = await navigator.gpu.requestAdapter(), dev = await a.requestDevice(), run = gpuRunner(dev, g), gpu = await run.run(x);
    let worst = 0, big = 0; for (let i = 0; i < cpu.length; i++) { worst = Math.max(worst, Math.abs(cpu[i] - gpu[i])); big = Math.max(big, Math.abs(cpu[i])); }
    run.dispose(); dev.destroy();
    return { worst, big, n: gpu.length };
  });
  assert.equal(r.n, 4 * 16 * 16);
  assert.ok(r.big > 0.1 && r.worst < 1e-4 * (1 + r.big), `GPU and CPU differ by ${r.worst} (largest ${r.big})`);
});

// a figure (a head over a body, warm, shaded) before a soft blue-grey wall, as plain numbers for the page
const pic = (() => { const W = 320, H = 240, data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const head = Math.hypot(x - 160, y - 70) < 32, body = Math.abs(x - 160) < 55 && y > 104, n = ((x * 7 + y * 13) % 5) * 2, s = 1 - Math.abs(x - 160) / 160;
    data.set(head ? [220 * s + 20, 170 * s + 15, 140 * s, 255] : body ? [180 * s, 40, 50, 255] : [120 + n + y / 8, 135 + n + y / 8, 150 + n, 255], (y * W + x) * 4);
  }
  return { W, H, data: [...data] }; })();

test('the people network on WebGPU agrees with the CPU', opts, async () => {
  const r = await ed.page.evaluate(async ([SEG, pic]) => {
    const seg = await import(SEG), p = { width: pic.W, height: pic.H, data: new Uint8ClampedArray(pic.data) };
    await seg.ensure({ tier: 'high' }); await seg.setTier('high');
    const pg = await seg.people(p); seg.configure({ cpu: true }); const pc = await seg.people(p); seg.configure({ cpu: false });
    await seg.setTier('standard');
    let worst = 0; for (let i = 0; i < pg.raster.data.length; i++) worst = Math.max(worst, Math.abs(pg.raster.data[i] - pc.raster.data[i]));
    return { ms: [pg.ms, pc.ms], ways: [pg.net.id, pg.way, pc.way], worst };
  }, [SEG, pic]);
  console.log('people ms (webgpu, cpu):', r.ms);
  assert.deepEqual(r.ways, ['selfie-multiclass', 'webgpu', 'cpu']);
  assert.ok(r.worst <= 3, `the people network's GPU and CPU masks differ by ${r.worst}/255`);
});

// IS-Net is 160 billion multiply-adds: minutes on a software GPU, and over 15 on a loaded machine; SEG_HIGH=1 runs it
test('IS-Net on WebGPU finds a subject on a plain ground', { ...opts, skip: opts.skip || (!process.env.SEG_HIGH && 'SEG_HIGH=1: IS-Net on a software GPU is slow'), timeout: 3_600_000 }, async () => {
  const r = await ed.page.evaluate(async ([SEG, pic]) => {
    const seg = await import(SEG), { W, H } = pic, data = new Uint8ClampedArray(pic.data);
    await seg.ensure({ tier: 'high' }); await seg.setTier('high');
    const sub = await seg.subject({ width: W, height: H, data }); await seg.setTier('standard');
    let inside = 0, outside = 0, ni = 0, no = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = sub.raster.data[y * W + x]; if (Math.hypot(x - 160, y - 70) < 28 || (Math.abs(x - 160) < 50 && y > 110)) { inside += v; ni++; } else if (Math.abs(x - 160) > 80) { outside += v; no++; } }
    return { net: sub.net.id, way: sub.way, fallback: sub.fallback, inside: inside / ni, outside: outside / no, ms: sub.ms };
  }, [SEG, pic]);
  console.log('IS-Net ms (webgpu):', r.ms);
  assert.deepEqual([r.net, r.way, r.fallback], ['isnet-general', 'webgpu', '']);
  assert.ok(r.inside > 180 && r.outside < 40, `the figure ${r.inside.toFixed(0)}, the wall ${r.outside.toFixed(0)}`);
});
