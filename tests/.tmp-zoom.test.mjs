// What 100 % shows of a real photo (the owner, 2026-11-30, on a Galaxy with a 40 MP X-E5 RAF: "at 100 % both the full detail
// and Starfish pass look so bad … soft, with visible seams and blocks"). On the public CC0 X-E5 sample (tests/fixtures/
// sample-raf.mjs; skipped without it), in the real editor page on a phone's screen (412 × 915 at 2.625, touch, 4 GB said by
// navigator.deviceMemory), with Highlights, Shadows and Clarity on (the tools that read the tone mask), driven by touch:
// a double-tap to 100 %, a finger's pan away and back, a tone edit, Sharpening, Noise, and an edit made with a finger down.
// After each, once the zoom rests:
//  - the zoomed view is one whole picture: no seam energy at any period a tiling would leave (96, 32, 24, 8 pixels);
//  - shrunk three times it is the fitted photo's same place (an independent path: the editing copy's frame), block by
//    block: what 3e911de6 broke (full.js read the tone mask at the copy's scale from its top-left corner, so another part of
//    the photo's local tone lay over this one: a ghost of a building in the sky);
//  - it is the export path's render of the same region (a deep view: 32-bit, the exact colour maths) within the table's
//    error and the dither;
//  - its stage says 'full' (zoom-note.js), and while a finger is down no full-size layer is shown, one whole one coming back
//    after it lifts;
//  - its sharpness is within reach of the good release's (20290b67, measured the same way on this sample: numbers only).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { RAF, sampleRaf } from './fixtures/sample-raf.mjs';
import { until } from './fixtures/waits.mjs';
import { shellReady } from './helpers/editor.mjs';

const opts = { skip: process.env.SITE_URL ? 'local only (a software GPU)' : sampleRaf().why, timeout: 3_600_000 };
const S = '/photos/app/session.js', Z = '/photos/app/zoom.js';
// The good release's 100 % view of this sample with these edits, double-tapped at the same place on the same screen
// (20290b67, SwiftShader): its Laplacian variance (sharpness) at rest, then after Sharpening 90.
const OLD = { lap: 44.3, sharp: 63.5 };   // (3e911de6 gave 51.5 at rest: its ghost's edges, not detail; the fixed tree 44.3 and 63.4)
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

const luma = (px, w, h) => { const L = new Float32Array(w * h); for (let i = 0; i < w * h; i++) L[i] = 0.299 * px[4 * i] + 0.587 * px[4 * i + 1] + 0.114 * px[4 * i + 2]; return L; };
/** Laplacian variance: how much fine detail. */
function lapVar(L, w, h) { let s = 0, s2 = 0, n = 0; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, v = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]; s += v; s2 += v * v; n++; } return s2 / n - (s / n) ** 2; }
/** Seam energy at period P: the mean step across the strongest column (row) phase over the mean of all phases, less 1. */
function seam(L, w, h, P) {
  const fold = (n, m, at) => { const b = new Float64Array(P), c = new Float64Array(P); for (let i = 0; i < n - 1; i++) { let s = 0; for (let j = 0; j < m; j++) s += at(i, j); b[i % P] += s; c[i % P]++; } let tot = 0; for (let k = 0; k < P; k++) { b[k] /= c[k] || 1; tot += b[k]; } return Math.max(...b) / (tot / P) - 1; };
  return Math.max(fold(w, h, (x, y) => Math.abs(L[y * w + x + 1] - L[y * w + x])), fold(h, w, (y, x) => Math.abs(L[(y + 1) * w + x] - L[y * w + x])));
}

/** The shown full-size layer (the zoom's, laid over the photo): its pixels, size and the picture rectangle it holds; the
 * fitted photo's pixels over the same place, at the copy's scale; and the zoom's stage. */
