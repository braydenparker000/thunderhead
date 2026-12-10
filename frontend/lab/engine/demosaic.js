// @ts-check
// SPDX-License-Identifier: GPL-3.0-or-later (green after darktable's Markesteijn code, GPL-3.0-or-later; red and blue after vkdt,
// BSD-2-Clause): see NOTICES.txt and licenses/ beside this file.
// Full resolution from the sensor's own pixels: an X-Trans sensor records one colour at each, and this makes
// the other two. Green is made the way Frank Markesteijn's X-Trans method makes it (dcraw 9.20, as darktable
// carries it in src/iop/demosaicing/xtrans.c, GPL 3): at each red or blue site four guesses, along the row, the
// column and both diagonals, and then whichever are smoothest around that place. Red and blue are vkdt's
// (Johannes Hanika and the vkdt authors, BSD 2-clause; its gauss and fix passes). Measured against a known
// picture laid out as a mosaic again, this green is 2 to 3 dB truer than vkdt's own (its splat pass), and vkdt's
// colour has less false colour than Markesteijn's own red and blue. Everything works on any rectangle of the photo:
//   gauss  for each 3 × 3 block of the pattern, which way the detail runs there: the spread of its five green
//          sites, weighted once by their brightness and once by its inverse, and the tighter of the two (an
//          edge's bright side or its dark side) as a short and a long axis, snapped to rows or columns
//   guess  at each red or blue site, green four ways (each from the greens round it and how its own colour bends
//          there), kept between the least and the most of the six greens round its pair
//   level  for each way, how many of a pixel's neighbours are about as smooth along it as the smoothest way is
//   mean   green at every pixel: a green site's own reading; elsewhere the mean of the ways that are level most
//          widely around it
//   fix    red and blue at every pixel: the nearby sites of each, as a ratio to the green found there
// That is the first look, made for the rectangle and 6 pixels more each way; demosaic-again.js then makes the
// greens again from it, chooses among them by colour as well as brightness, and writes the result.
// The 2 × 2 eigen solver in gauss is Christoph Peters's, as vkdt marks it. The result is in the editing copy's
// own form (two u32 a pixel, the clipped colours flagged), so the frame pass (wgsl.js) develops it unchanged.

import { AGAIN, REACH } from './demosaic-again.js';
import { sensorNoise } from './noise-fit.js';
import { OPPOSE, oppBytes } from './oppose.js';
import { SPOTS, SPOT_ROWS, mendWGSL } from './mend.js';

/** The pattern as vkdt lays it out (0 red, 1 green, 2 blue): green at the corners and centre of each 3 × 3 block. */
const LAYOUT = '101121212010101121121101010212121101';
/** Markesteijn's map: for each place in a 3 × 3 block of the layout, the way (x, y) to the six greens round a red
 * or blue site and its pair (nothing for a green site). The lone green is each block's middle. */
