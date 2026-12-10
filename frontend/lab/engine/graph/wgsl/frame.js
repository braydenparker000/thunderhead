// @ts-check
// The classic frame pass's shaders as the graph's nodes run them (docs/design/EDITOR-ARCHITECTURE.md §9.1: a develop
// feature is written once, in wgsl.js and its parts, and both pipelines call it). Each is made from the classic text by
// a handful of exact replacements, never by a copy, so the two cannot drift; a replacement that no longer finds its text
// throws (tests/lab-graph-develop-*.test.mjs load them all), rather than quietly running the old maths.
//
// What changes for a node: it reads its input as the graph gathered it (core + halo, rows of the gathered width, from a
// byte offset into a storage buffer) and writes its core into a storage buffer at the graph's offset and stride; every
// place-dependent thing (the tone mask's cell, vignette, grain, dither) reads the pixel's GLOBAL place at its level as
// whole numbers (`job.org` + the invocation), so a tile is the same as the whole picture to the bit (§1.5 rule 1-2).
// With the whole picture as one tile at L1 this is the classic fitted frame's own arithmetic, term for term.
import { WGSL } from '../../wgsl.js';
import { wgsl as finishWgsl } from '../../finish.js';
import { SHADER as FIT_SHARP } from '../../fit-sharp.js';

/** Replaces each [from, to] in text, each exactly `times` (default 1) times. @param {string} text @param {[string, string, number?][]} pairs */
export function edit(text, pairs) {
  let s = text;
  for (const [a, b, n = 1] of pairs) {
    const got = s.split(a).length - 1;
    if (got !== n) throw new Error(`graph/wgsl/frame.js: '${a.slice(0, 60)}…' found ${got} times, ${n} expected: wgsl.js changed under the graph`);
    s = s.split(a).join(b);
  }
  return s;
}

/** Where a node's job is: the global place of the gathered rectangle's first pixel; the core in gathered pixels; byte
 * offsets (in words) of the input and output, and the output's stride. */
const JOB = /* wgsl */ `
struct J { org: vec2i, lo: vec2i, hi: vec2i, inOff: u32, outOff: u32, outStride: u32, pad0: u32, pad1: u32, pad2: u32 }
@group(0) @binding(10) var<uniform> job: J;`;

/** The develop pass (D1): the classic `main`, reading the gathered warp output and writing rgba32f words (4 a pixel). */
export const DEVELOP = edit(WGSL, [
  ['@group(0) @binding(2) var dst: texture_storage_2d<rgba8unorm, write>;', `@group(0) @binding(2) var<storage, read_write> dst: array<u32>;${JOB}
fn put(q: vec2u, v: vec4f) {
  let g = vec2i(q); if (any(g < job.lo) || any(g >= job.hi)) { return; }
  let i = job.outOff + (u32(g.y - job.lo.y) * job.outStride + u32(g.x - job.lo.x)) * 4u;
  dst[i] = bitcast<u32>(v.x); dst[i + 1u] = bitcast<u32>(v.y); dst[i + 2u] = bitcast<u32>(v.z); dst[i + 3u] = bitcast<u32>(v.w);
}`],
  ['let i = (y * p.size.x + x) * 2u;', 'let i = job.inOff + (y * p.size.x + x) * 2u;'],
  ['  var c = pixel(id.x, id.y);\n', '  var c = pixel(id.x, id.y); let gxy = vec2u(vec2i(id.xy) + job.org);\n'],
  ['let spot = ((vec2f(id.xy) + 0.5) * p.f.w + p.k.zw)', 'let spot = ((vec2f(gxy) + 0.5) * p.f.w + p.k.zw)'],
  ['m = area(id.xy, l) + ev;', 'm = area(gxy, l) + ev;'],
  ['coarseArea(id.xy, l)', 'coarseArea(gxy, l)'],
  ['areaOf(fine, 4.0, id.xy, l)', 'areaOf(fine, 4.0, gxy, l)', 2],
  ['areaOf(haze, f32(CELL), id.xy, l)', 'areaOf(haze, f32(CELL), gxy, l)'],
  ['if (p.sharp.w > 0.0 && (fl & 524288u) == 0u && !((view == 1u && p.mi.y > 0.0) || view == 3u)) { o = grain(o, (vec2f(id.xy) + 0.5) * p.f.w + p.k.zw); }', ''],
  ['  let at = id.xy;\n', '  let at = gxy;\n'],
  ['textureStore(dst, vec2i(at), vec4f(o, select(1.0, clamp(1.0 + lo.fx.w, 0.0, 2.0) + 3.0 * round(20.0 * clamp(lo.v.w, 0.0, 1.0)), (fl & 524288u) != 0u)));', 'put(id.xy, vec4f(o, clamp(1.0 + lo.fx.w, 0.0, 2.0) + 3.0 * round(20.0 * clamp(lo.v.w, 0.0, 1.0))));'],
]);