const shown = (page) => page.evaluate(async ([S, Z]) => {
  const p = await import(S), z = await import(Z), c = [...document.querySelectorAll('canvas.zl')].filter((x) => x.style.display === 'block').at(-1);
  if (!c) return { stage: z.stage(), progress: z.progress() };
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)/.exec(c.style.transform), q = Number(m?.[3]);
  const X = Math.round(Number(m?.[1]) / q), Y = Math.round(Number(m?.[2]) / q);
  const px = Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
  const fx = Math.floor(X / 3), fy = Math.floor(Y / 3), fw = Math.floor(c.width / 3), fh = Math.floor(c.height / 3);
  const fit = Array.from(p.canvas.getContext('2d').getImageData(fx, fy, fw, fh).data);
  return { stage: z.stage(), progress: z.progress(), w: c.width, h: c.height, X, Y, px, fit, fw, fh };
}, [S, Z]);
/** The same picture rectangle by the export's path: a deep view (32-bit floats, the exact maths), as 8-bit sRGB. */
const exported = (page, X, Y, w, h) => page.evaluate(async ([S, X, Y, w, h]) => {
  const p = await import(S), v = await p.whole().view(w, h, null, true, true); let o = null;
  try { await p.alone(async () => { await p.settle(); await v.region(X, Y, w, h); o = Array.from(await v.halves(), (x) => Math.round(x / 257)); }); } finally { v.dispose(); }
  return o;
}, [S, X, Y, w, h]);
/** How far the view shrunk three times is from the fitted photo: the mean, and the worst 16 × 16 block's mean (levels). */
function againstFit(s) {
  const W = s.fw, H = s.fh, d = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let a = 0; for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const k = ((3 * y + j) * s.w + 3 * x + i) * 4; a += s.px[k] + s.px[k + 1] + s.px[k + 2]; }
    const k = (y * W + x) * 4; d[y * W + x] = a / 27 - (s.fit[k] + s.fit[k + 1] + s.fit[k + 2]) / 3;
  }
  let sum = 0, worst = 0;
  for (let by = 0; by + 16 <= H; by += 16) for (let bx = 0; bx + 16 <= W; bx += 16) { let b = 0; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) b += d[(by + y) * W + bx + x]; worst = Math.max(worst, Math.abs(b / 256)); }
  for (const v of d) sum += Math.abs(v);
  return { mean: sum / d.length, worst };
}

