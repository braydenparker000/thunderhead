#!/usr/bin/env node
// Truth by construction (docs/engineering/TRUTH.md): a real photo's 100 % crop (a clean base-ISO render, from render.mjs)
// taken down 3× with a Lanczos filter, so each pixel is the mean of nine measured ones and its RGB is known: the "scene
// truth". It is turned back into white-balanced camera-linear values the way engine/known.js makes its made-up photo
// (the same exposure and white balance), laid out on the X-Trans 6 × 6 pattern the decoder reports (known.js CFA), and
// given the sensor's own shot and read noise at ISO 160, 1600 and 6400 (engine/noise.js, seeded). Each build's own
// demosaic (classic; and classic followed by its noise reduction at the editor's starting strength) and Starfish
// (neural.js, told the noise) then make the colours back, read as floats before any tone, and are scored against the truth
// with known.js `score` (PSNR overall and of colour alone) plus SSIM and a chroma error on the gamma picture. A score is
// fair to a network: the truth is a picture, not another demosaic's output.
//
//   node scripts/truth/synth.mjs --roots rel=<checkout>,new=<checkout> --crops <png>,<png> --out <folder> [--n 480]
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import sharp from 'sharp';
import { launch, site } from './page.mjs';
import { save } from './compare.mjs';
import { ssim } from '../../frontend/lab/selftest/metrics.js';

