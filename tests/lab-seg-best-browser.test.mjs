// The best quality's networks (frontend/lab/engine/seg/best.js) through ONNX Runtime Web in the segmentation worker,
// in headless Chromium on a software WebGPU: the runtime loads from this phone's kept copies (no other host, the
// editor's CSP unchanged); SAM 2.1 encodes a picture once and selects the object under a tap, a second tap with minus
// takes part away; LaMa fills a hole with what surrounds it. Skips when scripts/seg-model.mjs has not fetched them.
// BiRefNet, the face parser and RF-DETR are each minutes on a software GPU: SEG_BEST=1 runs them too.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, opened } from './helpers/layers.mjs';
import { BEST, RUNTIME } from '../frontend/lab/engine/seg/best.js';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const here = async (f) => { try { const b = await readFile(new URL(`../frontend/lab/engine/seg/models/${f.file}`, import.meta.url)); return b.length === f.bytes && createHash('sha256').update(b).digest('hex') === f.sha256; } catch { return false; } };
const have = (await Promise.all([...RUNTIME, ...BEST.flatMap((n) => n.assets)].map(here))).every(Boolean);
const opts = { skip: (process.env.SITE_URL && 'local only (a software GPU)') || (!have && 'the best networks are not fetched (node scripts/seg-model.mjs)'), timeout: 3_600_000 };
const SEG = '/lab/engine/seg/index.js';
let s, ed;
before(async () => { if (opts.skip) return; s = await start(); ed = await opened(s.browser, s.base, { photo: { name: 'IMG_0301.jpg', w: 900, h: 600 } }); });
after(async () => { await s?.browser.close(); s?.server.close(); });

// two discs on a ground: the left warm, the right cool
const pic = (() => { const W = 320, H = 240, data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const n = ((x * 7 + y * 13) % 5) * 3, a = Math.hypot(x - 100, y - 120) < 45, b = Math.hypot(x - 230, y - 120) < 40;
    data.set(a ? [220, 120 + n, 60, 255] : b ? [60, 110, 210 + n, 255] : [150 + n, 150 + n, 140 + n, 255], (y * W + x) * 4); }
  return { W, H, data: [...data] }; })();

test('SAM 2.1: one encoding, a tap selects the disc under it, and a minus tap on the other leaves it out', opts, async () => {
  const r = await ed.page.evaluate(async ([SEG, pic]) => {
    const seg = await import(SEG), p = { width: pic.W, height: pic.H, data: new Uint8ClampedArray(pic.data) };
    const d0 = performance.now(); await seg.downloadNet(seg.BEST.find((n) => n.id === 'sam2.1-small')); const dl = performance.now() - d0;
    const t0 = performance.now(), emb = await seg.encode(p), enc = performance.now() - t0;
    const one = await seg.select(p, emb, [{ u: 100 / 320, v: 0.5, add: true }]);
    const two = await seg.select(p, emb, [{ u: 100 / 320, v: 0.5, add: true }, { u: 230 / 320, v: 0.5, add: false }]);
    const at = (m, x, y) => m.raster.data[Math.round((y / 240) * m.raster.height) * m.raster.width + Math.round((x / 320) * m.raster.width)];
    return { dl, enc, way: one.way, sizes: [emb.e0.length, emb.e1.length, emb.e2.length], one: [at(one, 100, 120), at(one, 230, 120), at(one, 300, 20)], two: [at(two, 100, 120), at(two, 230, 120)], ms: [one.ms, two.ms], label: one.label };
  }, [SEG, pic]);
  console.log('SAM: encode', Math.round(r.enc), 'ms; decode', r.ms, r.way);
  assert.deepEqual(r.sizes, [32 * 256 * 256, 64 * 128 * 128, 256 * 64 * 64]);
  assert.ok(r.one[0] > 200 && r.one[1] < 40 && r.one[2] < 40, `the tapped disc only: ${r.one}`);
  assert.ok(r.two[0] > 200 && r.two[1] < 40, `${r.two}`);
  assert.match(r.label, /^sam2\.1-small@[0-9a-f]{8}$/);
});

test('LaMa fills a hole in a striped wall with stripes', opts, async () => {
  const r = await ed.page.evaluate(async (SEG) => {
    const seg = await import(SEG), W = 256, H = 256, data = new Uint8ClampedArray(W * H * 4), hole = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = Math.floor(x / 16) % 2 ? 200 : 60; data.set([v, v, v, 255], (y * W + x) * 4); if (Math.hypot(x - 128, y - 128) < 40) { hole[y * W + x] = 1; data.set([255, 0, 255, 255], (y * W + x) * 4); } }
    await seg.downloadNet(seg.BEST.find((n) => n.id === 'lama'));
    const f = await seg.fill({ width: W, height: H, data }, hole);
    // inside the hole: the stripes come back (light where the stripe is light), and no magenta
    let agree = 0, n = 0, magenta = 0;
    for (let y = 100; y < 156; y += 2) for (let x = 100; x < 156; x += 2) { const i = y * W + x; if (!hole[i]) continue; const g = f.rgb[W * H + i], want = Math.floor(x / 16) % 2 ? 200 : 60; if (Math.abs(g - want) < 50) agree++; if (f.rgb[i] - g > 80) magenta++; n++; }
    return { agree: agree / n, magenta, ms: f.ms, way: f.way };
  }, SEG);
  console.log('LaMa', r.ms, 'ms', r.way);
  assert.ok(r.agree > 0.8 && r.magenta === 0, `stripes ${r.agree}, magenta ${r.magenta}`);
});