test('at 100 % on a phone, a real RAF\'s view is whole, seamless, the fitted photo\'s and the export\'s, after pans, edits and a finger', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, serviceWorkers: 'block' });
  await context.route('**/lab/engine/wgsl.js', (r) => r.fulfill({ status: 200, body: readFileSync(process.env.WGSL_FILE, 'utf8'), contentType: 'text/javascript' }));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 4, configurable: true }); try { localStorage.setItem('th.s.photos.neural', 'false'); } catch {} });
  await page.goto(`${base}/photos/?readback`, { waitUntil: 'load' });
  await shellReady(page);
  await page.evaluate(async ([S, b64]) => {
    const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    // on the classic pipeline on purpose: what is measured is the classic zoom's 100 % view (`whole().view`, zoom-note.js's
    // stage), which the render graph does not make (its own: tests/lab-flip-browser.test.mjs); on the graph `whole()` never comes
    const settings = await import('/photos/app/settings.js'); await settings.ready; await settings.set('render.pipeline', 'classic');
    const store = await import('/photos/app/store.js'); await store.add([new File([a], 'DSCF8509.RAF')], () => {});
    const p = await import(S); await p.open(store.photos()[0].id); (await import('/photos/app/bus.js')).emit('library:open', { id: (await import('/photos/app/session.js')).current().id });   // the shell goes to the editor (ui/shell/start.js)
  }, [S, readFileSync(RAF).toString('base64')]);
  const quiet = () => until(() => page.evaluate(async (S) => { const p = await import(S); return !!p.whole() && p.ready && !p.busy(); }, S), { timeout: 900_000, message: 'the photo is open, its full size in' });
  await quiet();
  const set = (v) => page.evaluate(async ([S, v]) => { const p = await import(S); p.setValues(v, Object.keys(v)[0], Object.keys(v)[0]); await new Promise((r) => setTimeout(r, 50)); while (p.busy()) await new Promise((r) => setTimeout(r, 20)); }, [S, v]);
  await set({ Shadows: 40, Highlights: -40, Clarity: 30 });
  const cdp = await context.newCDPSession(page); let t = Date.now() / 1000;
  const ev = (type, pts) => { t += 0.016; return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts, timestamp: t }); };
  const rested = () => until(() => page.evaluate(async ([S, Z]) => { const z = await import(Z), p = await import(S), i = z.info(); return i.pct >= 99 && i.rest && !p.busy() && z.stage() === 'full' && z.progress() === 1; }, [S, Z]), { timeout: 900_000, message: 'at rest at 100 %, its full detail shown' });
  const box = await page.evaluate(async (S) => { const r = (await import(S)).canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, S);
  const seen = {};
  const t0 = Date.now();
  const check = async (name) => {
    await page.waitForTimeout(400); await rested();
    console.log(`# ${name} at rest after ${Math.round((Date.now() - t0) / 1000)} s`);
    const s = await shown(page);
    assert.equal(s.stage, 'full', `${name}: the stage says full`);
    assert.ok(s.px, `${name}: a full-size layer shows`);
    const L = luma(s.px, s.w, s.h), seams = Object.fromEntries([96, 32, 24, 8].map((P) => [P, +seam(L, s.w, s.h, P).toFixed(3)])), fit = againstFit(s), lap = lapVar(L, s.w, s.h);
    seen[name] = { seams, fit: { mean: +fit.mean.toFixed(2), worst: +fit.worst.toFixed(2) }, lap: +lap.toFixed(1), size: [s.w, s.h] };
    console.log(`# ${name}: ${JSON.stringify(seen[name])}`);
    // (the sample's own window frames repeat; measured whole views stay under 0.25 at every period; against the fitted photo
    // the fixed tree measured mean 1.3 to 1.7 and worst block 3.8 to 5.2 levels, 3e911de6 a worst 32-pixel block of 29 against the release)
    for (const [P, v] of Object.entries(seams)) assert.ok(v < 0.3, `${name}: no seam at a ${P}-pixel period (${v})`);
    assert.ok(fit.mean < 4 && fit.worst < 8, `${name}: shrunk three times it is the fitted photo, block by block (mean ${fit.mean.toFixed(2)}, worst block ${fit.worst.toFixed(2)} levels)`);
    return s;
  };
  // 100 % by a double-tap
  for (let k = 0; k < 2; k++) { await ev('touchStart', [{ x: box.x + 30, y: box.y - 20 }]); await ev('touchEnd', []); await page.waitForTimeout(60); }
  const first = await check('zoom');
  // the export path's render of the same region: the same picture within the 65-point table's error and the dither
  const ex = await exported(page, first.X, first.Y, first.w, first.h);
  let sum = 0, n = 0; for (let i = 0; i < first.px.length; i++) { if (i % 4 === 3) continue; sum += Math.abs(first.px[i] - ex[i]); n++; }
  console.log(`# against the export path: mean ${(sum / n).toFixed(3)} levels`);
  assert.ok(sum / n < 1.5, `the view is the export's render of the region (mean ${(sum / n).toFixed(3)} levels apart)`);
  if (OLD.lap) assert.ok(seen.zoom.lap > OLD.lap * 0.85, `as sharp as the good release (${seen.zoom.lap} against ${OLD.lap})`);
  // a finger's pan away, and back
  const drag = async (x0, y0, x1, y1) => { await ev('touchStart', [{ x: x0, y: y0 }]); for (let i = 1; i <= 20; i++) { await ev('touchMove', [{ x: x0 + ((x1 - x0) * i) / 20, y: y0 + ((y1 - y0) * i) / 20 }]); await page.waitForTimeout(16); } for (let k = 0; k < 8; k++) await ev('touchMove', [{ x: x1, y: y1 }]); await page.waitForTimeout(120); await ev('touchEnd', []); };
  await drag(206, 500, 120, 420); await check('pan');
  await drag(120, 420, 206, 500); const back = await check('back');
  assert.deepEqual([back.X, back.Y], [first.X, first.Y], 'back where it was');
  assert.ok(back.px.every((v, i) => v === first.px[i]), 'and the same picture, to the last value');
  // a tone edit, Sharpening, Noise
  await set({ Exposure: 0.3 }); await check('tone');
  await set({ Sharpening: 90 }); await check('sharp');
  assert.ok(seen.sharp.lap > seen.tone.lap * 1.1, `Sharpening shows (${seen.tone.lap} → ${seen.sharp.lap})`);
  if (OLD.sharp) assert.ok(seen.sharp.lap > OLD.sharp * 0.85, `as sharp as the good release (${seen.sharp.lap} against ${OLD.sharp})`);
  await set({ Noise: 40 }); await check('noise');
  // an edit with a finger down (a draft): no full-size layer shows meanwhile, and a whole one comes back after it lifts,
  // the same picture as the edit made with no finger down
  await ev('touchStart', [{ x: box.x, y: box.y }]);   // (on the photo, held still: no pan, no tap that lands on a control)
  const during = await page.evaluate(async ([S, Z]) => {
    const p = await import(S), z = await import(Z);
    p.setValues({ Exposure: 0.1 }, 'Exposure', 'Exposure'); await new Promise((r) => setTimeout(r, 600));
    return { drafting: p.drafting(), stage: z.stage(), layer: [...document.querySelectorAll('canvas.zl')].some((c) => c.style.display === 'block') };
  }, [S, Z]);
  assert.deepEqual(during, { drafting: true, stage: 'preview', layer: false }, 'while the finger is down the copy shows, no full-size layer');
  await ev('touchEnd', []);
  const lifted = await check('lifted');
  await set({ Exposure: 0.3 }); await check('again');
  await set({ Exposure: 0.1 }); const whole = await check('whole');
  assert.ok(lifted.px.every((v, i) => v === whole.px[i]), 'after the finger lifts the view is the one an edit with no finger down makes');
  const timings = await page.evaluate(() => JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((x) => x.kind === 'detail' && !x.left));
  assert.ok(timings.length > 0 && timings.every((x) => x.stage === 'full'), `the timings name the stage (${JSON.stringify(timings.map((x) => x.stage))})`);
  assert.deepEqual(errors, []);
  await context.close();
});
