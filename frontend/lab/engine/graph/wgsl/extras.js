// @ts-check
// The develop controls WP3 added to the frame (docs/design/EDITOR-ARCHITECTURE.md §2.2, §6): the advanced colour editor's
// ranges, skin tone, levels, the vignette's shape, the grain's roughness, the mask display modes. Their settings live in
// the frame's block at `xa` (graph/params.js LAYOUT: floats 684..907, which held seven rows a mask until WP3), and each
// turns on with its own flag in size.w, so with every one at its start the shader runs exactly the code it ran before
// and the picture is the same to the bit (tests/lab-develop-rest-browser.test.mjs).
//
// Ranges and skin tone work on the scene's colour per pixel just before the colour table is read (or `colour()` run), in
// Oklab as the mixer does: kept out of the table because a narrow hue window between its points (4 a stop) came out
// 0.7 ΔE2000 off the exact maths on strong blues, where a step per pixel is the same in both paths (measured:
// tests/lab-develop-colour-browser.test.mjs). Levels work on the encoded values in `finish()` beside the point curves;
// the vignette and grain are by position and stay outside the table in both paths, as they were.

import { calibrationMatrix } from './primaries.js';
import { glowRadiusL0 } from '../../halation.js';

/** Flags in the block's size.w word (wgsl.js lists the older ones). */
export const FLAG = { levels: 67108864, ranges: 134217728, skin: 268435456, vignette: 536870912, grain: 1073741824 };
/** Extended flags in p.xa[XA.flags2].x (exact 24-bit integer float; avoids size.w bit 31 signed-int hazard). */
export const FLAG2 = { agx: 1, calibration: 2, halation: 4, hdrNoShoulder: 8 };
/** Rows of `xa` (vec4 each). */
export const XA = { view: 0, vignette: 1, ranges: 2, skin: 26, levels: 29, grain: 31, fringe: 32, mono: 34, tone: 36, flags2: 37, cal: 38, agx: 41, halo: 43, sensor: 52 };   // sensor: process 3's detail settings for the classic path (graph/params.js `frameBlock`; full.js reads them)
/** The black & white mix's colours, in the mixer's order (grade.js COLOURS), as the document names them (color.bw.mix.*). */
export const MONO = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
/** How many ranges the colour editor holds (§2.2). */
export const RANGES = 8;
/** Mask display modes (the Layers tab's view): the shown layer laid red over the picture, as a greyscale mask, or its edges; a colour range's reach. */
export const VIEWS = { red: 0, grey: 1, edges: 2, range: 3 };

const TAU = Math.PI * 2;
/** A picked colour (Oklab a, b) as its hue and strength. @param {number[]} ab */
const hueOf = (ab) => [Math.atan2(ab[1] || 0, ab[0] || 0), Math.hypot(ab[0] || 0, ab[1] || 0)];

/** The new controls into the block `f` (Float32Array over the whole block); returns the flags to add. `more` carries them
 * by gpu.js `render`'s names: `levels` (doc §2.2 levels, codes 0..255), `ranges` (ColorRange[]), `skin`, `vignetteShape`
 * ({ midpoint, roundness, feather, highlights }, 0..100 / −100..100), `grainRough` (0..100), `maskView` ('red' | 'grey' |
 * 'edges' | 'range'), `rangeShown` (the range viewed), `defringeHues` (finish.js reads it), `tonemap` ('standard' | 'agx'),
 * `agxPreserve` (0..100), `calibration`, `halation`, `bloom`. @param {Float32Array} f @param {Record<string, any>} more */
