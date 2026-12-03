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

// A run never waits for ever (2026-12-02: LaMa right after SAM in one page never answered): one past its time stops the
// worker and fails with a TimeoutError, and the next run starts the worker again and answers.
test('a run past its time fails with a TimeoutError; the next one, after it, answers', opts, async () => {
  const r = await ed.page.evaluate(async (SEG) => {
    const seg = await import(SEG), W = 128, H = 128, data = new Uint8ClampedArray(W * H * 4).fill(128), hole = new Float32Array(W * H);
    for (let i = 0; i < W * 20; i++) hole[W * 50 + i] = 1;
    await seg.downloadNet(seg.BEST.find((n) => n.id === 'lama'));
    const late = await seg.fill({ width: W, height: H, data: data.slice() }, hole, { timeout: 30 }).then(() => 'answered', (e) => `${e.name}: ${e.message}`);
    const next = await seg.fill({ width: W, height: H, data }, hole);
    return { late, next: next.rgb.length };
  }, SEG);
  assert.match(r.late, /^TimeoutError: LaMa did not answer in \d+ (minutes|seconds) and was stopped$/);
  assert.equal(r.next, 3 * 128 * 128);
});

test('Remove: a brushed stroke is filled by LaMa, kept as the spot\'s patch, drawn by the warp, and the same after a reload', opts, async () => {
  const { openPhoto } = await import('./helpers/editor.mjs');
  const { sample, photoRect, swipe, saved, until, settled, shot } = await import('./helpers/layers.mjs');
  const e = await opened(s.browser, s.base, { tab: 'retouch', photo: { name: 'IMG_0302.jpg', w: 900, h: 600 } }), page = e.page;
  await page.evaluate(async (SEG) => { const seg = await import(SEG); await seg.downloadNet(seg.BEST.find((n) => n.id === 'lama')); }, SEG);
  await page.click('.ly-seg-key:has-text("Remove")');
  await page.waitForSelector('.ly-seg[aria-label="Remove region"] .ly-seg-key.on:has-text("Brush")');
  const r = await photoRect(page), A = [0.3, 0.5], B = [0.5, 0.5], M = [0.4, 0.5], px = (p) => [r.left + r.width * p[0], r.top + r.height * p[1]];
  const [m0] = await sample(page, [M]);
  const a = px(A), b = px(B);
  await swipe(e.cdp, Array.from({ length: 16 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / 15, a[1]]));
  await until(async () => (await saved(page)).spots[0]?.patch?.blob, { timeout: 1_800_000, message: 'the stroke was filled' });
  const sp = (await saved(page)).spots[0];
  assert.equal(sp.tool, 'Remove');
  assert.match(sp.patch.model, /^lama@[0-9a-f]{8}$/);
  assert.ok(sp.patch.rect[2] > sp.patch.rect[0] && sp.patch.rect[3] > sp.patch.rect[1], `a sensor rectangle: ${sp.patch.rect}`);
  await settled(page);
  const [m1] = await sample(page, [M]);
  assert.ok(m1.every((v) => v > 5 && v < 250), `a fill, not a hole: ${m1}`);
  await shot(page, 'remove-stroke');
  // the page made again from what is kept: the patch read back from this phone, the photo the same
  await page.reload(); await openPhoto(page, e.id, 'retouch'); await settled(page);
  await until(async () => { const [m2] = await sample(page, [M]); return m2.every((v, k) => Math.abs(v - m1[k]) < 3); }, { timeout: 60_000, message: 'the kept patch is drawn after a reload' });
  console.log('Remove: before', m0.map(Math.round), 'after', m1.map(Math.round));
  assert.deepEqual(e.errors.filter((x) => !/WebGPU|powerPreference/.test(x)), []);
  await page.context().close();
});

