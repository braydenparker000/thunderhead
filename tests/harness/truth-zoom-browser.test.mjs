// The truth harness's check (docs/engineering/TRUTH.md), a harness check, not part of `npm test` or CI's slow suite since
// 2026-12-02: its three cases take six minutes and more each on a software GPU, past a slow-suite part's twenty (CI's part 4
// was cancelled in it). Run by hand: `npm run test:harness` (CHROMIUM_PATH as for the browser tests). It checks the real CC0 X-E5 sample (tests/fixtures/sample-raf.mjs; skipped
// without it) opened in the real editor, with the area tools that read the tone mask moved (Highlights, Shadows, Clarity,
// Texture), and zoomed to 100 % at a detailed place by a double tap, as the owner does. Classic ("Full detail") only: a
// software GPU takes many minutes for Starfish at 100 %. And the same at 100 % through the render graph (the default pipeline,
// docs/design/EDITOR-ARCHITECTURE.md §9.1), plus its colour against the classic pipeline's within the measured gate. Each check reads the zoomed view's own canvas, never a screenshot:
//  (a) no seams beyond the last good release's at that place (tile-sized periods), after the zoom, after a pan away and
//      back (which must give the same picture), and after a tone edit while zoomed;
//  (b) what shows at 100 % is what exports: the export's path (a deep view) of the same rectangle equals it within dither;
//  (c) its sharpness is within a small tolerance of the last good release's (scripts/truth/golden-xe5-8509.json: numbers
//      only, measured by scripts/truth/render.mjs on commit 20290b67);
//  (d) averaged down, it agrees with the fitted picture at that place as well as the release's did (a full-size view
//      that reads the tone mask from the wrong place shows a ghost of elsewhere, as 3e911de6 did; sharpness and seams miss it).
// And the same on the path a phone takes after a GPU reset, where the 100 % view is drawn in tiles (the second test).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { sampleRaf } from '../fixtures/sample-raf.mjs';
import { canvasPng, detailCanvas, drag, exportRegion, launch, openRaf, quiet, setValues, settled, site, until, zoomTo } from '../../scripts/truth/page.mjs';
import { agreesWithFitted, blockiness, crop, diff, seams, sharpness } from '../../frontend/lab/selftest/metrics.js';
import { labOf, de2000 } from '../../frontend/lab/engine/graph/verify.js';

/** The comparison's noise floor and the gate (scripts/truth/gate.json: numbers only, measured by scripts/truth/render.mjs). */
const GATE = JSON.parse(readFileSync(new URL('../../scripts/truth/gate.json', import.meta.url), 'utf8'));

const GOLD = JSON.parse(readFileSync(new URL('../../scripts/truth/golden-xe5-8509.json', import.meta.url), 'utf8'));
const opts = { skip: process.env.SITE_URL ? 'local only (a software GPU)' : sampleRaf().why, timeout: 2_400_000 };
// SHARP: against the last good release's picture (20290b67, 84.2), never softer than 0.9 of it (the softness guard, never loosened). The
// upper bound is only a guard against gross over-sharpening or halos: the rendering is meant to be better than that
// release's, not equal to it (2026-12-03: rebuilt NR ×1.18; 2026-12-09: updated classic demosaic/deconv measured 129.9 / 84.2 = ×1.542
// with graph 123.0 / 84.2 = ×1.461, seams lower at 0.0224 vs 0.0348, ΔE mean 0.440), so the upper guard sits at 1.7.
const PERIODS = ['96', '32', '16'], SEAM_ROOM = 0.1, SHARP = [0.9, 1.7], DITHER = { mean: 1.0, max: 12 }, SIDE = 512;
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  ({ server, base } = await site(process.env.TRUTH_ROOT || new URL('../..', import.meta.url).pathname));   // TRUTH_ROOT: another checkout's site, to see the check fail on a known-bad build
  browser = await launch();
});
after(async () => { await browser?.close(); server?.close(); });

