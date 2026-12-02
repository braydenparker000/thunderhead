// @ts-check
// Noise reduction's coarse colour (denoise.js describes it): three à-trous steps of colour at half size, after the
// guided fit, in the noise's own scale. Appended to denoise.js's shader; uses its names (d, yIn, cIn, cOut, ha, hb).
// Half-size pixel i keeps its colour (two half floats) and what the steps so far let through (two more) at 2i and 2i + 1
// of ha or hb; its brightness, the guide, at 2n + i of ha (n half-size pixels), as an f32.

/** How strong the colour noise left at each step is, as a share of a full-size pixel's (r − g, b − g: √2 in the noise's
 * scale) at the Color noise dial's 100: a half-size pixel is the mean of four (half of √2), and an à-trous step of the
 * B3 spline keeps 0.89, 0.20 and 0.086 of white noise's spread (Starck and Murtagh). Colour noise after a demosaic is
 * not white (its blotches are what this is for), so the finer step is taken at less and the coarser at more: measured on
 * the made-up photo at ISO 6400 and 12800 (tests/lab-engine-quality-denoise-browser.test.mjs), at the dial's default these
 * gained 0.06 to 0.07 dB of colour over the guided fit alone, twice as much 0.0 to 0.03, four times as much lost colour
 * detail (-0.1 dB at 12800). */
export const STEPS = [0.63 * 0.8, 0.14 * 1.5, 0.061 * 2.5];
/** Process 3 (§9.2): how much of the coarse steps a shot gets, by its ISO (as lifted by DR, noise-fit.js): none to ISO 400,
 * where a 40 MP sensor's colour noise has no blotches to speak of (so a base-ISO file is untouched to the bit: the steps do
 * not run), a third at 800, all of them from ISO 3200. It scales the steps' threshold, which the Color noise dial sets. @param {number} iso */
export const coarseAt = (iso) => Math.max(0, Math.min(1, Math.log2(Math.max(1, iso) / 400) / 3));
/** How far half-size brightness (noise's scale: its own noise there about 0.3) may differ and the pixel still be mixed in. */
const GUIDE = 1.2;

const step = (/** @type {number} */ k, /** @type {string} */ from, /** @type {string} */ to) => /* wgsl */ `
@compute @workgroup_size(8, 8)
fn coarse${k}(@builtin(global_invocation_id) id: vec3u) {
  let n = halfSize(); if (any(id.xy >= n)) { return; }
  let p = vec2i(id.xy); let me = ${from}[(id.y * n.x + id.x) * 2u]; let own = unpack2x16float(me); let ly = halfY(p);
  let w1 = array<f32, 3>(0.375, 0.25, 0.0625); var s = vec2f(0.0); var ws = 0.0;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = clamp(p + vec2i(x, y) * ${1 << k}, vec2i(0), vec2i(n) - 1); let e = halfY(q) - ly;
    let w = w1[abs(x)] * w1[abs(y)] * exp(-e * e / (2.0 * ${GUIDE} * ${GUIDE}));
    s += w * unpack2x16float(${from}[(u32(q.y) * n.x + u32(q.x)) * 2u]); ws += w;
  } }
  s /= ws;
  let t = max(d.k.y * d.a.w, 1e-6) * ${STEPS[k].toFixed(4)} * 1.414; let detail = own - s; let f = detail / t;
  let kept = unpack2x16float(${from}[(id.y * n.x + id.x) * 2u + 1u]) + detail * (vec2f(1.0) - exp(-f * f));   // within the noise: out; well over it: kept
  ${to}[(id.y * n.x + id.x) * 2u] = pack2x16float(s); ${to}[(id.y * n.x + id.x) * 2u + 1u] = pack2x16float(kept);
}`;

export const COARSE = /* wgsl */ `
// half-size pixels pair the sensor's own even and odd columns and rows (par: whether the rectangle starts on an odd one)
fn par() -> vec2u { return vec2u(d.k.zw) & vec2u(1u); }
fn halfSize() -> vec2u { return (d.at.xy + par() + 1u) / 2u; }
fn halfY(q: vec2i) -> f32 { let n = halfSize(); return bitcast<f32>(ha[n.x * n.y * 2u + u32(q.y) * n.x + u32(q.x)]); }
// the four full-size pixels' mean (the colour as the guided fit left it), from yIn and cIn
fn quad(q: vec2i) -> vec3f {
  var s = vec3f(0.0);
  for (var j = 0; j < 2; j++) { for (var i = 0; i < 2; i++) { let a = q * 2 + vec2i(i, j) - vec2i(par()); s += vec3f(yAt(a), cAt(a)); } }
  return s * 0.25;
}
@compute @workgroup_size(8, 8)
fn halve(@builtin(global_invocation_id) id: vec3u) {
  let n = halfSize(); if (any(id.xy >= n)) { return; }
  let v = quad(vec2i(id.xy)); let i = id.y * n.x + id.x;
  ha[i * 2u] = pack2x16float(v.yz); ha[i * 2u + 1u] = 0u; ha[n.x * n.y * 2u + i] = bitcast<u32>(v.x);
}
${step(0, 'ha', 'hb')}
${step(1, 'hb', 'ha')}
${step(2, 'ha', 'hb')}
// back at full size: the change the steps made (the last step's mean and what they let through, less the colour as it
// came), read between the four half-size pixels round this one, added to the pixel's own colour, into cOut
fn change(q: vec2i) -> vec2f {
  let n = halfSize(); let c = clamp(q, vec2i(0), vec2i(n) - 1); let i = (u32(c.y) * n.x + u32(c.x)) * 2u;
  return unpack2x16float(hb[i]) + unpack2x16float(hb[i + 1u]) - quad(c).yz;
}
@compute @workgroup_size(8, 8)
fn widen(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  let u = (vec2f(id.xy) + vec2f(par()) + 0.5) / 2.0 - 0.5; let i = vec2i(floor(u)); let f = u - floor(u);
  let dc = mix(mix(change(i), change(i + vec2i(1, 0)), f.x), mix(change(i + vec2i(0, 1)), change(i + vec2i(1, 1)), f.x), f.y);
  cOut[id.y * d.at.x + id.x] = pack2x16float(cAt(vec2i(id.xy)) + dc);
}`;

/** The passes, by name, in order. */
export const COARSE_PASSES = ['halve', 'coarse0', 'coarse1', 'coarse2', 'widen'];