export function extraRows(f, more) {
  const X = 684, row = (/** @type {number} */ r, /** @type {number[]} */ v) => f.set(v, X + r * 4);
  let flags = 0, flags2 = 0;
  const view = VIEWS[/** @type {keyof typeof VIEWS} */ (more.maskView)] || 0;
  if (view) row(XA.view, [view, more.rangeShown ?? 0, 0, 0]);
  const vs = more.vignetteShape;
  if (vs && (vs.midpoint !== 50 || vs.roundness !== 0 || vs.feather !== 50 || vs.highlights !== 0)) {
    // the transition's middle and width over the corner distance (0.5·|d|², 0 at the middle, 1 at a corner): at the
    // starts (50, 0, 50) 0.1..1.1, today's; Midpoint moves the middle in, Feather narrows or widens it
    const mid = 0.6 + ((50 - (vs.midpoint ?? 50)) / 50) * 0.45, width = 0.05 + ((vs.feather ?? 50) / 50) * 0.95;
    const lo = Math.max(0, mid - width / 2), hi = Math.max(lo + 1e-3, mid + width / 2);
    row(XA.vignette, [lo, hi, (vs.roundness ?? 0) / 100, (vs.highlights ?? 0) / 100]); flags |= FLAG.vignette;
  }
  const live = (more.ranges || []).filter((/** @type {any} */ r) => r && Array.isArray(r.center) && (r.h || r.s || r.l)).slice(0, RANGES);
  if (live.length || view === VIEWS.range) {
    (more.ranges || []).slice(0, RANGES).forEach((/** @type {any} */ r, /** @type {number} */ i) => {
      if (!r || !Array.isArray(r.center)) return;
      const [h0, ch] = hueOf(r.center), span = Math.max(0.035, ((r.width ?? 30) / 100) * (Math.PI / 2)), soft = (r.smooth ?? 50) / 100;
      const lW = r.lWidth ?? 100, cW = r.cWidth ?? 100, L0 = typeof r.center[2] === 'number' ? r.center[2] : 0.65;
      // r2: [L0 + 1.0 (>0 = active slot), lSpan (0 = unrestricted), c0 (picked chroma), cSpan (0 = unrestricted)]
      const lSpan = lW < 99.5 ? 0.04 + (Math.max(0, lW) / 100) * 0.50 : 0;
      const cSpan = cW < 99.5 ? 0.015 + (Math.max(0, cW) / 100) * 0.22 : 0;
      row(XA.ranges + i * 3, [Math.cos(h0), Math.sin(h0), span, span * (1 - soft)]);
      row(XA.ranges + i * 3 + 1, [(r.h || 0) / 100, (r.s || 0) / 100, (r.l || 0) / 100, Math.max(0.004, ch * 0.25)]);
      row(XA.ranges + i * 3 + 2, [L0 + 1.0, lSpan, ch, cSpan]);
    });
    flags |= FLAG.ranges;
  }
  const s = more.skin;
  if (s && Array.isArray(s.pick) && (s.hue || s.sat || s.lum || s.uniformity?.hue || s.uniformity?.sat || s.uniformity?.lum)) {
    const [h0, ch] = hueOf(s.pick), u = s.uniformity || {};
    row(XA.skin, [Math.cos(h0), Math.sin(h0), ch, s.pick[2] ?? 0.65]);   // where skin is: its hue, its strength, its lightness (a third number when the pick gave one)
    row(XA.skin + 1, [(s.hue || 0) / 100, (s.sat || 0) / 100, (s.lum || 0) / 100, 0]);
    row(XA.skin + 2, [(u.hue || 0) / 100, (u.sat || 0) / 100, (u.lum || 0) / 100, 0]);
    flags |= FLAG.skin;
  }
  const L = more.levels;
  if (L && (L.black !== 0 || L.white !== 255 || L.gamma !== 1 || L.outBlack !== 0 || L.outWhite !== 255)) {
    row(XA.levels, [L.black / 255, Math.max(L.white, L.black + 1) / 255, 1 / Math.max(0.01, L.gamma), 0]);
    row(XA.levels + 1, [L.outBlack / 255, L.outWhite / 255, 0, 0]); flags |= FLAG.levels;
  }
  const g = more.grainRough;
  if (typeof g === 'number' && g !== 50) { const k = (g - 50) / 100; row(XA.grain, [0.72 - k * 0.6, 0.28 + k * 0.6, 1 + k, 0]); flags |= FLAG.grain; }
  // Black & white (color.bw): the treatment on, and each hue's brightness in the grey (−1..1); and Brightness (light.brightness,
  // −1..1). Both live in the colour table (colour(): params.js `lutKey` reads these rows when they are set); at their starts
  // nothing is written, so a frame without them is the frame as before.
  const bw = more.bw;
  if (bw?.on) { const m = bw.mix || {}; row(XA.mono, MONO.slice(0, 4).map((c) => (m[c] || 0) / 100)); row(XA.mono + 1, MONO.slice(4).map((c) => (m[c] || 0) / 100)); }
  // tone.z: an HDR rendition's scale (graph/nodes/develop.js `output.hdr`; the export's Ultra HDR gain map, hdr.js): the
  // picture after the colour table taken down by `hdr` stops ahead of `finish` (whose roll-off is off for it), so the
  // highlights the roll-off would have pressed under white land below it, to be read back and lifted again
  if (bw?.on || more.brightness || more.hdr) row(XA.tone, [bw?.on ? 1 : 0, more.brightness || 0, more.hdr ? 2 ** -more.hdr : 0, 0]);
  const d = more.defringeHues;
  // Defringe's hues and green amount (finish.js reads them): written only where they are not today's one-amount defringe
  // (both colours, its own hue tests: purple 30..70, green 40..60 and green as strong as purple, as doc/legacy.js migrates)
  const P = d?.purple || [30, 70], Gh = d?.green || [40, 60];
  if (d && (P[0] !== 30 || P[1] !== 70 || Gh[0] !== 40 || Gh[1] !== 60 || (d.greenAmount ?? 0) / 100 !== (more.defringe || 0))) {
    row(XA.fringe, [P[0] / 100, P[1] / 100, Gh[0] / 100, Gh[1] / 100]); row(XA.fringe + 1, [(d.greenAmount ?? 0) / 100, 1, 0, 0]);
  }
  if (more.tonemap === 'agx') {
    flags2 |= FLAG2.agx;
    row(XA.agx, [Math.max(0, Math.min(1, (more.agxPreserve ?? 50) / 100)), 0, 0, 0]);
  }
  if (more.hdrNoShoulder) flags2 |= FLAG2.hdrNoShoulder;
  const cal = calibrationMatrix(more.calibration);
  if (cal) {
    flags2 |= FLAG2.calibration;
    row(XA.cal, cal.r0); row(XA.cal + 1, cal.r1); row(XA.cal + 2, cal.r2);
  }
  const hl = more.halation, bl = more.bloom;
  if ((hl?.amount || 0) > 0 || (bl?.amount || 0) > 0) {
    flags2 |= FLAG2.halation;
    row(XA.halo, [(hl?.amount || 0) / 100, 0.25 + 0.72 * ((hl?.threshold ?? 70) / 100), glowRadiusL0(hl?.radius ?? 40), 0]);
    row(XA.halo + 1, [(bl?.amount || 0) / 100, 0.25 + 0.72 * ((bl?.threshold ?? 75) / 100), glowRadiusL0(bl?.radius ?? 45), 0]);
  }
  if (flags2) row(XA.flags2, [flags2, 0, 0, 0]);
  return flags;
}

