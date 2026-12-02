// A RAF opened again in the editor at /photos/ is developed at once from the copy kept on the phone (frontend/lab/
// editor/app/copy-kept.js `loadKept`, session.js `open`), on the real CC0 X-E5 sample (tests/fixtures/sample-raf.mjs
// fetches it; skipped without it): imported, edited, left (the page reloaded), opened again. The first picture is
// made from the kept copy before the decoder has answered (the open's timing says `fromCopy: 1`), it is the picture
// shown before leaving, the sensor's own pixels (100 % and export) still follow, and an export works. A copy kept
// under an older way of making it (an older version key) is never taken, and its room is given back.
// On a phone the copy kept is the one made again from the full resolution (engine/proxy-hq.js); a software GPU would
// take some twenty minutes over it for this photo, so the editor rightly keeps the decoder's copy and keeps nothing.
// Here the copy is kept as the session keeps one (copy-kept.js `saveCopy`, with what the decoder said of the photo
// written as session.js writes it): the decoder's own copy, the one on screen before leaving.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { RAF, sampleRaf } from './fixtures/sample-raf.mjs';
import { until } from './fixtures/waits.mjs';
import { shellReady } from './helpers/editor.mjs';

const opts = { skip: process.env.SITE_URL ? 'local only (a software GPU)' : sampleRaf().why, timeout: 1_200_000 };
const S = '/photos/app/session.js', ST = '/photos/app/store.js';
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

/** The editor at its Library (the network off: it is not what is tried here, and on a software GPU it takes minutes). */
async function load(page) {
  await page.goto(`${base}/photos/?readback`, { waitUntil: 'load' });
  await shellReady(page);
}
/** Opens the photo as the Library does, and says what showed the moment it was open: the photo on screen as a 32 × 21
 * grid of averages, whether the sensor's pixels were there yet, and the open's timing. */
const openNow = (page, id) => page.evaluate(async ([S, id]) => {
  const p = await import(S);
  await p.open(id);
  const g = new OffscreenCanvas(32, 21).getContext('2d', { willReadFrequently: true });
  g.drawImage(p.canvas, 0, 0, 32, 21);
  const open = JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((t) => t.kind === 'open').at(-1);
  return { grid: [...g.getImageData(0, 0, 32, 21).data], whole: !!p.whole(), drawn: p.took.open > 0, open };
}, [S, id]);
/** Until the sensor's own pixels are in (100 % and export), and the screen drawn again from them. */
const whole = (page) => until(() => page.evaluate(async (S) => { const p = await import(S); return !!p.whole() && p.ready && !p.busy(); }, S), { timeout: 600_000, message: 'the full-size photo is made' });
/** The photo on screen now, as `openNow` reads it. */
const shown = (page) => page.evaluate(async (S) => {
  const p = await import(S); await p.frame();
  const g = new OffscreenCanvas(32, 21).getContext('2d', { willReadFrequently: true }); g.drawImage(p.canvas, 0, 0, 32, 21);
  return [...g.getImageData(0, 0, 32, 21).data];
}, S);
/** The files in the origin's `copy` folder. */
const kept = (page) => page.evaluate(async () => { const out = []; for await (const [n] of (await (await navigator.storage.getDirectory()).getDirectoryHandle('copy', { create: true })).entries()) out.push(n); return out.sort(); });
/** How far apart two grids are: the mean and the largest difference of a colour channel. */
function apart(a, b) {
  let sum = 0, most = 0, n = 0;
  for (let i = 0; i < a.length; i++) { if (i % 4 === 3) continue; const d = Math.abs(a[i] - b[i]); sum += d; most = Math.max(most, d); n++; }
  return { mean: sum / n, most };
}
/** Keeps the photo's copy as the session does once it has made one: the decoder's copy, and what the decoder said of
 * the photo as session.js `open` writes it (its metadata, the copy's size, the camera's push and film from its JPEG).
 * Gives whether that could be written as JSON (the session keeps no metadata where it cannot). */
