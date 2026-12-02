// @ts-check
// The frame's settings, made in one place (docs/design/EDITOR-ARCHITECTURE.md §1.11, §9.1): the uniform block every develop
// pass reads (wgsl.js struct P), for the fitted frame, thumbnails, full-size views and export bands (gpu.js `render`, which
// full.js's views copy) and for the graph's develop nodes. `frameBlock` is gpu.js's own maths, moved here unchanged;
// `developParams(edit, ctx, req)` makes the same block from an edit document, by the same maths today's session uses
// (app/session.js `paint`, app/adjust.js `dials`, read here as they stand), so an edit reaches both pipelines through one
// function. The block's layout, float by float, is LAYOUT below (and wgsl.js's struct, which tests hold to it).
import { USIZE } from '../wgsl.js';
import { PROPHOTO_TO_SRGB, PROPHOTO_TO_ADOBE, inv } from '../dcp.js';
import { curveRows, gradeRows, lumaRow, mixerRows } from '../grade.js';
import { layerRows, fromEdit, fromMasks } from '../local.js';
import { extraRows, XA } from './wgsl/extras.js';
import { processOf } from './process.js';
import { radiusOf } from '../deconv.js';
import { attach } from '../seg/rasters.js';
import { hashOf } from './keys.js';

/** §9.2: where the block says the edit is process 3 or later (xa's first row, z: 1), which the shared shader reads as `v3()`;
 * 0 for processes 1 and 2, so their frame is the frame as before to the bit. */
export const V3 = 684 + XA.view * 4 + 2;
/** Where the black & white mix and Brightness sit (extras.js XA.mono, XA.tone): the colour table reads them, so its key does
 * when they are set (and only then: a frame without them keeps the key it had). */
/** Process 3's sensor settings for the classic path (full.js): Luminance Detail, Contrast, Sharpening's Masking (0..1), the
 * Starfish strength dial (0..100; −1: the Luminance dial's). */
export const SENSOR = 684 + XA.sensor * 4;
const MONO_AT = 684 + XA.mono * 4, TONE = 684 + XA.tone * 4;
const rows = (/** @type {number[]} */ m) => [m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0];
const FIXED = [...rows(PROPHOTO_TO_SRGB), ...rows(PROPHOTO_TO_ADOBE), ...rows(inv(PROPHOTO_TO_ADOBE))];   // the frame's fixed matrices, made once

/** Where each part of the block sits, in floats (×4 for bytes). `n` marks u32 words. The block grew from 4144 to USIZE
 * bytes in WP3: `xa` (684..907) held seven rows a mask until then and now holds the new global controls (extras.js), and
 * the layers (16) and their mask items (64) follow the luma curve. */
export const LAYOUT = {
  m: 0, o: 12, a: 24, b: 36, f: 48, size: 52 /* n */, hsm: 56 /* n */, look: 60 /* n */, tab: 64 /* n */, g: 68, k: 72, look2: 76 /* n */, wb: 80, chroma: 84,
  fx: 88, air: 92, sharp: 96, noise: 100, mx: 104, gr: 136, crv: 156, mh: 668, mi: 680, xa: 684, luma: 908, ly: 1036, it: 1548, end: 2572,
};

/** @typedef {{ m: number[], u: { flags: number, cube: number, hsm: number[], look: number[], look2: number[], tab: number[], offset: number }, wb: number[], chroma: number[] }} State
 * what the photo's profile and white give (gpu.js `setProfile`): the colour matrix, the tables' places and flags, the white's gains
 * @typedef {{ state: State, geo: import('../warp.js').Geo, ow: number, oh: number, picture?: boolean, air?: number[], stops?: (t: number, s: number) => number[] }} FrameCtx
 * the photo the frame is of: its profile and white, geometry, the picture's size in editing-copy pixels, a picture (JPEG), the haze's colour, a mask's white balance
 * @typedef {Record<string, any>} More gpu.js `render`'s third argument (its JSDoc lists the fields) */

/** The frame's settings into `u` (USIZE bytes, overwritten whole), as gpu.js `render` has always made them; and what the
 * render needs besides: the thumbnail's size, which colour table, and the four tone values the table's key holds.
 * @param {ArrayBuffer} u @param {number} ev @param {number} contrast @param {More} more @param {FrameCtx} ctx */
