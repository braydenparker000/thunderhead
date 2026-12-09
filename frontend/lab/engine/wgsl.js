// @ts-check
// The GPU stage's shaders (gpu.js runs them): one pass per frame, and the pass that bakes the colour table.
/** The colour table's points per axis. */
import { TOOLS } from './grade.js';
import { LOCAL } from './local.js';
import { SRGB_TO_P3 } from './icc.js';
import { EXTRAS, XA } from './graph/wgsl/extras.js';

/** The frame's settings in bytes (struct P below). */
export const USIZE = 10288;   // (4144 before WP3: graph/params.js LAYOUT says where each part sits)

export const N = 65;
/** Editing-copy pixels per cell of the tone mask, each way (mask.js). */
export const CELL = 8;
/** What every pass starts from: the frame's settings, the editing copy, and one of its pixels as linear ProPhoto. */
export const HEAD = /* wgsl */ `
struct P { m0: vec4f, m1: vec4f, m2: vec4f, o0: vec4f, o1: vec4f, o2: vec4f, a0: vec4f, a1: vec4f, a2: vec4f, b0: vec4f, b1: vec4f, b2: vec4f,
  f: vec4f,      // ev, contrast, table amount, tone-mask pixels per pixel (1; a full-resolution view: 1/3)
  size: vec4u,   // w, h, rotation (0..3), flags (1 hsm, 2 look, 4 tone, 8 table, 16 hsm sRGB value, 32 look sRGB value,
                 // 64 no table, 128 second look, 256 its value is sRGB, 512 leave clipped highlights as they are, 1024 no dither,
                 // 2048 Highlights and Shadows by the pixel's own brightness (no tone mask), 4096 show the tone mask,
                 // two for the test page's stage timer: 8192 the table's nearest entry, 16384 no colour work,
                 // 32768 the mixer, 65536 grading, 131072 the point curve, 262144 a look's own table (cube.js),
                 // 524288 for a full-size view: its fourth value out is 1 + the masks' sharpness here,
                 // 16777216 Capture One-style Luma curve in luma[], and WP3's (graph/wgsl/extras.js FLAG): 67108864 levels,
                 // 134217728 colour ranges, 268435456 skin tone, 536870912 the vignette shaped, 1073741824 the grain's roughness)
  hsm: vec4u, look: vec4u, tab: vec4u,     // dims h, s, v, offset · same · tone offset, table n, table offset, unused
  g: vec4f,      // highlights, shadows, whites, blacks (−1..1)
  k: vec4f,      // saturation, vibrance (−1..1), then where this frame's first pixel sits in the tone mask's photo (x, y)
  look2: vec4u,  // a look file's own table, after the profile's: dims h, s, v, offset
  wb: vec4f,     // the white balance as gains on camera R, G, B (green 1); then what the stored values are multiplied by (warp.js keeps room above them)
  chroma: vec4f, // the highlight rebuild's colour offsets, white-balanced (raw's chroma() × wb); then the grain's size (1 at its start)
  fx: vec4f,     // clarity, texture, dehaze (−1..1), vignette (−1 darker corners .. 1 lighter)
  air: vec4f,    // the haze's own colour, for Dehaze (haze.js)
  sharp: vec4f,  // sharpening's amount, radius in pixels and detail (0..1): used by full-size views alone (finish.js); then grain (0..1)
  noise: vec4f,  // noise reduction, in multiples of the sensor's noise: brightness, colour (0: off): full-size views alone
                 // (denoise.js); then the picture's size in editing-copy pixels
  mx: array<vec4f, 8>,     // the colour mixer: hue, saturation and brightness for each of its eight colours (grade.js)
  gr: array<vec4f, 5>,     // colour grading: a tint and stops for shadows, midtones, highlights and the whole; then blending, balance, and Color Chrome and Chrome Blue (0..1, grade.js)
  crv: array<vec4f, 128>,  // the point curve: all three channels', then red's, green's, blue's, at 128 steps
  mh: array<vec4f, 3>, mi: vec4f,   // layers (local.js): the 3 × 3 from the picture to mask units · how many, the one shown, the stops range masks read at (then defringe, for finish.js)
  xa: array<vec4f, 56>,    // WP3's global controls (graph/wgsl/extras.js XA): mask view, vignette shape, colour ranges, skin, levels, grain, defringe hues
  luma: array<vec4f, 32>,  // Capture One-style Luma curve (128 floats packed in 32 vec4f, float offset 908)
  ly: array<vec4f, 128>,   // 16 layers, 8 rows each (local.js layerRows)
  it: array<vec4f, 256> }; // 64 mask items, 4 rows each
@group(0) @binding(0) var<storage, read> src: array<u32>;
@group(0) @binding(1) var<uniform> p: P;
const CELL = ${CELL}u;
const LUM = vec3f(0.288, 0.712, 0.0);   // luminance of linear ProPhoto
const FLOOR = 1.0 / 16384.0;            // the darkest luminance a logarithm is taken of
fn mv(r0: vec4f, r1: vec4f, r2: vec4f, c: vec3f) -> vec3f { return vec3f(dot(r0.xyz, c), dot(r1.xyz, c), dot(r2.xyz, c)); }
// Blown highlights (local chroma-guided inpaint opposed): a colour the sensor clipped is rebuilt from the
// pixel's other two, white-balanced, guided by nearby unclipped pixels' local colour offset (blending smoothly
// into global p.chroma deep inside solid clipped areas). Zero extra reads on unclipped pixels (bits == 0).
fn rawAt(x: u32, y: u32) -> vec4f {
  let i = (y * p.size.x + x) * 2u; let rg = unpack2x16unorm(src[i]); let ba = unpack2x16unorm(src[i + 1u]);
  return vec4f(vec3f(rg.x, rg.y, ba.x) * p.wb.w, f32((src[i + 1u] >> 16u) & 7u));
}
fn est(a: f32, b: f32) -> f32 { let m = 0.5 * (pow(max(a, 0.0), 1.0 / 3.0) + pow(max(b, 0.0), 1.0 / 3.0)); return m * m * m; }
fn localChroma(x: u32, y: u32) -> vec3f {
  let lim = vec2i(p.size.xy) - 1; var sum = vec3f(0.0); var n = 0.0;
  for (var dy = -2; dy <= 2; dy += 2) {
    for (var dx = -2; dx <= 2; dx += 2) {
      if (dx == 0 && dy == 0) { continue; }
      let q = vec2u(clamp(vec2i(i32(x) + dx, i32(y) + dy), vec2i(0), lim));
      let s = rawAt(q.x, q.y);
      if (u32(s.w) == 0u) {
        let c = s.xyz * p.wb.xyz;
        sum += c - vec3f(est(c.g, c.b), est(c.r, c.b), est(c.r, c.g));
        n += 1.0;
      }
    }
  }
  return select(p.chroma.xyz, mix(p.chroma.xyz, sum / max(n, 1.0), n / (n + 2.0)), n > 0.0);
}
fn rebuild(raw: vec3f, bits: u32, x: u32, y: u32) -> vec3f {
  var xw = raw * p.wb.xyz; let ch = localChroma(x, y) * (0.5 * f32(3u - countOneBits(bits)));
  for (var k = 0; k < 3; k++) {
    if ((bits & 2u) != 0u) { xw.g = max(xw.g, est(xw.r, xw.b) + ch.g); }
    if ((bits & 4u) != 0u) { xw.b = max(xw.b, est(xw.r, xw.g) + ch.b); }
    if ((bits & 1u) != 0u) { xw.r = max(xw.r, est(xw.g, xw.b) + ch.r); }
  }
  return xw / p.wb.xyz;
}
// one pixel of the editing copy: clipped colours rebuilt, then the camera matrix
fn pixel(x: u32, y: u32) -> vec3f {
  let s = rawAt(x, y); var raw = s.xyz; let bits = u32(s.w);   // alpha: which colours clipped
  if (bits != 0u && (p.size.w & 512u) == 0u) { raw = rebuild(raw, bits, x, y); }
  return max(mv(p.m0, p.m1, p.m2, raw), vec3f(0.0));
}`;
export const DITHER = /* wgsl */ `
// Dither, against banding in skies: the screen holds 256 levels a channel, so each pixel gets a fixed
// triangular-spread offset of up to one level (the same on all three channels: no colour speckle), fading
// to none at pure black and white.
fn dither(o: vec3f, at: vec2u) -> vec3f {
  let u = fract(0.5 + 0.754877666 * f32(at.x & 1023u) + 0.569840291 * f32(at.y & 1023u));
  let n = select(sqrt(2.0 * u) - 1.0, 1.0 - sqrt(2.0 - 2.0 * u), u >= 0.5);
  return o + n * clamp(min(o, 1.0 - o) * 255.0, vec3f(0.0), vec3f(1.0)) / 255.0;
}`;
export const WGSL = /* wgsl */ `${HEAD}
@group(0) @binding(2) var dst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<storage, read> t: array<f32>;
@group(0) @binding(4) var lutOut: texture_storage_3d<rgba16float, write>;
@group(0) @binding(5) var lutIn: texture_3d<f32>;
@group(0) @binding(6) var mask: texture_2d<f32>;
@group(0) @binding(7) var fine: texture_2d<f32>;   // the finer mask, for Texture (mask.js)
@group(0) @binding(8) var haze: texture_2d<f32>;   // how much of the air's light each area holds, for Dehaze
const N = ${N}u;
fn lutN() -> u32 { return select(N, 33u, (p.size.w & 33554432u) != 0u); }
// the 3D table's input: log2 of linear ProPhoto over 16 stops, 2^-12 to 2^4, so shadows get as many points as
// highlights: four cells a stop, with 1.0 (where the tone curve clips) on a point
fn shape(c: vec3f) -> vec3f { return clamp((log2(max(c, vec3f(1e-9))) + 12.0) / 16.0, vec3f(0.0), vec3f(1.0)); }
fn unshape(u: vec3f) -> vec3f { return exp2(u * 16.0 - 12.0); }
fn at(i: vec3u) -> vec3f { return textureLoad(lutIn, i, 0).rgb; }
// Reading the table: tetrahedral, not trilinear. Each cell is cut into six tetrahedra around its grey diagonal
// and a colour mixes only its own four corners, so greys mix only greys, and the creases the hue-preserving
// steps make where two channels are equal (r=g, g=b, b=r) lie on the cuts, not inside a cell.
fn lookup(c: vec3f) -> vec3f {
  let sz = lutN(); let g = shape(c) * f32(sz - 1u); let i = min(vec3u(g), vec3u(sz - 2u)); let f = g - vec3f(i);
  let ge = step(f.yzx, f.xyz); let lt = 1.0 - ge;               // x≥y, y≥z, z≥x, and the opposites
  let hi = vec3u(ge * lt.zxy); let lo = vec3u(lt * ge.zxy);   // the axis with the largest fraction; the smallest
  let mx = max(f.x, max(f.y, f.z)); let mn = min(f.x, min(f.y, f.z)); let md = f.x + f.y + f.z - mx - mn;
  return at(i) * (1.0 - mx) + at(i + hi) * (mx - md) + at(i + 1u - lo) * (md - mn) + at(i + 1u) * mn;
}
fn enc(x: f32) -> f32 { return select(1.055 * pow(x, 1.0 / 2.4) - 0.055, 12.92 * x, x <= 0.0031308); }
fn dec(x: f32) -> f32 { return select(pow((x + 0.055) / 1.055, 2.4), x / 12.92, x <= 0.04045); }
fn hsv(c: vec3f) -> vec3f {
  let mx = max(c.r, max(c.g, c.b)); let mn = min(c.r, min(c.g, c.b)); let d = mx - mn;
  if (mx <= 0.0) { return vec3f(0.0); }
  var h = 0.0;
  if (d > 0.0) { if (mx == c.r) { h = (c.g - c.b) / d; } else if (mx == c.g) { h = 2.0 + (c.b - c.r) / d; } else { h = 4.0 + (c.r - c.g) / d; } }
  if (h < 0.0) { h += 6.0; }
  return vec3f(h, d / mx, mx);
}
fn rgb(x: vec3f) -> vec3f {
  let h = x.x - 6.0 * floor(x.x / 6.0); let i = floor(h); let f = h - i; let v = x.z;
  let p1 = v * (1.0 - x.y); let q = v * (1.0 - x.y * f); let r = v * (1.0 - x.y * (1.0 - f));
  switch (u32(i)) { case 0u: { return vec3f(v, r, p1); } case 1u: { return vec3f(q, v, p1); } case 2u: { return vec3f(p1, v, r); }
    case 3u: { return vec3f(p1, q, v); } case 4u: { return vec3f(r, p1, v); } default: { return vec3f(v, p1, q); } }
}
fn cell(o: u32, d: vec3u, h: u32, s: u32, v: u32) -> vec3f { let k = o + ((v * d.x + h) * d.y + s) * 3u; return vec3f(t[k], t[k + 1u], t[k + 2u]); }
// a HueSatMap or LookTable: hue wraps, saturation and value clamp; entries are (hue shift °, sat scale, value scale)
fn hsd(c: vec3f, d: vec4u, srgbV: bool) -> vec3f {
  var x = hsv(max(c, vec3f(0.0)));
  if (x.z <= 0.0) { return c; }
  let vv = select(x.z, enc(min(x.z, 1.0)), srgbV);
  let hf = x.x * f32(d.x) / 6.0; let h0 = u32(floor(hf)) % d.x; let h1 = (h0 + 1u) % d.x; let fh = fract(hf);
  let sf = x.y * f32(d.y - 1u); let s0 = min(u32(floor(sf)), d.y - 1u); let s1 = min(s0 + 1u, d.y - 1u); let fs = sf - floor(sf);
  let vf = clamp(vv, 0.0, 1.0) * f32(max(d.z, 1u) - 1u); let v0 = min(u32(floor(vf)), max(d.z, 1u) - 1u); let v1 = min(v0 + 1u, max(d.z, 1u) - 1u); let fv = vf - floor(vf);
  let a = mix(mix(cell(d.w, d.xyz, h0, s0, v0), cell(d.w, d.xyz, h1, s0, v0), fh), mix(cell(d.w, d.xyz, h0, s1, v0), cell(d.w, d.xyz, h1, s1, v0), fh), fs);
  let b = mix(mix(cell(d.w, d.xyz, h0, s0, v1), cell(d.w, d.xyz, h1, s0, v1), fh), mix(cell(d.w, d.xyz, h0, s1, v1), cell(d.w, d.xyz, h1, s1, v1), fh), fs);
  let e = mix(a, b, fv);
  x.x = x.x + e.x / 60.0; x.y = clamp(x.y * e.y, 0.0, 1.0);
  if (srgbV) { let vOut = vv * e.z; x.z = select(dec(clamp(vOut, 0.0, 1.0)), dec(min(e.z, 1.0)) + (x.z - 1.0) * e.z, x.z > 1.0); } else { x.z = x.z * e.z; }
  return rgb(x);
}
fn curve(x: f32) -> f32 { let f = clamp(x, 0.0, 1.0) * 1023.0; let i = u32(floor(f)); let j = min(i + 1u, 1023u); return mix(t[p.tab.x + i], t[p.tab.x + j], f - floor(f)); }
// Adobe's hue-preserving tone: the curve on the largest and smallest channel, the middle one in proportion.
// Highlights above 1.0 (e.g. DR200/DR400 headroom) extend smoothly above 1.0 into finish()'s hue-preserving roll-off.
fn curveExt(x: f32) -> f32 { return select(curve(x), curve(1.0) + (x - 1.0) * 0.65, x > 1.0); }
fn tone(c0: vec3f) -> vec3f {
  let c = max(c0, vec3f(0.0)); let mx = max(c.r, max(c.g, c.b)); let mn = min(c.r, min(c.g, c.b));
  let tx = curveExt(mx); let tn = curveExt(mn); let k = select((tx - tn) / (mx - mn), 0.0, mx - mn <= 1e-6);
  return vec3f(tn + (c.r - mn) * k, tn + (c.g - mn) * k, tn + (c.b - mn) * k);
}
// The base look of a sensor's data with no profile (graph/colour.js fallbackOf: the camera matrix): colour a little
// stronger (Oklab chroma × 1.15 for muted colours, less for strong ones: × (1 + 0.15 / (1 + (C/0.13)⁴)), and fading out over Oklab L 0.55–0.75 of the scene (about
// 0.6–1.3 stops over grey) so near-whites stay neutral; smooth, so the
// colour table holds it and fewer colours meet the gamut fit after it; hue and lightness held, the same in any output
// space), then one curve on luminance, every
// channel scaled with it (hue and ratios hold): y → A·y·(y+P)/((y+Q)(1+R·y)). Its slope at black is A·P/Q ≈ 0.42 (the old
// 1.6·y/(1+0.6y) had 1.6 there: lifted, milky blacks), rising like a power of 1.4 through the shadows (a toe), middle grey
// 0.18 → 0.285 (0.57 encoded), easing towards A/R ≈ 1.6 above, where finish()'s shoulder takes over. Fitted on three
// X-E5 RAFs to the camera's JPEG and RawTherapee (each one's tone against this scene's luminance, 0.5-stop bins from 7
// stops under grey to 2.5 over), the deepest stops leaning a third towards darktable's so shadow detail stays.
const FILM = vec4f(2.414, 0.008, 0.046, 1.5);
const FILM_SAT = 0.15;
const FILM_KNOT = 0.55;   // f(0.55) = 0.6811222 (< SHOULDER 0.7), f'(0.55) = 0.7564041: unlocks full 255 SDR white + 4x (+2 EV) Ultra HDR headroom
fn film(c0: vec3f) -> vec3f {
  let q = vec3f(dot(c0, vec3f(0.7153289, 0.3529082, -0.0682371)), dot(c0, vec3f(0.2743544, 0.6678509, 0.0577947)), dot(c0, vec3f(0.1097542, 0.1862089, 0.7040370)));
  let r = sign(q) * pow(abs(q), vec3f(1.0 / 3.0)); let ab = vec2f(dot(r, vec3f(1.9779985, -2.4285922, 0.4505937)), dot(r, vec3f(0.0259040, 0.7827718, -0.8086758)));
  let l = dot(r, vec3f(0.2104543, 0.7936178, -0.0040720));
  let c = strong(r, l, 1.0 + FILM_SAT * (1.0 - smoothstep(0.55, 0.75, l)) / (1.0 + dot(ab, ab) * dot(ab, ab) / 0.000286));
  return c * filmK(max(dot(c, LUM), 0.0));
}
fn filmK(y: f32) -> f32 {
  if (y <= FILM_KNOT) { return FILM.x * (y + FILM.y) / ((y + FILM.z) * (1.0 + FILM.w * y)); }
  return (0.6811222 + 0.7564041 * (y - FILM_KNOT)) / y;
}
fn tabAt(i: vec3u, n: u32) -> vec3f { let q = p.tab.z + ((i.x * n + i.y) * n + i.z) * 3u; return vec3f(t[q], t[q + 1u], t[q + 2u]); }
fn tab(c: vec3f) -> vec3f {
  let n = p.tab.y; let a = clamp(mv(p.a0, p.a1, p.a2, c), vec3f(0.0), vec3f(1.0));
  let g = pow(a, vec3f(1.0 / 2.2)) * f32(n - 1u); let i = min(vec3u(floor(g)), vec3u(n - 2u)); let f = g - vec3f(i);
  let ge = step(f.yzx, f.xyz); let lt = 1.0 - ge;
  let hi = vec3u(ge * lt.zxy); let lo = vec3u(lt * ge.zxy);
  let mx = max(f.x, max(f.y, f.z)); let mn = min(f.x, min(f.y, f.z)); let md = f.x + f.y + f.z - mx - mn;
  let acc = tabAt(i, n) * (1.0 - mx) + tabAt(i + hi, n) * (mx - md) + tabAt(i + 1u - lo, n) * (md - mn) + tabAt(i + 1u, n) * mn;
  let lin = pow(max(acc, vec3f(0.0)), vec3f(2.2));
  return mix(c, mv(p.b0, p.b1, p.b2, lin), p.f.z);
}
// Contrast, Whites and Blacks are one curve over stops from middle grey, which stays where it is: Contrast is
// the curve's slope there. Above grey it runs to white (1.0, where the profile's curve ends), below to black
// (BLACK stops under grey), and Whites and Blacks move the scene brightness that lands on each: a stop either
// way for Whites, four for Blacks. Each half is the one-bend curve through (0,0) and (1,1) with slope a at the
// start and 1/a at the end, carried on straight past the end, so nothing clips that didn't before.
const WHITE = 2.474;   // stops from middle grey to white: log2(1 / 0.18)
const BLACK = 8.0;     // stops from middle grey to what counts as black
fn bend(u: f32, a: f32) -> f32 { return select(a * u / (1.0 + (a - 1.0) * u), 1.0 + (u - 1.0) / a, u > 1.0); }
fn shade(v: f32, con: f32, wh: f32, bl: f32) -> f32 {
  let x = log2(max(v, 1e-9) / 0.18);
  if (x >= 0.0) { let w = WHITE - wh; return 0.18 * exp2(WHITE * bend(x / w, con * w / WHITE)); }
  let b = BLACK + 4.0 * bl; return 0.18 * exp2(-BLACK * bend(-x / b, con * b / BLACK));
}
// The curve goes on as the profile's own does (tone()): on the largest and smallest channel, the middle one
// keeping its place between them. Hue stays, and colour strengthens with contrast, as it does in Lightroom.
fn tones(c0: vec3f, con: f32, wh: f32, bl: f32) -> vec3f {
  let c = max(c0, vec3f(0.0)); let mx = max(c.r, max(c.g, c.b)); let mn = min(c.r, min(c.g, c.b));
  let tx = shade(mx, con, wh, bl); let tn = shade(mn, con, wh, bl); let k = select((tx - tn) / (mx - mn), 0.0, mx - mn <= 1e-7 * mx);
  return vec3f(tn) + (c - vec3f(mn)) * k;
}
// Saturation and Vibrance, in Oklab (Björn Ottosson's): the colour is made stronger or weaker about its own
// lightness, so its hue holds (a blue sky doesn't turn purple) and the same move looks the same on every
// colour. Saturation moves every colour alike; Vibrance moves the muted ones most, goes easy on skin's
// hues, and taken down fades the muted colours first. Neither pushes a colour off the edge of what the
// screen can show: past the knee the move eases off towards the edge, where a plain one would clip to a
// flat patch of the wrong hue. The tuning is ours.
const SKIN = 0.5;                        // how much of Vibrance skin's hues are spared
const SKIN_HUE = vec2f(0.530, 0.848);    // where skin sits: 58° in Oklab (light to dark skin runs 40°..76°)
const KNEE = 0.75;                       // how near the edge a strengthened colour starts to ease off
// How near a colour is to the strongest the active gamut (sRGB or Display P3) can show: 0 grey, 1 on the edge.
fn near(c: vec3f) -> f32 {
  let s = shown(c); let mx = max(s.r, max(s.g, s.b)); let mn = min(s.r, min(s.g, s.b));
  if (mx <= 0.0) { return select(2.0, 0.0, mn >= 0.0); }
  return 1.0 - sign(mn) * sqrt(abs(mn) / mx);
}
// Oklab's cone response r (lightness l) with its colour k times as strong, as linear ProPhoto.
fn strong(r: vec3f, l: f32, k: f32) -> vec3f {
  let n = vec3f(l) + (r - vec3f(l)) * k; let m = n * n * n;
  return vec3f(dot(m, vec3f(1.7387399, -0.9884013, 0.2496614)), dot(m, vec3f(-0.7070029, 1.9343162, -0.2273134)), dot(m, vec3f(-0.0840634, -0.3575177, 1.4415810)));
}
fn vivid(c: vec3f) -> vec3f { return vividBy(c, p.k.xy); }
fn vividBy(c: vec3f, sv: vec2f) -> vec3f {
  let q = vec3f(dot(c, vec3f(0.7153289, 0.3529082, -0.0682371)), dot(c, vec3f(0.2743544, 0.6678509, 0.0577947)), dot(c, vec3f(0.1097542, 0.1862089, 0.7040370)));
  let r = sign(q) * pow(abs(q), vec3f(1.0 / 3.0)); let l = dot(r, vec3f(0.2104543, 0.7936178, -0.0040720));
  let ab = vec2f(dot(r, vec3f(1.9779985, -2.4285922, 0.4505937)), dot(r, vec3f(0.0259040, 0.7827718, -0.8086758)));
  let t = min(near(c), 1.0); let skin = pow(max(dot(ab, SKIN_HUE) / max(length(ab), 1e-9), 0.0), 8.0);
  var k = (1.0 + sv.x) * (1.0 + sv.y * select(1.0 - 0.5 * t, (1.0 - t) * (1.0 - SKIN * skin), sv.y > 0.0));
  if (k > 1.0) {
    let edge = max(KNEE, t); let x = near(strong(r, l, k));
    if (edge > 0.999) { k = 1.0; } else if (x > edge) {
      let goal = edge + (1.0 - edge) * (1.0 - exp((edge - x) / (1.0 - edge)));
      var lo = 1.0; var hi = k;
      for (var i = 0; i < 10; i++) { let mid = 0.5 * (lo + hi); if (near(strong(r, l, mid)) > goal) { hi = mid; } else { lo = mid; } }
      k = lo;
    }
  }
  return max(strong(r, l, k), vec3f(0.0));
}
// A colour the screen cannot show: after the last matrix a part of it is below zero. Cutting it off at the edge
// bends its hue (over a wheel of strong colours: by 5 degrees on average and 23 at worst, measured). Its strength is
// taken down instead, in Oklab, holding its lightness and hue, until it fits (0.1 degree on average); and a colour
// within a tenth of the edge eases in ahead of it, so a petal's shading is not all laid on the edge. Colours
// further in than that are not touched. This runs when the colour table is made, never per pixel.
const EDGE_KNEE = 0.9;
// The colours a file or the screen is given: sRGB's, or (4194304, for a file: icc.js) Display P3's, whose reds and
// greens reach further. Linear ProPhoto in; linear in that space out, below nothing where it cannot show the colour.
const WIDE = mat3x3f(${[0, 1, 2].flatMap((j) => SRGB_TO_P3.map((r) => r[j])).map((v) => v.toFixed(7)).join(', ')});
fn shown(c: vec3f) -> vec3f { let s = mv(p.o0, p.o1, p.o2, c); if ((p.size.w & 4194304u) != 0u) { return WIDE * s; } return s; }
fn fit(c: vec3f) -> vec3f {
  let q = vec3f(dot(c, vec3f(0.7153289, 0.3529082, -0.0682371)), dot(c, vec3f(0.2743544, 0.6678509, 0.0577947)), dot(c, vec3f(0.1097542, 0.1862089, 0.7040370)));
  let r = sign(q) * pow(abs(q), vec3f(1.0 / 3.0)); let l = dot(r, vec3f(0.2104543, 0.7936178, -0.0040720));
  // 2097152: a picture (picture.js). Every colour it holds is one the screen shows, so none eases in past knee.
  let knee = select(EDGE_KNEE, 1.0, (p.size.w & 2097152u) != 0u);
  let d = r - vec3f(l);
  let c0 = shown(vec3f(1.7387399, -0.7070029, -0.0840634));
  let c1 = shown(vec3f(-0.9884013, 1.9343162, -0.3575177));
  let c2 = shown(vec3f(0.2496614, -0.2273134, 1.4415810));
  var hi = 1.0 / knee;
  let nh = vec3f(l) + d * hi; let mh = nh * nh * nh; let sh = c0 * mh.x + c1 * mh.y + c2 * mh.z;
  if (min(sh.r, min(sh.g, sh.b)) >= 0.0) { return c; }   // well inside knee: untouched
  var lo = 0.0;          // the largest multiple of this colour's strength that fits
  for (var i = 0; i < 14; i++) {
    let mid = 0.5 * (lo + hi); let nm = vec3f(l) + d * mid; let mm = nm * nm * nm;
    let sm = c0 * mm.x + c1 * mm.y + c2 * mm.z;
    if (min(sm.r, min(sm.g, sm.b)) >= 0.0) { lo = mid; } else { hi = mid; }
  }
  let x = 1.0 / max(lo, 1e-4);         // how far out towards the edge it is: 1 on it
  if (x <= knee) { return c; }
  // (tanh is held to an argument it can take: past about 88 a GPU works it out as infinity over infinity.)
  return strong(r, l, lo * (knee + (1.0 - knee) * tanh(min((x - knee) / max(1.0 - knee, 1e-6), 20.0))));
}
${TOOLS}
${EXTRAS}
// A photo's colours up to the edge of the screen's range: linear ProPhoto in, linear ProPhoto out. This is the
// part the colour table holds (bake), read between its points for each pixel.
fn colour(c0: vec3f) -> vec3f { return fitIn(tabled(c0), c0); }
// colour() up to the gamut fit: what the table holds. The fit is done for each pixel after reading it (fitIn), as the
// exact path does it: its knee bends faster than the table's points follow (a strong colour's weakest channel came out
// 4–7 levels off over whole patches), and what is left in the table is smooth.
fn tabled(c0: vec3f) -> vec3f {
  var c = c0; let fl = p.size.w;
  if ((fl & 1u) != 0u && p.hsm.z <= 1u) { c = hsd(c, p.hsm, (fl & 16u) != 0u); }
  if (p.f.y != 1.0 || p.g.z != 0.0 || p.g.w != 0.0) { c = tones(c, p.f.y, p.g.z, p.g.w); }
  let tn = p.xa[${XA.tone}u];   // Brightness, and black & white (graph/wgsl/extras.js): zero unless set
  if (tn.y != 0.0) { c = brighten(c, tn.y); }
  if (p.k.x != 0.0 || p.k.y != 0.0) { c = vivid(c); }
  if (tn.x != 0.0) { c = mono(c); } else if ((fl & 32768u) != 0u) { c = mixer(c); }   // (the B&W mix stands in for the colour mixer, as Lightroom's does)
  if ((fl & 65536u) != 0u) { c = grade(c); }
  if ((fl & 2u) != 0u) { c = hsd(c, p.look, (fl & 32u) != 0u); }
  if ((fl & 128u) != 0u) { c = hsd(c, p.look2, (fl & 256u) != 0u); }
  if ((fl & 4u) != 0u) { c = tone(c); } else { c = film(c); }
  if ((fl & 8u) != 0u) { c = tab(c); }
  if (p.gr[4].z != 0.0 || p.gr[4].w != 0.0) { c = chrome(c); }   // Color Chrome, on the developed colours as the camera does it (grade.js)
  return c;
}
// The gamut fit, on tabled()'s result for the pixel c0. 1048576: strong colours cut off at the edge, as before (to
// compare). A picture's colour the screen could never have shown is left alone.
fn fitIn(c: vec3f, c0: vec3f) -> vec3f {
  let fl = p.size.w;
  if ((fl & 1048576u) == 0u && ((fl & 2097152u) == 0u || all(mv(p.o0, p.o1, p.o2, c0) >= vec3f(0.0)))) { return fit(c); }
  return c;
}
// Process 3's highlight shoulder (§9.2; darktable's filmic/sigmoid, ACR's default roll-off): hue-preserving on the strongest
// channel mx, in stops. From 0.7 of the screen's white (slope 1 there) a cubic Hermite in log2 carries mx to white at
// TOP = 2.0 (a stop past white: about where a Fuji's sensor clips at the default exposure), ending with slope 0.3, so the
// band between white and the clip keeps its gradation instead of sitting flat at 255 (the old curve was flat past 1.6);
// every channel is scaled with mx, so hues and ratios hold and nothing leaves the gamut. Then, by how far up the shoulder
// it is (u, 0 at its start, 1 at TOP), mixed towards the neutral of the same strength by 0.9·u^1.25:
// the path to white of film and of darktable's filmic, which keeps the strongest channel where the shoulder put it (so
// brightness, order and the guarantees above hold) while chroma goes as the light nears white (by u alone, not by the
// colour's own saturation, which differs between sRGB and P3 and would make the two frames differ). Measured on three X-E5 RAFs against the camera's JPEG, RawTherapee and darktable:
// a bright sky's chroma 20–22 (theirs 3–18) comes to 6–15, sunlit walls brighter, and no more sky at 254+ than before.
// Past TOP: 0.9 of the way to white.
// Anything whose strongest channel is under 0.7 is untouched. A picture (a JPEG: 2097152) holds only colours the screen
// shows, finished by its camera: its shoulder starts at white (the earlier ease to 1.6), so it comes through unchanged
// until it is pushed past it.
const SHOULDER = 0.7;
const TOP = 2.0;
fn shoulder(s: vec3f, mx: f32, s0: f32) -> vec3f {
  if (s0 >= 1.0) {
    let u = clamp((mx - s0) / (1.6 - s0), 0.0, 1.0); let q = 1.0 - u; let to = s0 + (1.0 - s0) * (1.0 - q * q * q * q);
    return mix(s * (to / mx), vec3f(to), (1.0 - exp(-0.8 * max(mx - 1.0, 0.0))) * 0.65 * smoothstep(1.0, 2.2, mx));
  }
  let a = log2(s0); let b = log2(TOP); let k = (b - a) / -a; let x = log2(mx); let u = clamp((x - a) / (b - a), 0.0, 1.0);
  let h = k * (u - 2.0 * u * u + u * u * u) + 3.0 * u * u - 2.0 * u * u * u + 0.3 * (u * u * u - u * u);
  let y = select(a - a * h, 0.0, x >= b); let to = exp2(y);
  return mix(s * (to / mx), vec3f(to), 0.9 * u * sqrt(sqrt(u)));
}
// The last steps, which every pixel does for itself: to the screen's own colours, the highlights' roll-off, encoded;
// then a look's own table and the point curve (RGB/R/G/B + Capture One Luma curve). A P3 file's roll-off goes by
// sRGB's strongest channel where that is the larger (every colour sRGB holds), so it matches the sRGB frame there.
fn finish(c: vec3f) -> vec3f {
  let fl = p.size.w; var s = max(shown(c), vec3f(0.0)); let l = mv(p.o0, p.o1, p.o2, c);
  let mx = max(max(s.r, max(s.g, s.b)), select(0.0, max(l.r, max(l.g, l.b)), (fl & 4194304u) != 0u));
  let s0 = select(SHOULDER, 1.0, (fl & 2097152u) != 0u);
  if (mx > s0 && (fl & 1048576u) == 0u) { s = shoulder(s, mx, s0); }
  let o = clamp(s, vec3f(0.0), vec3f(1.0)); var e = select(1.055 * pow(o, vec3f(1.0 / 2.4)) - 0.055, 12.92 * o, o <= vec3f(0.0031308));
  if ((fl & 262144u) != 0u) { e = cube(e); }
  if ((fl & 67108864u) != 0u) { e = levels(e); }
  if ((fl & 131072u) != 0u) { e = vec3f(point(point(e.r, 0u), 1u), point(point(e.g, 0u), 2u), point(point(e.b, 0u), 3u)); }
  if ((fl & 16777216u) != 0u) {
    let y0 = dot(e, vec3f(0.2126, 0.7152, 0.0722)); let y1 = lumaPoint(y0);
    if (y0 < 1e-4) { e = vec3f(clamp(y1, 0.0, 1.0)); } else {
      let sc = y1 / y0; let hi = max(e.r, max(e.g, e.b));
      if (hi * sc > 1.0) { let edge = e / max(hi, 1e-4); let ye = y0 / max(hi, 1e-4); e = mix(edge, vec3f(1.0), clamp((y1 - ye) / max(1.0 - ye, 1e-4), 0.0, 1.0)); }
      else { e = clamp(e * sc, vec3f(0.0), vec3f(1.0)); }
    }
  }
  // 8388608: a Display P3 file of a photo whose look has a table of its own, or a point curve. Both are made for
  // sRGB's numbers, so the picture is made as sRGB's and then written in P3's numbers: the same colours, none wider.
  if ((fl & 8388608u) != 0u) { let w = clamp(WIDE * vec3f(dec(e.r), dec(e.g), dec(e.b)), vec3f(0.0), vec3f(1.0)); e = vec3f(enc(w.r), enc(w.g), enc(w.b)); }
  return e;
}
fn develop(c0: vec3f) -> vec3f { return finish(colour(c0)); }
// What the table holds for a colour: how far colour() moves it, on a square-root scale (even enough across the
// range for 16-bit floats, and cheap to undo). With nothing moved it is all zeros, so a picture (picture.js) comes
// out as it went in, and a small edit is a small, smooth thing to read between points.
const LOW = 0.000244140625; const HIGH = 16.0;   // the table's own range (shape): 2^-12 to 2^4; under it the move at LOW is an offset, so a 0 nothing moved stays 0 (AUDIT.md 1.3)
fn moved(c: vec3f, t: vec3f) -> vec3f { let y = max(sqrt(clamp(c, vec3f(LOW), vec3f(HIGH))) + t, vec3f(0.0)); return select(y * y, max(c + y * y - LOW, vec3f(0.0)), c < vec3f(LOW)); }
@compute @workgroup_size(4, 4, 4)
fn bake(@builtin(global_invocation_id) id: vec3u) {
  let sz = lutN();
  if (any(id >= vec3u(sz))) { return; }
  let c = unshape(vec3f(id) / f32(sz - 1u));
  textureStore(lutOut, id, vec4f(sqrt(max(tabled(c), vec3f(0.0))) - sqrt(c), 1.0));
}
${DITHER}
// Highlights and Shadows work on how bright the pixel's area is, not the pixel: the tone mask (mask.js) holds
// a slope and an offset for each cell of 8 × 8 pixels, and the area's brightness in stops is the slope × the
// pixel's own log2 luminance + the offset, read between the four cells around the pixel.
fn areaOf(m: texture_2d<f32>, cell: f32, at: vec2u, l: f32) -> f32 {
  let n = vec2i(textureDimensions(m)); let u = ((vec2f(at) + 0.5) * p.f.w + p.k.zw) / cell - 0.5; let i = vec2i(floor(u)); let f = u - floor(u);
  let i0 = clamp(i, vec2i(0), n - 1); let i1 = clamp(i + 1, vec2i(0), n - 1);
  let k = mix(mix(textureLoad(m, i0, 0).xy, textureLoad(m, vec2i(i1.x, i0.y), 0).xy, f.x),
    mix(textureLoad(m, vec2i(i0.x, i1.y), 0).xy, textureLoad(m, i1, 0).xy, f.x), f.y);
  return k.x * l + k.y;
}
fn area(at: vec2u, l: f32) -> f32 { return areaOf(mask, f32(CELL), at, l); }
// Process 3 (§9.2): the tone mask also holds, in z and w, the same guided filter's slope and offset at four times its reach
// (mask.js, merge). Highlights and Shadows read the fine area moved halfway towards the coarse one where the two agree
// (within a stop or so), less the more they differ: decided against the fine area, never the pixel's own brightness, so a
// wire or twig thinner than the fine kernel follows its surroundings.
fn coarseArea(at: vec2u, l: f32) -> f32 {
  let n = vec2i(textureDimensions(mask)); let u = ((vec2f(at) + 0.5) * p.f.w + p.k.zw) / f32(CELL) - 0.5; let i = vec2i(floor(u)); let f = u - floor(u);
  let i0 = clamp(i, vec2i(0), n - 1); let i1 = clamp(i + 1, vec2i(0), n - 1);
  let k = mix(mix(textureLoad(mask, i0, 0).zw, textureLoad(mask, vec2i(i1.x, i0.y), 0).zw, f.x),
    mix(textureLoad(mask, vec2i(i0.x, i1.y), 0).zw, textureLoad(mask, i1, 0).zw, f.x), f.y);
  return k.x * l + k.y;
}
fn areas2(mf: f32, mc: f32) -> f32 {
  let d = mc - mf; return mf + 0.5 * exp(-0.5 * d * d) * d;
}
// The stops they add for an area x stops from middle grey. Highlights: above it, in full from 3.5 stops up.
// Shadows: below it, in full from 4 stops down, easing back to half in the deepest blacks (lifting those shows
// noise, not detail). Recovering (darker highlights, lighter shadows) reaches 2 stops, the other way 1. The
// slope stays above −1 a stop, so a brighter area never comes out darker than a dimmer one.
fn relight(x: f32, hi: f32, sh: f32) -> f32 {
  return hi * select(2.0, 1.0, hi > 0.0) * smoothstep(0.0, 3.5, x)
    + sh * select(1.0, 2.0, sh > 0.0) * smoothstep(0.0, 4.0, -x) * (1.0 - 0.5 * smoothstep(6.0, 10.0, -x));
}
${LOCAL}
// How bright a pixel is, in stops, for the tools that work by areas (Highlights, Shadows, Clarity, Texture, Dehaze).
// A full-size view takes it over the three pixels each way that make one of the editing copy's, so those tools do
// at full size exactly what the fitted photo showed, and leave the finest detail and the grain to Sharpening and Noise.
fn lightAt(q: vec2i, c: vec3f, wbScale: vec3f) -> f32 {
  var s = dot(c, LUM);
  if ((p.size.w & 524288u) != 0u) { s = 0.0; for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { let t = vec2u(clamp(q + vec2i(i, j), vec2i(0), vec2i(p.size.xy) - 1)); s += dot(pixel(t.x, t.y) * wbScale, LUM) / 9.0; } } }
  return log2(max(s, FLOOR));
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let w = p.size.x; let h = p.size.y; let fl = p.size.w;
  if (id.x >= w || id.y >= h) { return; }
  var c = pixel(id.x, id.y);
  let spot = ((vec2f(id.xy) + 0.5) * p.f.w + p.k.zw) / max(p.noise.zw, vec2f(1.0));   // 0..1 across the picture
  // what the masks add here to the photo's own exposure, highlights and shadows, and clarity, texture, dehaze
  var ev = p.f.x; var hi = p.g.x; var sh = p.g.y; var fx = p.fx.xyz; var lo = Local(vec4f(0.0), vec4f(0.0), vec3f(0.0), vec4f(0.0), vec4f(0.0), 0.0); var wbScale = vec3f(1.0);
  if (p.mi.x > 0.0) { lo = locals(spot, c, vec2i(id.xy)); ev += lo.a.x; hi += lo.a.z; sh += lo.a.w; fx = clamp(fx + lo.fx.xyz, vec3f(-1.0), vec3f(1.0)); wbScale = exp2(lo.wb); c = c * wbScale; }
  // Only compute the 3x3 luminance average when a local-tone tool is active (1.54x faster at full-res when idle).
  let needL = hi != 0.0 || sh != 0.0 || fx.x != 0.0 || fx.y != 0.0 || fx.z > 0.0 || (fl & 4096u) != 0u;
  var l = 0.0; if (needL) { l = lightAt(vec2i(id.xy), c, wbScale); }
  // Dehaze: an area holding a share d of the air's light lets 1 − d of the scene through; take the air's part out
  // and scale what is left back up. Less than none lays the air's colour over everything instead.
  if (fx.z > 0.0) { let t = max(1.0 - 0.65 * fx.z * clamp(areaOf(haze, f32(CELL), id.xy, l), 0.0, 1.0), 0.15); c = max((c - p.air.rgb * (1.0 - t)) / t, vec3f(0.0)); }
  else if (fx.z < 0.0) { c = mix(c, p.air.rgb, -0.2 * fx.z); }
  if ((fl & 1u) != 0u && p.hsm.z > 1u) { c = hsd(c, p.hsm, (fl & 16u) != 0u); }
  c = c * exp2(ev);
  if (hi != 0.0 || sh != 0.0 || fx.x != 0.0 || (fl & 4096u) != 0u) {
    var m = l + ev;
    if ((fl & 2048u) == 0u) { m = area(id.xy, l) + ev; }
    var mr = m;   // the area Highlights and Shadows read (§9.2: both scales)
    if ((fl & 2048u) == 0u) { mr = areas2(m - ev, coarseArea(id.xy, l)) + ev; }
    var local = 0.0;
    if (fx.x != 0.0) {
      // 2-band multi-scale Natural Clarity: emphasizes mid-scale structure (fine - coarse) over raw pixel noise.
      var fBand = l; if ((fl & 2048u) == 0u) { fBand = areaOf(fine, 4.0, id.xy, l); }
      let detail = 0.72 * (fBand - (m - ev)) + 0.28 * (l - fBand);
      let rawLocal = fx.x * select(0.6, 0.8, fx.x > 0.0) * detail * (1.0 - smoothstep(3.0, 6.0, abs(m - log2(0.18))));
      local = 0.65 * tanh(rawLocal / 0.65);
    }
    if ((fl & 4096u) != 0u) { c = vec3f(exp2(mr)); } else { c = c * exp2(relight(mr - log2(0.18), hi, sh) + local); }
  }
  // Shadow-guarded Texture: positive Texture tapers out below -3.5 EV so deep shadow noise is never amplified.
  if (fx.y != 0.0) {
    let guard = select(1.0, smoothstep(-6.0, -3.5, l + ev - log2(0.18)), fx.y > 0.0);
    c = c * exp2(fx.y * select(0.7, 0.9, fx.y > 0.0) * (l - areaOf(fine, 4.0, id.xy, l)) * guard);
  }
  // the masks' own contrast, whites and blacks (the photo's curve, laid on here alone), then their saturation and hue
  if (lo.a.y != 0.0 || lo.b.x != 0.0 || lo.b.y != 0.0) { c = tones(c, exp2(lo.a.y), lo.b.x, lo.b.y); }
  if (lo.b.z != 0.0 || lo.b.w != 0.0) { c = tinted(c, lo.b.z, lo.b.w); }
  if (lo.v.x != 0.0) { c = vividBy(c, vec2f(0.0, lo.v.x)); }
  if (lo.v.y != 0.0 || lo.v.z != 0.0) { c = layerGrade(c, lo.v.yz); }
  // Vignette, after the crop: the picture's corners darker or lighter by up to 2 stops, easing in from near its middle
  if (p.fx.w != 0.0) { if ((fl & 536870912u) != 0u) { c = vignetteShaped(c, spot); } else { let d = (spot - 0.5) * 2.0; c = c * exp2(p.fx.w * 2.0 * smoothstep(0.1, 1.1, 0.5 * dot(d, d))); } }
  let view = u32(p.xa[${XA.view}u].x);
  // the colour editor's ranges and skin tone, per pixel ahead of the table (graph/wgsl/extras.js): the same in both paths
  if ((fl & 134217728u) != 0u && view != 3u) { c = ranges(c); }
  if ((fl & 268435456u) != 0u) { c = skin(c); }
  var o = c;
  if ((fl & 16384u) == 0u) {
    // (finish is called once: its look and curve steps are long, and a GPU that lays out every branch pays for each copy)
    if ((fl & 64u) != 0u) { o = colour(c); } else if ((fl & 8192u) != 0u) { o = fitIn(moved(c, at(vec3u(shape(c) * f32(lutN() - 1u) + 0.5))), c); } else { o = fitIn(moved(c, lookup(c)), c); }
    if (p.xa[${XA.tone}u].z != 0.0) { o = o * p.xa[${XA.tone}u].z; }   // an HDR rendition (extras.js tone.z: the export's gain map)
    o = finish(o);
  }
  if (view == 1u && p.mi.y > 0.0) { o = vec3f(lo.show); }   // the mask being worked on, as grey (Layers' view), or in red, or its edges in red
  else if (view == 3u) { o = vec3f(rangeW(u32(p.xa[${XA.view}u].y), lab(c))); }   // a colour range's reach (the colour editor's view)
  else { o = mix(o, vec3f(0.91, 0.13, 0.16), select(0.55, 1.0, view == 2u) * lo.show); }
  if (p.sharp.w > 0.0 && (fl & 524288u) == 0u && !((view == 1u && p.mi.y > 0.0) || view == 3u)) { o = grain(o, spot); }
  let at = id.xy;
  if ((fl & 1024u) == 0u) { o = dither(o, at); }
  // a full-size view's last pass (finish.js) reads the masks' sharpness here (0..2) and, in steps of 5 %, their noise
  // reduction (lo.v.w, 0..1) as three times a whole number on top: one value, held in a half float within 1/32
  textureStore(dst, vec2i(at), vec4f(o, select(1.0, clamp(1.0 + lo.fx.w, 0.0, 2.0) + 3.0 * round(20.0 * clamp(lo.v.w, 0.0, 1.0)), (fl & 524288u) != 0u)));
}`;
