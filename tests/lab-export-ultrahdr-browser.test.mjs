// Ultra HDR from the render graph (photos/app/hdr.js `ultraFiles`, graph/nodes/develop.js `output.hdr`;
// docs/design/EDITOR-ARCHITECTURE.md §9.2) on a made-up RAF (tests/fixtures/make-raf.mjs, engine/known.js: a scene of
// known colours) pushed two stops so its light half goes past white: the HDR rendition is the SDR picture below the roll-off and brighter above it, the gain map holds a lift there,
// and the file written is one a reader takes for two images (Pillow reads its MP header: two images, the second a
// JPEG where it says, the gain map at the primary's shape) with the hdrgm metadata.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { createRequire } from 'node:module';
import { launchOptions, EDITOR_URL, SESSION } from './helpers/editor.mjs';
import { makeRaf } from './fixtures/make-raf.mjs';
import { until } from './fixtures/waits.mjs';

const sharp = createRequire(import.meta.url)('sharp');
const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 900_000 };
const N = 480;
let server, browser, base;
before(async () => { if (opts.skip) return; server = await serve(0); base = `http://127.0.0.1:${server.address().port}`; browser = await chromium.launch(launchOptions()); });
after(async () => { await browser?.close(); server?.close(); });

test('an export JPEG made Ultra HDR: the highlights lifted, the file two images', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = /** @type {string[]} */ ([]);
  page.on('pageerror', (e) => errors.push(e.message));
  await context.addInitScript(() => { try { localStorage.setItem('th.s.photos.neural', 'false'); } catch {} });
  await page.goto(`${base}${EDITOR_URL}?readback`, { waitUntil: 'load' });
  await page.waitForSelector('#ed-shell');
  const jpeg = await sharp({ create: { width: 320, height: 320, channels: 3, background: { r: 120, g: 140, b: 160 } } }).jpeg().toBuffer();
  const raf = Buffer.from(makeRaf(new Uint8Array(jpeg), { width: 320, height: 320 }));
  const id = await page.evaluate(async ([b64, N]) => {   // (as tests/lab-export-graph-raf-browser.test.mjs opens one)
    const bin = atob(/** @type {string} */ (b64)), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    const store = await import('/photos/app/store.js'), s = await import('/photos/app/settings.js'); await s.ready;
    await s.set('render.pipeline', 'graph');
    await store.add([new File([a], 'DSCF0042.RAF', { lastModified: 1_700_000_000_000 })], () => {});
    const id = store.photos().find((/** @type {any} */ p) => p.name === 'DSCF0042.RAF').id;
    const { known } = await import('/lab/engine/known.js'), sp = await import('/lab/engine/graph/nodes/sensor-photo.js'), k = known(N);
    sp.remember(id, { decoded: { ...k, mosaic: k.mosaic.slice() }, kept: { l1: k.proxy, meta: { ...k.meta, width: k.n, height: k.n, copyWidth: k.width, copyHeight: k.height, copy: { width: k.width, height: k.height, proxy: k.proxy } } } });
    (await import('/photos/app/bus.js')).emit('library:open', { id });
    return id;
  }, [raf.toString('base64'), N]);
  await until(() => page.evaluate(async (id) => { const S = await import('/photos/app/session.js'); return S.current()?.id === id && S.ready && S.pipeline() === 'graph' && !!S.photo(); }, id), { timeout: 300_000, message: 'the RAF opens on the graph' });
  const r = await page.evaluate(async (S) => {
    const s = await import(S), E = await import('/photos/app/session/edit.js'), H = await import('/photos/app/hdr.js');
    for (let i = 0; i < 3000 && !(s.ready && s.pipeline() === 'graph' && s.photo?.() && E.edit()); i++) await new Promise((r) => setTimeout(r, 100));
    const o = await import('/photos/app/doc/open.js'); o.set('light.exposure', 2, { label: 'Exposure' });
    for (let i = 0; i < 50 && E.edit()?.light?.exposure !== 2; i++) await new Promise((r) => setTimeout(r, 100));
    const photo = s.photo(), edit = E.edit();
    const im = async (/** @type {boolean} */ hdr) => { const q = await photo.render({ edit, region: 'all', level: 1, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: false, ...(hdr ? { hdr: true } : {}) }, owner: 'test' }); return new ImageData(new Uint8ClampedArray(q.words.buffer, q.words.byteOffset, q.words.byteLength).slice(), q.rect.w, q.rect.h); };
    const sdr = await im(false), hdr = await im(true), g = H.gainMap(sdr, hdr);
    // below the roll-off (its brightest channel under 0.8) the HDR rendition is the same picture (a quarter of it, encoded); near white, not
    let agree = 0, dark = 0, lifted = 0, bright = 0;
    const dec = (/** @type {number} */ v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    for (let i = 0; i < g.data.length; i++) {
      const y = dec(sdr.data[i * 4 + 1]), yh = 4 * dec(hdr.data[i * 4 + 1]);
      const top = 4 * Math.max(dec(hdr.data[i * 4]), dec(hdr.data[i * 4 + 1]), dec(hdr.data[i * 4 + 2]));   // the roll-off reads the brightest channel
      if (top < 0.75 && y > 0.05) { dark++; if (Math.abs(yh / y - 1) < 0.1) agree++; }
      if (sdr.data[i * 4 + 1] >= 250) { bright++; if (g.data[i] > 40) lifted++; }
    }
    // a JPEG of the SDR picture as the export's stand-in, made Ultra HDR
    const c = new OffscreenCanvas(sdr.width, sdr.height); /** @type {any} */ (c.getContext('2d')).putImageData(sdr, 0, 0);
    const jpeg = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const [f] = await H.ultraFiles(photo, edit, [{ blob: jpeg }], [{ fmt: 'JPEG 90' }]);
    const bytes = new Uint8Array(await f.blob.arrayBuffer());
    let bin = ''; for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { w: sdr.width, h: sdr.height, agree: agree / Math.max(1, dark), dark, lifted: lifted / Math.max(1, bright), bright, max: g.max, b64: btoa(bin) };
  }, SESSION);
  assert.ok(r.dark > 300 && r.agree > 0.9, `below the roll-off the renditions agree (${(100 * r.agree).toFixed(1)} % of ${r.dark})`);
  assert.ok(r.bright > 50 && r.lifted > 0.5, `near white the gain map lifts (${(100 * r.lifted).toFixed(1)} % of ${r.bright})`);
  assert.ok(r.max > 0.5 && r.max <= 2, `GainMapMax ${r.max.toFixed(2)} stops`);
  const dir = mkdtempSync(join(tmpdir(), 'uhdr-')), file = join(dir, 'u.jpg');
  writeFileSync(file, Buffer.from(r.b64, 'base64'));
  // Pillow reads the MP header (and, seeing hdrgm, keeps the file as one JPEG: its own Ultra HDR check); the second image
  // decoded from where the header says it is
  const py = `import sys, io\nfrom PIL import Image\nim = Image.open(sys.argv[1])\nmp = im._getmp()\nprint(mp[45057], mp[45058][0]['Attribute']['MPType'])\ne = mp[45058][1]\nd = open(sys.argv[1], 'rb').read()\ng = Image.open(io.BytesIO(d[im.info['mpoffset'] + e['DataOffset']:][:e['Size']]))\nprint(g.size)`;
  let out = '';
  try { out = execFileSync('python3', ['-c', py, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { if (/No module named/.test(String(/** @type {any} */ (e).stderr))) return; throw e; }
  const [first, second] = out.trim().split('\n');
  assert.equal(first, '2 Baseline MP Primary Image', `two images, the first the primary: ${first}`);
  assert.equal(second, `(${r.w}, ${r.h})`, 'the gain map at the primary\'s shape');
  assert.match(Buffer.from(r.b64, 'base64').toString('latin1'), /hdrgm:GainMapMax/);
  assert.deepEqual(errors, []);
});