function hexes() {
  const fc = (/** @type {number} */ r, /** @type {number} */ c) => +LAYOUT[((r + 6) % 6) * 6 + ((c + 6) % 6)];
  const orth = [1, 0, 0, 1, -1, 0, 0, -1, 1, 0, 0, 1], patt = [0, 1, 0, -1, 2, 0, -1, 0, 1, 1, 1, -1], out = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
    const hex = Array.from({ length: 6 }, () => [0, 0]);
    for (let ng = 0, d = 0; d < 10 && fc(row, col) !== 1; d += 2) {
      if (fc(row + orth[d], col + orth[d + 2]) === 1) ng = 0; else ng++;
      if (ng === 1) for (let c = 0; c < 6; c++) hex[c] = [orth[d + 2] * patt[c * 2] + orth[d + 3] * patt[c * 2 + 1], orth[d] * patt[c * 2] + orth[d + 1] * patt[c * 2 + 1]];
    }
    out.push(...hex);
  }
  return out.map(([x, y]) => `vec2i(${x}, ${y})`).join(', ');
}
const WGSL = /* wgsl */ `
struct D { at: vec4i,       // the rectangle being made: x, y, width, height, in sensor pixels
           blocks: vec4i,   // the first block of directions kept (x, y), and how many across and down
           phase: vec2i,    // added to a sensor position, it lands on the pattern as laid out above
           black: f32, scale: f32,
           n: vec4u,        // spots to retouch (heal.js): how many; the ratios' floor (f32 bits: follow)
           wb: vec4f,       // what brings red, green and blue to one scale (the shot's white balance): guess compares them
           cen: vec4f,      // colour fringing: the lens's centre on the sensor (x, y), 15 over the furthest distance the table reaches, and 1 when there is any
           ca: array<vec4f, 16>,   // by distance from the centre: how much further out red (x) and blue (y) are drawn than green, as a share of that distance
           hl: vec4f,       // the blown highlights' rebuild (oppose.js): the photo's chroma offsets (raw's metadata), and 1 when it is on
           sp: array<vec4f, ${SPOTS * SPOT_ROWS}> };
@group(0) @binding(0) var mosaic: texture_2d<u32>;
@group(0) @binding(1) var<uniform> d: D;
// the second look's red or blue following the new green by their ratio to the first look's, over a floor of about twice
// the sensor's noise in the dark (2026-12-02), so a green near black at ISO 6400 and up cannot make a dot (a colour
// difference there, a ratio above it, as RawTherapee's offsets do); the first look takes its own ratio in fix
fn follow(c: f32, g: f32, was: f32) -> f32 { let e = max(1e-4, bitcast<f32>(d.n.y)); return (c + e) * (g + e) / (max(was, 0.0) + e) - e; }
@group(0) @binding(2) var<storage, read_write> cov: array<vec4f>;   // a block's direction: the two axes' spreads, then the first axis
@group(0) @binding(3) var<storage, read_write> green: array<f32>;   // the rectangle and 8 pixels more each way (in bends' buffer: neither is wanted while the other is)
@group(0) @binding(4) var<storage, read_write> rgb: array<u32>;     // the result, two a pixel
@group(0) @binding(5) var<storage, read_write> ways: array<u32>;    // green four ways (half floats, two u32 a pixel): the rectangle and 12 more each way
@group(0) @binding(6) var<storage, read_write> calm: array<u32>;    // how level each way is (a byte each): the rectangle and 10 more each way
@group(0) @binding(8) var<storage, read_write> bends: array<vec4f>;  // precomputed directional curvature for level / level2
const OWN = 0.5;   // how far a red or blue site's own reading is trusted over what its neighbours say (measured: half gains 0.5 to 0.6 dB and costs next to no false colour; all of it gains 0.8 and costs 0.5 to 1 dB of colour)
const CLIP = 0.97;   // a site this near the sensor's white has clipped (raw's own threshold for the editing copy)
// a position off the frame reads the same colour's site an integer number of patterns (6 pixels) in
fn fold(q: vec2i) -> vec2i {
  let n = vec2i(textureDimensions(mosaic)); var p = q;
  if (p.x < 0) { p.x += ((-p.x + 5) / 6) * 6; } else if (p.x >= n.x) { p.x -= ((p.x - n.x + 6) / 6) * 6; }
  if (p.y < 0) { p.y += ((-p.y + 5) / 6) * 6; } else if (p.y >= n.y) { p.y -= ((p.y - n.y + 6) / 6) * 6; }
  return clamp(p, vec2i(0), n - 1);
}
fn colour(q: vec2i) -> u32 {   // 0 red, 1 green, 2 blue
  let s = q + d.phase + 6000; let b = s / 3; let m = s - b * 3;
  if (((m.x + m.y) & 1) == 0) { return 1u; }
  return select(0u, 2u, (((b.x + b.y) & 1) == 1) != (m.y == 1));
}
${mendWGSL('d.sp', 'd.n.x')}
// a site's value: its own, or near a retouched spot what the spot puts there (a site of the same colour, a whole
// number of patterns away)
fn raw(q: vec2i) -> f32 {
  var v = own(q); if (near == 0u) { return v; }
  let c = colour(q); let s = vec2f(q) + 0.5;
  for (var i = 0u; i < d.n.x; i++) { if ((near & (1u << i)) == 0u) { continue; } let k = spot(i, s, c); if (k.x > 0.0) { v = mix(v, own(q + vec2i(d.sp[i * ${SPOT_ROWS}u + 1u].xy)) * k.y, k.x); } }
  return v;
}
const SITE = array<vec2i, 5>(vec2i(0, 0), vec2i(2, 0), vec2i(1, 1), vec2i(0, 2), vec2i(2, 2));
@compute @workgroup_size(8, 8)
fn gauss(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2i(id.xy) >= d.blocks.zw)) { return; }
  let o = (d.blocks.xy + vec2i(id.xy)) * 3 - d.phase;   // the block's first sensor pixel
  nearby(vec2f(o) + 1.5, 12.0);
  var v: array<f32, 5>; var mw = vec2f(0.0); var mb = vec2f(0.0); var smw = 0.0; var smb = 0.0;
  for (var k = 0; k < 5; k++) { let px = max(raw(o + SITE[k]), 1e-4); v[k] = px; let q = vec2f(SITE[k]); mw += q * px; smw += px; mb += q / px; smb += 1.0 / px; }
  mw /= smw; mb /= smb;
  var sw = vec3f(0.0); var sb = vec3f(0.0); var nw = 0.0; var nb = 0.0;   // each spread as xx, xy, yy
  for (var k = 0; k < 5; k++) {
    let p2 = v[k] * v[k]; var q = vec2f(SITE[k]) - mw; sw += p2 * vec3f(q.x * q.x, q.x * q.y, q.y * q.y); nw += p2;
    q = vec2f(SITE[k]) - mb; sb += vec3f(q.x * q.x, q.x * q.y, q.y * q.y) / p2; nb += 1.0 / p2;
  }
  sw /= nw; sb /= nb;
  let s = select(sb, sw, sw.x * sw.z - sw.y * sw.y < sb.x * sb.z - sb.y * sb.y);
  let mid = 0.5 * (s.x + s.z); let root = sqrt(max(mid * mid - (s.x * s.z - s.y * s.y), 0.0));
  var ev = vec2f(mid + root, mid - root);
  let a0 = s.x - ev.x; let c0 = s.z - ev.x;
  var e1 = select(vec2f(s.y, c0), vec2f(a0, s.y), a0 * a0 > c0 * c0);
  let len = dot(e1, e1);
  if (len == 0.0) { e1 = vec2f(1.0, 0.0); } else { e1 = e1 / sqrt(len); }
  var e0 = vec2f(e1.y, -e1.x);
  ev *= 0.4;
  if (abs(e0.x) > 2.0 * abs(e0.y)) { e0 = vec2f(1.0, 0.0); } else if (abs(e0.y) > 2.0 * abs(e0.x)) { e0 = vec2f(0.0, 1.0); } else { ev = vec2f(0.1); }
  cov[id.y * u32(d.blocks.z) + id.x] = vec4f(ev, e0);
}
// how much a site i across and j down counts, for a direction c whose spreads are ev
fn along(c: vec4f, ev: vec2f, i: i32, j: i32, least: f32) -> f32 {
  let t = vec2f(c.z * f32(i) + c.w * f32(j), -c.w * f32(i) + c.z * f32(j));
  return clamp(exp(-0.5 * dot(t / ev, t)), least, 1.0);
}
fn alongF(c: vec4f, ev: vec2f, o: vec2f, least: f32) -> f32 {   // the same, for a place between pixels
  let t = vec2f(c.z * o.x + c.w * o.y, -c.w * o.x + c.z * o.y);
  return clamp(exp(-0.5 * dot(t / ev, t)), least, 1.0);
}
// Colour fringing. A lens draws red and blue a hair larger or smaller than green, more so towards the corners,
// so the red of what green records at x was recorded at x + lead(x, red): up to a few pixels on a 40 MP sensor.
// Undone after the demosaic (as the warp did), every step that compares colours has already compared the
// wrong places: measured on a known picture, half a pixel of it cost 3 dB and one pixel nearly 7. So red and
// blue are read from where they were recorded and laid on green's places here, and what comes out is aligned.
// Whether this site's own reading may stand for its own place (1), or is from too far off (0): trust(q, k).
fn lead(x: vec2f, k: u32) -> vec2f {
  if (d.cen.w == 0.0) { return vec2f(0.0); }
  let v = x - d.cen.xy; let t = min(length(v) * d.cen.z, 15.0); let j = min(u32(t), 14u); let a = mix(d.ca[j], d.ca[j + 1u], t - f32(j));
  return v * select(a.x, a.y, k == 2u);
}
fn trust(q: vec2i, k: u32) -> f32 { return clamp(1.0 - 2.0 * length(lead(vec2f(q), k)), 0.0, 1.0); }
const HEX = array<vec2i, 54>(${hexes()});
const WAY = array<vec2i, 4>(vec2i(1, 0), vec2i(0, 1), vec2i(1, 1), vec2i(-1, 1));
@compute @workgroup_size(8, 8)
fn guess(@builtin(global_invocation_id) id: vec3u) {
  let ww = d.at.z + 24;
  if (i32(id.x) >= ww || i32(id.y) >= d.at.w + 24) { return; }
  let q = d.at.xy - 12 + vec2i(id.xy); let k = colour(q);
  nearby(vec2f(q) + 0.5, 12.0);
  var c = vec4f(raw(q));
  if (k != 1u) {
    let s = q + d.phase + 6000; let m = s - (s / 3) * 3; let h = u32(m.y * 3 + m.x) * 6u; let wb = d.wb[k];
    var lo = 1e9; var hi = 0.0;
    for (var i = 0u; i < 6u; i++) { let v = raw(q + HEX[h + i]); lo = min(lo, v); hi = max(hi, v); }
    let mine = c.x * wb;
    let a = 0.6796875 * (raw(q + HEX[h + 1u]) + raw(q + HEX[h])) - 0.1796875 * (raw(q + 2 * HEX[h + 1u]) + raw(q + 2 * HEX[h]));
    let b = 0.87109375 * raw(q + HEX[h + 3u]) + 0.12890625 * raw(q + HEX[h + 2u]) + 0.359375 * (mine - raw(q - HEX[h + 2u]) * wb);
    let e = 0.640625 * raw(q + HEX[h + 4u]) + 0.359375 * raw(q - 2 * HEX[h + 4u]) + 0.12890625 * (2.0 * mine - (raw(q + 3 * HEX[h + 4u]) + raw(q - 3 * HEX[h + 4u])) * wb);
    let f = 0.640625 * raw(q + HEX[h + 5u]) + 0.359375 * raw(q - 2 * HEX[h + 5u]) + 0.12890625 * (2.0 * mine - (raw(q + 3 * HEX[h + 5u]) + raw(q - 3 * HEX[h + 5u])) * wb);
    c = clamp(select(vec4f(a, b, e, f), vec4f(b, a, f, e), m.y == 1), vec4f(lo), vec4f(hi));   // in the lone greens' rows the guesses lie the other way round
  }
  let n = (id.y * u32(ww) + id.x) * 2u;
  ways[n] = pack2x16float(c.xy); ways[n + 1u] = pack2x16float(c.zw);
}
fn waysAt(q: vec2i) -> vec4f { let s = q - d.at.xy + 12; let n = u32(s.y * (d.at.z + 24) + s.x) * 2u; return vec4f(unpack2x16float(ways[n]), unpack2x16float(ways[n + 1u])); }
@compute @workgroup_size(8, 8)
fn bend1(@builtin(global_invocation_id) id: vec3u) {
  let bw = d.at.z + 22;
  if (i32(id.x) >= bw || i32(id.y) >= d.at.w + 22) { return; }
  let q = d.at.xy - 11 + vec2i(id.xy); let g0 = waysAt(q); var v = vec4f(0.0);
  for (var w = 0; w < 4; w++) { let t = 2.0 * g0[w] - waysAt(q + WAY[w])[w] - waysAt(q - WAY[w])[w]; v[w] = t * t; }
  bends[id.y * u32(bw) + id.x] = v;
}
@compute @workgroup_size(8, 8)
fn level(@builtin(global_invocation_id) id: vec3u) {
  let fw = d.at.z + 20;
  if (i32(id.x) >= fw || i32(id.y) >= d.at.w + 20) { return; }
  let bw = u32(d.at.z + 22); let c = bends[(id.y + 1u) * bw + id.x + 1u];
  let least = max(8.0 * min(min(c.x, c.y), min(c.z, c.w)), 1e-10);
  var n = vec4u(0u);
  for (var j = 0u; j < 3u; j++) { for (var i = 0u; i < 3u; i++) { n += vec4u(bends[(id.y + j) * bw + id.x + i] <= vec4f(least)); } }
  calm[id.y * u32(fw) + id.x] = n.x | (n.y << 8u) | (n.z << 16u) | (n.w << 24u);
}
@compute @workgroup_size(8, 8)
fn mean(@builtin(global_invocation_id) id: vec3u) {
  let gw = d.at.z + 16;
  if (i32(id.x) >= gw || i32(id.y) >= d.at.w + 16) { return; }
  let q = d.at.xy - 8 + vec2i(id.xy);
  var v = 0.0;
  if (colour(q) == 1u) { nearby(vec2f(q) + 0.5, 12.0); v = raw(q); }   // a green site keeps its own reading
  else {
    var n = vec4u(0u); let s = q - d.at.xy + 10;
    for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) { let f = calm[u32((s.y + j) * (d.at.z + 20) + s.x + i)]; n += vec4u(f & 255u, (f >> 8u) & 255u, (f >> 16u) & 255u, f >> 24u); } }
    var most = max(max(n.x, n.y), max(n.z, n.w)); most -= most >> 3u;
    let take = vec4f(n >= vec4u(most));
    v = dot(waysAt(q), take) / (take.x + take.y + take.z + take.w);
  }
  green[id.y * u32(gw) + id.x] = v;
}
fn greenAt(q: vec2i) -> f32 { let s = fold(q) - d.at.xy + 8; return max(green[s.y * (d.at.z + 16) + s.x], 0.0); }
fn greenLin(x: vec2f) -> f32 {   // green at a place between pixels, kept inside what was made (8 round the rectangle)
  let lo = vec2f(d.at.xy) - 8.0; let hi = vec2f(d.at.xy + d.at.zw) + 7.0; let p = clamp(x, lo, hi); let f = floor(p); let t = p - f;
  let a = vec2i(f); let b = min(a + 1, vec2i(hi));
  return mix(mix(greenAt(a), greenAt(vec2i(b.x, a.y)), t.x), mix(greenAt(vec2i(a.x, b.y)), greenAt(b), t.x), t.y);
}
@compute @workgroup_size(8, 8)
fn fix(@builtin(global_invocation_id) id: vec3u) {
  let ew = d.at.z + ${2 * REACH};
  if (i32(id.x) >= ew || i32(id.y) >= d.at.w + ${2 * REACH}) { return; }
  let q = d.at.xy - ${REACH} + vec2i(id.xy); let gc = greenAt(q);
  nearby(vec2f(q) + 0.5, 12.0);
  // the block holding q: gauss's block b starts at 3b − phase (its first sensor pixel), so it is (q + phase) / 3
  let b = clamp((max(q, vec2i(0)) + d.phase) / 3 - d.blocks.xy, vec2i(0), d.blocks.zw - 1); let c = cov[b.y * d.blocks.z + b.x];
  let ev = 3.0 * clamp(c.xy, vec2f(1.0), vec2f(10.0));
  var sum = vec3f(0.0); var gsum = vec3f(0.0); var wsum = vec3f(0.0); var clip = 0u;
  for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) {
    let at = q + vec2i(i, j); let k = colour(at); let v = raw(at);
    if (max(abs(i), abs(j)) <= 1 && v >= CLIP) { clip |= 1u << k; }   // ours: which colours clipped beside this pixel
    if (k == 1u || d.cen.w != 0.0) { continue; }
    let wt = along(c, ev, i, j, 1e-3); let m = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), k == 2u);
    sum += m * (v * wt); gsum += m * (greenAt(at) * wt); wsum += m * wt;
  } }
  if (d.cen.w != 0.0) {
    // with fringing: each colour's sites are looked for round where that colour of this pixel was recorded, and
    // each is weighed, and compared with green, at the place it belongs to
    for (var kk = 0u; kk < 2u; kk++) {
      let k = kk * 2u; let dk = lead(vec2f(q), k); let base = vec2i(round(vec2f(q) + dk)); let off = vec2f(base) - vec2f(q) - dk;
      for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) {
        let at = base + vec2i(i, j); if (colour(at) != k) { continue; }
        let o = off + vec2f(f32(i), f32(j)); let wt = alongF(c, ev, o, 1e-3);
        sum[k] += raw(at) * wt; gsum[k] += greenLin(vec2f(q) + o) * wt; wsum[k] += wt;
      } }
    }
  }
  // red and blue follow green by the ratio of their weighed means to green's at the same sites (2026-12-02), not the
  // mean of each site's own ratio: a site's ratio is each site's ratio weighed by its green too, so near black, where
  // noise takes a site's green to nothing and its ratio to many times its neighbours' (the single red and blue dots of
  // ISO 6400 and up), it hardly counts, and in the light it is the ratio as before. Truer everywhere on the known photo.
  let w8 = max(vec3f(1e-8), wsum); var c3 = (sum / w8 + 1e-4) * (gc + 1e-4) / (max(gsum / w8, vec3f(0.0)) + 1e-4) - 1e-4; c3.g = gc;
  let me = colour(q); if (me != 1u) { c3[me] = mix(c3[me], raw(q), OWN * trust(q, me)); }   // a red or blue site mostly keeps its own reading (where it was recorded here)
  // 20 bits a colour, in steps of the result's own (1/65535: the second look's choices are as they were) but on up to 16,
  // room for what oppose.js rebuilt above white, so red and blue keep their ratio to a green that is over it; the
  // clipped colours in bits 28 to 30 of the second
  let u = vec3u(clamp(c3, vec3f(0.0), vec3f(15.99)) * 65535.0 + 0.5);
  let n = (id.y * u32(ew) + id.x) * 2u;
  est[n] = u.x | (u.y << 20u); est[n + 1u] = (u.y >> 12u) | (u.z << 8u) | (clip << 28u);
}
${AGAIN}
${OPPOSE}`;

