// Black & white and Brightness (docs/design/EDITOR-ARCHITECTURE.md §9.2, 2026-12-02; graph/wgsl/extras.js `mono`,
// `brighten`) on the known photo (engine/known.js), through the classic engine and the shared block (graph/params.js
// `frameArgs`):
// 1. B&W on makes every pixel grey (r = g = b); a colour's slider darkens or lightens that colour's pixels in the grey and
//    leaves neutral pixels where they were; the table and the exact maths agree; grading tints the grey (toning);
// 2. Brightness lifts the midtones and keeps black and white: the darkest and brightest pixels hardly move, the middle
//    ones rise (the darkest hundredth by under a third as much), and no brighter pixel comes out darker than a dimmer one;
// 3. both at their starts leave the frame as it was, to the bit.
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
  await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/?readback`, { waitUntil: 'load' });
});
after(async () => { await browser?.close(); server?.close(); });

test('black & white makes grey, its mix moves each colour; Brightness lifts midtones and keeps the ends', opts, async () => {
  const r = await page.evaluate(async () => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { frameArgs } = await import('/lab/engine/graph/params.js');
    const { emptyEdit } = await import('/photos/app/doc/schema.js'), { setAt } = await import('/photos/app/doc/paths.js');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const set = (/** @type {any} */ o) => Object.entries(o).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), emptyEdit());
    const shot = async (/** @type {any} */ e, more = {}) => { const a = frameArgs(e, { shotEv: 0.25 }); await eng.render(a.ev, a.contrast, { ...a.more, dither: false, ...more }); return (await eng.snapshot()).data; };
    const hash = async (/** @type {ArrayBufferView} */ d) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
    // Oklab of an sRGB pixel (what band it is in, how colourful)
    const lin = (/** @type {number} */ v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const oklab = (/** @type {number} */ R, /** @type {number} */ G, /** @type {number} */ B) => {
      const r = lin(R), g = lin(G), b = lin(B), l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
    };
    const plain = await shot(emptyEdit()), plainHash = await hash(plain);
    const atStart = await hash(await shot(set({ 'color.bw.on': false, 'color.bw.mix.blue': -80, 'light.brightness': 0 })));
    const grey = await shot(set({ 'color.bw.on': true }));
    const blueDown = await shot(set({ 'color.bw.on': true, 'color.bw.mix.blue': -100, 'color.bw.mix.aqua': -100 }));
    const exact = await shot(set({ 'color.bw.on': true, 'color.bw.mix.blue': -100, 'color.bw.mix.aqua': -100 }), { exact: true });
    const toned = await shot(set({ 'color.bw.on': true, 'color.grading.shadows.h': 220, 'color.grading.shadows.s': 60, 'color.grading.highlights.h': 40, 'color.grading.highlights.s': 60 }));
    let notGrey = 0, blueDark = 0, blueN = 0, neutralMove = 0, neutralN = 0, tint = 0; const apart = [];
    for (let i = 0; i < plain.length; i += 4) {
      notGrey = Math.max(notGrey, Math.abs(grey[i] - grey[i + 1]), Math.abs(grey[i + 2] - grey[i + 1]));
      const [, a, b] = oklab(plain[i], plain[i + 1], plain[i + 2]), ch = Math.hypot(a, b), hue = Math.atan2(b, a);
      if (ch > 0.08 && hue < -1.3 && hue > -2.9 && grey[i] > 30) { blueN++; blueDark += (blueDown[i] < grey[i] - 3) ? 1 : 0; }   // blue to aqua, colourful
      if (ch < 0.01) { neutralN++; neutralMove += Math.abs(blueDown[i] - grey[i]); }
      apart.push(Math.abs(exact[i] - blueDown[i]));
      tint = Math.max(tint, Math.abs(toned[i] - toned[i + 2]));
    }
    // Brightness: each pixel's grey level before and after (the B&W frame, so one number a pixel)
    const lifted = await shot(set({ 'color.bw.on': true, 'light.brightness': 100 }));
    const pairs = []; for (let i = 0; i < grey.length; i += 4) pairs.push([grey[i], lifted[i]]);
    pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const n1 = Math.floor(pairs.length / 100), lo = pairs.slice(0, n1), hi = pairs.filter((p) => p[0] >= 240), mid = pairs.filter((p) => p[0] >= 100 && p[0] <= 150);
    const mean = (/** @type {number[][]} */ a) => a.reduce((t, p) => t + p[1] - p[0], 0) / Math.max(1, a.length);
    let inverted = 0; for (let j = 1; j < pairs.length; j++) if (pairs[j][0] > pairs[j - 1][0] + 2 && pairs[j][1] < pairs[j - 1][1] - 2) inverted++;
    // in colour, Brightness keeps hue: a pixel's channels keep their order
    const colourLift = await shot(set({ 'light.brightness': 100 }));
    let order = 0; for (let i = 0; i < plain.length; i += 4) { const a = [plain[i], plain[i + 1], plain[i + 2]], b = [colourLift[i], colourLift[i + 1], colourLift[i + 2]]; if (Math.max(...a) < 245 && ((a[0] - a[1]) * (b[0] - b[1]) < -40 || (a[2] - a[1]) * (b[2] - b[1]) < -40)) order++; }
    eng.dispose();
    apart.sort((a, b) => a - b);
    return { plainHash, atStart, notGrey, blueN, blueDark, neutralN, neutralMove: neutralMove / Math.max(1, neutralN), apart: [apart[Math.floor(apart.length * 0.999)], apart.at(-1)], tint, lo: [lo.length, mean(lo)], hi: [hi.length, mean(hi)], mid: [mid.length, mean(mid)], inverted, order };
  });
  console.log(JSON.stringify(r));
  assert.equal(r.atStart, r.plainHash, 'B&W off and Brightness 0 leave the frame as it was, to the bit');
  assert.ok(r.notGrey <= 1, `B&W makes every pixel grey (r, g, b within ${r.notGrey})`);
  assert.ok(r.blueN > 200 && r.blueDark / r.blueN > 0.9, `Blue and Aqua at −100 darken the blue pixels (${r.blueDark} of ${r.blueN})`);
  assert.ok(r.neutralN > 200 && r.neutralMove <= 1.5, `neutral pixels stay where they were (on average ${r.neutralMove} over ${r.neutralN})`);
  // (as the colour mixer does: on this photo the 65-point table and the exact maths are 4 codes apart at the 99.9th percentile
  // with nothing set, 6 with Blue and Aqua's luminance at −100 in the mixer, measured 2026-12-02)
  assert.ok(r.apart[0] <= 8, `the table and the exact maths agree as the mixer's do (99.9th percentile, most: ${r.apart})`);
  assert.ok(r.tint > 4, `grading tints the grey (${r.tint})`);
  assert.ok(r.lo[0] > 50 && r.lo[1] < 0.3 * r.mid[1], `the darkest pixels move far less than the midtones (${r.lo} against ${r.mid})`);
  assert.ok(r.hi[0] > 50 && Math.abs(r.hi[1]) < 2.5, `white stays white (${r.hi}; from 240: process 3’s shoulder brings fewer pixels to 250)`);
  assert.ok(r.mid[0] > 500 && r.mid[1] > 12, `the midtones rise (${r.mid})`);
  assert.equal(r.inverted, 0, 'no brighter pixel comes out darker than a dimmer one');
  assert.equal(r.order, 0, 'in colour, Brightness keeps each pixel\'s channels in their order (hue holds)');
});
