// The editor under a finger that keeps moving (frontend/lab/editor/app/pace.js, session.js `draw`, engine/gpu.js): a
// long drag on the dial draws at most one frame a display frame, each a draft, of the values as they then are; makes no
// GPU object while the finger is down (no bind group, buffer, texture or shader: what a frame needs is kept), not even
// for the white balance, whose tables are written into the buffer they are in; saves nothing, notes no history step,
// makes no tile and draws no board more than once a frame until the finger lifts; and the frame it settles on as it lifts
// is the one a fresh engine makes of the same edit. Also a look's tile is drawn in its own look, not the photo's (the
// profile put back in the same breath reached the GPU before the tile did: session.js `unseen`). On a software GPU:
// what is counted is work, not time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { until } from './fixtures/waits.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 300_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

/** A W × H JPEG drawn by the page, open on the Edit board with its own pixels ready, at a phone's size and touch. */
async function opened(W = 1800, H = 1200) {   // (fitted, under a third of its own size: no full-size view is made, whose test-page readback makes buffers of its own)
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/editor/?shell=1&readback`, { waitUntil: 'load' });   // (the software GPU shows its frames by way of a 2D canvas)
  await page.waitForSelector('#stage header');
  await page.evaluate(async ([W, H]) => {
    const c = new OffscreenCanvas(W, H), g = c.getContext('2d');
    for (let y = 0; y < H; y += 30) for (let x = 0; x < W; x += 30) { g.fillStyle = `hsl(${(x / W) * 360} 55% ${25 + (((x + y) / 30) % 3) * 20}%)`; g.fillRect(x, y, 30, 30); }
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const store = await import('/lab/editor/app/store.js'), photo = await import('/lab/editor/app/session.js');
    await store.add([new File([blob], 'IMG_0042.jpg', { type: 'image/jpeg', lastModified: 1_700_000_000_000 })], () => {});
    await photo.open(store.photos()[0].id);
    document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Edit' }));
    for (let i = 0; i < 2400 && !(photo.ready && photo.whole() && !photo.busy()); i++) await new Promise((r) => setTimeout(r, 50));
    if (!photo.whole()) throw new Error('the photo did not open');
  }, [W, H]);
  await page.waitForSelector('#stage [role=slider]');
  await rest(page);
  return { context, page, errors, cdp: await context.newCDPSession(page) };
}
/** Nothing drawn, waiting to be or being made (the zoom's detail and the tiles too). */
const rest = async (page) => {
  await until(() => page.evaluate(async () => { const p = await import('/lab/editor/app/session.js'), z = await import('/lab/editor/app/zoom.js'); return !p.busy() && z.info().rest; }), { timeout: 60_000, message: 'the page rests' });
  await page.waitForTimeout(600);
  await until(() => page.evaluate(async () => !(await import('/lab/editor/app/session.js')).busy()), { timeout: 60_000, message: 'the page rests' });
};
/** The work done from here, frame by frame: renders (and whether each was a draft, on screen), GPU objects made, records
 * written, boards drawn; `M.down` marks the frames while the finger was down. */
const watch = (page) => page.evaluate(async () => {
  const p = await import('/lab/editor/app/session.js'), e = /** @type {any} */ (p.eng), dev = e.gpu.device;
  const M = (window.M = { frame: 0, down: false, renders: [], made: [], puts: [], boards: [] });
  const loop = () => { M.frame++; if (window.M === M) requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  for (const k of ['createBindGroup', 'createBuffer', 'createTexture', 'createShaderModule', 'createComputePipeline', 'createComputePipelineAsync', 'createSampler']) {
    const f = dev[k].bind(dev); dev[k] = (...a) => { if (window.M === M) M.made.push({ k, down: M.down, ...(M.down ? { at: new Error().stack.split('\n').slice(2, 6).join(' | ') } : {}) }); return f(...a); };
  }
  const render = e.render; e.render = (...a) => { if (window.M === M) M.renders.push({ f: M.frame, down: M.down, screen: a[2]?.screen !== false, draft: !!a[2]?.draft, fit: a[2]?.fit !== false }); return render(...a); };
  const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { if (window.M === M) M.puts.push({ store: this.name, down: M.down }); return put.apply(this, a); };
  new PerformanceObserver((l) => { for (const m of l.getEntries()) if (m.name === 'th:board' && window.M === M) M.boards.push({ f: M.frame, down: M.down }); }).observe({ type: 'mark' });
});
/** A finger on the dial, `n` moves of `dx` px (two to a display frame, so moves outnumber frames), and up. */
async function drag(page, cdp, n = 40, dx = 3) {
  const dial = page.locator('#stage [role=slider]').first(), box = await dial.boundingBox(), y = box.y + box.height / 2, x0 = box.x + 120;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  await page.evaluate(() => { window.M.down = true; });
  for (let i = 1; i <= n; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + dx * i, y }] });
    if (i % 2 === 0) await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
  }
  await page.evaluate(() => { window.M.down = false; });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const shown = (page) => page.evaluate(async () => { const p = await import('/lab/editor/app/session.js'), im = await /** @type {any} */ (p.eng).snapshot(); return { w: im.width, h: im.height, px: Array.from(im.data) }; });
/** The Edit board on a section and control. */
const control = (page, face, name) => page.evaluate(([face, name]) => { const c = document.getElementById('stage')._root.c; c.setState({ face, adj: { ...c.state.adj, [face]: name } }); }, [face, name]);

test('a long drag on the dial: one draft frame a display frame, nothing made, saved or noted until it lifts, and it settles on a fresh engine\'s frame', opts, async () => {
  const { context, page, errors, cdp } = await opened();
  const steps0 = await page.evaluate(async () => (await import('/lab/editor/app/session.js')).history().steps.length);
  // three kinds of control: one the frame takes as it is (Exposure), one that bakes the colour table again (Contrast), the white balance
  for (const [face, name] of [['Light', 'Exposure'], ['Light', 'Contrast'], ['Color', 'Temp']]) {
    await control(page, face, name);
    await until(async () => new RegExp(name === 'Temp' ? 'Temp' : name).test((await page.locator('#stage [role=slider]').first().getAttribute('aria-label')) || ''), { message: `the dial is ${name}'s` });
    await rest(page);
    const v0 = await page.evaluate(async (n) => (await import('/lab/editor/app/session.js')).value(n), name);
    await watch(page);
    await drag(page, cdp);
    await rest(page);
    const M = await page.evaluate(() => { const M = window.M; window.M = null; return M; });
    const v1 = await page.evaluate(async (n) => (await import('/lab/editor/app/session.js')).value(n), name);
    assert.notEqual(v1, v0, `${name} moved`);
    const during = M.renders.filter((r) => r.down && r.screen), frames = new Set(during.map((r) => r.f));
    console.log(`# ${name}: ${during.length} frames drawn while the finger was down, ${M.boards.filter((b) => b.down).length} board draws, ${M.made.length} GPU objects made (${M.made.filter((m) => m.down).length} while down)`);
    assert.ok(during.length >= 3, `${name}: frames were drawn while the finger moved (${during.length})`);
    assert.equal(frames.size, during.length, `${name}: at most one frame a display frame (${JSON.stringify(during.map((r) => r.f))})`);
    assert.ok(during.every((r) => r.draft), `${name}: each a draft while the finger is down`);
    assert.ok(M.renders.some((r) => !r.down && r.screen && !r.draft && r.fit), `${name}: drawn whole once it lifted`);
    assert.deepEqual(M.made.filter((m) => m.down), [], `${name}: no GPU object made while the finger is down`);
    assert.deepEqual(M.renders.filter((r) => r.down && !r.screen), [], `${name}: no tile drawn while the finger is down`);
    assert.deepEqual(M.puts.filter((x) => x.down), [], `${name}: nothing written while the finger is down`);
    const perFrame = new Map(); for (const b of M.boards.filter((x) => x.down)) perFrame.set(b.f, (perFrame.get(b.f) || 0) + 1);
    assert.ok(Math.max(0, ...perFrame.values()) <= 2, `${name}: the boards drawn at most once a display frame each (${JSON.stringify([...perFrame])})`);
    assert.ok(M.puts.some((x) => x.store === 'docs'), `${name}: the edit was saved once the finger lifted`);   // (its edit document, since the switch-over)
  }
  // one step of the history a drag, noted as it lifted
  const steps1 = await page.evaluate(async () => (await import('/lab/editor/app/session.js')).history().steps.length);
  assert.equal(steps1, steps0 + 3, 'one step of the history a drag');
  // the drag's numbers are kept with the timings, for the phone's own report
  const turn = await page.evaluate(() => JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((t) => t.kind === 'turn').at(-1));
  assert.ok(turn && turn.asked > 0 && turn.drawn > 0 && turn.drawn <= turn.asked && 'worst' in turn, `the turn's numbers are kept (${JSON.stringify(turn)})`);
  // the frame it settled on is the one a fresh engine makes of the same edit
  const settled = await shown(page);
  await page.evaluate(async () => { const p = await import('/lab/editor/app/session.js'); await p.saveNow(); await p.open(p.current().id, false, true); for (let i = 0; i < 2400 && !(p.ready && p.whole() && !p.busy()); i++) await new Promise((r) => setTimeout(r, 50)); });
  await rest(page);
  const fresh = await shown(page);
  assert.equal(`${fresh.w}x${fresh.h}`, `${settled.w}x${settled.h}`);
  let off = 0; for (let i = 0; i < fresh.px.length; i++) off = Math.max(off, Math.abs(fresh.px[i] - settled.px[i]));
  assert.equal(off, 0, 'the settled frame is the fresh engine\'s, to the level');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a look\'s tile is drawn in its own look, and the photo\'s own frame is left as it was', opts, async () => {
  const { context, page, errors } = await opened(600, 400);
  const r = await page.evaluate(async () => {
    const looks = await import('/lab/editor/app/looks.js'), t = await import('/lab/editor/app/tiles.js'), p = await import('/lab/editor/app/session.js');
    // a .cube that turns every colour to its opposite
    const rows = []; for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let rr = 0; rr < 2; rr++) rows.push(`${1 - rr} ${1 - g} ${1 - b}`);
    const look = await looks.addCube({ name: 'Negative.cube', text: async () => `LUT_3D_SIZE 2\n${rows.join('\n')}\n` });
    const mean = async (url) => { const im = new Image(); im.src = url; await im.decode(); const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, im.width, im.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; };
    const before = await p.eng.snapshot(), wait = async (key, st) => { for (let i = 0; i < 1200; i++) { const u = t.tile(key, st, 96); if (u) return u; await new Promise((res) => setTimeout(res, 50)); } return ''; };
    const plain = await wait('cube:none', { ...p.state(), cube: '' }), worn = await wait(`cube:${look.id}`, { ...p.state(), cube: look.id });
    while (p.busy()) await new Promise((res) => setTimeout(res, 20));
    const after = await p.eng.snapshot(); let same = true; for (let i = 0; i < after.data.length; i++) if (after.data[i] !== before.data[i]) { same = false; break; }
    return { plain: plain && (await mean(plain)), worn: worn && (await mean(worn)), same, cube: p.cubeOn() };
  });
  console.log(`# tiles: the photo's ${r.plain?.toFixed?.(1)}, in the negative look ${r.worn?.toFixed?.(1)}`);
  assert.ok(r.plain && r.worn, 'both tiles were made');
  assert.ok(Math.abs(r.worn - (255 - r.plain)) < 25 && Math.abs(r.worn - r.plain) > 20, `the look's tile is in its own look (${r.plain} against ${r.worn})`);
  assert.equal(r.cube, '', 'the photo wears no look');
  assert.ok(r.same, 'the photo\'s own frame is as it was');
  assert.deepEqual(errors, []);
  await context.close();
});