/** Where the sensor's pattern sits against vkdt's layout: what to add to a sensor position to land on it. Null
 * for a sensor that is not X-Trans. @param {{ cfa?: string, cfaWidth?: number }} meta @returns {null | [number, number]} */
export function phaseOf(meta) {
  if (meta.cfaWidth !== 6 || meta.cfa?.length !== 36) return null;
  for (let oy = 0; oy < 6; oy++) {
    for (let ox = 0; ox < 6; ox++) {
      let same = true;
      for (let k = 0; k < 36 && same; k++) same = meta.cfa[k] === LAYOUT[((Math.floor(k / 6) + oy) % 6) * 6 + ((k % 6) + ox) % 6];
      if (same) return [ox, oy];
    }
  }
  return null;
}

// The sensor's pixels reach the passes one of two ways: an r16uint texture (full.js), or the render graph's resident
// mosaic (graph/nodes/raw.js), a storage buffer of two sites a u32, rows of the sensor's width, so the graph keeps one
// copy of 80 MB that its budget counts. The passes' code is the same either way: each read of the texture is swapped
// for a read of the buffer (`mosaicCode`), a plain integer load, so the numbers are the same to the last bit.
/** @typedef {GPUTexture | { buffer: GPUBuffer, width: number, height: number }} Mosaic */
/** Whether a mosaic is the graph's buffer. @param {Mosaic} m @returns {m is { buffer: GPUBuffer, width: number, height: number }} */
export const inBuffer = (m) => !!m && 'buffer' in m && !('createView' in m);
/** What binds a mosaic. @param {Mosaic} m @returns {GPUBindingResource} */
export const mosaicEntry = (m) => (inBuffer(m) ? { buffer: m.buffer } : /** @type {GPUTexture} */ (m).createView());
/** A shader's code reading `name` (a texture_2d<u32>) from the graph's buffer instead, when `m` is one: its declaration,
 * its size and each `textureLoad(name, q, 0).r` become the buffer's. @param {string} code @param {string} name @param {Mosaic} m */
