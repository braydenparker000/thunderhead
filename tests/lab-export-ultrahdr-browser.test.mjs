// Ultra HDR from the render graph (photos/app/hdr.js `ultraFiles`, graph/nodes/develop.js `output.hdr`;
// docs/design/EDITOR-ARCHITECTURE.md §9.2) on the public X-E5 sample, pushed a stop and a half so its sky goes past
// white: the HDR rendition is the SDR picture below the roll-off and brighter above it, the gain map holds a lift there,
// and the file written is one a reader takes for two images (Pillow reads it as an MPO of two frames, the second the
// gain map at the primary's shape) with the hdrgm metadata.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { launchOptions, openEditor, addSampleRaf, openPhoto, rafSkip, SESSION } from './helpers/editor.mjs';

const opts = { skip: (Boolean(process.env.SITE_URL) && 'local only (a software GPU)') || rafSkip() || false, timeout: 900_000 };
let server, browser, base;
before(async () => { if (opts.skip) return; server = await serve(0); base = `http://127.0.0.1:${server.address().port}`; browser = await chromium.launch(launchOptions()); });
after(async () => { await browser?.close(); server?.close(); });

test('an export JPEG made Ultra HDR: the highlights lifted, the file two images', opts, async () => {
  const { page, errors } = await openEditor(browser, base);
  await page.evaluate(async () => { const s = await import('/photos/app/settings.js'); await s.ready; await s.set('render.pipeline', 'graph'); });
  await openPhoto(page, await addSampleRaf(page));
  const r = await page.evaluate(async (S) => {
    const s = await import(S), E = await import('/photos/app/session/edit.js'), H = await import('/photos/app/hdr.js');
    for (let i = 0; i < 3000 && !(s.ready && s.pipeline() === 'graph' && s.photo?.() && E.edit()); i++) await new Promise((r) => setTimeout(r, 100));
    const o = await import('/photos/app/doc/open.js'); o.set('light.exposure', 1.5, { label: 'Exposure' });
    for (let i = 0; i < 50 && E.edit()?.light?.exposure !== 1.5; i++) await new Promise((r) => setTimeout(r, 100));
    const photo = s.photo(), edit = E.edit();
    const im = async (/** @type {boolean} */ hdr) => { const q = await photo.render({ edit, region: 'all', level: 2, tier: 'full', purpose: 'view', output: { space: 'srgb', depth: 8, dither: false, ...(hdr ? { hdr: true } : {}) }, owner: 'test' }); return new ImageData(new Uint8ClampedArray(q.words.buffer, q.words.byteOffset, q.words.byteLength).slice(), q.rect.w, q.rect.h); };
    const sdr = await im(false), hdr = await im(true), g = H.gainMap(sdr, hdr);
    // where the SDR is dark the HDR rendition is the same picture (a quarter of it, encoded); where it is near white, not
    let agree = 0, dark = 0, lifted = 0, bright = 0;
    const dec = (/** @type {number} */ v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    for (let i = 0; i < g.data.length; i++) {
      const y = dec(sdr.data[i * 4 + 1]), yh = 4 * dec(hdr.data[i * 4 + 1]);
      if (y < 0.3 && y > 0.02) { dark++; if (Math.abs(yh / y - 1) < 0.12) agree++; }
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
  assert.ok(r.dark > 1000 && r.agree > 0.9, `below the roll-off the renditions agree (${(100 * r.agree).toFixed(1)} % of ${r.dark})`);
  assert.ok(r.bright > 100 && r.lifted > 0.5, `near white the gain map lifts (${(100 * r.lifted).toFixed(1)} % of ${r.bright})`);
  assert.ok(r.max > 0.5 && r.max <= 2, `GainMapMax ${r.max.toFixed(2)} stops`);
  const dir = mkdtempSync(join(tmpdir(), 'uhdr-')), file = join(dir, 'u.jpg');
  writeFileSync(file, Buffer.from(r.b64, 'base64'));
  const py = `import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1])\nprint(im.format, getattr(im, 'n_frames', 1), im.size)\nim.seek(1)\nprint(im.size)`;
  let out = '';
  try { out = execFileSync('python3', ['-c', py, file], { encoding: 'utf8' }); } catch (e) { if (/No module named/.test(String(/** @type {any} */ (e).stderr))) return; throw e; }
  const [first, second] = out.trim().split('\n');
  assert.match(first, /^MPO 2 /, `read as two images: ${first}`);
  assert.equal(second, `(${r.w}, ${r.h})`, 'the gain map at the primary\'s shape');
  assert.match(Buffer.from(r.b64, 'base64').toString('latin1'), /hdrgm:GainMapMax/);
  assert.deepEqual(errors, []);
});