const keep = (page, id) => page.evaluate(async ([ST, id]) => {
  const store = await import(ST), { ask } = await import('/photos/app/decoder.js'), { saveCopy } = await import('/photos/app/copy-kept.js');
  const buf = await store.raw(id), preview = {};
  const d = await new Promise((res) => ask({ buf, full: false }, [buf], (a) => { if (a.preview) { Object.assign(preview, { dr: a.dr, dr0: a.dr0, settings: a.settings }); return false; } res(a); return true; }, 'open'));
  if (d.error) throw new Error(d.error);
  let said = '';
  try { said = JSON.stringify({ meta: d.meta, width: d.width, height: d.height, preview }, (_, v) => { if (ArrayBuffer.isView(v)) throw new Error('not JSON'); return v; }); } catch { /* as the session: none */ }
  await saveCopy(id, d.proxy, said);
  return { said: said.length > 0, size: [d.width, d.height] };
}, [ST, id]);
const timings = (page, kind) => page.evaluate((kind) => JSON.parse(localStorage.getItem('th.editor.timings') || '[]').filter((t) => t.kind === kind), kind);

test('a RAF opened again is drawn at once from its kept copy, as it was left, and its full size and export still come', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block', acceptDownloads: true });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { try { localStorage.setItem('th.s.photos.neural', 'false'); } catch {} });
  await load(page);
  // On the classic pipeline on purpose: what is tried is the classic session's open from the kept copy (session.js `open`,
  // its `whole()`, its canvas, app/save.js `save`), all of which the render graph does its own way (its kept copy:
  // tests/lab-flip-browser.test.mjs). On the graph `whole()` never comes, and this test sat silent until CI ended the part.
  await page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.ready; await s.set('render.pipeline', 'classic'); });
  // Brought in and opened the first time: decoded, its better copy made from the full resolution and kept.
  const id = await page.evaluate(async ([ST, b64]) => {
    const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    const store = await import(ST); await store.add([new File([a], 'DSCF8509.RAF')], () => {});
    return store.photos()[0].id;
  }, [ST, readFileSync(RAF).toString('base64')]);
  const first = await openNow(page, id);
  assert.equal(first.open.fromCopy, undefined, 'the first open is decoded: there is no copy yet');
  await whole(page);
  const k = await keep(page, id);
  assert.equal(k.said, true, 'what the decoder said of the photo can be kept beside its copy');
  assert.deepEqual(k.size, [2575, 1717], 'the decoder\'s copy, a third of the sensor each way');
  assert.deepEqual(await kept(page), [`${id}.m2`, `${id}.v2`], 'the copy and what the decoder said of it are kept');
  // An edit, saved, and the picture it shows.
  await page.evaluate(async (S) => { const p = await import(S); p.setValues({ Exposure: 0.6, Saturation: -40 }, 'Exposure', 'Exposure'); await p.draw(); await p.saveNow(); }, S);
  await whole(page);
  const before = await shown(page);
  console.log('# DBG first', JSON.stringify(await page.evaluate(async (S) => { const p = await import(S); return { shotEv: p.cur?.shotEv, push: p.cur?.push, shot: p.cur?.shot }; }, S)));
  // Left: the page goes, and comes back.
  await load(page);
  const again = await openNow(page, id);
  assert.equal(again.drawn, true, 'the photo is drawn when open returns');
  assert.equal(again.open.fromCopy, 1, `developed from the kept copy (${JSON.stringify(again.open)})`);
  assert.equal(again.whole, false, 'before the decoder has the sensor\'s pixels: the first picture did not wait for the RAF');
  assert.equal(again.open.decode, 0, 'and with no decode of the editing copy waited for');
  const d = apart(again.grid, before);
  console.log(`# opened again in ${again.open.ms} ms (first time ${first.open.ms} ms); against the picture before leaving: mean ${d.mean.toFixed(2)}, most ${d.most}`);
  assert.ok(d.mean < 2.5 && d.most < 24, `the first picture is the one shown before leaving (mean ${d.mean.toFixed(2)}, most ${d.most} levels apart)`);
  assert.deepEqual(await page.evaluate(async (S) => { const p = await import(S); return [p.value('Exposure'), p.value('Saturation')]; }, S), [0.6, -40], 'with its edit');
  console.log('# DBG again', JSON.stringify(await page.evaluate(async (S) => { const p = await import(S); return { shotEv: p.cur?.shotEv, push: p.cur?.push, shot: p.cur?.shot }; }, S)));
  // The sensor's own pixels still follow: the full size (100 % and export) is made from the mosaic.
  await whole(page);
  const full = (await timings(page, 'full')).at(-1);
  assert.ok(full && !full.left && full.ms > again.open.ms, `the full size came after the first picture (${JSON.stringify(full)})`);
  const size = await page.evaluate(async (S) => { const p = await import(S), b = p.whole(); return [b.width, b.height, b.raw]; }, S);
  assert.deepEqual(size, [7725, 5151, true], 'the sensor\'s own size');
  assert.ok(apart(await shown(page), before).mean < 2.5, 'and the photo looks the same once it is in');
  // Export, after such an open: of a small crop (the whole 40 MP photo takes over half an hour on a software GPU; a
  // crop is developed from the same sensor pixels, the photo's full size in hand), then the crop let go again.
  const file = await page.evaluate(async (S) => {
    const p = await import(S), save = await import('/photos/app/save.js');
    p.setGeo({ quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, rect: { x: 0.4, y: 0.4, w: 0.12, h: 0.12 }, aspect: 'Free', portrait: false }); await p.draw();
    const [f] = await save.save([{ fmt: 'JPEG', long: 600, q: 90, meta: 'None', gps: false, file: 'DSCF8509.jpg' }], () => {});
    const bm = await createImageBitmap(f.blob), head = [...new Uint8Array(await f.blob.slice(0, 2).arrayBuffer())];
    p.setGeo(null); await p.draw(); await p.saveNow();
    return { size: [bm.width, bm.height], head, bytes: f.blob.size };
  }, S);
  assert.deepEqual(file.head, [0xff, 0xd8], 'a JPEG');
  assert.deepEqual(file.size, [600, 400], `at the size asked for (${file.size})`);
  assert.ok(file.bytes > 10_000, `with a picture in it (${file.bytes} bytes)`);
  // A copy kept the old way (an older version key, as a release before this one wrote it) is never taken: the photo
  // is decoded again, and the old files' room is given back once the new copy is kept.
  await page.evaluate(async ([S, id]) => {
    (await import(S)).shut();
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('copy');
    for (const [from, to] of [[`${id}.v2`, `${id}.v1`], [`${id}.m2`, `${id}.m1`]]) {
      const f = await (await d.getFileHandle(from)).getFile(), w = await (await d.getFileHandle(to, { create: true })).createWritable();
      await w.write(await f.arrayBuffer()); await w.close(); await d.removeEntry(from);
    }
  }, [S, id]);
  assert.deepEqual(await kept(page), [`${id}.m1`, `${id}.v1`]);
  await load(page);
  const old = await openNow(page, id);
  assert.equal(old.open.fromCopy, undefined, `the old copy is not taken (${JSON.stringify(old.open)})`);
  assert.ok(old.drawn && old.open.decode > 0, 'the photo is decoded and opens');
  await whole(page);
  const g2 = await shown(page), lum = (g) => (g.reduce((a, v, i) => a + (i % 4 === 3 ? 0 : v), 0) / (g.length * 0.75)).toFixed(1); console.log(`# DBG before ${lum(before)} now ${lum(g2)} first ${lum(first.grid)} old ${lum(old.grid)} ${JSON.stringify(old.open)}`);
  const again2 = apart(g2, before), how = await page.evaluate(async (S) => { const p = await import(S); return { pipeline: p.pipeline?.(), values: [p.value('Exposure'), p.value('Saturation')], shotEv: p.cur?.shotEv, push: p.cur?.push, shot: p.cur?.shot }; }, S);
  assert.ok(again2.mean < 2.5, `the same picture, made again (mean ${again2.mean.toFixed(2)}, most ${again2.most}; ${JSON.stringify(how)})`);
  await keep(page, id);
  assert.deepEqual(await kept(page), [`${id}.m2`, `${id}.v2`], 'once a new copy is kept, the old one\'s room is given back');
  assert.deepEqual(errors, []);
  await context.close();
});