export function mosaicCode(code, name, m) {
  if (!inBuffer(m)) return code;
  const W = m.width, H = m.height;
  let out = code.replace(`var ${name}: texture_2d<u32>;`, `var<storage, read> ${name}: array<u32>;   // two sites a u32 (graph/nodes/raw.js)
fn ${name}At(p: vec2i) -> u32 { let i = u32(p.y) * ${W}u + u32(p.x); return (${name}[i >> 1u] >> ((i & 1u) << 4u)) & 0xffffu; }`).split(`textureDimensions(${name})`).join(`vec2u(${W}u, ${H}u)`);
  for (let at = out.indexOf(`textureLoad(${name}, `); at >= 0; at = out.indexOf(`textureLoad(${name}, `)) {
    let i = at + `textureLoad(${name}, `.length, depth = 1;
    for (; depth > 0; i++) depth += out[i] === '(' ? 1 : out[i] === ')' ? -1 : 0;   // (i: past the call's own closing bracket)
    const args = out.slice(at + `textureLoad(${name}, `.length, i - 1);
    if (!args.endsWith(', 0') || out.slice(i, i + 2) !== '.r') throw new Error(`mosaicCode: a read of ${name} not as expected`);
    out = `${out.slice(0, at)}${name}At(${args.slice(0, -3)})${out.slice(i + 2)}`;
  }
  return out;
}
/** A mosaic's key among compiled shaders. @param {Mosaic} [m] */
export const mosaicKind = (m) => (m && inBuffer(m) ? `buf${m.width}x${m.height}` : 'tex');

