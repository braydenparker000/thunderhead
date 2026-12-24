// @ts-check
// Full resolution, for 100 % and export: the sensor's own pixels on the GPU, and views of them. A view is a
// rectangle of the upright photo at one sensor pixel a pixel. demosaic.js makes its colours; the frame pass
// that develops the editing copy (wgsl.js) then develops them, with the same colour table and tone mask, so a
// view matches the fitted photo and follows every control. Between the two the rectangle is laid out as the
// picture (warp.js): demosaic.js makes the part of the sensor it draws on, which is a little more than itself. Only what is looked at is ever made: a screenful at
// 100 %, or one band of an export.
import { compile as compileDemosaic, demosaicer, phaseOf } from './demosaic.js';
import { USIZE, WGSL } from './wgsl.js';
import { reach, warper } from './warp.js';
import { fringeOf } from './lens.js';
import { compile as compileNet, demosaicer as network, grainShare } from './neural.js';
import { timed } from './net-tune.js';
import { clipBlend } from './net-clip.js';
import { autoWays } from './net-auto.js';
import { crew, helper } from './net-cpu.js';
import { SIDE, TILE, need, remake } from './proxy-hq.js';
import { share, wait, waitIn, went } from './gentle.js';
import { room } from './gpu-memory.js';
import { doing, mark, turn } from './work.js';
import { dialled, fitNoise, photoNoise, sensorNoise, noiseFloor } from './noise-fit.js';
import { FINISH_USIZE, finishBlock, finishPipe } from './finish.js';
import { compile as compileNoise, denoiser } from './denoise.js';
import { coarseAt } from './denoise-coarse.js';
import { WAVE_REACH } from './denoise-wave.js';
import { SENSOR } from './graph/params.js';
import { compile as compileSharp, sharpener, gateLeft } from './deconv.js';
import { compile as compilePicture, copier, upload } from './picture.js';
import { framePlane, needsLight, planePipe } from './light-plane.js';

// the frame pass writing floats, which every view uses (its last pass, finish.js, sharpens them): compiled at the
// first view, kept with its device. A screen view's are 16-bit (it ends in 8 bits); an export's 32-bit: its values
// are sRGB's numbers, and a half float holds those to 1/2048 above a half, eleven bits, where a 16-bit file wants
// sixteen (tests/lab-engine-quality-export16*.test.mjs)
const deeps = /** @type {WeakMap<GPUDevice, Record<string, Promise<GPUComputePipeline>>>} */ (new WeakMap());
// (`plane`: its area brightness read from a plane made first, light-plane.js)
const deepPipe = (/** @type {GPUDevice} */ device, /** @type {'rgba16float' | 'rgba32float'} */ format = 'rgba16float', plane = false) => {
  const mine = deeps.get(device) || {}, code = (plane && framePlane(format)) || WGSL.replace('texture_storage_2d<rgba8unorm, write>', `texture_storage_2d<${format}, write>`);
  deeps.set(device, mine);
  return (mine[format + plane] ||= device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } }));
};

/** Puts a photo's sensor pixels on the GPU, or a picture's own (a JPEG: picture.js). Null where full resolution
 * is not offered (a sensor that is not X-Trans, or one wider than the GPU's textures).
 * @param {Awaited<ReturnType<typeof import('./gpu.js').engine>>} e the photo's engine @param {{ meta: any }} img
 * @param {Uint16Array | ImageBitmap} mosaic the decoder's mosaic(), or a picture: the GPU keeps its own copy, so let go of this one after */
