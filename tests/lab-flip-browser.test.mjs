// The flip (docs/design/EDITOR-ARCHITECTURE.md §9.1): the render graph draws every picture of a RAF by default, the
// classic engine kept one release as the escape hatch and as the automatic fallback (app/session.js, app/session/graph.js,
// ui/viewer/graph-draw.js). On the made-up photo (engine/known.js) the graph's fitted frame is the classic engine's, bit for
// bit, with a camera profile and a .cube on; on the public CC0 X-E5 sample (tests/fixtures/sample-raf.mjs; skipped without
// it), opened in the editor as the Library opens it: the fitted picture equals the classic pipeline's for the same edit
// (a profile and a LUT on), a slider drag draws drafts and settles to what a fresh render makes, 100 % reaches Full with
// complete layers only and equals the export of that region (I1) and the classic pipeline's within the measured bound
// (scripts/truth/gate.json), compare's other side at 100 % comes through `render(edit, { region })`; a graph that fails
// to open falls back to classic with the picture up, the badge's line and the flight recorder's note, three in a row put
// the session on classic, and a viewport that shows nothing in time is a failure (the watchdog).
// The X-E5 cases take 30 minutes and more each on a software GPU, past the slow suite's 20 a part: they are a harness check
// (tests/harness/flip-xe5-browser.test.mjs, `npm run test:harness`), run by hand on a machine with time or a real GPU.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import * as flip from './helpers/flip.mjs';

const local = process.env.SITE_URL ? 'local only (a software GPU)' : false;
let server, browser, base;
before(async () => {
  if (local) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });
const editor = (o) => flip.editor({ browser, base }, o);

test('on the made-up photo the graph\'s fitted frame is the classic engine\'s, bit for bit, with a camera profile and a .cube on', { skip: local, timeout: 600_000 }, async () => {
  const { context, page } = await editor();
  const r = await page.evaluate(async () => {
    const G = /** @type {any} */ (globalThis);
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { parseDcp } = await import('/lab/engine/dcp.js'), { parseCube } = await import('/lab/engine/cube.js');
    const { frameArgs } = await import('/lab/engine/graph/params.js'), { emptyEdit } = await import('/photos/app/doc/schema.js');
    for (const n of ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output']) await import(`/lab/engine/graph/nodes/${n}.js`);
    const g = await import('/lab/engine/graph/index.js'), legacy = await import('/photos/app/doc/legacy.js');
    const k = known(720), full = { profile: parseDcp(await G.dcp()), table: null, cube: parseCube(G.CUBE) }, out = {};
    for (const [label, pick] of /** @type {[string, any][]} */ (Object.entries(G.PICKS ? G.PICKS(full) : { both: full }))) {
    const edit = legacy.fromState({ values: { Exposure: 0.3, Contrast: 20, Shadows: 30, Saturation: 10 }, wb: 'As shot', profile: 'p', geo: null, curve: null, cube: 'c', masks: [], spots: [] }, emptyEdit('raf'));
    const shotEv = 0.25;
    // classic: the editor's engine on the same copy, given the same profile and .cube, drawn as session.js `paint` draws a settled fitted frame
    const eng = await engine(document.createElement('canvas'), { ...k, meta: { ...k.meta } }, true);
    eng.setProfile(pick); eng.setWhite(null);
    const a = frameArgs(edit, { shotEv });
    eng.setGeometry({ distortion: a.geometry.distortion, vignetting: a.geometry.vignetting, crop: null, spots: edit.retouch, draft: false });
    const classic = {};
    for (const tier of ['preview', 'full']) { await eng.render(a.ev, a.contrast, { ...a.more, exact: tier === 'full', fitSharpen: true }); classic[tier] = await eng.snapshot(); }
    eng.dispose();
    // the graph: the same copy kept (its `hq`), the same pick and shot
    const src = { id: `known-flip-${label}`, kind: 'raf', decoded: { ...k, mosaic: k.mosaic.slice() }, kept: { l1: k.proxy, meta: { ...k.meta, width: k.n, height: k.n, copyWidth: k.width, copyHeight: k.height, copy: { width: k.width, height: k.height, proxy: k.proxy } } }, pick: () => pick, shotEv };
    (await import('/lab/engine/graph/nodes/sensor-photo.js')).remember(src.id, src);   // (as copy-kept.js `graphSource` does: a kept copy's open skips the decode)
    const photo = await g.openPhoto(src);   // (one id a pick: its colour is made once a photo)
    for (const tier of ['preview', 'full']) {   // the table (what the classic fitted canvas shows), and the exact maths (what the graph's fitted view settles on)
      const res = await photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      out[`${label} ${tier}`] = { apart: G.apart(classic[tier], new ImageData(new Uint8ClampedArray(res.words.buffer).slice(), res.rect.w, res.rect.h)) };
    }
    photo.close();
    }
    // the mask laid over the picture in red (the Layers tab): classic's `showMaskNo` and the graph's aids, a brush layer painted
    const pick = full, edit = { ...legacy.fromState({ values: { Exposure: 0.3 }, wb: 'As shot', profile: 'p', geo: null, curve: null, cube: 'c', masks: [], spots: [] }, emptyEdit('raf')),
      layers: [{ id: 'L1', name: 'Brush', on: true, opacity: 100, mask: { items: [{ id: 'i1', op: 'add', invert: false, amount: 100, kind: 'brush', strokes: [{ id: 1, r: 0.08, feather: 0.5, flow: 1, erase: false, pts: [0.2, 0.2, 0.5, 0.35, 0.8, 0.3] }] }], invert: false, feather: 0, density: 100 }, adjust: { exposure: 0.5 } }] };
    const eng = await engine(document.createElement('canvas'), { ...k, meta: { ...k.meta } }, true), a = frameArgs(edit, { shotEv: 0.25 });
    eng.setProfile(pick); eng.setWhite(null);
    eng.setGeometry({ distortion: a.geometry.distortion, vignetting: a.geometry.vignetting, crop: null, spots: edit.retouch, draft: false });
    const src = { id: 'known-flip-mask', kind: 'raf', decoded: { ...k, mosaic: k.mosaic.slice() }, kept: { l1: k.proxy, meta: { ...k.meta, width: k.n, height: k.n, copyWidth: k.width, copyHeight: k.height, copy: { width: k.width, height: k.height, proxy: k.proxy } } }, pick: () => pick, shotEv: 0.25 };
    (await import('/lab/engine/graph/nodes/sensor-photo.js')).remember(src.id, src);
    const photo = await g.openPhoto(src);
    for (const tier of ['preview', 'full']) {
      await eng.render(a.ev, a.contrast, { ...a.more, exact: tier === 'full', fitSharpen: true, showMaskNo: 0 }); const c = await eng.snapshot();
      const res = await photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, aids: { mask: { layer: 0 } } });
      const bare = await photo.render({ edit, region: 'all', level: 1, tier, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true } });
      out[`mask shown ${tier}`] = { apart: G.apart(c, new ImageData(new Uint8ClampedArray(res.words.buffer).slice(), res.rect.w, res.rect.h)), shows: G.apart(new ImageData(new Uint8ClampedArray(bare.words.buffer).slice(), bare.rect.w, bare.rect.h), c).n > 0 };
    }
    eng.dispose(); photo.close();
    return out;
  });
  for (const [label, x] of Object.entries(r)) assert.equal(x.apart.n, 0, `bit for bit, ${label} (${JSON.stringify(r)})`);
  for (const t of ['preview', 'full']) assert.ok(r[`mask shown ${t}`].shows, `the red mask changes the picture (${t})`);
  await context.close();
});