/** @type {WeakMap<GPUDevice, Map<string, Promise<GPUComputePipeline[]>>>} */
const made = new WeakMap();
/** The eleven passes, compiled once for a device (and a kind of mosaic), the first time full resolution is wanted. @param {GPUDevice} device @param {Mosaic} [mosaic] */
function pipes(device, mosaic) {
  const mine = made.get(device) || new Map(), kind = mosaicKind(mosaic);
  made.set(device, mine);
  let p = mine.get(kind);
  if (!p) {
    const module = device.createShaderModule({ code: mosaic ? mosaicCode(WGSL, 'mosaic', mosaic) : WGSL });
    p = Promise.all(['oppose', 'gauss', 'guess', 'bend1', 'level', 'mean', 'fix', 'again', 'bend2', 'level2', 'pick'].map((entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })));
    mine.set(kind, p);
    p.catch(() => { if (mine.get(kind) === p) mine.delete(kind); });
  }
  return p;
}

/** Starts compiling the passes, so the first 100 % does not wait for them. @param {GPUDevice} device @param {Mosaic} [mosaic] */
export const compile = (device, mosaic) => pipes(device, mosaic);

/** Makes rectangles of the photo at full resolution, each up to maxW × maxH sensor pixels. `run` adds the passes
 * to a frame's commands (one rectangle a submit: its place is written when `run` is called); the result
 * is in `out`, rw pixels a row.
 * @param {GPUDevice} device @param {Mosaic} mosaic the sensor's pixels: r16uint, or the graph's buffer
 * @param {{ phase: number[], black: number, white: number, wb: number[], quick?: boolean, iso?: number, chroma?: number[] | null, opposed?: boolean, fringe?: null | { centre: number[], reach: number, table: Float32Array } }} info
 *   `wb`: the shot's white balance (red, green, blue); `fringe`: the lens's colour fringing (lens.js `fringeOf`), undone here;
 *   `quick`: the first look alone, about half the work (the owner's "Full-size detail: Faster");
 *   `chroma`: the photo's chroma offsets for the blown highlights' rebuild (raw's metadata; oppose.js), `opposed: false` leaves the sites as they are
 * @param {number} maxW @param {number} maxH */