/** A canvas read as pixels, with the sensor rectangle it holds. @param {any} c */
const pixels = async (c) => { const { data, info } = await sharp(Buffer.from(c.png, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: new Uint8ClampedArray(data), width: info.width, height: info.height }; };
/** The middle SIDE × SIDE of a capture and where it lies on the sensor. @param {any} c */
async function middle(c) {
  const im = await pixels(c), x = (im.width - SIDE) >> 1, y = (im.height - SIDE) >> 1;
  return { im: crop(im, x, y, SIDE, SIDE), X: c.at.X + x, Y: c.at.Y + y, whole: im, at: c.at };
}
const seamsOver = (/** @type {any} */ m, /** @type {string} */ when, gold = GOLD, periods = PERIODS) => {
  const s = blockiness(m.im, m.X, m.Y);
  for (const p of periods) assert.ok(s[p] <= gold.seams[p] + SEAM_ROOM, `${when}: seams at ${p} px ${s[p]} against the release's ${gold.seams[p]} (+${SEAM_ROOM})`);
  return s;
};

test('at 100 % (classic): no seams, the same after a pan back, what shows is what exports, as sharp as the last good release and true to the fitted picture', opts, async () => {
  const { context, page, errors } = await openRaf(browser, base, sampleRaf().file, { dpr: GOLD.dpr, neural: false, pipeline: 'classic' });
  try {
    await setValues(page, GOLD.edit);
    await until(() => quiet(page), 600_000, 'the edit is drawn');
    const fit = await pixels(await canvasPng(page, 'fitted')), sensorW = (await page.evaluate(async () => (await import('/photos/app/session.js')).shape()[0]));
    await zoomTo(page, GOLD.point.u, GOLD.point.v); await settled(page, false);
    const first = await middle(await canvasPng(page, 'live'));
    const report = { seams: seamsOver(first, 'after the zoom'), sharp: sharpness(first.im).lapVar, agree: agreesWithFitted(first.whole, first.at.X, first.at.Y, fit, sensorW) };
    console.log(`# zoomed: ${JSON.stringify(report)}; the release: ${JSON.stringify({ seams: GOLD.seams, sharp: GOLD.sharp, agree: GOLD.agree })}`);
    // (c) as sharp as the release, within a tolerance
    const ratio = report.sharp / GOLD.sharp;
    assert.ok(ratio >= SHARP[0] && ratio <= SHARP[1], `sharpness ${report.sharp.toFixed(1)} is ×${ratio.toFixed(3)} the release's ${GOLD.sharp} (allowed ${SHARP})`);
    // (d) true to the fitted picture at low frequencies, as the release was
    assert.ok(report.agree.mean <= GOLD.agree.mean + 1.5 && report.agree.p99 <= GOLD.agree.p99 + 6, `against the fitted picture: mean ${report.agree.mean}, p99 ${report.agree.p99} (the release: ${GOLD.agree.mean}, ${GOLD.agree.p99})`);
    // (b) what shows is what exports
    const ex = await pixels(await exportRegion(page, first.X, first.Y, SIDE, SIDE)), d = diff(first.im, ex);
    console.log(`# 100 % against the export's path: mean ${d.mean.toFixed(3)}, max ${d.max}, PSNR ${d.psnr.toFixed(1)} dB`);
    assert.ok(d.mean <= DITHER.mean && d.max <= DITHER.max, `the 100 % view is what exports, within dither (mean ${d.mean.toFixed(3)} ≤ ${DITHER.mean}, max ${d.max} ≤ ${DITHER.max})`);
    // (a) after a pan away and back: the same picture, no seams
    await drag(page, 300, 0); await settled(page, false); await drag(page, -300, 0); await settled(page, false);
    const back = await middle(await canvasPng(page, 'live'));
    seamsOver(back, 'after a pan away and back');
    if (back.X === first.X && back.Y === first.Y) { const b = diff(first.im, back.im); assert.ok(b.mean <= 0.5 && b.max <= 8, `panned back, the same picture (mean ${b.mean.toFixed(3)}, max ${b.max})`); }
    // (a) after a tone edit while zoomed
    await setValues(page, { Exposure: (GOLD.edit.Exposure || 0) + 0.5 }); await settled(page, false);
    seamsOver(await middle(await canvasPng(page, 'live')), 'after a tone edit while zoomed');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

// After a GPU reset (engine/gentle.js) the 100 % view is drawn as several regions laid side by side (app/zoom-tiles.js): the
// phone's path where 3e911de6 showed hard seams and blocks (each region read the tone mask from a different wrong place).
test('at 100 % drawn in tiles, as after a GPU reset: no seams at their edges, as sharp as the release, true to the fitted picture', opts, async () => {
  const gold = GOLD.tiled;
  const { context, page, errors } = await openRaf(browser, base, sampleRaf().file, { dpr: GOLD.dpr, neural: false, gentle: gold.gentle, pipeline: 'classic' });
  try {
    await setValues(page, GOLD.edit);
    await until(() => quiet(page), 600_000, 'the edit is drawn');
    const fit = await pixels(await canvasPng(page, 'fitted')), sensorW = await page.evaluate(async () => (await import('/photos/app/session.js')).shape()[0]);
    await zoomTo(page, GOLD.point.u, GOLD.point.v); await settled(page, false);
    assert.equal(await detailCanvas(page), 'still', 'drawn in tiles');
    const view = await middle(await canvasPng(page, 'still'));
    const r = { seams: seamsOver(view, 'in tiles', gold), sharp: sharpness(view.im).lapVar, agree: agreesWithFitted(view.whole, view.at.X, view.at.Y, fit, sensorW) };
    console.log(`# in tiles: ${JSON.stringify(r)}; the release: ${JSON.stringify({ seams: gold.seams, sharp: gold.sharp, agree: gold.agree })}`);
    const ratio = r.sharp / gold.sharp;
    assert.ok(ratio >= SHARP[0] && ratio <= SHARP[1], `in tiles, sharpness ${r.sharp.toFixed(1)} is ×${ratio.toFixed(3)} the release's ${gold.sharp} (allowed ${SHARP})`);
    assert.ok(r.agree.mean <= gold.agree.mean + 1.5 && r.agree.p99 <= gold.agree.p99 + 6, `in tiles, against the fitted picture: mean ${r.agree.mean}, p99 ${r.agree.p99} (the release: ${gold.agree.mean}, ${gold.agree.p99})`);
    const ex = await pixels(await exportRegion(page, view.X, view.Y, SIDE, SIDE)), d = diff(view.im, ex);
    assert.ok(d.mean <= DITHER.mean && d.max <= DITHER.max, `in tiles, the 100 % view is what exports (mean ${d.mean.toFixed(3)}, max ${d.max})`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});


/** Mean and largest ΔE2000 of two images of the same size. @param {{ data: ArrayLike<number> }} a @param {{ data: ArrayLike<number> }} b */
function deltaE(a, b) {
  let s = 0, n = 0, most = 0;
  for (let i = 0; i < a.data.length; i += 4) { const d = de2000(labOf(a.data[i], a.data[i + 1], a.data[i + 2]), labOf(b.data[i], b.data[i + 1], b.data[i + 2])); s += d; n++; most = Math.max(most, d); }
  return { mean: s / n, max: most };
}
const unb64 = (/** @type {string} */ s, /** @type {number} */ w, /** @type {number} */ h) => ({ data: new Uint8ClampedArray(Buffer.from(s, 'base64')), width: w, height: h });

// The render graph's 100 % view (ui/viewer/graph-draw.js: the viewport's complete layer), read from the viewport itself.
test('at 100 % (graph): no seams, what shows is what exports, as sharp as the release, true to the fitted picture, and the classic pipeline\'s colour within the gate', opts, async () => {
  const { context, page, errors } = await openRaf(browser, base, sampleRaf().file, { dpr: GOLD.dpr, neural: false, pipeline: 'graph' });
  try {
    await page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.set('render.starfish', 'off'); });   // (Full: Starfish on a software GPU takes many minutes)
    await setValues(page, GOLD.edit);
    const g = await page.evaluate(async ([u, v, SIDE]) => {
      const S = await import('/photos/app/session.js'), Z = await import('/photos/app/zoom.js'), D = await import('/photos/ui/viewer/deps.js'), E = await import('/photos/app/session/edit.js'), G = await import('/lab/engine/graph/grid.js');
      const b64 = (/** @type {Uint8ClampedArray} */ d) => { let t = ''; for (let i = 0; i < d.length; i += 32768) t += String.fromCharCode(...d.subarray(i, i + 32768)); return btoa(t); };
      if (S.pipeline() !== 'graph') throw new Error(`not on the graph: ${S.pipelineNote()}`);
      const ph = S.photo(), fit = await ph.render({ edit: E.edit(), region: 'all', level: 1, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      Z.centreOn(Z.state().full, u, v);
      const vp = /** @type {any} */ (D.drawer()).viewport(), t0 = performance.now();
      for (;;) { const s = vp.stage(); if (vp.layer?.level === 0 && s.shown === 'full' && !s.making && Z.info().rest && vp.layer.edit === S.shownEdit()) break; if (performance.now() - t0 > 1_200_000) throw new Error(`100 % never reached Full: ${JSON.stringify(s)}`); await new Promise((r) => setTimeout(r, 100)); }
      const l = vp.layer, im = await vp.readback(), x0 = (l.rect.w - SIDE) >> 1, y0 = (l.rect.h - SIDE) >> 1, X = l.rect.x + x0, Y = l.rect.y + y0;
      const ex = await ph.render({ edit: l.edit, region: { x: X, y: Y, w: SIDE, h: SIDE }, level: 0, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false } }), h = /** @type {Uint16Array} */ (ex.pixels);
      const e8 = new Uint8ClampedArray(SIDE * SIDE * 4); for (let i = 0; i < SIDE * SIDE; i++) { for (let c = 0; c < 3; c++) e8[i * 4 + c] = Math.round(h[i * 4 + c] / 257); e8[i * 4 + 3] = 255; }
      return { whole: b64(im.data), w: l.rect.w, h: l.rect.h, X: l.rect.x, Y: l.rect.y, mx: X, my: Y, fit: b64(new Uint8ClampedArray(fit.words.buffer, fit.words.byteOffset, fit.words.byteLength)), fw: fit.rect.w, fh: fit.rect.h, sensorW: ph.size(l.edit, 0)[0], so: G.sensorOrigin(ph.meta.phase), ex: b64(e8), q: Z.state().f.fw / ph.size(l.edit, 0)[0], id: S.current()?.id };
    }, /** @type {const} */ ([GOLD.point.u, GOLD.point.v, SIDE]));
    const whole = unb64(g.whole, g.w, g.h), im = crop(whole, g.mx - g.X, g.my - g.Y, SIDE, SIDE), m = { im, X: g.mx, Y: g.my };
    // seams on the graph's own grids (picture tiles of 256 from the origin, sensor tiles of 240 from the pattern's): a seam makes
    // the grid's line the strongest step of its period on an axis. (The release's 96 px score is its own tiles' period: on this
    // facade it follows where its window lines fall, 0.55 to 0.94 as the window moves on one seamless graph picture, 2026-12-02.)
    for (const [p, o] of /** @type {[number, number[]][]} */ ([[256, [0, 0]], [240, g.so]])) {
      const r = seams(whole, p, g.X - o[0], g.Y - o[1]), near = (/** @type {number} */ q) => Math.min(q, p - q) <= 1;
      assert.ok(!near(r.cols.phase) && !near(r.rows.phase), `graph: a seam on its ${p} px grid (the strongest step of that period at phase ${r.cols.phase}, ${r.rows.phase})`);
    }
    if (process.env.TRUTH_DUMP) await sharp(Buffer.from(whole.data.buffer), { raw: { width: whole.width, height: whole.height, channels: 4 } }).png().toFile(`${process.env.TRUTH_DUMP}/graph-100-${g.X}-${g.Y}.png`);
    if (process.env.TRUTH_DUMP) { const f = unb64(g.fit, g.fw, g.fh); await sharp(Buffer.from(f.data.buffer), { raw: { width: f.width, height: f.height, channels: 4 } }).png().toFile(`${process.env.TRUTH_DUMP}/graph-fit.png`); }   // (a look at what was measured)
    const report = { seams: seamsOver(m, 'graph, after the zoom', GOLD, ['32', '16']), sharp: sharpness(im).lapVar, agree: agreesWithFitted(whole, g.X, g.Y, unb64(g.fit, g.fw, g.fh), g.sensorW) };
    console.log(`# graph zoomed: ${JSON.stringify(report)}; the release: ${JSON.stringify({ seams: GOLD.seams, sharp: GOLD.sharp, agree: GOLD.agree })}`);
    const ratio = report.sharp / GOLD.sharp;
    assert.ok(ratio >= SHARP[0] && ratio <= SHARP[1], `graph: sharpness ${report.sharp.toFixed(1)} is ×${ratio.toFixed(3)} the release's ${GOLD.sharp} (allowed ${SHARP})`);
    assert.ok(report.agree.mean <= GOLD.agree.mean + 1.5 && report.agree.p99 <= GOLD.agree.p99 + 6, `graph, against the fitted picture: mean ${report.agree.mean}, p99 ${report.agree.p99}`);
    const d = diff(im, unb64(g.ex, SIDE, SIDE));
    assert.ok(d.mean <= DITHER.mean && d.max <= DITHER.max, `graph: the 100 % view is what exports, within dither (mean ${d.mean.toFixed(3)}, max ${d.max})`);
    // the same rectangle by the classic pipeline (the escape hatch, the same build): within the gate above the noise floor
    const c = await page.evaluate(async ([id, X, Y, SIDE, q]) => {
      const s = await import('/photos/app/settings.js'), S = await import('/photos/app/session.js'); await s.set('render.pipeline', 'classic'); await S.open(id, false, true);
      for (let i = 0; i < 6000 && !(S.ready && S.whole() && !S.busy() && S.pipeline() === 'classic'); i++) await new Promise((r) => setTimeout(r, 100));
      const r = await S.render(null, { region: [Math.round(X * q), Math.round(Y * q), SIDE, SIDE] }); let t = ''; const dd = r.im.data; for (let i = 0; i < dd.length; i += 32768) t += String.fromCharCode(...dd.subarray(i, i + 32768));
      return { im: btoa(t), w: r.w, h: r.h, X: r.X, Y: r.Y };
    }, /** @type {const} */ ([g.id, g.mx, g.my, SIDE, g.q]));
    assert.deepEqual([c.w, c.h], [SIDE, SIDE], 'the classic region came back whole');
    const e = deltaE(im, unb64(c.im, SIDE, SIDE)), lim = { mean: GATE.floor.mean + GATE.flip.mean, max: GATE.floor.max + GATE.flip.max };
    console.log(`# graph against classic at 100 %: ΔE mean ${e.mean.toFixed(3)} max ${e.max.toFixed(2)} (gate ${JSON.stringify(lim)})`);
    assert.ok(e.mean <= lim.mean && e.max <= lim.max, `the graph's 100 % is the classic pipeline's within the gate above the floor (ΔE mean ${e.mean.toFixed(3)} ≤ ${lim.mean}, max ${e.max.toFixed(2)} ≤ ${lim.max})`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