export function frameBlock(u, ev, contrast, more, ctx) {
  const { state, geo, ow, oh } = ctx, f = new Float32Array(u), n = new Uint32Array(u);
  f.fill(0);
  const g = [more.highlights || 0, more.shadows || 0, more.whites || 0, more.blacks || 0, more.saturation || 0, more.vibrance || 0, 0, 0];
  // wide: Display P3 (4194304) stays wide-gamut for Point & Luma curves; only external sRGB .cube LUTs (262144) convert via sRGB (8388608).
  const wide = !more.wide ? 0 : (state.u.flags & 262144) ? 8388608 : 4194304;
  const thumbW = more.thumbW && more.thumbW > 0 && more.thumbW < ow ? Math.max(8, Math.round(more.thumbW)) : 0;
  const thumbH = thumbW ? Math.max(8, Math.round((thumbW * oh) / ow)) : 0;
  const draftLut = thumbW ? true : !!more.draft && !more.exact;   // a thumbnail reads its own table, always the 33-point one (`tLut`)
  f.set(rows(state.m)); f.set(FIXED, 12); f.set([ev + state.u.offset, contrast, more.amount ?? 1, thumbW ? ow / thumbW : 1], 48);
  n.set([thumbW || ow, thumbH || oh, state.u.cube, state.u.flags | (more.exact ? 64 : 0) | (more.rebuild === false ? 512 : 0) | (more.dither === false ? 1024 : 0) | (more.edge === false ? 1048576 : 0) | (ctx.picture ? 2097152 : 0) | wide | (draftLut ? 33554432 : 0) | (more.mask === false ? 2048 : 0) | (more.showMask ? 4096 : 0) | (more.time === 'nearest' ? 8192 : more.time === 'bare' ? 16384 : 0), ...state.u.hsm, ...state.u.look, ...state.u.tab], 52);
  f.set(g, 68); n.set(state.u.look2, 76); f.set([...state.wb, geo.head, ...state.chroma, more.grainSize || 1], 80);
  const air = ctx.air || [1, 1, 1];
  f.set([more.clarity || 0, more.texture || 0, more.dehaze || 0, more.vignette || 0, ...air, more.cube ?? 1, more.sharpen || 0, more.radius || 1, more.detail ?? 0.25, more.grain || 0, 2.5 * (more.noise || 0), 4 * (more.colorNoise || 0), ow, oh], 88);
  if (more.mixer) { f.set(more.mixer, 104); n[55] |= 32768; }
  if (more.grade) { f.set(more.grade, 136); n[55] |= 65536; }
  f[154] = more.chrome || 0; f[155] = more.chromeBlue || 0;
  if (more.curve) { f.set(more.curve, 156); n[55] |= 131072; }
  if (more.luma) { f.set(more.luma, 908); n[55] |= 16777216; }
  const layers = more.layers || fromMasks(more.masks);
  layerRows(f, layers, geo, more.showMaskNo ?? -1, (more.baseEv ?? ev) + state.u.offset, layers.length ? ctx.stops : undefined);
  f[683] = more.defringe || 0;
  n[55] |= extraRows(f, more);
  if ((more.process ?? 2) >= 3) { f[V3] = 1; if (0) f.set([more.noiseDetail ?? 0.5, more.noiseContrast || 0, more.masking || 0, more.starfish ?? -1], SENSOR); }
  return { thumbW, thumbH, draftLut, g, layers };
}

/** Process 3's colour grading reaches half as far again at saturation 100 (an Oklab chroma step of 0.12, process 2's 0.08:
 * Lightroom's and Capture One's strongest tints are about this), the same strength curve near 0 (s·(1 + 0.5·s²) of the
 * wheel's own). @param {Float32Array | null} g @param {number} process */
