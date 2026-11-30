// @ts-check
// The engine test page's GPU stage (docs/engineering/ENGINE-RESEARCH.md). The binned proxy goes to the GPU
// once; every change re-runs one compute pass, in the order the DNG specification and Camera Raw use for a
// camera profile: white-balanced camera RGB → linear ProPhoto (ForwardMatrix) → HueSatMap → exposure →
// Highlights and Shadows (by the tone mask, mask.js) → Contrast, Whites and Blacks (one curve) → Saturation and
// Vibrance → LookTable (then a look file's own, e.g. Adobe Color's) → the profile's tone curve (hue-preserving "RGB tone")
// → a look's RGB table (Adobe RGB, γ 2.2) → sRGB on screen, turned upright. Without a profile it falls back to
// the camera matrix and a filmic curve. Before all of it, colours the sensor clipped are rebuilt (wgsl.js), and
// before that the photo is laid out as the picture: the lens's faults undone, cropped, upright (warp.js).
import { N, USIZE, WGSL } from './wgsl.js';
import { fromMask, localRows, through, toMask, toneOf, wbStops } from './local.js';
import { brushes } from './brush.js';
import { findSource, spotRows } from './heal.js';
import { maskPipes, masks } from './mask.js';
import { airOf } from './haze.js';
import { noiseAt } from './noise.js';
import { PROPHOTO_TO_SRGB, PROPHOTO_TO_ADOBE, cameraToProPhoto, inv, neutralFor, whiteOf } from './dcp.js';
import { spline } from './look.js';
import { neutralAt } from './white.js';
import { autoTone } from './auto.js';
import { autoWhite, samples } from './autowhite.js';
import { geometry, toSensor, warpPipe, warper } from './warp.js';
import { count } from './gpu-memory.js';
import { fitSharpener } from './fit-sharp.js';
import { auxHelper, auxPipes } from './gpu-aux.js';

const rows = (/** @type {number[]} */ m) => [m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0];
const FIXED = [...rows(PROPHOTO_TO_SRGB), ...rows(PROPHOTO_TO_ADOBE), ...rows(inv(PROPHOTO_TO_ADOBE))];   // the frame's fixed matrices, made once
/** The profile's tables in one buffer, and what the shader needs to find them. @param {null | { profile?: import('./dcp.js').Profile, table?: any, cube?: import('./cube.js').Cube | null }} pick @param {number} w */
function tables(pick, w) {
  const parts = /** @type {Float32Array[]} */ ([]); let off = 0;
  const add = (/** @type {Float32Array} */ a) => { parts.push(a); const o = off; off += a.length; return o; };
  const p = pick?.profile, u = { hsm: [0, 0, 0, 0], look: [0, 0, 0, 0], look2: [0, 0, 0, 0], tab: [0, 0, 0, 0], cube: 0, flags: 0, offset: p?.expOffset || 0 };
  if (p?.hsm) {
    const d = p.hsm.d2 ? p.hsm.d1.map((x, k) => x * w + /** @type {Float32Array} */ (p.hsm?.d2)[k] * (1 - w)) : p.hsm.d1;
    u.hsm = [p.hsm.dims[0], p.hsm.dims[1], p.hsm.dims[2] || 1, add(d)]; u.flags |= 1 | (p.hsm.srgb ? 16 : 0);
  }
  if (p?.look) { u.look = [p.look.dims[0], p.look.dims[1], p.look.dims[2] || 1, add(p.look.d)]; u.flags |= 2 | (p.look.srgb ? 32 : 0); }
  if (p?.look2) { u.look2 = [p.look2.dims[0], p.look2.dims[1], p.look2.dims[2] || 1, add(p.look2.d)]; u.flags |= 128 | (p.look2.srgb ? 256 : 0); }
  if (p?.tone) {
    // DNG cubic spline (fixes up to 4.37/255 linear-interpolation error on sparse DCP ProfileToneCurve knots).
    const pts = p.tone, n = pts.length / 2, out = new Float32Array(1024);
    const X = Array.from({ length: n }, (_, i) => pts[i * 2]), Y = Array.from({ length: n }, (_, i) => pts[i * 2 + 1]);
    const fn = n >= 2 ? spline(X, Y) : null;
    for (let k = 0; k < 1024; k++) out[k] = fn ? Math.max(0, Math.min(1, fn(k / 1023))) : k / 1023;
    u.tab[0] = add(out); u.flags |= 4;
  }
  if (pick?.table) { u.tab[1] = pick.table.n; u.tab[2] = add(pick.table.d); u.flags |= 8; }
  if (pick?.cube) { u.cube = pick.cube.n; u.tab[3] = add(pick.cube.d); u.flags |= 262144; }   // a look's own table, on the finished picture
  const all = new Float32Array(Math.max(4, off)); let o = 0; for (const a of parts) { all.set(a, o); o += a.length; }
  return { all, u };
}