/** The picture neighbourhood (D2): finish.js's pass (a layer's Sharpness/Noise, Defringe and its hues, and post-finish
 * film grain) reading the gathered develop output (f32 words) and writing its core, 4 words a pixel, undithered. */
export const FINISH = edit(finishWgsl('rgba32float'), [
  ['@group(0) @binding(0) var src: texture_2d<f32>;', `@group(0) @binding(0) var<storage, read> src: array<u32>;${JOB}
fn ld(q: vec2i) -> vec4f { let i = job.inOff + (u32(q.y) * f.size.x + u32(q.x)) * 4u; return vec4f(bitcast<f32>(src[i]), bitcast<f32>(src[i + 1u]), bitcast<f32>(src[i + 2u]), bitcast<f32>(src[i + 3u])); }`],
  ['@group(0) @binding(2) var dst: texture_storage_2d<rgba32float, write>;', `@group(0) @binding(2) var<storage, read_write> dst: array<u32>;
fn put(q: vec2i, v: vec4f) {
  if (any(q < job.lo) || any(q >= job.hi)) { return; }
  let i = job.outOff + (u32(q.y - job.lo.y) * job.outStride + u32(q.x - job.lo.x)) * 4u;
  dst[i] = bitcast<u32>(v.x); dst[i + 1u] = bitcast<u32>(v.y); dst[i + 2u] = bitcast<u32>(v.z); dst[i + 3u] = bitcast<u32>(v.w);
}`],
  ['textureLoad(src, clamp(q, vec2i(0), vec2i(f.size.xy) - 1), 0)', 'ld(clamp(q, vec2i(0), vec2i(f.size.xy) - 1))'],
  ['textureLoad(src, at, 0)', 'ld(at)'],
  ['textureLoad(src, clamp(at + vec2i(dx, dy), vec2i(0), vec2i(f.size.xy) - 1), 0)', 'ld(clamp(at + vec2i(dx, dy), vec2i(0), vec2i(f.size.xy) - 1))'],
  ['let gat = id.xy;', 'let gat = vec2u(vec2i(id.xy) + job.org);'],
  ['if (f.size.z != 0u) { o = dither(o, gat); }', ''],
  ['textureStore(dst, at, vec4f(o, 1.0));', 'put(at, vec4f(o, 1.0));'],
]);

/** The encoder (O1): f32 words to the screen's 8 bits, dithered on global coordinates as the classic frame does (wgsl.js
 * DITHER, the same function), or to 16-bit codes (rg, ba) for a file, undithered. */
export const OUTPUT = /* wgsl */ `
struct O { org: vec2i, size: vec2u, inOff: u32, outOff: u32, outStride: u32, mode: u32 }   // mode: 0 eight bits dithered, 1 eight bits, 2 sixteen
@group(0) @binding(0) var<storage, read> src: array<u32>;
@group(0) @binding(1) var<uniform> o: O;
@group(0) @binding(2) var<storage, read_write> dst: array<u32>;
${WGSL.slice(WGSL.indexOf('fn dither('), WGSL.indexOf('}', WGSL.indexOf('fn dither(')) + 1)}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= o.size.x || id.y >= o.size.y) { return; }
  let i = o.inOff + (id.y * o.size.x + id.x) * 4u; var c = vec3f(bitcast<f32>(src[i]), bitcast<f32>(src[i + 1u]), bitcast<f32>(src[i + 2u]));
  let w = o.outOff + (id.y * o.outStride + id.x) * select(1u, 2u, o.mode == 2u);
  if (o.mode == 2u) { let h = vec3u(round(clamp(c, vec3f(0.0), vec3f(1.0)) * 65535.0)); dst[w] = h.x | (h.y << 16u); dst[w + 1u] = h.z | (65535u << 16u); return; }
  if (o.mode == 0u) { c = dither(c, vec2u(vec2i(id.xy) + o.org)); }
  dst[w] = pack4x8unorm(vec4f(c, 1.0));
}`;