function wider(g, process) {
  if (!g || process < 3) return g;
  for (let z = 0; z < 4; z++) { const a = g[z * 4], b = g[z * 4 + 1], s = Math.hypot(a, b) / 0.08; if (s > 0) { const k = 1 + 0.5 * s * s; g[z * 4] = a * k; g[z * 4 + 1] = b * k; } }
  return g;
}
/** The legacy record's names for the mixer and grading (app/values.js), from an edit: grade.js's row makers read those. @param {any} e */
function named(e) {
  /** @type {Record<string, number>} */
  const v = { Blending: e.color.grading.blending, Balance: e.color.grading.balance };
  for (const [c, m] of Object.entries(e.color.mixer)) { const C = c[0].toUpperCase() + c.slice(1); v[`Mix ${C} Hue`] = /** @type {any} */ (m).h; v[`Mix ${C} Sat`] = /** @type {any} */ (m).s; v[`Mix ${C} Lum`] = /** @type {any} */ (m).l; }
  for (const z of ['shadows', 'midtones', 'highlights', 'global']) { const Z = z[0].toUpperCase() + z.slice(1), g = e.color.grading[z]; v[`Grade ${Z} Hue`] = g.h; v[`Grade ${Z} Sat`] = g.s; v[`Grade ${Z} Lum`] = g.l; }
  return v;
}
const CURVE_NAMES = /** @type {Record<string, string>} */ ({ rgb: 'RGB', luma: 'Luma', r: 'R', g: 'G', b: 'B' });
/** The point curves by the names grade.js reads. @param {any} c */
const curvesOf = (c) => (c ? Object.fromEntries(Object.entries(c).filter(([k]) => CURVE_NAMES[k]).map(([k, v]) => [CURVE_NAMES[k], v])) : null);
const curveMemo = { of: /** @type {any} */ (undefined), rows: /** @type {Float32Array | null} */ (null), luma: /** @type {Float32Array | null} */ (null) };

/** An edit document as gpu.js `render`'s arguments: Exposure and Contrast, then `more` (adjust.js `dials`' maths on the
 * document's numbers, divided as it divides them, so the floats are the same), the layers, and the new controls. Also
 * what the frame does not hold but the engine is told apart: the white, the profile, the lens and the crop.
 * @param {any} e the Edit (doc/types.js) @param {{ shotEv?: number }} [o] the brightness the shot opens at (session.js `shotEv`) */
export function frameArgs(e, o = {}) {
  const shotEv = o.shotEv ?? 0, h = (/** @type {number} */ x) => x / 100, L = e.light, P = e.presence, S = e.detail.sharpen, N = e.detail.noise, V = e.effects.vignette, G = e.effects.grain;
  if (e.curves !== curveMemo.of) { const c = curvesOf(e.curves); Object.assign(curveMemo, { of: e.curves, rows: curveRows(c), luma: lumaRow(c) }); }
  const v = named(e);
  const more = {
    amount: (e.look.amount ?? 100) / 100, highlights: h(L.highlights), shadows: h(L.shadows), whites: h(L.whites), blacks: h(L.blacks), saturation: h(P.saturation), vibrance: h(P.vibrance), texture: h(P.texture), clarity: h(P.clarity), dehaze: h(P.dehaze),
    process: processOf(e), sharpen: S.amount / 40, radius: radiusOf(S.radius, processOf(e)), detail: h(S.detail), noise: h(N.luma), colorNoise: h(N.color), noiseDetail: h(N.detail ?? 50), noiseContrast: h(N.contrast || 0), masking: h(S.masking || 0), starfish: N.starfish ?? -1, vignette: h(V.amount), grain: h(G.amount), grainSize: 2 ** (((G.size ?? 25) - 25) / 30), chrome: (e.color.chrome || 0) / 100, chromeBlue: (e.color.chromeBlue || 0) / 100,
    cube: (e.look.lut?.amount ?? 100) / 100, defringe: e.optics.defringe.amount / 100, mixer: mixerRows(v), grade: wider(gradeRows(v), processOf(e)), curve: curveMemo.rows, luma: curveMemo.luma,
    layers: fromEdit(attach(e.layers)), baseEv: shotEv,
    // the new controls (extras.js): each at its start writes nothing, so a frame without them is the frame as before
    vignetteShape: { midpoint: V.midpoint, roundness: V.roundness, feather: V.feather, highlights: V.highlights }, grainRough: G.roughness,
    bw: e.color.bw?.on ? e.color.bw : null, brightness: h(L.brightness || 0),
    levels: e.levels, ranges: e.color.ranges, skin: e.color.skin, defringeHues: { purple: e.optics.defringe.purpleHue, green: e.optics.defringe.greenHue, greenAmount: e.optics.defringe.greenAmount },
  };
  return {
    // Contrast: the curve's slope at middle grey. Process 3 reaches ½..2 at ∓100 (process 2: 0.66..1.52), the same near the
    // centre (0.6·c + 0.4·c³ stops): Capture One's and darktable's strongest contrast are about this.
    ev: L.exposure + shotEv, contrast: 2 ** (processOf(e) >= 3 ? 0.6 * h(L.contrast) + 0.4 * h(L.contrast) ** 3 : h(L.contrast) * 0.6), more,
    white: e.wb.mode === 'shot' ? null : { kelvin: e.wb.temp, tint: e.wb.tint }, profile: e.look.profile, lut: e.look.lut?.id || '',
    geometry: { distortion: h(e.optics.distortion), vignetting: h(e.optics.vignetting), profile: e.optics.profile !== false, ca: e.optics.ca !== false, crop: e.geometry, spots: e.retouch },
  };
}