/** @type {null | Promise<{ adapter: GPUAdapter, device: GPUDevice, pipe: GPUComputePipeline, bakePipe: GPUComputePipeline, maskP: Awaited<ReturnType<typeof maskPipes>>, bendP: Awaited<ReturnType<typeof warpPipe>>, auxP: Awaited<ReturnType<typeof auxPipes>> }>} */
let shared = null;
/** The device and its compiled pipelines, made once and kept for every photo (compiling
 * the shader is the slow part on a phone). A lost device is made again on the next photo. */
function gpu() {
  shared ??= (async () => {
    if (!navigator.gpu) throw new Error('This browser has no WebGPU.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No GPU adapter.');
    dispatchEvent(new CustomEvent('th-gpu', { detail: { vendor: adapter.info?.vendor || '', arch: adapter.info?.architecture || '' } }));   // what the chip is, for the editor's reports (lab/editor/app/timings.js)
    const device = await adapter.requestDevice({ requiredFeatures: adapter.features.has('shader-f16') ? ['shader-f16'] : [] });   // half floats, where the GPU has them: the network's (neural.js)
    count(device);   // every buffer and texture counted against the phone's budget (gpu-memory.js)
    // lost: the next photo gets a new device; a page with a photo open is told, unless the device was let go on purpose (engine.dispose, the page leaving)
    device.lost.then((l) => { console.warn('GPU device lost:', l.message); shared = null; if (l.reason !== 'destroyed') dispatchEvent(new Event('th-gpu-lost')); });
    const module = device.createShaderModule({ code: WGSL });
    const [pipe, bakePipe, maskP, bendP, auxP] = await Promise.all([device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } }),
      device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'bake' } }), maskPipes(device), warpPipe(device), auxPipes(device)]);
    return { adapter, device, pipe, bakePipe, maskP, bendP, auxP };
  })();
  shared.catch(() => { shared = null; });
  return shared;
}
/** Starts the GPU early (compiling while the RAF decodes). */
export const warm = () => gpu().then(() => true, () => false);

/** Sets up the device and uploads the proxy; returns setProfile(pick) and render(ev, contrast) → GPU ms.
 * @param {HTMLCanvasElement} canvas @param {{ width: number, height: number, proxy: Uint16Array, meta: any }} img @param {boolean} readback
 * @param {boolean} [wideScreen] the screen shows Display P3: the canvas is set up for it, and frames asked `wide` fill it (the editor's own) */