test('Settings › Storage lists every model with its size, licence and what it enables; Download shows progress, then Delete', opts, async () => {
  const r = await ed.page.evaluate(async (SEG) => {
    const seg = await import(SEG), card = seg.modelsCard(); document.body.append(card);
    const rows = async () => { for (let i = 0; i < 400 && card.querySelectorAll('[data-model-row]').length < seg.ALL.length; i++) await new Promise((r) => setTimeout(r, 25)); return [...card.querySelectorAll('[data-model-row]')]; };
    const all = await rows(), text = all.map((x) => x.textContent);
    await seg.dropNet(seg.BEST.find((n) => n.id === 'rfdetr-base'));
    const again = seg.modelsCard(); card.replaceWith(again);
    for (let i = 0; i < 400 && !again.querySelector('[data-model="rfdetr-base"]'); i++) await new Promise((r) => setTimeout(r, 25));
    const key = again.querySelector('[data-model="rfdetr-base"]'), was = key.textContent; key.click();
    const seen = new Set();
    for (let i = 0; i < 24000; i++) { const k = again.querySelector('[data-model="rfdetr-base"]'); seen.add(k?.textContent); if (k?.textContent === 'Delete') break; await new Promise((r) => setTimeout(r, 25)); }
    return { n: all.length, total: seg.ALL.length, text, was, seen: [...seen], has: await seg.hasNet(seg.BEST.find((n) => n.id === 'rfdetr-base')) };
  }, SEG);
  assert.equal(r.n, r.total);
  for (const t of r.text) assert.match(t, /\d+\.\d MB/);
  assert.ok(r.text.some((t) => /SAM 2\.1.*Apache-2\.0/s.test(t) && /tap/i.test(t)), r.text.join('\n'));
  assert.ok(r.text.some((t) => /Face parsing.*non-commercial/s.test(t)), 'the face parser says its licence is non-commercial');
  assert.equal(r.was, 'Download');
  assert.ok(r.seen.some((x) => /^\d+%$/.test(x)), `progress was shown: ${r.seen}`);
  assert.ok(r.has, 'downloaded');
});