export async function demosaicer(device, mosaic, info, maxW, maxH) {
  const [oppose, gauss, guess, bend1, level, mean, fix, again, bend2, level2, pick] = await pipes(device, mosaic), W = mosaic.width, H = mosaic.height, [px, py] = info.phase;
  const buf = (/** @type {number} */ size, /** @type {number} */ usage) => device.createBuffer({ size, usage });
  const SIZE = 368 + SPOTS * SPOT_ROWS * 16, uni = buf(SIZE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const cov = buf((Math.ceil(maxW / 3) + 8) * (Math.ceil(maxH / 3) + 8) * 16, GPUBufferUsage.STORAGE);
  // (the result buffer holds the rebuilt sites until the last pass writes the result over them: oppose.js)
  const out = buf(Math.max(maxW * maxH * 8, oppBytes(maxW, maxH)), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);   // (copied aside and back by full.js: what follows works in place)
  const ways = buf((maxW + 24) * (maxH + 24) * 8, GPUBufferUsage.STORAGE), flat = buf((maxW + 20) * (maxH + 20) * 4, GPUBufferUsage.STORAGE);
  const est = buf((maxW + 2 * REACH) * (maxH + 2 * REACH) * 8, GPUBufferUsage.STORAGE);
  const bends = buf((maxW + 22) * (maxH + 22) * 16, GPUBufferUsage.STORAGE), green = bends;   // green is made after the first bends are last read, and read before the second are made
  const all = [mosaicEntry(mosaic), ...[uni, cov, green, out, ways, flat, est, bends, out].map((buffer) => ({ buffer }))];
  // each pass is given just what it uses: mosaic 0, settings 1, directions 2, green 3, result 4, ways 5, calm 6, est 7, bends 8, the rebuilt sites 9
  const group = (/** @type {GPUComputePipeline} */ pipe, /** @type {number[]} */ uses) => ({ pipe, bind: device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: uses.map((binding) => ({ binding, resource: all[binding] })) }) });
  const steps = [group(oppose, [0, 1, 9]), group(gauss, [0, 1, 2, 9]), group(guess, [0, 1, 5, 9]), group(bend1, [1, 5, 8]), group(level, [1, 6, 8]), group(mean, [0, 1, 3, 5, 6, 9]), group(fix, [0, 1, 2, 3, 7, 9]),
    group(again, [0, 1, 5, 7, 9]), group(bend2, [0, 1, 5, 7, 8, 9]), group(level2, [1, 6, 8]), group(pick, [1, 4, 5, 6, 7])];
  const hl = info.opposed === false ? [0, 0, 0, 0] : [...[0, 1, 2].map((k) => (Number.isFinite(info.chroma?.[k]) ? /** @type {number[]} */ (info.chroma)[k] : 0)), 1];
  /** @param {GPUCommandEncoder} enc @param {number} rx @param {number} ry @param {number} rw @param {number} rh
   * @param {Float32Array | null} [spots] retouching, as heal.js's `spotRows` gives it @param {number} [only] this one of its `parts` steps alone (the screen's views give the GPU a step at a time: full.js) */
  const run = (enc, rx, ry, rw, rh, spots, only) => {
    // the blocks whose direction a pixel of the rectangle, or of the 8 around it (the first look's reach and 2), reads
    const first = (/** @type {number} */ r, /** @type {number} */ ph) => Math.floor((Math.max(r - 8, 0) + ph) / 3);
    const count = (/** @type {number} */ r, /** @type {number} */ n, /** @type {number} */ N, /** @type {number} */ ph) => Math.floor((Math.min(r + n + 7, N - 1) + ph + 1) / 3) - first(r, ph) + 1;
    const bx = first(rx, px), by = first(ry, py), bw = count(rx, rw, W, px), bh = count(ry, rh, H, py);
    const u = new ArrayBuffer(SIZE), n = new Int32Array(u), f = new Float32Array(u);
    n.set([rx, ry, rw, rh, bx, by, bw, bh, px, py]); f[10] = info.black; f[11] = 1 / (info.white - info.black);
    f[13] = 2 * Math.sqrt(sensorNoise(info.iso || 100).b);   // (n.y: the ratios' floor, `follow`)
    const g1 = info.wb?.[1] || 1; f.set([(info.wb?.[0] || g1) / g1, 1, (info.wb?.[2] || g1) / g1, info.quick ? 1 : 0], 16);   // a photo with no white balance of its own: the colours as they are
    if (info.fringe) { f.set([...info.fringe.centre, 15 / info.fringe.reach, 1], 20); f.set(info.fringe.table, 24); }
    f.set(hl, 88);
    if (spots) { n[12] = spots[0]; f.set(spots.subarray(4), 92); }
    device.queue.writeBuffer(uni, 0, u);
    const pass = enc.beginComputePass(), sizes = [[Math.ceil((rw + 37) / 2), rh + 36], [bw, bh], [rw + 24, rh + 24], [rw + 22, rh + 22], [rw + 20, rh + 20], [rw + 16, rh + 16], [rw + 12, rh + 12], [rw + 8, rh + 8], [rw + 6, rh + 6], [rw + 4, rh + 4], [rw, rh]];
    steps.forEach((s, k) => { if ((only !== undefined && k !== only) || (info.quick && (k === 7 || k === 8 || k === 9))) return; pass.setPipeline(s.pipe); pass.setBindGroup(0, s.bind); pass.dispatchWorkgroups(Math.ceil(sizes[k][0] / 8), Math.ceil(sizes[k][1] / 8)); });   // quick: no greens made again, none judged again
    pass.end();
  };
  // (bytes: what it holds on the GPU. 44 a pixel of a large rectangle, from 48 until 2026-11: green now lies in bends' buffer and
  // the rebuilt highlights in the result's, while each is otherwise unused; tests/lab-engine-quality-demosaic-browser.test.mjs)
  const held = [uni, cov, out, ways, flat, est, bends];
  return { out, run, parts: steps.length, bytes: held.reduce((s, b) => s + b.size, 0), destroy: () => { for (const b of held) b.destroy(); } };
}