export async function engine(canvas, img, readback = false, wideScreen = false) {
  const { adapter, device, pipe, bakePipe, maskP, bendP, auxP } = await gpu();
  const { width: w, height: h } = img, cell = (img.meta.fullWidth ??= w * 3) / w;
  img.meta.fullHeight ??= h * 3; img.meta.width = w;
  const SRGB = /** @type {{ colorSpace: PredefinedColorSpace }} */ ({ colorSpace: 'srgb' }), P3 = /** @type {{ colorSpace: PredefinedColorSpace }} */ ({ colorSpace: 'display-p3' });
  let shownSpace = SRGB, thumbSpace = SRGB;   // what the last frame, and the last thumbnail, were made in
  const ctx = readback ? null : /** @type {GPUCanvasContext} */ (canvas.getContext('webgpu'));
  const space = /** @type {{ colorSpace: PredefinedColorSpace }} */ ({ colorSpace: wideScreen ? 'display-p3' : 'srgb' });   // the screen's own colours: a canvas and its pictures say which
  ctx?.configure({ device, format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT, alphaMode: 'opaque', ...space });
  const t0 = performance.now();
  const src = device.createBuffer({ size: img.proxy.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  device.queue.writeBuffer(src, 0, img.proxy.buffer, img.proxy.byteOffset, img.proxy.byteLength);
  // The colour tables are the engine's own (2.2 MB, 0.3 MB): one shared by the device's engines was re-made by another
  // photo's frame while this one's `baked` still said it held its own. `tLut` is a thumbnail's (always the 33-point
  // draft), so a tile never overwrites the table the shown frame and its full-size views (full.js) read.
  const lutOf = (/** @type {number} */ n) => device.createTexture({ size: [n, n, n], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const lut = lutOf(N), tLut = lutOf(33);
  // the masks' settings: the frame's, but always at the picture's own size (a thumbnail's frame says its own, and the
  // masks read `flat`, the picture's, by it: rows of the wrong length made them of scrambled pixels)
  const mUni = device.createBuffer({ size: USIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uni = device.createBuffer({ size: USIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), crisp = fitSharpener(device), aux = auxHelper(device, auxP);
  // The photo laid out as the picture (warp.js) is what the tone mask and every frame read. It, the frame's
  // output, the canvas and the mask are the picture's size, so a crop makes them anew (`lay`).
  let geo = geometry(img.meta), bent = false, bentGen = 0, fine = true, ow = 0, oh = 0, row = 0, gone = false, inFlight = /** @type {Promise<void>} */ (Promise.resolve());   // gone: disposed, perhaps while a frame was on its way
  const none = /** @type {any} */ (null);
    let out = /** @type {GPUTexture} */ (none), shownTex = /** @type {GPUTexture} */ (none), flat = /** @type {GPUBuffer} */ (none), bend = /** @type {ReturnType<typeof warper>} */ (none), mask = /** @type {ReturnType<typeof masks>} */ (none), back = /** @type {GPUBuffer | null} */ (null);
  const lay = () => {
    const nw = Math.round(geo.ow / cell), nh = Math.round(geo.oh / cell);
    if (nw === ow && nh === oh) return false;
    for (const b of [flat, back]) b?.destroy(); out?.destroy(); mask?.destroy(); bend?.destroy();
    ow = nw; oh = nh; row = Math.ceil((ow * 4) / 256) * 256;
    out = shownTex = device.createTexture({ size: [ow, oh], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });   // (read by fit-sharp.js)
    flat = device.createBuffer({ size: ow * oh * 8, usage: GPUBufferUsage.STORAGE }); bend = warper(device, bendP, src, flat);
    mask = masks(device, maskP, flat, mUni, ow, oh);
    back = readback ? device.createBuffer({ size: row * oh, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) : null;
    return true;
  };
  lay(); canvas.width = ow; canvas.height = oh;
  await device.queue.onSubmittedWorkDone();
  const uploadMs = performance.now() - t0;
  const wb0 = img.meta.wb, asShot = wb0?.[0] > 0 && wb0?.[1] > 0 && wb0?.[2] > 0 ? [wb0[1] / wb0[0], 1, wb0[1] / wb0[2]] : [0.5, 1, 0.6];
  let neutral = asShot, white = /** @type {null | { kelvin: number, tint: number }} */ (null), picked = /** @type {null | { profile: import('./dcp.js').Profile, table: any }} */ (null);
  // a picture (picture.js) has its tones already: its curve is straight, where a sensor's data with no profile gets a filmic one
  const fallback = { cm1: img.meta.xyzToCamD65, cm2: null, fm1: null, fm2: null, t1: 6504, t2: 6504, hsm: null, look: null, tone: img.meta.picture ? new Float32Array([0, 0, 1, 1]) : null, expOffset: 0, name: 'Camera matrix', model: '' };
  // The profile's tables (`tab`) and the bind groups that read them are made again only when the tables' size changes; a white
  // balance moved writes the one part that follows it (a dual-illuminant HueSatMap's blend) into the buffer as it stands, and
  // nothing at all for a profile with one table. What a frame reads is the profile asked for when its render was called (`want`,
  // set at once by setProfile), uploaded as its commands are encoded (`use`): a look's tile drawn in another profile, with the
  // photo's own put back in the same breath (session.js `unseen`), is drawn in its own, not in whatever was asked for last.
  let tab = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), bind = /** @type {GPUBindGroup | null} */ (null), bakeBind = /** @type {GPUBindGroup | null} */ (null), tBakeBind = /** @type {GPUBindGroup | null} */ (null), baked = '', tBaked = '', masked = '', fined = '', hazed = '', air = [1, 1, 1], airFor = /** @type {number[] | null} */ (null), binds = 0;
  /** @typedef {{ p: any, t: any, c: any, all: Float32Array, u: ReturnType<typeof tables>['u'], hsm: number }} Layout */
  let layout = /** @type {Layout | null} */ (null), tabV = 0, maskM = /** @type {number[] | null} */ (null), blend = new Float32Array(0);   // the tables' version (the colour table is baked from them); the colour matrix the masks were made with
  /** @typedef {{ pick: any, L: Layout, w: number, state: { m: number[], u: Layout['u'], kelvin: number, wb: number[], chroma: number[] } }} Want */
  let want = /** @type {Want} */ (/** @type {any} */ (null)), applied = /** @type {Want | null} */ (null);
  /** Full-resolution views (full.js): each adds its own frame pass to a render. @type {{ bind: (tab: GPUBuffer) => void, bent: () => void, frame: (enc: GPUCommandEncoder, u: ArrayBuffer) => void, after: () => Promise<void> }[]} */
  const views = [];
  // the frame's settings, written into one of two buffers in turn (no garbage a frame): `lastU` is the last shown frame's
  const us = [new ArrayBuffer(USIZE), new ArrayBuffer(USIZE)], mu = new ArrayBuffer(USIZE);
  let lastU = us[1], tBind = /** @type {null | { bg: GPUBindGroup, key: unknown[] }} */ (null);
  const last = { baked: false, masked: false, frames: 0, binds: 0 };   // whether the last render re-made the colour table, and the tone mask (the test page's timing lines); frames drawn and bind groups made (the editor's drag check)
  const painted = brushes(device, geo.rot % 2 ? geo.H : geo.W, geo.rot % 2 ? geo.W : geo.H);   // the brush masks' layers (brush.js)
  /** Every bind group that reads the tables, the frame's surfaces or the brush layers, made again (they changed). */
  const bindAll = () => {
    bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: flat } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: out.createView() }, { binding: 3, resource: { buffer: tab } }, { binding: 5, resource: lut.createView() }, { binding: 6, resource: mask.tone.view }, { binding: 7, resource: mask.fine.view }, { binding: 8, resource: mask.haze.view }, { binding: 9, resource: painted.view() }] });
    const bakeTo = (/** @type {GPUTexture} */ t) => device.createBindGroup({ layout: bakePipe.getBindGroupLayout(0), entries: [{ binding: 1, resource: { buffer: uni } }, { binding: 3, resource: { buffer: tab } }, { binding: 4, resource: t.createView() }] });
    bakeBind = bakeTo(lut); tBakeBind = bakeTo(tLut); binds++;
    for (const v of views) v.bind(tab);
  };
  /** The tables of the profile `want` asks for, in `tab`, before a frame that reads them is encoded. @param {Want} wt */
  const use = (wt) => {
    if (applied === wt) return;
    const L = wt.L, was = applied, hsmOnly = was?.L === L;
    if (!hsmOnly) {
      if (L.all.byteLength !== tab.size) { tab.destroy(); tab = device.createBuffer({ size: L.all.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); bindAll(); }
      device.queue.writeBuffer(tab, 0, L.all);
    }
    const d2 = L.p?.hsm?.d2;
    if (d2 && (!hsmOnly || was?.w !== wt.w)) {   // the HueSatMap's two tables blended for this white (at offset 0: tables() puts it first)
      const d1 = L.p.hsm.d1; if (blend.length !== d1.length) blend = new Float32Array(d1.length);
      for (let k = 0; k < d1.length; k++) blend[k] = d1[k] * wt.w + d2[k] * (1 - wt.w);
      device.queue.writeBuffer(tab, 0, blend);
    }
    if (!hsmOnly || (d2 && was?.w !== wt.w)) tabV++;
    applied = wt;
  };
  /** @param {null | { profile?: import('./dcp.js').Profile, table?: any, cube?: import('./cube.js').Cube | null }} pick */
  const setProfile = (pick) => {
    picked = pick;
    const prof = /** @type {any} */ (pick?.profile || fallback);
    neutral = white ? neutralFor(prof, white.kelvin, white.tint) : asShot;
    const conv = cameraToProPhoto(prof, neutral), from = img.meta.picture && !pick?.profile ? { ...pick, profile: prof } : pick;
    if (!layout || layout.p !== from?.profile || layout.t !== from?.table || layout.c !== (from?.cube || null)) {
      const t = tables(from, conv.weight); layout = { p: from?.profile, t: from?.table, c: from?.cube || null, all: t.all, u: t.u, hsm: t.u.hsm[3] };
    }
    const wb = [neutral[1] / neutral[0], 1, neutral[1] / neutral[2]];
    want = { pick, L: layout, w: conv.weight, state: { m: conv.matrix, u: layout.u, kelvin: Math.round(conv.kelvin), wb, chroma: (img.meta.chroma ?? [0, 0, 0]).map((/** @type {number} */ c, /** @type {number} */ k) => c * wb[k]) } };
    return want.state.kelvin;
  };
  setProfile(null); bindAll();
  /** White balance: null for as shot, else a Temp (K) and Tint; returns the white now in use. @param {null | { kelvin: number, tint: number }} wb */
  const setWhite = (wb) => { white = wb; setProfile(picked); return whiteOf(/** @type {any} */ (picked?.profile || fallback), neutral); };
  /** The shot's own white as Temp and Tint, under the current profile. */
  /** What a mask's Temp and Tint do on this photo: the stops its own profile and white give (local.js `wbStops`), made again only when either changes; none for a picture with no camera profile, which keeps local.js's own. */
  let stopsFor = /** @type {null | [unknown, unknown, ReturnType<typeof wbStops>]} */ (null);
  const maskStops = () => {
    const p = /** @type {any} */ (picked?.profile || fallback);
    if (!p?.cm1) return undefined;
    if (stopsFor?.[0] !== p || stopsFor[1] !== neutral) { const w = whiteOf(p, neutral); stopsFor = [p, neutral, wbStops(p, w.kelvin, w.tint)]; }
    return stopsFor[2];
  };
  const shotWhite = () => whiteOf(/** @type {any} */ (picked?.profile || fallback), asShot);
  /** The white that makes a point of the shown photo neutral (the eyedropper): `u` across and `v` down it,
   * 0..1. Null where the sensor clipped. @param {number} u @param {number} v */
  const whiteAt = (u, v) => {
    const X = Math.min(ow - 1, Math.max(0, Math.floor(u * ow))), Y = Math.min(oh - 1, Math.max(0, Math.floor(v * oh)));
    const [sx, sy] = toSensor(geo, (X + 0.5) * cell, (Y + 0.5) * cell), x = Math.min(w - 1, Math.max(0, Math.floor(sx / cell))), y = Math.min(h - 1, Math.max(0, Math.floor(sy / cell)));
    const n = neutralAt(img, x, y);
    return n && whiteOf(/** @type {any} */ (picked?.profile || fallback), n);
  };
  /** Masks (local.js): a place in the picture as shown (0..1 across and down) in mask units, and back; and what a
   * range mask picks up there (lightness, then colour), read at `base` stops. @param {number} u @param {number} v */
  const maskPoint = (u, v) => through(toMask(geo), u, v);
  const shownPoint = (/** @type {number} */ x, /** @type {number} */ y) => through(fromMask(geo), x, y);
  const toneAt = (/** @type {number} */ u, /** @type {number} */ v, /** @type {number} */ base) => {
    const [sx, sy] = toSensor(geo, u * ow * cell, v * oh * cell), x0 = Math.round(sx / cell), y0 = Math.round(sy / cell), s = [0, 0, 0], d = img.proxy; let got = 0;
    for (let y = Math.max(0, y0 - 5); y <= Math.min(h - 1, y0 + 5); y++) for (let x = Math.max(0, x0 - 5); x <= Math.min(w - 1, x0 + 5); x++) { const i = (y * w + x) * 4; s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; got++; }
    if (!got) return null;
    const k = 2 ** (base + want.state.u.offset) / 65535 / got, m = want.state.m;
    return toneOf([0, 3, 6].map((o) => Math.max(0, m[o] * s[0] + m[o + 1] * s[1] + m[o + 2] * s[2]) * k));
  };
  /** @param {number} ev @param {number} contrast
   * @param {{ highlights?: number, shadows?: number, whites?: number, blacks?: number, saturation?: number, vibrance?: number, clarity?: number, texture?: number, dehaze?: number, sharpen?: number, radius?: number, detail?: number, noise?: number, colorNoise?: number, vignette?: number, grain?: number, grainSize?: number, chrome?: number, chromeBlue?: number, cube?: number, defringe?: number, masks?: import('./local.js').Mask[] | null, showMaskNo?: number, baseEv?: number, mixer?: Float32Array | null, grade?: Float32Array | null, curve?: Float32Array | null, luma?: Float32Array | null, amount?: number, screen?: boolean, fit?: boolean, exact?: boolean, fitSharpen?: boolean, rebuild?: boolean, dither?: boolean, edge?: boolean, mask?: boolean, showMask?: boolean, time?: 'bare' | 'nearest', wide?: boolean, draft?: boolean, fast?: boolean, thumbW?: number, views?: boolean }} [more] */
  const render = async (ev, contrast, more = {}) => {
    const mine = want;   // the profile as asked when the frame was (see `use`)
    await inFlight;
    if (gone) return 0;
    if (painted.sync(more.masks)) bindAll();   // a first brush mask made the layers' texture: everything that binds it binds again
    use(mine);
    const state = mine.state, t = performance.now(), u = us[lastU === us[0] ? 1 : 0], f = new Float32Array(u), n = new Uint32Array(u);
    f.fill(0);
    const g = [more.highlights || 0, more.shadows || 0, more.whites || 0, more.blacks || 0, more.saturation || 0, more.vibrance || 0, 0, 0];
    // wide: Display P3 (4194304) stays wide-gamut for Point & Luma curves; only external sRGB .cube LUTs (262144) convert via sRGB (8388608).
    const wide = !more.wide ? 0 : (state.u.flags & 262144) ? 8388608 : 4194304;
    const thumbW = more.thumbW && more.thumbW > 0 && more.thumbW < ow ? Math.max(8, Math.round(more.thumbW)) : 0;
    const thumbH = thumbW ? Math.max(8, Math.round((thumbW * oh) / ow)) : 0;
    const draftLut = thumbW ? true : !!more.draft && !more.exact;   // a thumbnail reads its own table, always the 33-point one (`tLut`)
    f.set(rows(state.m)); f.set(FIXED, 12); f.set([ev + state.u.offset, contrast, more.amount ?? 1, thumbW ? ow / thumbW : 1], 48);
    n.set([thumbW || ow, thumbH || oh, state.u.cube, state.u.flags | (more.exact ? 64 : 0) | (more.rebuild === false ? 512 : 0) | (more.dither === false ? 1024 : 0) | (more.edge === false ? 1048576 : 0) | (img.meta.picture ? 2097152 : 0) | wide | (draftLut ? 33554432 : 0) | (more.mask === false ? 2048 : 0) | (more.showMask ? 4096 : 0) | (more.time === 'nearest' ? 8192 : more.time === 'bare' ? 16384 : 0), ...state.u.hsm, ...state.u.look, ...state.u.tab], 52);
    f.set(g, 68); n.set(state.u.look2, 76); f.set([...state.wb, geo.head, ...state.chroma, more.grainSize || 1], 80);
    const mList = more.masks || [];
    const mTone = mList.some((m) => m.vals.Highlights || m.vals.Shadows || m.vals.Clarity);
    const mFine = mList.some((m) => m.vals.Texture);
    const mHaze = mList.some((m) => (m.vals.Dehaze || 0) > 0);
    // while a control moves (a draft) the masks and the air stay as they were made for the white before: they follow it as it settles
    if (maskM !== state.m && (!more.draft || !maskM)) { if (maskM) masked = fined = hazed = ''; maskM = state.m; }
    if ((more.dehaze || mHaze || mList.some((m) => m.vals.Dehaze)) && airFor !== state.m && (!more.draft || !airFor)) { air = airOf(img, state.m); airFor = state.m; }
    f.set([more.clarity || 0, more.texture || 0, more.dehaze || 0, more.vignette || 0, ...air, more.cube ?? 1, more.sharpen || 0, more.radius || 1, more.detail ?? 0.25, more.grain || 0, 2.5 * (more.noise || 0), 4 * (more.colorNoise || 0), ow, oh], 88);
    if (more.mixer) { f.set(more.mixer, 104); n[55] |= 32768; }
    if (more.grade) { f.set(more.grade, 136); n[55] |= 65536; }
    f[154] = more.chrome || 0; f[155] = more.chromeBlue || 0;
    if (more.curve) { f.set(more.curve, 156); n[55] |= 131072; }
    if (more.luma) { f.set(more.luma, 908); n[55] |= 16777216; }
    const lo = localRows(more.masks, geo, more.showMaskNo ?? -1, (more.baseEv ?? ev) + state.u.offset, more.masks?.length ? maskStops() : undefined);
    if (lo) f.set(lo, 668);
    f[683] = more.defringe || 0;
    // curve, luma, and cube run per-pixel in finish() (never in bake()), so dragging them skips the 3D LUT rebake.
    const key = [tabV, state.u.flags, contrast, more.amount ?? 1, ...g.slice(2), more.mixer?.join(), more.grade?.join(), more.edge === false, more.chrome || 0, more.chromeBlue || 0, wide, draftLut].join(), lit = more.rebuild === false ? 'clipped' : 'rebuilt';
    device.queue.writeBuffer(uni, 0, u);
    const mOn = () => { new Uint8Array(mu).set(new Uint8Array(u)); new Uint32Array(mu).set([ow, oh], 52); device.queue.writeBuffer(mUni, 0, mu); };   // (before the encoder is submitted: queue writes go first)
    const enc = device.createCommandEncoder();
    if (!bent) { bend.run(enc, geo, { x: 0, y: 0, scale: cell, w: ow, h: oh }, { x: 0, y: 0, scale: cell, w, h }, fine, true); bent = true; bentGen++; masked = fined = hazed = ''; }
    // the table this frame reads, made again where it holds another frame's (a thumbnail's is its own: `tLut`)
    last.baked = (thumbW ? tBaked : baked) !== key;
    if (last.baked) {
      const ln = draftLut ? 33 : N, bp = enc.beginComputePass();
      bp.setPipeline(bakePipe); bp.setBindGroup(0, thumbW ? tBakeBind : bakeBind); bp.dispatchWorkgroups(Math.ceil(ln / 4), Math.ceil(ln / 4), Math.ceil(ln / 4)); bp.end();
      if (thumbW) tBaked = key; else baked = key;
    }
    // the masks are the picture's whatever the frame's size (`mUni`), so one made for a thumbnail serves the next frame too
    last.masked = Boolean(g[0] || g[1] || more.clarity || mTone || more.showMask) && more.mask !== false && masked !== lit;
    const fineNow = Boolean(more.texture || more.clarity || mFine || mTone) && more.mask !== false && fined !== lit, hazeNow = ((more.dehaze || 0) > 0 || mHaze) && hazed !== lit;
    if (last.masked || fineNow || hazeNow) mOn();
    if (last.masked) { mask.tone.run(enc); masked = lit; }
    if (fineNow) { mask.fine.run(enc); fined = lit; }
    if (hazeNow) { mask.haze.run(enc); hazed = lit; }
    const shown = more.screen !== false, fit = more.fit !== false;
    if (thumbW) {
      const tt = aux.thumbTarget(enc, flat, ow, oh, thumbW, thumbH, bentGen);
      const tk = [tt.flat, tt.out, binds];   // (made again only when the thumbnail's surfaces or anything bound changed)
      if (!tBind || tBind.key.some((x, i) => x !== tk[i])) tBind = { key: tk, bg: device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: tt.flat } }, { binding: 1, resource: { buffer: uni } }, { binding: 2, resource: tt.out.createView() }, { binding: 3, resource: { buffer: tab } }, { binding: 5, resource: tLut.createView() }, { binding: 6, resource: mask.tone.view }, { binding: 7, resource: mask.fine.view }, { binding: 8, resource: mask.haze.view }, { binding: 9, resource: painted.view() }] }) };
      const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, tBind.bg); pass.dispatchWorkgroups(Math.ceil(thumbW / 8), Math.ceil(thumbH / 8)); pass.end();
      enc.copyTextureToBuffer({ texture: tt.out }, { buffer: tt.back, bytesPerRow: tt.row }, [thumbW, thumbH]);
      device.queue.submit([enc.finish()]); thumbSpace = more.wide ? P3 : SRGB;
      await device.queue.onSubmittedWorkDone();
      return performance.now() - t;
    }
    if (shown && fit && (canvas.width !== ow || canvas.height !== oh)) { canvas.width = ow; canvas.height = oh; }   // the canvas takes a crop's size when it is first shown
    if (fit) {
      const pass = enc.beginComputePass();
      pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(ow / 8), Math.ceil(oh / 8)); pass.end();
      shownSpace = more.wide ? P3 : SRGB;   // the colours the frame was made in: P3's only where it was asked `wide`
      shownTex = more.fitSharpen && (more.sharpen || 0) > 0 ? crisp.run(enc, out, ow, oh, /** @type {number} */ (more.sharpen), more.detail ?? 0.25) : out;   // direct present without extra 18 MB copy back to out
      if (ctx && shown) enc.copyTextureToTexture({ texture: shownTex }, { texture: ctx.getCurrentTexture() }, [ow, oh]);
      if (back && shown) enc.copyTextureToBuffer({ texture: shownTex }, { buffer: back, bytesPerRow: row }, [ow, oh]);
    }
    // A draft (a finger down: the 33-point table, the quick optics) is the fitted photo's alone: no full-size view is drawn
    // from it, and the settings full-size views take (`settings`) stay the last whole frame's. `views: false` (session.js
    // `settle`) sets those settings and the tables without drawing the views (tests/lab-zoom-*.test.mjs)
    const whole = shown && !more.draft && more.views !== false;
    if (shown && !more.draft) lastU = u;
    if (whole) for (const v of views) v.frame(enc, u);
    device.queue.submit([enc.finish()]); last.frames++; last.binds = binds;
    if (more.fast && !back && shown) {   // a draft: back at once, the next frame waits for this one
      inFlight = device.queue.onSubmittedWorkDone().then(async () => { if (whole) for (const v of views) await v.after(); }).catch(() => {});
      return performance.now() - t;
    }
    await device.queue.onSubmittedWorkDone();
    const gpuMs = performance.now() - t;
    if (whole) for (const v of views) await v.after();
    if (back && shown && fit && !gone) {   // (a photo closed while its frame was drawn: nothing to read)
      await back.mapAsync(GPUMapMode.READ);
      const b8 = new Uint8Array(back.getMappedRange()), px = new Uint8ClampedArray(ow * oh * 4);
      for (let y = 0; y < oh; y++) px.set(b8.subarray(y * row, y * row + ow * 4), y * ow * 4);
      back.unmap();
      /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', space)).putImageData(new ImageData(px, ow, oh, shownSpace), 0, 0);
    }
    return gpuMs;
  };
  /** The last render's pixels, for the colour check. */
  const snapshot = async () => {
    await inFlight;
    const b = device.createBuffer({ size: row * oh, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: shownTex }, { buffer: b, bytesPerRow: row }, [ow, oh]); device.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const b8 = new Uint8Array(b.getMappedRange()), px = new Uint8ClampedArray(ow * oh * 4);
    for (let y = 0; y < oh; y++) px.set(b8.subarray(y * row, y * row + ow * 4), y * ow * 4);
    b.unmap(); b.destroy();
    return new ImageData(px, ow, oh, shownSpace);   // (an off-screen frame is sRGB's, whatever the screen: AUDIT 4)
  };
  /** When the GPU has done the frames given it so far (session.js waits for it before it reads the values for the next). */
  const idle = () => inFlight;
  /** 3 KB GPU compute histogram of the last rendered frame (replaces 17.7 MB readback in scope.js). */
  const histogram = async () => { await inFlight; return aux.histogram(shownTex, ow, oh); };
  const readThumb = () => aux.readThumb(thumbSpace);
  /** Frees this photo's GPU memory (the device and pipelines stay for the next). */
  const dispose = () => { gone = true; for (const b of [src, flat, uni, mUni, tab, back]) b?.destroy(); out.destroy(); lut.destroy(); tLut.destroy(); mask.destroy(); bend.destroy(); painted.destroy(); crisp.destroy(); aux.destroy(); };
  /** The editing copy was made again in `src` (proxy-hq.js): laid out and its masks made anew at the next render, and the page's copy is `proxy`. @param {Uint16Array} proxy */
  const refresh = (proxy) => { img.proxy = proxy; bent = false; masked = fined = hazed = ''; airFor = null; };
  /** The lens corrections added by hand (each −1..1): the picture is laid out again at the next render.
   * and the crop (crop.js). A crop that changes the picture's size makes its surfaces anew. `draft` lays it out
   * the quick way (two taps, no fringing pass), for while a control moves.
   * @param {{ distortion?: number, vignetting?: number, crop?: import('./crop.js').Crop | null, draft?: boolean, spots?: import('./heal.js').Spot[] | null }} o */
  const setGeometry = (o) => { geo = geometry(img.meta, o); geo.spots = spotRows(o.spots, geo, img); fine = !o.draft; bent = false; if (lay()) bindAll(); for (const v of views) v.bent(); };
  /** Auto's values for the Light controls (auto.js). @param {number} ev the exposure the photo shows at with Exposure at 0 */
  const auto = (ev) => autoTone(img, want.state.m, ev + want.state.u.offset);
  /** Auto white balance (autowhite.js): the light read from the editing copy's colours, as Temp and Tint under the profile. */
  const autoWb = () => autoWhite(samples(img), asShot, /** @type {any} */ (picked?.profile || fallback));
  /** What full.js builds on. */
  const base = { device, src, w, h, pipe, bendP, lut, get mask() { return mask.tone.view; }, get fine() { return mask.fine.view; }, get brushed() { return painted.view(); }, get haze() { return mask.haze.view; }, views, tab: () => tab, settings: () => lastU, geo: () => geo, noise: noiseAt((img.meta.iso || 200) * 100 / Math.max(25, img.meta.dr || 100)) };   // DR200/DR400 shoot at a lower ISO and lift it: noise as of the lifted one (noise-fit.js)
  /** Retouching (heal.js): where a spot's replacement is best taken from. @param {{ x: number, y: number, r: number }} s @param {boolean} [wide] */
  const healSource = (s, wide) => findSource(s, geo, img, wide);
  return { render, idle, refresh, alive: () => !gone, space, size: () => [ow, oh], setProfile, setWhite, setGeometry, shotWhite, whiteAt, maskPoint, shownPoint, toneAt, healSource, auto, autoWb, snapshot, histogram, readThumb, dispose, last, gpu: base, uploadMs, adapter: adapter.info?.description || adapter.info?.architecture || adapter.info?.vendor || 'GPU', keep: [adapter, device] };
}
