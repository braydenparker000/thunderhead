// Blown highlights rebuilt on the sensor's sites before the demosaic (frontend/lab/engine/oppose.js, after darktable's
// "inpaint opposed"). The made-up photo (known.js) has a white sun in its sky that clips green and nothing else (the
// usual daylight case: green is the most sensitive), so where green clipped the truth is a near-white. Both ways, the
// old (the rebuild after the demosaic only, `opposed: false`) and the new, are measured at 100 % on a software GPU: how
// many of the pixels with a clipped colour have a magenta cast (Oklab a over 0.02 with b under 0.02, i.e. red and blue
// over green), how rough the clipped disc is (a first try, whose demosaic kept its first look's colours to the
// sensor's white while green went over it, left a pattern of 15 levels there), and that nothing else moved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
let server, browser, base;
before(async () => {
  if (opts.skip) return;
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...exe, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] });
});
after(async () => { await browser?.close(); server?.close(); });

test('blown highlights rebuilt on the mosaic: no magenta where green clipped, and the rest of the picture as it was', opts, async () => {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
  await page.waitForSelector('html[data-bench=ready]');
  const r = await page.evaluate(async () => {
    const { known, CAMERA } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js');
    const n = 480, k = known(n), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null); await eng.render(-1.5, 1, { fit: false });   // darker, so the sun's rebuilt colour shows rather than going to white
    const X = 330, Y = 290, S = 110, shot = async (/** @type {boolean} */ on) => {
      const big = await full(eng, { ...k, meta: { ...k.meta, opposed: on } }, k.mosaic.slice()), v = await big.view(240, 240, null, true), at = await v.region(X, Y, S, S), d = (await v.read()).data; v.dispose(); big.dispose(); return { at: [at.X, at.Y, at.cw, at.ch], d };
    };
    const off = await shot(false), on = await shot(true);
    if (off.at.join() !== `${X},${Y},${S},${S}`) throw new Error(`the view went to ${off.at}`);
    const lin = (s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
    const oklab = (r, g, b) => { [r, g, b] = [r, g, b].map((v) => lin(v / 255)); const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
    // the pixels where a colour clipped (any of the truth's three, white-balanced back to the sensor, over 0.97), and a ring 3 pixels round them
    const clipped = (x, y) => [0, 1, 2].some((c) => k.truth[(y * n + x) * 3 + c] >= 0.97);
    const stats = (/** @type {Uint8ClampedArray} */ d) => { let mag = 0, cnt = 0, ring = 0, ringMag = 0, sumA = 0;
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const x = X + i, y = Y + j, o = (j * S + i) * 4, [, a, b] = oklab(d[o], d[o + 1], d[o + 2]), m = a > 0.02 && b < 0.02;
        if (clipped(x, y)) { cnt++; mag += m ? 1 : 0; sumA += a; }
        else { let near = false; for (let q = -3; q <= 3 && !near; q++) for (let p = -3; p <= 3 && !near; p++) near = clipped(x + p, y + q); if (near) { ring++; ringMag += m ? 1 : 0; } }
      }
      // how rough the clipped disc is: the mean step between a pixel and the next (a rebuild that goes wrong site by site shows as a pattern)
      let rough = 0, rn = 0; for (let j = 0; j < S; j++) for (let i = 0; i + 1 < S; i++) if (clipped(X + i, Y + j)) { const o = (j * S + i) * 4; for (let c = 0; c < 3; c++) rough += Math.abs(d[o + c] - d[o + 4 + c]); rn += 3; }
      return { cnt, mag: mag / Math.max(1, cnt), ring, ringMag: ringMag / Math.max(1, ring), a: sumA / Math.max(1, cnt), rough: rough / Math.max(1, rn) }; };
    // and away from the sun the picture is the same: the rebuild touches clipped sites alone
    let same = 0, far = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const x = X + i, y = Y + j; if (Math.hypot(x - 0.8 * n, y - 0.72 * n) < 40) continue; far++; const o = (j * S + i) * 4; if ([0, 1, 2].every((c) => on.d[o + c] === off.d[o + c])) same++; }
    const save = async (d, name) => { const c = new OffscreenCanvas(S, S); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d), S, S), 0, 0); const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()); let s = ''; for (const v of b) s += String.fromCharCode(v); return btoa(s); };
    eng.dispose();
    return { at: [off.at, on.at], off: stats(off.d), on: stats(on.d), same, far, png: { off: await save(off.d), on: await save(on.d) } };
  });
  if (process.env.TH_CROPS) { const { writeFileSync } = await import('node:fs'); for (const [k, v] of Object.entries(r.png)) writeFileSync(`${process.env.TH_CROPS}/opposed-known-${k}.png`, Buffer.from(v, 'base64')); }
  console.log(`# clipped pixels: ${r.on.cnt}; magenta-cast ${(100 * r.off.mag).toFixed(1)} % before, ${(100 * r.on.mag).toFixed(1)} % after (mean Oklab a ${r.off.a.toFixed(4)} -> ${r.on.a.toFixed(4)}); ring round them: ${(100 * r.off.ringMag).toFixed(1)} % -> ${(100 * r.on.ringMag).toFixed(1)} % of ${r.on.ring}; roughness ${r.off.rough.toFixed(3)} -> ${r.on.rough.toFixed(3)}; away from the sun ${r.same} of ${r.far} pixels the same`);
  assert.ok(r.on.cnt > 300, `the sun clipped (${r.on.cnt} pixels)`);
  // (the old way leaves this neutral sun clean too: the frame pass's rebuild lifts green from the flagged colours. What is
  // held here is that the rebuild on the sites makes it no worse, and makes no pattern of its own)
  assert.ok(r.on.mag <= r.off.mag && r.on.mag < 0.05, `no more magenta pixels where it clipped (${r.off.mag.toFixed(3)} -> ${r.on.mag.toFixed(3)})`);
  assert.ok(r.on.rough <= r.off.rough * 1.15 + 0.05, `no pattern in the rebuilt disc (mean step ${r.off.rough.toFixed(3)} -> ${r.on.rough.toFixed(3)} levels)`);
  assert.ok(r.on.ringMag <= r.off.ringMag + 0.02, `and no more round it (${r.off.ringMag.toFixed(3)} -> ${r.on.ringMag.toFixed(3)})`);
  assert.equal(r.same, r.far, 'away from the sun, nothing changed');
  assert.deepEqual(errors, []);
  await page.close();
});
