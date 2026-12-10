// The picture at rest stays the picture (WP3's absolute rule, docs/design/EDITOR-ARCHITECTURE.md §9.1): every frame the
// engine draws today, with every new develop feature at its default, hashes as it did before WP3 touched the shaders.
// The known photo (engine/known.js) is drawn as the fitted frame (table, exact, draft), with today's masks of every
// kind, through a crop with keystone, as a thumbnail, as a 100 % region and as an export band (32-bit floats), each
// read back and hashed. The hashes were pinned on this software GPU from the tree before any WP3 change
// (tests/fixtures/lab-develop-rest.json); `TH_PIN=1` writes them again, only ever on purpose. Re-pinned 2026-12-02 for
// region, band, crop and cropRegion only (the settled warp's Lanczos-3, §9.2), after the new and old renders were looked at
// side by side: no seam, no softer edge (mean neighbour step 15.77 → 15.77 at 100 %, 16.3 → 17.3 on the cropped frame).
// Re-pinned 2026-12-02 again, every frame: process 3 (§9.2) became the only rendering (the owner's ruling), so the
// classic engine draws its frames, not process 2's. Before that, this tree's frames were checked bit-identical to the
// tree before the removal rendering process 3 (5afd6bbf); against process 2 they were looked at side by side: highlights
// roll off softer (clipped pixels 1.5 % → 0.1 % on the edited frame), no seam, no softer edge (neighbour step 18.2 →
// 18.4 edited, 36.0 → 36.0 at 100 %), greens and the rest of the tones as they were.
// Re-pinned 2026-12-03, every frame: the base curve got a toe and the highlight path to white changed (wgsl.js `film`,
// `shoulder`), and noise reduction and the demosaic's red/blue were rebuilt, each judged against the camera's JPEG,
// darktable and RawTherapee rather than against the frames pinned here (ΔE2000 to the camera 4.4 / 7.2 / 5.4 → 2.7 / 4.7 /
// 2.8 on three real files; known-photo PSNR 35.4 → 37.1 dB). The hashes GitHub's runner made are these, to the digit.
// Re-pinned 2026-12-08 (Part 2 color & math ceiling): true 1.0 highlight ceiling in wgsl.js `film`/`shoulder`, exact OkLab
// & sRGB/Display-P3 gamut mapping, monotone Fritsch-Carlson curves + luma scaling, isotropic/roughness film grain,
// 2D elliptical deconvolution PSF, and full-precision masks/heal. Measured on public CC0 40 MP X-E5 RAF (`xe5-8509`):
// +1.5 EV fitted peak 253 (0 px >=254) → 255 (72,723 px >=254), camera JPEG ΔE2000 unchanged (3.62 @96px, 0.05 px geom),
// default 100% crop bit-identical (PSNR 99 dB, max diff 0), pushed+grain+luma 100% crop false color 0.728 → 0.719, seam 96: 0.144 → 0.119.
// Re-pinned 2026-12-10, region, band and cropRegion only: finish.js had been reading slot 83 (lens headroom) instead of
// slot 87 (grainSize) for post-finish grain, so EDITED's `grainSize: 1.4` was previously ignored at 100 % and export.
// Fixing `f[83]` → `f[87]` in finish.js and removing the `/ p.noise.zw * p.noise.zw` round-trip in wgsl.js/grade.js
// restored Grain Size at 100 % and export and made Classic vs Graph develop bit-identical; all 10 other hashes (plain,
// edited, exact, draft, wide, masks, maskShown, thumb, crop, points) stayed bit-for-bit identical.
// Re-pinned 2026-12-10, the 6 combined global+mask hashes (masks, thumb, region, band, crop, cropRegion) only: Process 4
// smoothly widens Shadows (+3.0 stops) and Highlights (−2.8 stops) past ±50 while keeping [-50, +50] bit-identical.
// EDITED alone stays inside ±50, so all 7 other hashes (plain, edited, exact, draft, wide, maskShown, points) stayed
// bit-for-bit identical; the Linear mask pushes combined Highlights/Shadows past ±50 into the new knee (verified bit-exact
// between GitHub's runner and local SwiftShader).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const opts = { skip: Boolean(process.env.SITE_URL) && 'local only (a software GPU)', timeout: 600_000 };
const PIN = new URL('./fixtures/lab-develop-rest.json', import.meta.url);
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

/** Today's settings for a strongly edited frame (the session's `dials` shape), and masks of every kind. */
export const EDITED = {
  highlights: -0.4, shadows: 0.35, whites: 0.1, blacks: -0.15, saturation: 0.2, vibrance: 0.3, clarity: 0.3, texture: 0.25, dehaze: 0.2, vignette: -0.3, grain: 0.3, grainSize: 1.4, chrome: 0.4, chromeBlue: 0.3,
};

