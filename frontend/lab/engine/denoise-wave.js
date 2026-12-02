// @ts-check
// Noise reduction's coarse brightness (process 3, denoise n2; denoise.js describes the rest). The patch-weighted blur's two
// steps reach about ±6 pixels: at ISO 6400 and up a 26–40 MP sensor's brightness noise left after them is mottle, blotches
// of 8 to 40 pixels the eye reads as a dirty sky or wall. This takes the brightness the blur left (in the noise's own
// scale, where noise is the same size everywhere) apart into five edge-avoiding à-trous levels (B3 spline, holes 1, 2, 4,
// 8 and 16: Dammertz et al.'s edge-avoiding wavelets, Hanika et al.), keeps the two finest as they are (the blur saw to
// them), and shrinks each coarser level's detail by that level's own noise (darktable's "denoise (profiled)" wavelets,
// after Starck and Murtagh): a level's detail well over its noise passes, within it it is taken out, smoothly between
// (d·(1 − e^(−(d/t)²)), the same shrink as the coarse colour's). `t` per level is Luminance × the level's noise (BANDS)
// × what the Contrast dial leaves of it. What it
// reaches: 2 × (1 + 2 + 4 + 8 + 16) = 62 pixels more than the blur's (graph/nodes/detail.js `reachOf`: 66, on the pattern).
// Appended to denoise.js's shader; uses its names (d, yIn, yOut, cIn, cOut, outp, blur, put) and its uniform's `w` row.

/** Each coarse level's threshold per unit of Luminance, in the noise's scale (where the stabilised noise is 1), chosen on an
 * X-H2 ISO 400 frame with the sensor's own ISO 6400 noise added (exact truth to score against): flat-area mottle 2.52 → 2.19
 * with no rise in error on texture. The threshold of a level is Luminance (the engine's 0..2.5) × this. */
export const BANDS = [0.6, 0.45, 0.3];
/** How far apart two places' brightness at a level may be (× the level's own spread) and still be mixed: the edge-avoiding weight. */
export const EDGE = 1;

/** The uniform's `w` row for the levels: their three thresholds and the edge weight's scale. Luminance `luma` as the
 * engine passes it (0..2.5), `contrast` 0..1 (Lightroom's Luminance Contrast: more keeps more of the coarse levels).
 * @param {number} luma @param {number} contrast @param {number[]} [bands] the levels' noise and the edge scale (tuning) */
export const waveRow = (luma, contrast, bands = [...BANDS, EDGE]) => { const k = luma * (1 - 0.85 * Math.max(0, Math.min(1, contrast))); return [k * bands[0], k * bands[1], k * bands[2], bands[3] ?? EDGE]; };

const level = (/** @type {number} */ hole, /** @type {number} */ spread) => /* wgsl */ `
  var s = 0.0; var ws = 0.0; let me = wIn[idx];
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = clamp(p + vec2i(x, y) * ${hole}, vec2i(0), vec2i(d.at.xy) - 1); let v = wIn[u32(q.y) * d.at.x + u32(q.x)];
    let e = (v - me) / (d.w.w * ${spread.toFixed(3)});
    let w = b3[abs(x)] * b3[abs(y)] * exp(-0.5 * e * e); s += w * v; ws += w;
  } }
  let lp = s / ws;`;
const head = (/** @type {string} */ name) => /* wgsl */ `
@compute @workgroup_size(8, 8)
fn ${name}(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  let p = vec2i(id.xy); let idx = id.y * d.at.x + id.x; let b3 = array<f32, 3>(0.375, 0.25, 0.0625);`;
// each level's own spread for the edge weight: the lowpass gets smoother level by level (white noise: 0.27, 0.12, 0.06…)
const SPREAD = [0.6, 0.35, 0.22, 0.15, 0.1];

export const WAVE = /* wgsl */ `
@group(0) @binding(12) var<storage, read> wIn: array<f32>;
@group(0) @binding(13) var<storage, read_write> wOut: array<f32>;
@group(0) @binding(14) var<storage, read_write> wAcc: array<f32>;
fn shrink(v: f32, t: f32) -> f32 { let f = v / max(t, 1e-6); return v * (1.0 - exp(-f * f)); }
// the blur's second step, kept in the noise's scale: brightness to yOut, colour to cOut (the levels read them)
@compute @workgroup_size(8, 8)
fn keep2(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  let v = blur(vec2i(id.xy), 2, 0.25); let i = id.y * d.at.x + id.x; yOut[i] = v.x; cOut[i] = pack2x16float(v.yz);
}
${head('wl1')}${level(1, SPREAD[0])} wOut[idx] = lp; }
${head('wl2')}${level(2, SPREAD[1])} wOut[idx] = lp; }
// from here each level's detail is shrunk into wAcc, which starts as the brightness less its two finest levels' lowpass
${head('wl3')}${level(4, SPREAD[2])} wOut[idx] = lp; wAcc[idx] = wAcc[idx] - me + shrink(me - lp, d.w.x); }
${head('wl4')}${level(8, SPREAD[3])} wOut[idx] = lp; wAcc[idx] = wAcc[idx] + shrink(me - lp, d.w.y); }
${head('wl5')}${level(16, SPREAD[4])}
  let g0 = wAcc[idx] + lp + shrink(me - lp, d.w.z); let c = unpack2x16float(cIn[idx]); let g = g0 - 0.25 * (c.x + c.y);
  put(id.xy, vec3f(g + c.x, g, g + c.y));
}`;
/** The passes, by name, in order. */
export const WAVE_PASSES = ['keep2', 'wl1', 'wl2', 'wl3', 'wl4', 'wl5'];
/** What the levels add to a pixel's reach, in pixels: 2 × (1 + 2 + 4 + 8 + 16) = 62, kept on the pattern (a multiple of 6). */
export const WAVE_REACH = 66;