/** The fitted frame's sharpening (fit-sharp.js, the classic settled frame's last pass) on the graph's encoded 8-bit words:
 * it reads the output node's dithered words gathered round the core (`org` their global place, rows of `inW`), clamped to
 * the picture's frame as the classic pass clamps to its texture, and writes the core's words. Same text, same maths. */
export const FIT = edit(FIT_SHARP, [
  ['struct P { size: vec2u, amount: f32, floor: f32 }', 'struct P { size: vec2u, amount: f32, floor: f32, org: vec2i, frame: vec2i, lo: vec2i, inW: u32, inOff: u32, outOff: u32, outStride: u32, p0: u32, p1: u32 }'],
  ['@group(0) @binding(0) var src: texture_2d<f32>;', '@group(0) @binding(0) var<storage, read> src: array<u32>;'],
  ['@group(0) @binding(1) var dst: texture_storage_2d<rgba8unorm, write>;', '@group(0) @binding(1) var<storage, read_write> dst: array<u32>;'],
  ['@group(0) @binding(2) var<uniform> p: P;', '@group(0) @binding(2) var<uniform> p: P;\nfn ld(g: vec2i) -> vec4f { let q = g - p.org; return unpack4x8unorm(src[p.inOff + u32(q.y) * p.inW + u32(q.x)]); }'],
  ['let q = vec2i(id.xy); let n = vec2i(p.size) - 1; let c = textureLoad(src, q, 0);', 'let q = vec2i(id.xy) + p.lo + p.org; let n = p.frame - 1; let c = ld(q);'],
  ['textureLoad(src, clamp(q + vec2i(i, j), vec2i(0), n), 0)', 'ld(clamp(q + vec2i(i, j), vec2i(0), n))'],
  ['textureStore(dst, q, vec4f(clamp(c.rgb + k * d, vec3f(0.0), vec3f(1.0)), c.a));', 'dst[p.outOff + id.y * p.outStride + id.x] = pack4x8unorm(vec4f(clamp(c.rgb + k * d, vec3f(0.0), vec3f(1.0)), c.a));'],
]);

// Half floats for drafts (docs/design/EDITOR-ARCHITECTURE.md §1.9: D1/D2 f16 at draft): the develop and finish passes
// write, and finish and the encoder read, two words a pixel (rg and ba, `pack2x16float`, core WGSL: every WebGPU device
// has it) in place of four f32 words. The values are the encoded picture, 0..1 (more for an HDR rendition), where a half
// float's 11 bits are 1/8 of an output level at worst, and below the dither; the alpha's layer code (finish.js: 1 + a
// layer's Sharpness, 3 × its Noise in twentieths) keeps its decode (the code's 1/32 at worst against floor's 0.05 margin).
const HALF_PUT = [
  ['* 4u;\n  dst[i] = bitcast<u32>(v.x); dst[i + 1u] = bitcast<u32>(v.y); dst[i + 2u] = bitcast<u32>(v.z); dst[i + 3u] = bitcast<u32>(v.w);', '* 2u;\n  dst[i] = pack2x16float(v.xy); dst[i + 1u] = pack2x16float(v.zw);'],
];
/** D1 for a draft: two words a pixel. */
export const DEVELOP16 = edit(DEVELOP, /** @type {[string, string][]} */ (HALF_PUT));
/** D2 for a draft: reads and writes two words a pixel. */
export const FINISH16 = edit(FINISH, /** @type {[string, string][]} */ ([...HALF_PUT,
  ['* 4u; return vec4f(bitcast<f32>(src[i]), bitcast<f32>(src[i + 1u]), bitcast<f32>(src[i + 2u]), bitcast<f32>(src[i + 3u])); }', '* 2u; return vec4f(unpack2x16float(src[i]), unpack2x16float(src[i + 1u])); }'],
]));
/** O1 for a draft: reads two words a pixel. */
export const OUTPUT16 = edit(OUTPUT, [
  ['let i = o.inOff + (id.y * o.size.x + id.x) * 4u; var c = vec3f(bitcast<f32>(src[i]), bitcast<f32>(src[i + 1u]), bitcast<f32>(src[i + 2u]));', 'let i = o.inOff + (id.y * o.size.x + id.x) * 2u; var c = vec3f(unpack2x16float(src[i]), unpack2x16float(src[i + 1u]).x);'],
]);
