// The fitted draft (docs/design/EDITOR-ARCHITECTURE.md §1.8 P3, §1.9) on a software GPU, made-up pictures only:
// 1. its crispness: the draft a finger makes while it moves a slider carries the fitted sharpening (graph/nodes/output.js
//    `fitOf`) with the settled frame's settings, so its fine detail (high-pass energy: the mean square of each pixel's
//    brightness against its 3 × 3 mean) is the settled view's within 5 %, at Sharpening's start and at 100; without the
//    pass it was 0.71 and 0.46 of it (2026-12-03). The public X-E5 window's same check is a harness one
//    (tests/harness/draft-xe5-browser.test.mjs).
// 2. its precision: a draft's develop and finish words are half floats (develop.js `halfOf`, graph/wgsl/frame.js
//    DEVELOP16/FINISH16/OUTPUT16), and a smooth sky-like gradient, strong contrast set and settled, its Exposure pushed to
//    +2 EV and to −2 EV (the drafts a finger makes), shows no step in the draft more than 1 output level past the settled
//    picture's own (the full tier's 16-bit export of it, rows averaged so the dither is not counted), nor more than the
//    f32 draft's. Exposure is not in the colour table's key, so those drafts read the settled frame's 65-point table
//    (graph/params.js `settledKey`). A draft made while Contrast itself moves bakes a 33-point table: its trilinear
//    steps are larger (2.7 levels at +2 EV here, the same in f32: the table's, not the words'; logged, held under 3.5).
// 3. the work a drag's drafts are spared (graph/eval.js `SPARE`: the geometry kept from one draft to the next, a
//    finishing pass with no effect on handing its input on) changes no pixel: the same photo's settled picture and
//    drafts, made the long way and spared, are equal to the bit; the geometry is made once for the drag, not a draft.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, page;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
  page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js`, { waitUntil: 'load' });
  await page.evaluate(async () => {
    const { known, CAMERA } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), G = await import('/lab/engine/graph/index.js');
    for (const n of ['warp', 'analysis', 'masks', 'develop', 'finish', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    /** A photo whose L1 scene is `proxy` (w × h, the decoder's packed copy). @param {string} id @param {Uint16Array} proxy @param {number} w @param {number} h */
    const open = async (id, proxy, w, h) => {
      G.registerNode({ id: `draft.${id}`, domain: 'sensor', cache: 'resident', cost: 'A', words: 2, precision: 'packed', extent: (ctx) => (ctx.level === 0 ? [w * 3, h * 3] : [w, h]), keyFields: () => ({ id }),
        run: async (job) => { if (job.level !== 1) throw new Error('L1 only'); job.device.queue.writeBuffer(job.out.store.buffer, job.out.offset, proxy.buffer, proxy.byteOffset, proxy.byteLength); await job.submit(() => {}); } });
      const meta = { width: w * 3, height: h * 3, fullWidth: w * 3, fullHeight: h * 3, orientation: 'Horizontal', lens: null, copy: { proxy, width: w, height: h }, colour: () => eng.colour(), shotEv: 0.25, scene: (/** @type {number} */ level) => ({ id: `draft.${id}`, level }) };
      return G.openPhoto({ id, kind: 'raf', kept: { meta } });
    };
    // a sky: white-balanced blue-grey rising smoothly to the right over six and a half stops, as the made-up camera records
    // it (known.js: white fills 0.2 of the range), so +2 EV and −2 EV both leave a long stretch of it in the mid-tones
    const W = 480, H = 64, sky = new Uint16Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = 0.04 * 2 ** ((6.5 * x) / (W - 1)); [0.42, 0.6, 0.95].forEach((c, i) => { sky[(y * W + x) * 4 + i] = Math.round(((c * t * 0.2) / CAMERA.wb[i]) * 65535); }); }
    Object.assign(window, { T: { known: await open('known', k.proxy, 160, 160), sky: await open('sky', sky, W, H), longWay: await open('long', k.proxy, 160, 160), spared: await open('spared', k.proxy, 160, 160) } });
  });
});
after(async () => { await browser?.close(); server?.close(); });

const run = (fn) => page.evaluate(`(${fn})()`);

test('the fitted draft is as crisp as the settled view (high-pass energy within 5 %), at Sharpening 40 and 100', opts, async () => {
  const r = await run(async () => {
    const S = await import('/photos/app/doc/schema.js'), P = await import('/photos/app/doc/paths.js'), O = { space: 'srgb', depth: 8, dither: true }, photo = /** @type {any} */ (window).T.known;
    const hp = (/** @type {any} */ g) => {
      const b = new Uint8Array(g.words.buffer, g.words.byteOffset, g.words.byteLength), w = g.rect.w, h = g.rect.h, L = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) L[i] = 0.2126 * b[i * 4] + 0.7152 * b[i * 4 + 1] + 0.0722 * b[i * 4 + 2];
      let s = 0, n = 0;
      for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { let m = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) m += L[(y + j) * w + x + i]; const d = L[y * w + x] - m / 9; s += d * d; n++; }
      return s / n;
    };
    const out = /** @type {any} */ ({});
    for (const amount of [40, 100]) {
      const edit = P.setAt(S.emptyEdit(), 'detail.sharpen.amount', amount, () => ({}));
      const settled = hp(await photo.render({ edit, region: 'all', level: 1, tier: 'full', purpose: 'view', output: O }));
      const draft = hp(await photo.render({ edit, region: 'all', level: 1, tier: 'draft', purpose: 'view', output: O }));
      const bare = hp(await photo.render({ edit: P.setAt(edit, 'detail.sharpen.amount', 0, () => ({})), region: 'all', level: 1, tier: 'draft', purpose: 'view', output: O }));
      out[amount] = { settled, draft, bare, ratio: draft / settled };
    }
    return out;
  });
  console.log(JSON.stringify(r));
  for (const [a, v] of Object.entries(r)) {
    assert.ok(v.ratio >= 0.95 && v.ratio <= 1.05, `Sharpening ${a}: the draft's fine detail is ${v.ratio.toFixed(3)} of the settled view's`);
    assert.ok(v.draft > 1.2 * v.bare, `Sharpening ${a}: the draft is sharpened (${v.draft.toFixed(1)} against ${v.bare.toFixed(1)} unsharpened)`);
  }
});

test('a draft is made in half floats, and a smooth gradient pushed ±2 EV with strong contrast has no banding step over 1 level', opts, async () => {
  const r = await run(async () => {
    const S = await import('/photos/app/doc/schema.js'), P = await import('/photos/app/doc/paths.js'), D = await import('/lab/engine/graph/nodes/develop.js'), photo = /** @type {any} */ (window).T.sky;
    /** Each column's mean over the rows, in output levels. @param {any} g */
    const cols = (g) => {
      const w = g.rect.w, h = g.rect.h, deep = g.words.byteLength === w * h * 8, v = deep ? new Uint16Array(g.words.buffer, g.words.byteOffset, w * h * 4) : new Uint8Array(g.words.buffer, g.words.byteOffset, w * h * 4);
      return [0, 1, 2].map((c) => Float64Array.from({ length: w }, (_, x) => { let s = 0; for (let y = 0; y < h; y++) s += v[(y * w + x) * 4 + c]; return s / h / (deep ? 257 : 1); }));
    };
    /** The largest step of `a` past the reference's own step there, any channel, levels. */
    const worst = (/** @type {Float64Array[]} */ a, /** @type {Float64Array[]} */ ref) => { let m = 0; for (let c = 0; c < 3; c++) for (let x = 1; x < a[c].length; x++) m = Math.max(m, Math.abs((a[c][x] - a[c][x - 1]) - (ref[c][x] - ref[c][x - 1]))); return m; };
    const out = /** @type {any} */ ({ halfDraft: D.halfOf(/** @type {any} */ ({ tier: 'draft' })), halfPreview: D.halfOf(/** @type {any} */ ({ tier: 'preview' })) });
    const strong = P.setAt(S.emptyEdit(), 'light.contrast', 100, () => ({})), O8 = { space: 'srgb', depth: 8, dither: true };
    for (const ev of [2, -2]) {
      const edit = P.setAt(strong, 'light.exposure', ev, () => ({}));
      const cold = cols(await photo.render({ edit: P.setAt(edit, 'light.contrast', 99, () => ({})), region: 'all', level: 1, tier: 'draft', purpose: 'view', output: O8 }));   // (Contrast moving: a 33-point table)
      const coldRef = cols(await photo.render({ edit: P.setAt(edit, 'light.contrast', 99, () => ({})), region: 'all', level: 1, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false } }));
      await photo.render({ edit: strong, region: 'all', level: 1, tier: 'preview', purpose: 'view', output: O8 });   // the strong contrast settled (its 65-point table baked)
      const ref = cols(await photo.render({ edit, region: 'all', level: 1, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 16, dither: false } }));
      const draft = cols(await photo.render({ edit, region: 'all', level: 1, tier: 'draft', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } }));
      D.HALF.on = false;
      const f32 = cols(await photo.render({ edit, region: 'all', level: 1, tier: 'draft', purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } }));
      D.HALF.on = true;
      const span = [Math.min(...ref[1]), Math.max(...ref[1])];
      out[ev] = { half: worst(draft, ref), f32: worst(f32, ref), span, contrastMoving: worst(cold, coldRef) };
    }
    return out;
  });
  console.log(JSON.stringify(r));
  assert.ok(r.halfDraft && !r.halfPreview, 'drafts, and only drafts, are half floats');
  for (const ev of ['2', '-2']) {
    const v = r[ev];
    assert.ok(v.span[1] - v.span[0] > 60, `${ev} EV: the gradient spans ${v.span.map((x) => x.toFixed(0))} (a real test of smoothness)`);
    assert.ok(v.half <= 1, `${ev} EV: a banding step of ${v.half.toFixed(2)} levels in the half-float draft`);
    assert.ok(v.half <= v.f32 + 0.25, `${ev} EV: the half-float draft steps ${v.half.toFixed(2)}, the f32 draft ${v.f32.toFixed(2)}`);
    assert.ok(v.contrastMoving <= 3.5, `${ev} EV: a draft while Contrast moves steps ${v.contrastMoving.toFixed(2)} levels`);
  }
});

test('a drag spared its repeated work draws the same pictures to the bit: the geometry once for the drag, the idle finishing pass never', opts, async () => {
  const r = await run(async () => {
    const S = await import('/photos/app/doc/schema.js'), P = await import('/photos/app/doc/paths.js'), E = await import('/lab/engine/graph/eval.js'), O = { space: 'srgb', depth: 8, dither: true }, T = /** @type {any} */ (window).T;
    const base = S.emptyEdit(), edits = [0, 0.5, 1, -1].map((ev) => P.setAt(base, 'light.exposure', ev, () => ({})));
    const grain = P.setAt(edits[2], 'effects.grain.amount', 30, () => ({}));   // (an effect on: the finishing pass has work)
    const eng = (await T.spared.graph.current()).eng, runs = (/** @type {string} */ id) => eng.timing[id]?.runs ?? 0;
    /** The settled picture, then a drag's drafts (three of Exposure, one with the grain on), and what ran for the drafts. @param {any} photo */
    const drag = async (photo) => {
      const words = [(await photo.render({ edit: edits[0], region: 'all', level: 1, tier: 'full', purpose: 'view', output: O })).words];
      const w0 = runs('warp'), f0 = runs('finish');
      for (const e of [...edits.slice(1), grain]) words.push((await photo.render({ edit: e, region: 'all', level: 1, tier: 'draft', purpose: 'view', output: O })).words);
      return { words, warp: runs('warp') - w0, finish: runs('finish') - f0, kept: !!eng.kept };
    };
    E.SPARE.on = false;
    let long; try { long = await drag(T.longWay); } finally { E.SPARE.on = true; }
    const spared = await drag(T.spared);
    const same = long.words.map((a, i) => a.length === spared.words[i].length && a.every((/** @type {number} */ v, /** @type {number} */ k) => v === spared.words[i][k]));
    const differ = !long.words[1].every((/** @type {number} */ v, /** @type {number} */ k) => v === long.words[2][k]);   // (the drafts are different pictures: the check is not of one picture four times)
    // and as the editor draws it: a viewport's settled layer, then drafts with a finger down, each written straight into its
    // back buffer (rows of 192 for a picture 160 wide), against renders of the same made the long way
    const drawn = /** @type {any[]} */ ([]), vp = T.spared.viewport({ draw: (/** @type {any} */ l) => { drawn.push(l); } }, { around: false });
    const view = { zoom: 1 / 3, cx: 240, cy: 240, w: 160, h: 160 };
    const wait = async (/** @type {() => boolean} */ ok) => { for (let k = 0; k < 9000 && !ok(); k++) await new Promise((res) => setTimeout(res, 10)); if (!ok()) throw new Error('the viewport did not get there'); };
    vp.show(edits[1], view, 'full'); await wait(() => drawn.at(-1)?.tier === 'full' && !vp.busy());
    const shown = [drawn.at(-1)];
    vp.draft(true);
    for (const e of [edits[3], edits[0], grain]) { vp.show(e, view, 'full'); await wait(() => drawn.at(-1)?.tier === 'draft' && drawn.at(-1).edit === e); shown.push(drawn.at(-1)); }
    vp.dispose();
    const refs = [];
    E.SPARE.on = false;
    try { for (const l of shown) refs.push((await T.longWay.render({ edit: l.edit, region: l.region, level: l.level, tier: l.tier, purpose: 'view', output: O })).words); } finally { E.SPARE.on = true; }
    const viewSame = shown.map((l, i) => l.words.length === refs[i].length && l.words.every((/** @type {number} */ v, /** @type {number} */ k) => v === refs[i][k]));
    return { same, differ, long: { warp: long.warp, finish: long.finish, kept: long.kept }, spared: { warp: spared.warp, finish: spared.finish, kept: spared.kept }, viewSame, layers: shown.map((l) => `${l.tier}@${l.level} ${l.rect.w}x${l.rect.h}`) };
  });
  console.log(JSON.stringify(r));
  assert.deepEqual(r.same, [true, true, true, true, true], 'the settled picture and every draft, to the bit');
  assert.ok(r.differ, 'the drafts differ from one another');
  assert.deepEqual(r.long, { warp: 4, finish: 4, kept: false }, 'the long way: the geometry and the finishing pass for every draft');
  assert.deepEqual(r.spared, { warp: 1, finish: 1, kept: true }, 'spared: the geometry once, the finishing pass only with its effect on');
  assert.deepEqual(r.layers, ['full@1 160x160', 'draft@1 160x160', 'draft@1 160x160', 'draft@1 160x160']);
  assert.deepEqual(r.viewSame, [true, true, true, true], 'a viewport\'s settled layer and its drafts, to the bit');
});