/** §1.11: the edit → the develop kernel's settings. `ctx` is the photo's (FrameCtx, plus `shotEv`); `req` the request's
 * own (`exact`, `draft`, `thumbW`, `wide`, `dither`, `showMaskNo`, `maskView`…, gpu.js `render`'s names). `buffer` is the
 * block (USIZE bytes); `flags` its size.w word; `lutKey` what the colour table baked from it depends on.
 * @param {any} edit @param {FrameCtx & { shotEv?: number }} ctx @param {More} [req] */
export function developParams(edit, ctx, req = {}) {
  const a = frameArgs(edit, { shotEv: ctx.shotEv }), buffer = new ArrayBuffer(USIZE), more = { ...a.more, ...req };
  const r = frameBlock(buffer, a.ev, a.contrast, more, ctx);
  return { buffer, flags: new Uint32Array(buffer)[55], lutKey: lutKey(buffer, r.draftLut), args: a, ...r };
}
/** What a colour table baked from a block depends on (wgsl.js `bake` runs `colour()`, which reads these): the matrix,
 * tone and colour floats (not Highlights and Shadows, f68..69: per pixel, in `main`), the flags that steer `colour()`, the table's size. Position, masks, the point curves and the
 * look's own table (all per pixel, in `finish`) are left out, so dragging them never bakes again. @param {ArrayBuffer} buffer @param {boolean} draft */
export function lutKey(buffer, draft) {
  const f = new Float32Array(buffer), n = new Uint32Array(buffer);
  return hashOf([Array.from(f.subarray(0, 48)), f[49], f[50], n[55] & ~(1024 | 2048 | 4096 | 524288 | 131072 | 16777216 | 262144 | 67108864 | 134217728 | 268435456 | 536870912 | 1073741824), Array.from(n.subarray(56, 68)), Array.from(f.subarray(70, 74)), Array.from(n.subarray(76, 80)), Array.from(f.subarray(104, 156)), draft, ...(f[V3] ? [f[V3]] : []), ...(f[TONE] || f[TONE + 1] ? [Array.from(f.subarray(MONO_AT, TONE + 2))] : [])]);
}
/** What `lutKey` says of the settled frame's table (65 points) for a draft's block: a draft whose colour settings are the
 * settled frame's reads that table, not one of 33 made anew (item 7 of §9.2: only tone or place moved, so the picture
 * does not shift as the finger lifts). @param {ArrayBuffer} buffer */
export function settledKey(buffer) { const c = buffer.slice(0); new Uint32Array(c)[55] &= ~DRAFT_LUT; return lutKey(c, false); }
/** The block's flag for the 33-point table (wgsl.js `lutN`). */
export const DRAFT_LUT = 33554432;
/** §1.11: the key of the colour work an edit asks for (the colour group of the process): equal keys, equal tables. @param {any} edit @param {FrameCtx & { shotEv?: number }} ctx */
export function colourKey(edit, ctx) { return developParams(edit, ctx).lutKey; }