test('Object: tap to select in the Layers tab, a live preview, then a layer recording its taps', opts, async () => {
  const { tap, photoRect, layersNow, until } = await import('./helpers/layers.mjs');
  const e = await opened(s.browser, s.base, { photo: { name: 'IMG_0303.jpg', w: 900, h: 600 } }), page = e.page;
  await page.evaluate(async (SEG) => { const seg = await import(SEG); await seg.downloadNet(seg.BEST.find((n) => n.id === 'sam2.1-small')); }, SEG);   // (a new context: its own cache)
  await page.evaluate(() => import('/photos/ui/layers/pick.js').then((p) => p.start()));
  await page.waitForSelector('.ly-pick-bar');
  await until(async () => /Tap the object/.test(await page.locator('.ly-pick-say').textContent()), { timeout: 900_000, message: 'the photo was encoded' });
  const r = await photoRect(page);
  await tap(e.cdp, [r.left + r.width * 0.31, r.top + r.height * 0.5]);
  await until(async () => /Selected/.test(await page.locator('.ly-pick-say').textContent()), { timeout: 300_000, message: 'a preview' });
  const tinted = await page.evaluate(() => { const c = document.querySelector('[data-overlay="pick"] canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n / (d.length / 4); });
  assert.ok(tinted > 0.001 && tinted < 0.9, `the preview tints part of the photo: ${tinted}`);
  await page.click('.ly-pick-bar button:has-text("Done")');
  await until(async () => (await layersNow(page)).some((l) => l.mask?.items?.[0]?.raster?.source?.kind === 'object'), { timeout: 300_000, message: 'an Object layer' });
  const l = (await layersNow(page)).find((x) => x.mask.items[0].raster?.source?.kind === 'object'), src = l.mask.items[0].raster.source;
  assert.equal(src.taps.length, 1); assert.equal(src.taps[0].add, true);
  assert.match(l.mask.items[0].raster.model, /^sam2\.1-small@/);
  assert.equal(await page.locator('.ly-pick-bar').count(), 0);
  await page.context().close();
});

// Face skin is the face, not a hand held to it: the face parser calls a hand's skin face skin, so it is kept only where the
// people network also sees face. A public CC0 photo (face-cup.jpg: a woman drinking from a cup, both hands before her
// mouth; TH_TRUTH's public-masks folder, never in this repository), so this skips where that folder is not.
const cup = await readFile(`${process.env.TH_TRUTH || '/home/user/th-truth'}/public-masks/face-cup.jpg`).catch(() => null);
test('Face skin: the forehead and cheeks are in it, the hands held before the face are not', { ...opts, skip: opts.skip || (!cup && 'the public test photos are not here (th-truth/public-masks)') }, async () => {
  const r = await ed.page.evaluate(async ([SEG, b64]) => {
    const seg = await import(SEG), bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
    const pic = { width: bmp.width, height: bmp.height, data: x.getImageData(0, 0, bmp.width, bmp.height).data };
    for (const n of [seg.NETS.find((m) => /selfie/.test(m.id)), seg.BEST.find((m) => m.id === 'face-parsing')]) if (!(await seg.hasNet(n))) await seg.downloadNet(n);
    const m = await seg.people(pic, { part: 'face' });
    if (!m) return null;
    // the mean of the mask in a small box round a place (fractions of the picture)
    const at = (u, v) => { const R = m.raster, cx = Math.round(u * R.width), cy = Math.round(v * R.height), d = Math.max(2, Math.round(R.width / 80)); let s = 0, k = 0; for (let y = cy - d; y <= cy + d; y++) for (let x = cx - d; x <= cx + d; x++) { s += R.data[y * R.width + x]; k++; } return Math.round(s / k); };
    return { model: m.label, forehead: at(0.55, 0.13), cheek: at(0.42, 0.40), fingers: at(0.64, 0.60), ring: at(0.32, 0.64), knuckles: at(0.72, 0.55) };
  }, [SEG, cup.toString('base64')]);
  assert.ok(r, 'a face skin mask');
  console.log('face skin:', r);
  assert.match(r.model, /^face-parsing@/);
  assert.ok(r.forehead > 180 && r.cheek > 150, `the face is in it: ${JSON.stringify(r)}`);
  assert.ok(r.fingers < 60 && r.ring < 60 && r.knuckles < 60, `the hands are not: ${JSON.stringify(r)}`);
});

// The iris and the white of the eye by MediaPipe's face landmarks (best.js IRIS): the eye (the face parser's) inside or
// outside each iris's circle. On the same public photo: the irises' middles are iris and not white; a point between each
// iris and the eye's outer corner is white and not iris; the forehead is neither. (Places from the landmarks, measured once.)
test('Iris and sclera: the face landmarks\' iris circles split the eye', { ...opts, skip: opts.skip || (!cup && 'the public test photos are not here (th-truth/public-masks)') }, async () => {
  const r = await ed.page.evaluate(async ([SEG, b64]) => {
    const seg = await import(SEG), bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
    const pic = { width: bmp.width, height: bmp.height, data: x.getImageData(0, 0, bmp.width, bmp.height).data };
    for (const n of [seg.NETS.find((m) => /selfie/.test(m.id)), seg.BEST.find((m) => m.id === 'face-parsing')]) if (!(await seg.hasNet(n))) await seg.downloadNet(n);
    const at = (m, u, v) => { const R = m.raster, cx = Math.round(u * R.width), cy = Math.round(v * R.height); let s = 0, k = 0; for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) { s += R.data[y * R.width + x]; k++; } return Math.round(s / k); };
    const out = {};
    for (const part of ['iris', 'sclera']) {
      const m = await seg.people(pic, { part });
      out[part] = { model: m.label, irisL: at(m, 0.4391, 0.3088), irisR: at(m, 0.6403, 0.3059), whiteL: at(m, 0.4118, 0.3079), whiteR: at(m, 0.6683, 0.3035), forehead: at(m, 0.55, 0.13), w: m.raster.width, h: m.raster.height, data: Array.from(m.raster.data) };
    }
    return out;
  }, [SEG, cup.toString('base64')]);
  if (process.env.SEG_SHOTS) for (const k of ['iris', 'sclera']) await import('node:fs').then((fs) => fs.writeFileSync(`${process.env.SEG_SHOTS}/face-cup-${k}-${r[k].w}x${r[k].h}.u8`, Buffer.from(r[k].data)));
  const show = (o) => JSON.stringify({ ...o, data: undefined });
  console.log('iris:', show(r.iris), 'sclera:', show(r.sclera));
  assert.ok(r.iris.irisL > 150 && r.iris.irisR > 150, `the irises: ${show(r.iris)}`);
  assert.ok(r.iris.whiteL < 80 && r.iris.whiteR < 80 && r.iris.forehead < 30, `not the whites: ${show(r.iris)}`);
  assert.ok(r.sclera.whiteL > 100 && r.sclera.whiteR > 100, `the whites: ${show(r.sclera)}`);
  assert.ok(r.sclera.irisL < 60 && r.sclera.irisR < 60 && r.sclera.forehead < 30, `not the irises: ${show(r.sclera)}`);
});