const args = process.argv.slice(2), opt = (/** @type {string} */ k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const ISOS = [160, 1600, 6400];

/** The scene truth from an sRGB crop: n × n linear RGB (0..1), the crop's middle taken down 3× (Lanczos). @param {string} file @param {number} n */
async function truthOf(file, n) {
  const m = await sharp(file).metadata(), side = Math.min(/** @type {number} */ (m.width), /** @type {number} */ (m.height), 3 * n);
  const { data } = await sharp(file).extract({ left: (/** @type {number} */ (m.width) - side) >> 1, top: (/** @type {number} */ (m.height) - side) >> 1, width: side, height: side })
    .removeAlpha().resize(n, n, { kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  const lin = (/** @type {number} */ v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return Float32Array.from(data, lin);
}

/** In a build's engine page: the truth laid on the pattern with noise, made back by each maker, read as floats. */
const inPage = async (/** @type {{ lin: number[], n: number, iso: number }} */ o) => {
  const { CAMERA, CFA } = await import('/lab/engine/known.js'), { noiseAt } = await import('/lab/engine/noise.js');
  const { demosaicer, phaseOf } = await import('/lab/engine/demosaic.js'), { demosaicer: network } = await import('/lab/engine/neural.js'), { denoiser } = await import('/lab/engine/denoise.js');
  const { n, iso } = o, { wb, black, white } = CAMERA, range = white - black, EXPOSE = 0.2, truth = new Float32Array(n * n * 3), mosaic = new Uint16Array(n * n);
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 3; c++) truth[i * 3 + c] = Math.min(1, (o.lin[i * 3 + c] * EXPOSE * 1.25) / wb[c]);   // known.js's exposure (score() takes 1.25 back off)
  const noise = noiseAt(iso); let seed = 12345 + iso;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; }, gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const c = +CFA[(y % 6) * 6 + (x % 6)], v = truth[(y * n + x) * 3 + c]; mosaic[y * n + x] = Math.round(black + Math.min(1, Math.max(0, v + Math.sqrt(Math.max(0, noise.a[c] * v + noise.b[c])) * gauss())) * range); }
  const adapter = await navigator.gpu.requestAdapter(), device = await /** @type {GPUAdapter} */ (adapter).requestDevice({ requiredLimits: { maxStorageBufferBindingSize: /** @type {GPUAdapter} */ (adapter).limits.maxStorageBufferBindingSize, maxBufferSize: /** @type {GPUAdapter} */ (adapter).limits.maxBufferSize } });
  const make = device.createBuffer.bind(device);
  device.createBuffer = (d) => make({ ...d, usage: d.usage & GPUBufferUsage.MAP_READ ? d.usage : d.usage | GPUBufferUsage.COPY_SRC });
  const tex = device.createTexture({ size: [n, n], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: tex }, mosaic, { bytesPerRow: n * 2 }, [n, n]);
  const info = { phase: phaseOf({ cfa: CFA, cfaWidth: 6 }) || [0, 0], black, white, wb, chroma: [0, 0, 0], opposed: false, iso, noise: { a: noise.a, b: noise.b }, fringe: null };
  const start = Math.max(0, Math.min(40, 20 * Math.log2(iso / 400)));   // the editor's starting Noise for this ISO (full.js `start`)
  /** @type {Record<string, number[] | string>} */ const out = {};
  for (const way of ['classic', 'classicNR', 'starfish']) {
    const t0 = performance.now();
    try {
      const dm = way === 'starfish' ? await network(device, tex, info, n, n) : await demosaicer(device, tex, info, n, n), enc = device.createCommandEncoder(), made = [dm];
      dm.run(enc, 0, 0, n, n, null);
      if (way === 'classicNR' && start > 0) { const dn = await denoiser(device, dm.out); made.push(dn); dn.run(enc, n, n, noise, (2.5 * start) / 100, (4 * start) / 100); }
      const read = make({ size: n * n * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      enc.copyBufferToBuffer(dm.out, 0, read, 0, n * n * 8); device.queue.submit([enc.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const u = new Uint32Array(read.getMappedRange().slice(0)), f = new Array(n * n * 3);
      for (let i = 0; i < n * n; i++) { f[i * 3] = (u[i * 2] & 65535) / 65535; f[i * 3 + 1] = (u[i * 2] >>> 16) / 65535; f[i * 3 + 2] = (u[i * 2 + 1] & 65535) / 65535; }
      read.destroy(); for (const m of made) m.destroy();
      out[way] = f; out[`${way}Ms`] = String(Math.round(performance.now() - t0));
    } catch (e) { out[way] = `failed: ${/** @type {Error} */ (e).message}`; }
  }
  tex.destroy(); device.destroy();
  return { out, truth: Array.from(truth) };
};

/** The gamma picture known.js scores in, as RGBA bytes. @param {Float32Array | number[]} f @param {number} n */
function shown(f, n) {
  const wb = [1.96, 1, 1.82], d = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < n * n; i++) { for (let c = 0; c < 3; c++) d[i * 4 + c] = 255 * Math.min(1, Math.max(0, (f[i * 3 + c] * wb[c]) / 0.2 / 1.25)) ** (1 / 2.2); d[i * 4 + 3] = 255; }
  return { data: d, width: n, height: n };
}
/** Mean ΔE-like chroma error: |(R−G, B−G) − truth's| on the gamma picture, in levels of 255. @param {ReturnType<typeof shown>} a @param {ReturnType<typeof shown>} t */
function chromaErr(a, t) {
  let s = 0, k = 0; const E = 24, n = a.width;
  for (let y = E; y < n - E; y++) for (let x = E; x < n - E; x++) { const i = (y * n + x) * 4; s += Math.hypot(a.data[i] - a.data[i + 1] - (t.data[i] - t.data[i + 1]), a.data[i + 2] - a.data[i + 1] - (t.data[i + 2] - t.data[i + 1])); k++; }
  return s / k;
}

async function main() {
  const roots = Object.fromEntries(opt('roots').split(',').map((s) => s.split('=')).map(([k, v]) => [k, resolve(v)])), crops = opt('crops').split(',').map((f) => resolve(f)), out = resolve(opt('out')), n = Number(opt('n', '480'));
  mkdirSync(out, { recursive: true });
  const browser = await launch(), rows = /** @type {any[]} */ ([]), html = /** @type {string[]} */ ([]);
  try {
    for (const [label, root] of Object.entries(roots)) {
      const { server, base } = await site(root), page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: 'block' });
      page.on('pageerror', (e) => console.error(`[${label}] ${e.message}`));
      await page.goto(`${base}/lab/engine/?readback`, { waitUntil: 'load' });
      await page.waitForSelector('html[data-bench=ready]', { timeout: 120_000 });   // (the page may reload once to run threads)
      for (const file of crops) {
        const lin = await truthOf(file, n), scene = basename(file).replace(/\.png$/, '');
        for (const iso of ISOS) {
          const r = await page.evaluate(inPage, { lin: Array.from(lin), n, iso });
          const truthIm = shown(r.truth, n);
          if (label === Object.keys(roots)[0]) await save(truthIm, join(out, `${scene}-truth.png`));
          for (const way of ['classic', 'classicNR', 'starfish']) {
            const f = r.out[way];
            if (typeof f === 'string') { rows.push({ label, scene, iso, way, error: f }); continue; }
            const s = await page.evaluate(({ f, t, n }) => import('/lab/engine/known.js').then((k) => { const x = k.score(new Float32Array(f), new Float32Array(t), n); return { psnr: x.psnr, colour: x.colour }; }), { f, t: r.truth, n });
            const im = shown(f, n), row = { label, scene, iso, way, ms: Number(r.out[`${way}Ms`]), psnr: s.psnr, colourPsnr: s.colour, ssim: +ssim(im, truthIm).toFixed(4), chroma: +chromaErr(im, truthIm).toFixed(2) };
            rows.push(row); console.log(JSON.stringify(row));
            const name = `${scene}-${iso}-${label}-${way}.png`; await save(im, join(out, name));
            html.push(`<figure><img src="${name}"><figcaption>${label} ${way} ISO ${iso}: ${row.psnr} dB, colour ${row.colourPsnr} dB, SSIM ${row.ssim}, chroma ${row.chroma} (${row.ms} ms)</figcaption></figure>`);
          }
        }
      }
      await page.close(); server.close();
    }
  } finally { await browser.close(); }
  writeFileSync(join(out, 'summary.json'), JSON.stringify({ n, isos: ISOS, crops: crops.map((c) => basename(c)), rows }, null, 1));
  writeFileSync(join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Truth by construction</title><style>body{font:13px system-ui;background:#111;color:#ddd;margin:16px}.g{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:${n}px}img{width:${n}px;image-rendering:pixelated}figcaption{color:#aaa}</style>
<h1>Truth by construction</h1><p>Truth: a real crop taken down 3× (each pixel nine measured ones), laid on the X-Trans pattern with the sensor's noise; each build's makers against it (gamma 2.2 picture, white-balanced). Truth images are <code>*-truth.png</code>.</p><div class="g">${html.join('')}</div>`);
  console.log(`→ ${join(out, 'index.html')}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