/** The colour work: ranges and skin tone, in Oklab as the mixer is (grade.js), per pixel before the table; levels; the vignette's shape. */
export const EXTRAS = /* wgsl */ `
// How much of colour range i a colour (Oklab v) is: by its 3D OkLCh distance (hue, optional lightness span, optional
// chroma span), eased over the range's smoothness, and not at all for colours too weak to have a hue.
fn rangeW(i: u32, v: vec3f) -> f32 {
  let r0 = p.xa[${XA.ranges}u + i * 3u]; let r1 = p.xa[${XA.ranges}u + i * 3u + 1u]; let r2 = p.xa[${XA.ranges}u + i * 3u + 2u];
  if (r2.x == 0.0) { return 0.0; }
  let ch = length(v.yz); if (ch < 1e-5) { return 0.0; }
  let d = acos(clamp(dot(v.yz / ch, r0.xy), -1.0, 1.0));
  var w = (1.0 - smoothstep(r0.w, r0.z + 1e-4, d)) * smoothstep(0.0, r1.w, ch);
  if (r2.y > 0.0) {
    let dl = abs(v.x - (r2.x - 1.0));
    w *= 1.0 - smoothstep(r2.y * 0.45, r2.y + 1e-4, dl);
  }
  if (r2.w > 0.0) {
    let dc = abs(ch - r2.z);
    w *= 1.0 - smoothstep(r2.w * 0.45, r2.w + 1e-4, dc);
  }
  return w;
}
fn ranges(c: vec3f) -> vec3f {
  var v = lab(c); let ch = length(v.yz);
  if (ch < 1e-5) { return c; }
  var turn = 0.0; var sat = 0.0; var lum = 0.0;
  for (var i = 0u; i < ${RANGES}u; i++) {
    let w = rangeW(i, v);
    if (w > 0.0) {
      let r1 = p.xa[${XA.ranges}u + i * 3u + 1u].xyz;
      let wd = wide(r1.x);
      turn += w * wd.x; sat += w * r1.y; lum += w * r1.z * wd.y;
    }
  }
  if (turn == 0.0 && sat == 0.0 && lum == 0.0) { return c; }
  let s = sin(turn); let co = cos(turn);
  v = vec3f(v.x * exp2(lum * min(1.0, ch / 0.12)), vec2f(v.y * co - v.z * s, v.y * s + v.z * co) * max(1.0 + sat, 0.0));
  return unlab(v);
}
// Skin tone: colours near the picked skin's hue moved (hue, saturation, lightness), and pulled towards its own hue,
// strength and lightness by the uniformity dials, so blotches and redness even out.
fn skin(c: vec3f) -> vec3f {
  var v = lab(c); let ch = length(v.yz);
  if (ch < 1e-5) { return c; }
  let k = p.xa[${XA.skin}u]; let m = p.xa[${XA.skin + 1}u]; let u = p.xa[${XA.skin + 2}u];
  let cd = dot(v.yz / ch, k.xy); let d = acos(clamp(cd, -1.0, 1.0));
  let w = (1.0 - smoothstep(0.2, 0.6, d)) * smoothstep(0.0, k.z * 0.3 + 1e-4, ch);
  if (w <= 0.0) { return c; }
  let sgn = sign(k.x * v.z - k.y * v.y);   // which side of skin's hue this colour lies
  let turn = w * (m.x * 0.3 - u.x * d * sgn); let s = sin(turn); let co = cos(turn);
  let ch1 = mix(ch, k.z, w * u.y) * max(1.0 + w * m.y, 0.0);
  let l1 = mix(v.x, k.w, w * u.z * 0.5) * exp2(w * m.z * 0.5);
  let ab = vec2f(v.y * co - v.z * s, v.y * s + v.z * co) / ch * ch1;
  return unlab(vec3f(l1, ab));
}
// Black & white (Lightroom's B&W mix, C1's Black & White): the grey is Oklab's lightness, each hue's own share of it made
// brighter or darker by its slider, read between the eight colours round the circle exactly as the mixer reads them (grade.js
// HUES), and by how colourful the colour is (none for a grey, in full from chroma 0.1), so neutrals never move. ±100 is a
// stop of Oklab lightness (×2 or ×½: about three stops of light). Grading then tints the grey (toning), as it comes after.
fn monoW(i: u32) -> f32 { return p.xa[${XA.mono}u + (i >> 2u)][i & 3u]; }
fn mono(c: vec3f) -> vec3f {
  let v = lab(c); let ch = length(v.yz); var L = max(v.x, 0.0);
  if (ch > 1e-5) {
    var h = atan2(v.z, v.y); if (h < HUES[0]) { h += 6.2831853; }
    var i = 7u; for (var k = 0u; k < 7u; k++) { if (h < HUES[k + 1u]) { i = k; break; } }
    let j = (i + 1u) % 8u; let span = select(HUES[j] - HUES[i], HUES[0] + 6.2831853 - HUES[7], i == 7u);
    let w = mix(monoW(i), monoW(j), smoothstep(0.0, 1.0, (h - HUES[i]) / span));
    L = L * exp2(w * min(1.0, ch / 0.1));
  }
  return vec3f(L * L * L);
}
// Brightness (Lightroom PV2010's, C1's): a lift of the midtones that keeps white and black where they are. Over the stops
// the tone curve spans (BLACK under middle grey to WHITE over it: wgsl.js shade), the scene is moved by up to 0.8 stop at
// middle grey, the move a skewed bell t^3.24·(1 − t) (largest at grey, none at black or white, none past either), so a
// brighter area never comes out darker than a dimmer one. On the largest and smallest channel, the middle in proportion
// (as Contrast is laid on), so hue holds.
fn lift(v: f32, b: f32) -> f32 {
  let s = log2(max(v, 1e-9) / 0.18); let t = clamp((s + BLACK) / (BLACK + WHITE), 0.0, 1.0);
  return v * exp2(b * 0.8 * pow(t, 3.24) * (1.0 - t) / 0.0986);
}
fn brighten(c0: vec3f, b: f32) -> vec3f {
  let c = max(c0, vec3f(0.0)); let mx = max(c.r, max(c.g, c.b)); let mn = min(c.r, min(c.g, c.b));
  let tx = lift(mx, b); let tn = lift(mn, b); let k = select((tx - tn) / (mx - mn), 0.0, mx - mn <= 1e-7 * mx);
  return vec3f(tn) + (c - vec3f(mn)) * k;
}
// Levels on the encoded values (C1's): input black and white points, a midtone gamma, the output range.
fn levels(e: vec3f) -> vec3f {
  let a = p.xa[${XA.levels}u]; let b = p.xa[${XA.levels + 1}u];
  let t = pow(clamp((e - vec3f(a.x)) / (a.y - a.x), vec3f(0.0), vec3f(1.0)), vec3f(a.z));
  return vec3f(b.x) + t * (b.y - b.x);
}
// The vignette's shape: Midpoint and Feather as the transition's place and width over the corner distance, Roundness from
// the picture's own proportions (0) to a circle (1) or towards its rectangle (−1), Highlights keeping bright areas bright
// where it darkens.
fn vignetteShaped(c: vec3f, spot: vec2f) -> vec3f {
  let v = p.xa[${XA.vignette}u]; var d = (spot - 0.5) * 2.0; let asp = p.noise.z / max(p.noise.w, 1.0);
  if (v.z > 0.0) { d = mix(d, d * vec2f(asp, 1.0) / max(asp, 1.0), v.z); }
  var r = 0.5 * dot(d, d);
  if (v.z < 0.0) { let q = 2.0 - 6.0 * v.z; let e = pow(abs(d), vec2f(q)); r = 0.5 * pow(e.x + e.y, 2.0 / q); }
  var k = p.fx.w * 2.0 * smoothstep(v.x, v.y, r);
  // (c has the exposure already, wgsl.js main: process 2 took it a second time, so Highlights kept bright areas by the wrong measure)
  if (k < 0.0 && v.w > 0.0) { k = k * (1.0 - v.w * smoothstep(0.5, 2.0, dot(c, LUM))); }
  return c * exp2(k);
}`;
