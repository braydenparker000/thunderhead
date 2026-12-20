// The print on the West wall (frontend/chapel/gallery.js), in Chromium: a photo from the phone's own Photos is drawn
// into a print 640 pixels wide, so it is decoded little more than that, never whole (a camera's 12 megapixels held
// 48 MB for the moment they took). So: a photo, wide or tall, comes 960 pixels wide, its shape kept; a panorama too
// low for the print at that width comes by its height instead, half as high again as the print; and what does not
// decode is nothing. The pictures are invented: a red half and a blue half. Drawn, the print goes up into a texture
// made once, at its first drawing, with all its mipmaps (sent up again with each print: its first level replaced and
// the rest made again, never the texture made anew), and let go with the gallery.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { blankPage, inventedRoom, standIn } from './fixtures/chapel-stand-in.mjs';

const live = Boolean(process.env.SITE_URL);
const opts = { skip: live && 'local only' };
/** @type {any} */ let server;
/** @type {import('playwright').Browser} */ let browser;
let base = '';
before(async () => {
  if (live) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  server?.close();
});

test("a photo for the print is decoded at the print's size, its shape kept", opts, async () => {
  const page = await browser.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page, base);
  const got = await page.evaluate(async () => {
    const { decodePrint, DECODE_W } = await import('/chapel/gallery.js');
    /** A photo: red on the left half, blue on the right. @param {number} w @param {number} h */
    const photo = async (w, h) => {
      const c = new OffscreenCanvas(w, h);
      const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
      g.fillStyle = 'rgb(220,30,30)';
      g.fillRect(0, 0, w / 2, h);
      g.fillStyle = 'rgb(30,30,220)';
      g.fillRect(w / 2, 0, w / 2, h);
      return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    };
    /** Its size, and the colour a little in from each side. @param {ImageBitmap | null} b */
    const read = (b) => {
      if (!b) return null;
      const g = /** @type {OffscreenCanvasRenderingContext2D} */ (new OffscreenCanvas(b.width, b.height).getContext('2d'));
      g.drawImage(b, 0, 0);
      const at = (/** @type {number} */ x) => {
        const [r, , bl] = g.getImageData(x, b.height >> 1, 1, 1).data;
        return r > 150 && bl < 100 ? 'red' : bl > 150 && r < 100 ? 'blue' : 'other';
      };
      const out = { size: [b.width, b.height], left: at(8), right: at(b.width - 8) };
      b.close();
      return out;
    };
    return {
      wide: DECODE_W,
      landscape: read(await decodePrint(await photo(3000, 2000))),
      portrait: read(await decodePrint(await photo(2000, 3000))),
      panorama: read(await decodePrint(await photo(4000, 600))),
      nothing: read(await decodePrint(new Blob(['not a picture'], { type: 'image/jpeg' }))),
    };
  });
  assert.equal(got.wide, 960);
  assert.deepEqual(got.landscape, { size: [960, 640], left: 'red', right: 'blue' });
  assert.deepEqual(got.portrait, { size: [960, 1440], left: 'red', right: 'blue' });
  // 960 wide it would be 144 high, under the print's 436: so 654 high (436 and half again), 4360 wide
  assert.deepEqual(got.panorama, { size: [4360, 654], left: 'red', right: 'blue' });
  assert.equal(got.nothing, null);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the print goes up into a texture made once, with all its mipmaps, and is let go with the gallery', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  await context.addInitScript(standIn);
  const page = await context.newPage();
  /** @type {string[]} */ const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page, base);
  await page.evaluate(inventedRoom, {});
  const got = await page.evaluate(async () => {
    const chapel = /** @type {any} */ (window).__chapel;
    const { createGallery } = await import('/chapel/gallery.js');
    /** @type {string[]} */ const log = [];
    const gl = new Proxy(chapel.gl, {
      get(t, k) {
        const v = t[k];
        /** @param {string} line */
        const note =
          (line) =>
          (/** @type {any[]} */ ...a) => {
            log.push(line.replace('$', () => `${a[a.length - 1]?.width}x${a[a.length - 1]?.height}`));
            return v.apply(t, a);
          };
        if (k === 'texStorage2D') return (/** @type {any[]} */ ...a) => (log.push(`made ${a[3]}x${a[4]}, ${a[1]} levels`), v.apply(t, a));
        if (k === 'texSubImage2D') return note('sent $');
        if (k === 'texImage2D') return note('made anew $');
        if (k === 'generateMipmap') return note('mipmapped');
        if (k === 'deleteTexture') return (/** @type {any} */ x) => (x && log.push('let go'), v.call(t, x));
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    /** @type {any} */ let surf;
    const surfaces = Object.create(chapel.surfaces);
    surfaces.add = (/** @type {any[]} */ ...a) => (surf = chapel.surfaces.add(...a));
    // the print's place on the West wall (invented)
    const scene = { hotspots: { photos: [{ name: 'APP_PHOTOS_AlpinePrint', min: [-2, 1.2, -0.3], max: [-1.98, 1.6, 0.3] }] } };
    const gallery = createGallery({ chapel: { gl, surfaces, changed: () => chapel.changed() }, scene });
    const unseen = { show: surf.show, tex: surf.tex };
    const photo = new OffscreenCanvas(300, 200);
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (photo.getContext('2d'));
    g.fillStyle = 'rgb(220,30,30)';
    g.fillRect(0, 0, 300, 200);
    gallery.setImage(photo);
    const first = surf.tex;
    gallery.setImage(photo);
    const kept = surf.tex === first && first !== unseen.tex;
    const shown = surf.show;
    gallery.destroy();
    return { unseen: unseen.show, kept, shown, log };
  });
  assert.deepEqual(got, {
    unseen: false,
    kept: true,
    shown: true,
    log: ['made 640x436, 10 levels', 'sent 640x436', 'mipmapped', 'sent 640x436', 'mipmapped', 'let go', 'let go'],
  });
  assert.deepEqual(errors, []);
  await context.close();
});