export async function full(e, img, mosaic) {
  const { device, lut, views, bendP } = e.gpu, W = /** @type {number} */ (img.meta.fullWidth), H = /** @type {number} */ (img.meta.fullHeight), phase = phaseOf(img.meta) || [0, 0];
  const sensor = mosaic instanceof Uint16Array ? mosaic : null;
  if (Math.max(W, H) > device.limits.maxTextureDimension2D || (sensor ? !phaseOf(img.meta) || sensor.length !== W * H : /** @type {ImageBitmap} */ (mosaic).width < W || /** @type {ImageBitmap} */ (mosaic).height < H)) return null;
  const tex = sensor ? device.createTexture({ size: [W, H], format: 'r16uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }) : upload(device, /** @type {ImageBitmap} */ (mosaic), W, H, img.meta.colorSpace === 'display-p3' ? 'display-p3' : 'srgb');
  // the full-size passes compile now, behind the photo already on screen: the first zoom to 100 % then only has to draw
  for (const p of [sensor ? compileDemosaic(device) : compilePicture(device), compileNoise(device), compileSharp(device), deepPipe(device), finishPipe(device, 'rgba8unorm')]) Promise.resolve(p).catch(() => {});
  const BAND = 1024;   // rows a step: 80 MB goes over without holding the page still
  for (let y = 0; sensor && y < H; y += BAND) {
    device.queue.writeTexture({ texture: tex, origin: [0, y] }, sensor, { offset: y * W * 2, bytesPerRow: W * 2 }, [W, Math.min(BAND, H - y)]);
    await new Promise((r) => setTimeout(r));
  }
  // the editing copy made again from these pixels at full resolution, crisper than the decoder's quick one and without its false colour on fine lines (proxy-hq.js)
  // (not where it would take more GPU memory than the phone has to spare: gpu-memory.js; a copy kept from before is given back by the session instead).
  // In tiles as large as this phone has taken (gentle.js: halved for each reset it was making, grown back as it is made); a while after a reset, later
  // (the session hears of it by `meta.onCopy`), so the photo, its full-size pixels and its views come first
  let gone = false;
  const copy = async () => {
    if (gone || !room(need(e.gpu.w, e.gpu.h))) return null;
    const made1 = mark('copy-maker'), maker = await (sensor ? demosaicer(device, tex, { phase, black: img.meta.black, white: img.meta.white, wb: img.meta.wb, chroma: img.meta.chroma, fringe: null }, SIDE, SIDE) : copier(device, tex, SIDE, SIDE)); made1();
    const tile = Math.max(28, Math.round(TILE * share('copy')));
    return remake(device, e.gpu.src, e.gpu.w, e.gpu.h, maker, W, H, () => e.alive() && !gone, sensor ? { mos: tex, phase, black: /** @type {number} */ (img.meta.black), white: /** @type {number} */ (img.meta.white), wb: /** @type {number[]} */ (img.meta.wb) } : null, tile)
      .then((made) => { if (made && !gone) { e.refresh(made); went('copy'); return made; } return null; }, (err) => { console.warn('the editing copy was not made again:', err); return null; }).finally(() => maker.destroy());
  };
  if (!img.meta.copyKept) {
    if (!waitIn('copy')) img.meta.copyMade = await copy();
    else wait('copy').then(copy).then((made) => { if (made) img.meta.onCopy?.(made); });
  }
  // and the network, where it will be used (meta.net: the owner's setting), a moment after the sensor's pixels are in
  // (not while they go over, nor in the photo's first frames): read, compiled and proved once for the device, so the
  // first rest at 100 % only has to run it
  // (a while after a reset, later: gentle.js)
  if (sensor && img.meta.net) setTimeout(async () => { await wait('prep'); await turn(); if (gone) return; const done = doing('Preparing Starfish'); compileNet(device).then((n) => (n.wino || n.v3 || n.v4 ? null : autoWays(device))).catch(() => {}).finally(done); }, 1500);   // Winograd/V3/Anvil need no direct-way tuning; autoWays runs only as fallback
  // How noisy a raw site is, for the network: as the photo says where it says (a made-up one), else read from the
  // photo's own flat places (noise-fit.js), held to within what this sensor can be; else the sensor's own figure.
  const told = (() => {
    if (!sensor) return null;
    if (img.meta.noise) return /** @type {{ a: number[], b: number[] }} */ (img.meta.noise);
    const own = sensorNoise(/** @type {number} */ (img.meta.iso) || 100, /** @type {number} */ (img.meta.dr) || 100), fit = fitNoise(sensor, W, H, /** @type {number} */ (img.meta.black), /** @type {number} */ (img.meta.white), phase, 3);
    const n = fit.ok && fit.a > 0.15 * own.a && fit.a < 3 * own.a ? fit : own;
    return { a: [n.a, n.a, n.a], b: [n.b, n.b, n.b], floor: noiseFloor(own) };
  })();
  const pic = () => { const g = e.gpu.geo(); return [g.ow, g.oh]; }, info = { phase, black: /** @type {number} */ (img.meta.black), white: /** @type {number} */ (img.meta.white), wb: /** @type {number[]} */ (img.meta.wb), chroma: /** @type {number[] | null} */ (img.meta.chroma || null), opposed: img.meta.opposed !== false, quick: !!img.meta.quick, iso: /** @type {number} */ (img.meta.iso) || 100, noise: told,
    fringe: fringeOf(img.meta.lens, W, H) };   // the lens's colour fringing is undone in the demosaic, where it costs detail least (demosaic.js `lead`)
  const open = /** @type {Set<() => void>} */ (new Set());
  /** A view of up to maxW × maxH pixels, shown on `canvas` if one is given. Once it has a place it follows the
   * engine's renders: `onframe` is called, in the task that draws it, with the rectangle each one shows.
   * @param {number} maxW @param {number} maxH @param {HTMLCanvasElement | null} [canvas]
   * @param {boolean} [readback] show through a 2D canvas (headless Chromium can't present a WebGPU one)
   * @param {boolean} [deep] for export: 32-bit floats, no dither and the exact colour maths (no table), read with `halves()` as 16-bit sRGB numbers
   * @param {boolean | 'twice' | 'once'} [best] true: the sensor's colours by the network (neural.js): truer and cleaner, and many
   *   times the work. Where the GPU will not have it, the view is made the usual way and says so (`net`, and `lost`: why). 'twice' and
   *   'once': the usual demosaic looking twice (Best) or once (Faster) whatever the photo is set to, for comparing them
   * @param {boolean} [cpu] an export by the network: some of its windows made on the CPU's cores as well (net-cpu.js, `ahead`)
   * @param {number} [tta] 1 (default) or 4: 4-way D4 symmetry test-time augmentation for Starfish */
  const view = async (maxW, maxH, canvas = null, readback = false, deep = false, best = false, cpu = false, tta = 1) => {
    const format = deep ? 'rgba32float' : 'rgba8unorm', inner = deep ? 'rgba32float' : 'rgba16float', size = deep ? 16 : 4;
    // The sensor rectangle a view draws on is larger than the view: by the lens's stretch, the resampling's
    // margin and, most, a straighten angle. The demosaic's buffers hold 1.6 times the view's pixels in any
    // shape; `room` is the largest rectangle of the picture, in the view's proportions, that never needs more.
    let lost = '';   // why the network, asked for, is not what makes this view
    const side = Math.ceil(Math.sqrt(maxW * maxH * 1.6)) + 32 + (sensor && best === true ? 0 : 2 * WAVE_REACH), net = sensor && best === true ? await network(device, tex, info, side, side).catch((err) => { console.warn('the network is not used:', err); lost = String(err?.message || err); return null; }) : null;
    const team = net && !net.isV3 && !net.isV4 && cpu && deep ? await crew().catch((err) => { console.warn('the CPU does not help the network:', err); return null; }) : null, help = team ? helper(device, /** @type {any} */ (net), team) : null;
    // the area tools' brightness plane (light-plane.js) lies in the demosaic's result buffer, free once a rectangle is laid out
    // as the picture (`warp`) until the next is made; not the network's, whose buffers are its own business
    const lit = !net && img.meta.plane !== false && !!framePlane(inner), [pipe, last, lightP] = await Promise.all([deepPipe(device, inner, lit), finishPipe(device, format), lit ? planePipe(device) : null]);
    const dm = net || (sensor ? await demosaicer(device, tex, typeof best === 'string' ? { ...info, quick: best === 'once' } : info, side, side) : await copier(device, tex, side, side));
    // By the network, where the sensor clipped (or low SNR on Starfish v0.2), the standard demosaic's colours mixed in by a
    // smooth weight (net-clip.js, as the graph's scene does; skipped completely for Anvil V4 which handles native +1 EV highlights).
    const useHand = !!net && !net.isV4;
    const std = useHand ? await demosaicer(device, tex, { ...info, quick: false }, net.core, net.core) : null;
    const stdDn = std ? await denoiser(device, std.out) : null;
    const hand = useHand ? await clipBlend(device, tex, info, null, net.out, async (build) => { const c = device.createCommandEncoder(); build(c); device.queue.submit([c.finish()]); await device.queue.onSubmittedWorkDone(); }, { w: net.core, h: net.core }, { snr: !net.isV3 }) : null;
    /** The hand-over over a rectangle the network just made (every one: where no weight is above 0 nothing moves), the standard's
     * pixels with this pipeline's own noise reduction (`steps` noise). @param {GPUCommandEncoder} enc @param {{ x: number, y: number, w: number, h: number }} b @param {Float32Array} f */
    const handover = (enc, b, f) => {
      if (!std || !hand) return;
      std.run(enc, b.x, b.y, b.w, b.h, e.gpu.geo().spots);
      if (stdDn && (f[100] > 0 || f[101] > 0)) stdDn.run(enc, b.w, b.h, own, f[100], f[101], coarse, { x: b.x, y: b.y }, waveOf(f));
      hand.mix(enc, std.out, b, b);
    };
    // How much sensor a rectangle takes round what it draws on (warp.js `reach`). An export's piece by the network
    // needs less: noise reduction's neighbourhoods are not used (the network took the noise out), and the 12 pixels
    // at each edge of a piece are made to be thrown away (export.js EDGE), so sharpening's rounds have those to fade
    // in as well. Measured at the strongest sharpening there is (150, radius 3, detail 100): what is kept differs
    // from a piece with 96 round it by 0.006 of a level of 255 at most, and at the usual radius by nothing.
    // Without the network, noise reduction's wavelet chain reads WAVE_REACH round a pixel before sharpening's 36 (denoise-wave.js):
    // a rectangle with less round what it draws is not the export's there, and pieces of one (app/zoom-tiles.js) meet in seams.
    const pad = net ? (deep ? 16 : 36) : 36 + WAVE_REACH;
    // The last pass (finish.js: a mask's sharpening, its Noise, Defringe) reads up to 4 pixels round a pixel of the picture: a
    // rectangle is laid out and finished with that much more round it where the picture has it (`Rect` D…), and what it
    // shows is cut from inside, so a pixel is the same wherever the rectangle's edges fall (tiles, an export's bands).
    const EDGE = 4;
    const room = () => {
      const [pw, ph] = pic(), g = e.gpu.geo();
      // (by the network, a rectangle also stays inside one of its windows: a few pixels over and a second window is made for them, context and all)
      const lim = net ? net.core : Infinity;
      for (let s = 1; s > 0.2; s *= net ? 0.98 : 0.9) {
        const w = Math.max(8, Math.min(pw, Math.floor(maxW * s))), h = Math.max(8, Math.min(ph, Math.floor(maxH * s)));
        if ([0, 0.5, 1].every((u) => [0, 0.5, 1].every((v) => { const r = reach(g, (pw - w) * u - EDGE, (ph - h) * v - EDGE, w + 2 * EDGE, h + 2 * EDGE, pad); return (r[2] + 8) * (r[3] + 8) <= side * side && r[2] <= lim && r[3] <= lim; }))) return [w, h];
      }
      return [8, 8];
    };
    let fit = room(), cleaned = '';
    // What the Noise dial asks of the network (noise-fit.js `dialled`): how much noise it is told of, and how much grain is put back.
    const start = Math.max(0, Math.min(40, 20 * Math.log2(info.iso / 400))), asked = (/** @type {number} */ dial) => { const d = dialled(dial, start); return /** @type {[number, number, number]} */ ([d.smooth, d.keep * grainShare(info.iso), d.quiet]); };
    const keptOf = (/** @type {Float32Array} */ f) => `${f[100]},${f[101]},${f[96]},${f[97]},${f[98]},${Array.from(f.subarray(SENSOR, SENSOR + 4))}`;   // the settings a rectangle's colours are made with
    // §9.2: the Starfish dial is its own (−1: Luminance's), the noise is the photo's own scale (noise-fit.js `photoNoise`),
    // noise reduction is the wavelet chain with Detail/Contrast (denoise-wave.js, as graph/nodes/detail.js runs it), Sharpening
    // has its Masking and leaves alone what the noise left can make by itself (deconv.js `noise`, detail.js `sharpNoise`)
    const dialOf = (/** @type {Float32Array} */ f) => (f[SENSOR + 3] >= 0 ? f[SENSOR + 3] : f[100] * 40), own = photoNoise(img.meta);
    // where a rectangle meets the frame's edge the wavelet chain reads the frame mirrored on the pattern past it, as the graph's
    // gathered tiles hold it (denoise-wave.js `waveEdges`): the classic pixels near the edge are the graph's
    const edgeFrame = { w: W, h: H, phase: /** @type {number[]} */ (img.meta.phase || phase) };
    const waveOf = (/** @type {Float32Array} */ f) => (f[100] > 0 || f[101] > 0 ? { detail: f[SENSOR], contrast: f[SENSOR + 1], wb: img.meta?.wb?.slice(0, 3) || null, frame: edgeFrame } : null);
    const sharpOf = (/** @type {Rect} */ r, /** @type {Float32Array} */ f) => ({ ...sharpOpt(r), masking: f[SENSOR + 2], noise: { a: own.a[1], b: own.b[1], left: gateLeft(net ? 1 : Math.min(1, Math.max(0, f[100]))) } });
    const coarse = coarseAt(((img.meta.iso || 200) * 100) / Math.max(25, /** @type {number} */ (img.meta.dr) || 100));   // the coarse colour steps' share (graph/nodes/detail.js `coarseOf`)
    const dn = net ? null : await denoiser(device, dm.out, true);
    const spare = net ? net.spare.filter((b) => b.size >= dm.out.size / 2) : dn ? dn.spare : [];
    const crisp = await sharpener(device, dm.out, spare);
    if (gone) { team?.end(); dm.destroy(); std?.destroy(); stdDn?.destroy(); hand?.destroy(); dn?.destroy(); crisp.destroy(); throw new Error('the photo was closed'); }
    // Noise reduction and sharpening work on the demosaiced rectangle in place, so a screen's view keeps a copy of the
    // whole rectangle aside: a turn of Noise or Sharpening on the same rectangle starts from it (as before 2026-11-30).
    // Never pieces of rectangles laid together (a tile cache, 3e911de6, was taken out of the screen's path: a view is
    // always one rectangle made whole, with its own margins, so no neighbourhood filter can meet a seam inside it).
    // Exports (deep) make every band from the sensor: nothing of the screen's is read into a file.
    const aside = deep ? null : device.createBuffer({ size: side * side * 8, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    // what made a rectangle's colours: which way, and what it was told (the network: the Noise dial; the usual way: the highlight rebuild), and the retouch spots
    const maker = net ? 'network' : typeof best === 'string' ? best : info.quick ? 'faster' : 'classic';
    const tkey = (/** @type {Float32Array} */ f) => { const sp = e.gpu.geo().spots; return `${maker}|${net ? asked(dialOf(f)).join(',') : +info.opposed}|${sp ? Array.from(sp).join(',') : ''}`; };
    const heldKey = (/** @type {Rect} */ r, /** @type {Float32Array} */ f) => `${r.rx},${r.ry},${r.rw},${r.rh}|${tkey(f)}`;
    let held = '';   // what `aside` holds
    const stats = { demosaic: 0, kept: 0, laid: 0 };   // rectangles made, taken from the copy aside, and left as they were laid out (an edit of tone or colour)
    let given = /** @type {((enc: GPUCommandEncoder) => void) | null} */ (null);   // a rectangle's colours made by the CPU (`ahead`), laid in by `region`
    // what `flat` holds, laid out as the picture: the rectangle, its sharpening and noise settings, what made its colours (a
    // screen's view only: an edit of tone or colour then lays nothing out again, only the frame pass runs)
    let laid = '';
    const layKey = (/** @type {Rect} */ r, /** @type {Float32Array} */ f) => (deep ? '-' : `${r.X},${r.Y},${r.cw},${r.ch},${r.rx},${r.ry},${r.rw},${r.rh}|${keptOf(f)}|${tkey(f)}`);
    const still = (/** @type {Rect} */ r, /** @type {Float32Array} */ f) => { if (deep || given || laid !== layKey(r, f)) return false; stats.laid++; return true; };
    const flat = device.createBuffer({ size: (maxW + 2 * EDGE) * (maxH + 2 * EDGE) * 8, usage: GPUBufferUsage.STORAGE }), bend = warper(device, bendP, dm.out, flat);
    const uni = device.createBuffer({ size: USIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), funi = device.createBuffer({ size: FINISH_USIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // the frame pass writes `mid`; the last pass sharpens that into `out`
    const mid = device.createTexture({ size: [maxW + 2 * EDGE, maxH + 2 * EDGE], format: inner, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    const out = device.createTexture({ size: [maxW + 2 * EDGE, maxH + 2 * EDGE], format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC });
    const lightBind = lightP ? device.createBindGroup({ layout: lightP.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: flat } }, { binding: 1, resource: { buffer: uni } }, { binding: 12, resource: { buffer: dm.out } }] }) : null;
    const lastBind = device.createBindGroup({ layout: last.getBindGroupLayout(0), entries: [{ binding: 0, resource: mid.createView() }, { binding: 1, resource: { buffer: funi } }, { binding: 2, resource: out.createView() }] });
    const ctx = canvas && !readback ? /** @type {GPUCanvasContext} */ (canvas.getContext('webgpu')) : null;
    ctx?.configure({ device, format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT, alphaMode: 'opaque', ...e.space });   // the screen's colours, as the fitted photo's (gpu.js)
    /** @typedef {{ X: number, Y: number, cw: number, ch: number, rx: number, ry: number, rw: number, rh: number, DX: number, DY: number, dw: number, dh: number }} Rect `D…`: what is laid out and finished (the shown rectangle and `EDGE` round it, inside the picture) */
    /** @typedef {{ stop?: () => boolean, note?: (ms: number) => void, total?: (n: number) => void, aim?: number }} Pace `stop`: asked after each part; `note`: told how long each took on the GPU; `total`: how many parts there are */
    let bind = /** @type {GPUBindGroup | null} */ (null);
    let at = /** @type {Rect | null} */ (null), made = at, fresh = false;   // asked for; drawn; its colours are made
    /** A rectangle's colours made on the CPU while the GPU is at others: what `region` is then given (null where the CPU cannot). @param {number} X @param {number} Y @param {number} cw @param {number} ch */
    const ahead = async (X, Y, cw, ch) => { const r = shape(X, Y, cw, ch), f = new Float32Array(e.gpu.settings()); return /** @type {NonNullable<typeof help>} */ (help)(r.rx, r.ry, r.rw, r.rh, e.gpu.geo().spots || null, ...asked(dialOf(f)), tta); };
    const self = { place, rest: () => { at = null; }, region, ahead: help ? ahead : null, helpers: team ? team.n : 0, read, halves, dispose, room: () => fit, at: () => at, net: !!net, lost, laid: () => (net ? net.laid : 0), ops: net ? (/** @type {number} */ side) => timed(net, side || undefined) : null, stats, onframe: /** @type {null | ((at: Rect) => void)} */ (null) };
    /** The view's pixels as last drawn, four values each: bytes, or a deep view's 32-bit floats. */
    async function bytes() {
      if (!made) throw new Error('no region yet');
      const { cw, ch } = made, row = Math.ceil((cw * size) / 256) * 256, enc = device.createCommandEncoder();
      const b = device.createBuffer({ size: row * ch, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      enc.copyTextureToBuffer({ texture: out, origin: [made.X - made.DX, made.Y - made.DY] }, { buffer: b, bytesPerRow: row }, [cw, ch]); device.queue.submit([enc.finish()]);
      await b.mapAsync(GPUMapMode.READ);
      const b8 = new Uint8Array(b.getMappedRange()), px = new Uint8ClampedArray(cw * ch * size);
      for (let y = 0; y < ch; y++) px.set(b8.subarray(y * row, y * row + cw * size), y * cw * size);
      b.unmap(); b.destroy();
      return px;
    }
    async function read() { return new ImageData(await bytes(), /** @type {Rect} */ (made).cw, /** @type {Rect} */ (made).ch, e.space); }
    /** A deep view's pixels as 16-bit sRGB numbers (0..65535, four a pixel), as files.js writes them: no half float
     * between the frame and the file any more (reduce.js reads these). */
    async function halves() {
      const f = new Float32Array((await bytes()).buffer), o = new Uint16Array(f.length);
      for (let i = 0; i < f.length; i++) { const v = f[i]; o[i] = v > 0 ? (v < 1 ? Math.round(v * 65535) : 65535) : 0; }
      return o;
    }
    const sharpOpt = (/** @type {Rect} */ r) => ({ rx: r.rx, ry: r.ry, W, H, fNumber: /** @type {number} */ (img.meta.fNumber) || 0 });
    /** What makes a rectangle's colours from the sensor, a step at a time, by name (an export times them apart).
     * @param {Rect} r @param {Float32Array} f the frame's settings @returns {[string, (enc: GPUCommandEncoder) => void][]} */
    const steps = (r, f) => [
      ['demosaic', (enc) => {
        const key = heldKey(r, f), bytes = r.rw * r.rh * 8;
        if (aside && !given && held === key) { enc.copyBufferToBuffer(aside, 0, dm.out, 0, bytes); stats.kept++; return; }
        if (given) { given(enc); handover(enc, box(r), f); } else make(enc, box(r), f);
        if (aside && !given) { enc.copyBufferToBuffer(dm.out, 0, aside, 0, bytes); held = key; } else held = '';
        stats.demosaic++;
      }],
      ['noise', (enc) => { if (dn && (f[100] > 0 || f[101] > 0)) dn.run(enc, r.rw, r.rh, own, f[100], f[101], coarse, { x: r.rx, y: r.ry }, waveOf(f)); }],   // the network took the noise out as it made the colours; cells on the sensor's grid (denoise.js `origin`), as the graph's tiles have them
      ['sharpen', (enc) => crisp.run(enc, r.rw, r.rh, info.wb, f[96], f[97], f[98], undefined, sharpOf(r, f))],   // Sharpening: radial PSF + diffraction + halo suppression (deconv.js)
      ['warp', (enc) => { bend.run(enc, e.gpu.geo(), { x: r.DX, y: r.DY, scale: 1, w: r.dw, h: r.dh }, { x: r.rx, y: r.ry, scale: 1, w: r.rw, h: r.rh }, true, false, !!info.fringe); laid = given ? '' : layKey(r, f); }],   // the demosaic and the network (net-fringe.js) both lay red and blue on green's places
    ];
    const box = (/** @type {Rect} */ r) => ({ x: r.rx, y: r.ry, w: r.rw, h: r.rh });
    /** The maker's colours of a sensor rectangle into its result buffer, in one submission's commands. @param {GPUCommandEncoder} enc @param {{ x: number, y: number, w: number, h: number }} b @param {Float32Array} f */
    const make = (enc, b, f) => { if (net) { net.run(enc, b.x, b.y, b.w, b.h, e.gpu.geo().spots, ...asked(dialOf(f)), tta); handover(enc, b, f); } else dm.run(enc, b.x, b.y, b.w, b.h, e.gpu.geo().spots); };
    /** The same work as `steps`, in parts small enough to hand the GPU one at a time, each its own submission and
     * waited for (the screen's views: `region` with `pace`): the usual demosaic a pass at a time, sharpening a
     * round at a time, the network a few output blocks at a time (net-pace.js). A part gives false when it was
     * left undone. @param {Rect} r @param {Float32Array} f @param {Pace} pace */
    const parts = (r, f, pace) => {
      const one = (/** @type {(enc: GPUCommandEncoder) => void} */ run) => async () => { const t = performance.now(), enc = device.createCommandEncoder(); run(enc); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); pace.note?.(performance.now() - t); };
      const spots = e.gpu.geo().spots, usual = /** @type {any} */ (dm), [, noise, , warp] = steps(r, f).map((s) => s[1]), R = box(r), key = heldKey(r, f), bytes = r.rw * r.rh * 8;
      const list = /** @type {(() => Promise<boolean | void>)[]} */ ([]);
      // the maker over the whole rectangle, a part at a time (a finger that stops it loses the rectangle in hand: `held` is said only once it is all made)
      if (aside && held === key) list.push(one((enc) => { enc.copyBufferToBuffer(aside, 0, dm.out, 0, bytes); stats.kept++; }));
      else {
        held = '';
        if (net) { list.push(() => net.pace(R.x, R.y, R.w, R.h, spots, ...asked(dialOf(f)), { ...pace, tta })); list.push(one((enc) => handover(enc, R, f))); }
        else for (let k = 0; k < (usual.parts || 1); k++) list.push(one((enc) => usual.run(enc, R.x, R.y, R.w, R.h, spots, usual.parts ? k : undefined)));
        list.push(one((enc) => { if (aside) { enc.copyBufferToBuffer(dm.out, 0, aside, 0, bytes); held = key; } stats.demosaic++; }));
      }
      list.push(one(noise));
      if (f[96] > 0) for (let k = 0; k < crisp.parts; k++) list.push(one((enc) => crisp.run(enc, r.rw, r.rh, info.wb, f[96], f[97], f[98], k, sharpOf(r, f))));
      list.push(one(warp));
      return list;
    };
    const hook = {
      /** The geometry changed: the same rectangle of the picture now draws on another part of the sensor. */
      bent: () => { fit = room(); laid = held = ''; const a = at; if (a) { at = null; place(a.X, a.Y, a.cw, a.ch); } },
      /** @param {GPUBuffer} tab the profile's tables, re-made with each profile */
      bind: (tab) => { bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: flat } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: mid.createView() }, { binding: 3, resource: { buffer: tab } }, { binding: 5, resource: lut.createView() }, { binding: 6, resource: e.gpu.mask }, { binding: 7, resource: e.gpu.fine }, { binding: 8, resource: e.gpu.haze }, { binding: 9, resource: e.gpu.brushed }, ...(lit ? [{ binding: 12, resource: { buffer: dm.out } }] : [])] }); },
      /** The view's part of a render: the rectangle's colours if it moved, then the frame pass over it with the
       * frame's settings, its own size, and where it sits in the tone mask. @param {GPUCommandEncoder} enc @param {ArrayBuffer} u */
      frame: (enc, u) => {
        if (!at || !bind) return;
        const c = u.slice(0), n = new Uint32Array(c), f = new Float32Array(c);
        const kept = keptOf(f);
        if (cleaned !== kept) { cleaned = kept; fresh = false; }   // noise reduction and sharpening are part of the rectangle's colours
        if (!fresh) { if (!still(at, f)) for (const [, run] of steps(at, f)) run(enc); fresh = true; }
        // an export by the exact maths (64), not the 65-point table: no error between its points at a look's hue seams or in the curve's toe;
        // no dither yet: the last pass does it. The tone mask is the editing copy's (a third of the sensor): where this view sits in it
        // and a third of its pixel a pixel (f[51], f[74], f[75]; lost into a comment in 3e911de6: tests/lab-zoom-*.test.mjs)
        n[52] = at.dw; n[53] = at.dh; n[55] |= 1024 | 524288 | (deep ? 64 : 0); f[51] = 1 / 3; f[74] = at.DX / 3; f[75] = at.DY / 3;
        device.queue.writeBuffer(uni, 0, c);
        device.queue.writeBuffer(funi, 0, finishBlock(f, at.dw, at.dh, !deep));   // (finish.js: sharpening of masks, defringe and its hues, dither)
        const pass = enc.beginComputePass();
        if (lightBind && needsLight(f, n)) { pass.setPipeline(/** @type {GPUComputePipeline} */ (lightP)); pass.setBindGroup(0, lightBind); pass.dispatchWorkgroups(Math.ceil(at.dw / 8), Math.ceil(at.dh / 8)); }
        pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(at.dw / 8), Math.ceil(at.dh / 8));
        pass.setPipeline(last); pass.setBindGroup(0, lastBind); pass.dispatchWorkgroups(Math.ceil(at.dw / 8), Math.ceil(at.dh / 8)); pass.end();
        made = at;
        if (canvas && (canvas.width !== at.cw || canvas.height !== at.ch)) { canvas.width = at.cw; canvas.height = at.ch; }
        if (ctx) enc.copyTextureToTexture({ texture: out, origin: [at.X - at.DX, at.Y - at.DY] }, { texture: ctx.getCurrentTexture() }, [at.cw, at.ch]);
        if (!readback) self.onframe?.(at);
      },
      after: async () => {
        if (!readback || !canvas || !made) return;
        const was = made, px = await read();
        /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', e.space)).putImageData(px, 0, 0); self.onframe?.(was);
      },
    };
    /** Aims the view at the rectangle whose top left is (X, Y) in the picture, cw × ch pixels (kept inside the
     * picture and the view's room). The engine's next render draws it. Returns where it ended up.
     * @param {number} X @param {number} Y @param {number} cw @param {number} ch */
    function place(X, Y, cw, ch) {
      const r = shape(X, Y, cw, ch);
      if (at && at.X === r.X && at.Y === r.Y && at.cw === r.cw && at.ch === r.ch) return at;
      fresh = false;
      return (at = r);
    }
    /** Where a rectangle sits, kept inside the picture and the view's room, and the sensor it draws on. @param {number} X @param {number} Y @param {number} cw @param {number} ch @returns {Rect} */
    function shape(X, Y, cw, ch) {
      const [fw, fh] = pic();
      cw = Math.max(8, Math.min(Math.round(cw), fit[0])); ch = Math.max(8, Math.min(Math.round(ch), fit[1]));
      X = Math.max(0, Math.min(Math.round(X), fw - cw)); Y = Math.max(0, Math.min(Math.round(Y), fh - ch));
      const DX = Math.max(0, X - EDGE), DY = Math.max(0, Y - EDGE), dw = Math.min(fw, X + cw + EDGE) - DX, dh = Math.min(fh, Y + ch + EDGE) - DY;
      const [rx, ry, rw, rh] = reach(e.gpu.geo(), DX, DY, dw, dh, pad);
      return { X, Y, cw, ch, rx, ry, rw, rh, DX, DY, dw, dh };
    }
    /** place(), drawn now with the last shown frame's settings (a test, or one band of an export).
     * @param {number} X @param {number} Y @param {number} cw @param {number} ch @param {Record<string, number> | null} [clock]
     * @param {Pace | null} [pace] for the screen: the rectangle's colours are made a part at a time (`parts`), so the page is drawn in between
     *   and a touch is answered; when `pace.stop` says yes the rest is left undone and null is given
     * @param {((enc: GPUCommandEncoder) => void) | null} [made] the rectangle's colours as the CPU made them (`ahead`)
     * @param {{ signal?: AbortSignal, onStep?: (frac: number) => void } | null} [extra] @returns {Promise<Rect | null>} */
    async function region(X, Y, cw, ch, clock = null, pace = null, made = null, extra = null) {
      const r = place(X, Y, cw, ch), u = e.gpu.settings();
      if (made) { fresh = false; given = made; }
      try { return await drawn(r, u, clock, pace, extra); } finally { given = null; }
    }
    /** @param {Rect} r @param {ArrayBuffer} u @param {Record<string, number> | null} clock @param {Pace | null} pace
     * @param {{ signal?: AbortSignal, onStep?: (frac: number) => void } | null} [extra] */
    async function drawn(r, u, clock, pace, extra = null) {
      // timed a step at a time for an export's first pieces (`clock` gathers each step's ms): where the phone's time goes
      const timed = async (/** @type {string} */ name, /** @type {(enc: GPUCommandEncoder) => void} */ run) => {
        const t = performance.now(), one = device.createCommandEncoder(); run(one); device.queue.submit([one.finish()]); await device.queue.onSubmittedWorkDone();
        if (clock) clock[name] = (clock[name] || 0) + performance.now() - t;
      };
      const f = new Float32Array(u);
      if (net && tta > 1 && !pace && !given && bind && (!fresh || cleaned !== keptOf(f))) {
        const t0 = performance.now();   // (the symmetric views are an export's: never kept, nothing of the screen's read)
        await net.runExport(r.rx, r.ry, r.rw, r.rh, e.gpu.geo().spots, ...asked(dialOf(f)), tta, { ...(extra || {}), all: true });   // (all four views in every piece: pieces of two views beside pieces of four meet in a seam, net-tta.js)
        { const c = device.createCommandEncoder(); handover(c, box(r), f); device.queue.submit([c.finish()]); await device.queue.onSubmittedWorkDone(); }
        stats.demosaic++; laid = '';
        if (clock) clock.demosaic = (clock.demosaic || 0) + performance.now() - t0;
        for (const [name, run] of steps(r, f).slice(1)) await timed(name, run);
        fresh = true; cleaned = keptOf(f);
      } else if (clock && bind && (!fresh || cleaned !== keptOf(f))) { if (!still(r, f)) for (const [name, run] of steps(r, f)) await timed(name, run); fresh = true; cleaned = keptOf(f); }
      if (pace && bind && (!fresh || cleaned !== keptOf(f))) {
        if (!still(r, f)) { const list = parts(r, f, pace); pace.total?.(list.length); for (const part of list) if ((await part()) === false || pace.stop?.()) return null; }
        fresh = true; cleaned = keptOf(f);
      }
      if (clock) { await timed('colour', (enc) => hook.frame(enc, u)); await hook.after(); return r; }
      const enc = device.createCommandEncoder();
      hook.frame(enc, u);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      await hook.after();
      return r;
    }
    function dispose() { if (!open.delete(dispose)) return; team?.end(); views.splice(views.indexOf(hook), 1); dm.destroy(); std?.destroy(); stdDn?.destroy(); hand?.destroy(); dn?.destroy(); crisp.destroy(); bend.destroy(); aside?.destroy(); flat.destroy(); uni.destroy(); funi.destroy(); mid.destroy(); out.destroy(); }
    hook.bind(e.gpu.tab()); views.push(hook); open.add(dispose);
    return self;
  };
  /** A rectangle of the sensor at full resolution in the editing copy's form (RGBA, 16 bits a channel, the camera's
   * values as the copy holds them, before the lens and every edit): what Remove fills at full size (patch.js `cropFull`).
   * Made a tile at a time by the copy's own maker (demosaic.js, as proxy-hq.js makes the copy), and read back.
   * @param {number} x @param {number} y @param {number} w @param {number} h @returns {Promise<Uint16Array | null>} */
  const crop = async (x, y, w, h) => {
    if (gone) return null;
    const T = 512, maker = await (sensor ? demosaicer(device, tex, { phase, black: img.meta.black, white: img.meta.white, wb: img.meta.wb, chroma: img.meta.chroma, fringe: null }, T, T) : copier(device, tex, T, T));
    const back = device.createBuffer({ size: T * T * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), px = new Uint16Array(w * h * 4);
    try {
      for (let ty = 0; ty < h; ty += T) for (let tx = 0; tx < w; tx += T) {
        await turn(); if (gone) return null;
        const tw = Math.min(T, w - tx), th = Math.min(T, h - ty), enc = device.createCommandEncoder();
        maker.run(enc, x + tx, y + ty, tw, th, null);
        enc.copyBufferToBuffer(maker.out, 0, back, 0, tw * th * 8); device.queue.submit([enc.finish()]);
        await back.mapAsync(GPUMapMode.READ, 0, tw * th * 8);
        const got = new Uint16Array(back.getMappedRange(0, tw * th * 8));
        for (let r = 0; r < th; r++) px.set(got.subarray(r * tw * 4, (r + 1) * tw * 4), ((ty + r) * w + tx) * 4);
        back.unmap();
      }
      return px;
    } finally { back.destroy(); maker.destroy(); }
  };
  return { get width() { return pic()[0]; }, get height() { return pic()[1]; }, raw: !!sensor, view, crop, dispose: () => { gone = true; for (const d of [...open]) d(); tex.destroy(); } };
}