test('frame, masks, crop, thumbnail, 100 % region and export band hash as pinned', opts, async () => {
  const got = await page.evaluate(async (EDITED) => {
    const { known } = await import('/lab/engine/known.js'), { engine } = await import('/lab/engine/gpu.js'), { full } = await import('/lab/engine/full.js');
    const { mixerRows, gradeRows, curveRows, lumaRow } = await import('/lab/engine/grade.js');
    const hash = async (/** @type {ArrayBufferView} */ d) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
    const k = known(480), eng = await engine(document.createElement('canvas'), k, true);
    eng.setProfile(null);
    const v = { 'Mix Red Hue': 30, 'Mix Blue Sat': -40, 'Mix Green Lum': 25, 'Grade Shadows Hue': 220, 'Grade Shadows Sat': 40, 'Grade Highlights Hue': 40, 'Grade Highlights Sat': 30, 'Grade Global Lum': 10, Blending: 60, Balance: 20 };
    const curve = { RGB: [[0, 0], [0.3, 0.25], [0.7, 0.8], [1, 1]], R: [[0, 0], [0.5, 0.55], [1, 1]], Luma: [[0, 0], [0.5, 0.45], [1, 1]] };
    const edited = { ...EDITED, mixer: mixerRows(v), grade: gradeRows(v), curve: curveRows(curve), luma: lumaRow(curve) };
    const masks = [
      { kind: 'Radial', n: 1, invert: false, a: [0.5, 0.4, 0.25, 0.2], vals: { Exposure: 0.8, Contrast: 30, Saturation: -40, Hue: 20, Temp: 30, Tint: -20, Feather: 60 } },
      { kind: 'Linear', n: 1, invert: true, a: [0.1, 0.1, 0.5, 0.6], vals: { Highlights: -50, Shadows: 40, Clarity: 40, Amount: 70 } },
      { kind: 'Luminance', n: 1, invert: false, pick: [0.6], vals: { Whites: 30, Blacks: -20, Texture: 30, Range: 40 } },
      { kind: 'Color', n: 1, invert: false, pick: [0.1, 0.05], vals: { Saturation: 50, Dehaze: 30 } },
      { kind: 'Brush', n: 1, invert: false, strokes: [{ id: 1, r: 0.08, feather: 0.5, flow: 0.8, erase: false, pts: [0.2, 0.2, 0.5, 0.3, 0.7, 0.6] }], vals: { Exposure: -0.6, Sharpness: 40 } },
    ];
    const out = {};
    const shot = async (/** @type {string} */ name, /** @type {number} */ ev, /** @type {number} */ c, /** @type {any} */ more) => { await eng.render(ev, c, more); out[name] = await hash((await eng.snapshot()).data); };
    await shot('plain', 0.25, 1, {});
    await shot('edited', 0.6, 1.25, edited);
    await shot('exact', 0.6, 1.25, { ...edited, exact: true });
    await shot('draft', 0.6, 1.25, { ...edited, draft: true });
    await shot('wide', 0.6, 1.25, { ...edited, wide: true });
    await shot('masks', 0.4, 1.1, { ...edited, masks, baseEv: 0.25 });
    await shot('maskShown', 0.4, 1.1, { masks, baseEv: 0.25, showMaskNo: 0 });
    await eng.render(0.6, 1.25, { ...edited, masks, thumbW: 96 }); out.thumb = await hash((await eng.readThumb()).data);
    const big = await full(eng, k, k.mosaic.slice());
    const region = async (/** @type {boolean} */ deep) => { const vw = await big.view(120, 120, null, true, deep), at = await vw.region(150, 130, 120, 120); const d = deep ? await vw.halves() : (await vw.read()).data; vw.dispose(); return [at.cw, at.ch, await hash(d)].join(':'); };
    await eng.render(0.4, 1.1, { ...edited, masks, baseEv: 0.25, fit: false });
    out.region = await region(false); out.band = await region(true);
    eng.setGeometry({ distortion: 0.2, crop: { quarter: 1, flipH: true, flipV: false, angle: 4, vertical: 20, horizontal: -15, scale: 10, rect: { x: 0.1, y: 0.05, w: 0.8, h: 0.85 } } });
    await shot('crop', 0.4, 1.1, { ...edited, masks, baseEv: 0.25 });
    out.cropRegion = await region(false);
    out.points = [eng.maskPoint(0.3, 0.7), eng.shownPoint(0.4, 0.2)].flat().map((x) => x.toFixed(9)).join(',');
    big.dispose(); eng.dispose();
    return out;
  }, EDITED);
  if (process.env.TH_PIN || !existsSync(PIN)) { writeFileSync(PIN, `${JSON.stringify(got, null, 2)}\n`); console.log('pinned', got); return; }
  const want = JSON.parse(readFileSync(PIN, 'utf8'));
  assert.deepEqual(got, want);
});
