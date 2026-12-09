// @ts-check
// Noise reduction's wavelet chain (process 3, denoise n2; denoise.js describes the rest and runs it). Brightness and colour,
// in the noise's own scale (denoise.js `steady`: noise is about the same size everywhere), are taken apart into five à-trous
// levels (B3 spline, holes 1, 2, 4, 8 and 16; Dammertz et al.), the lowpass mixing only places whose brightness at that
// level is within a few of its own noise (the edge weight: brightness's on its two finest levels, colour's on all five, so a
// colour edge that is a brightness edge stays put). Each level's detail is then kept by how far it stands above that level's noise:
//   brightness  by its neighbourhood: the level's detail energy over 5 × 5 of its own places, less the noise's, is the
//               signal's (v), and the detail is scaled by v / (v + k²σ²), a local Wiener gain (Mihçak et al.'s locally
//               adaptive wavelet shrinkage): texture, an edge, a fine line keep nearly all of it; a flat wall's noise goes.
//               A share of the two finest levels is always kept (`KEEP` at Luminance's start: fine grain, never plastic).
//   colour      by the place itself, d·(1 − e^(−(d/t)²)) with t = `CHROMA` × the level's colour noise × the Color dial:
//               colour noise after an X-Trans demosaic is blotchy (its coarse levels nearly as strong as its fine), real
//               colour is far above it.
// σ per level (`SIG_Y`, `SIG_C`) is what our demosaic leaves of a site's noise of 1 at each level, measured (2026-12-02) on
// an X-T4 pair, ISO 6400 less ISO 400 of the same scene on a tripod (the noise alone), in its flat places.
// Why not the patch-weighted blur and the coarse-level shrink this replaced: its levels' thresholds were fixed numbers (0.6,
// 0.45, 0.3 × Luminance) 8 to 20 times the noise those levels hold, and its edge weight a fifth of the brightness steps at
// those scales, so every texture under that contrast at 8–64 pixels went and what stayed was flat patches with stair-stepped
// borders (a watercolour at ISO 6400); its 3 × 3 patch weight took texture up to twice the noise for noise.
// Back from the noise's scale: the demosaic hands on values clipped at 0 (before white balance), so in deep shadows each
// colour's mean is lifted by its noise, red and blue then lifted most by white balance: magenta. The way back
// (`unclip`) is the inverse of E[2√(max(X, 0) + 3/8 + β)] for X ~ N(ν, ν + β) (a table per photo, `clipTable`), not of the
// transform itself: the smoothed value of a clipped shadow comes back to its true, zero-mean level.
// Appended to denoise.js's shader; uses its names (d, steady, back, ycc, yIn, cIn, outp).

/** Each level's brightness noise in the noise's scale (where a site's is 1), as our demosaic leaves it. */
export const SIG_Y = [0.65, 0.2, 0.1, 0.045, 0.03];
/** The same for the two colour differences (r − g, b − g). */
export const SIG_C = [0.26, 0.22, 0.175, 0.11, 0.06];
/** The share of the two finest brightness levels kept at Luminance's start (fine grain: never plastic). */
export const KEEP = [0.3, 0.15];
/** Colour's threshold, × the level's colour noise, at the Color dial's start (the engine's 1: the slider's 25). */
export const CHROMA = 6;
/** The edge weight's scale, × the level's brightness noise. */
export const EDGE = 4;
/** On which levels brightness's lowpass has the edge weight (the two finest: on the coarse ones a weight that narrow cannot
 * cross a real gradient 16-32 pixels long, and the lowpass breaks into patches with stair-stepped borders; the gain keeps the
 * edges there), and how much wider colour's is at each level (colour has it at all five: without it colour bleeds over edges). */
const EDGE_Y = [true, true, false, false, false], EDGE_C = [1, 1, 1.5, 2, 2];
/** The gain's window (its radius in the level's own steps) and how much of the noise's energy is taken off before what is
 * left counts as signal, per level. On the two finest a 5 × 5 window and the noise's energy alone let single places of noise
 * through as signal often enough to show as short dashes and worms in the kept grain (xt4_20, ISO 6400; sharpening drew them
 * out): a 9 × 9 window and twice the noise's energy leave an even grain (local spread of the fine band 0.76 → 0.51, the
 * grain-only floor 0.42) and keep the true detail (studio pair: 0.427 → 0.428). */
const GWIN = [4, 4, 2, 2, 2], GBIAS = [2, 2, 1, 1, 1];
/** Colour's threshold rises in the deepest shadows, up to 1 + `DARK` times within a couple of the noise's steps of black: there
 * the demosaic's clip at 0 makes colour noise larger and lopsided, and nothing real is coloured enough to need it (the path's
 * dark grass: flat colour 1.94 → 1.13; the studio pair, lit, unchanged). */
const DARK = 3;
/** How the two finest levels' kept brightness (mostly grain) goes back: the same in the noise's scale on red, green and blue
 * would come out as colour (each colour's noise there is a different size once white balanced: red and blue 1.3-1.5 times
 * green), the larger part of what was left of colour noise. Instead green's change is laid on in linear and red and blue
 * change by it in proportion to their own value (hue kept), or as much white balanced (grey) where that value is within
 * `GREY` × a of black, never past black (both sides held alike, so the grain stays zero-mean). */
const GREY = 10;
/** The table's knots (ν = (i / 63)² × 64, in units of the noise's a). */
const KNOTS = 64, TOP = 64;

/** What the chain is told, after the uniform's first 80 bytes: each level's k, each level's keep, colour's threshold and how
 * much of the clipped-aware way back is taken (with Luminance from 0 to its start). `luma` the engine's 0..2.5 (Luminance
 * ÷ 40), `colour` 0..4 (Color ÷ 25), `detail`, `contrast` 0..1 (Lightroom's: Detail keeps more of the fine levels, Contrast
 * of the coarse). @param {number} luma @param {number} colour @param {{ detail: number, contrast: number }} wave @returns {number[]} 12 floats */
export function waveRow(luma, colour, wave) {
  const s = Math.max(0, luma), det = Math.max(0, Math.min(1, wave.detail ?? 0.5)), con = Math.max(0, Math.min(1, wave.contrast || 0));
  const k = [0, 1, 2, 3, 4].map((j) => s * (j < 2 ? 1.5 - det : 1 - 0.85 * con));
  // the grain kept: all of it at 0, KEEP at the start (1), none from twice the start
  const keep = [0, 1, 2, 3, 4].map((j) => { const base = KEEP[j] ?? 0; return s <= 1 ? 1 - (1 - base) * s : base * Math.max(0, 2 - s); });
  return [...k, ...keep, CHROMA * Math.max(0, colour), Math.min(1, s)];
}

const tables = /** @type {Map<number, Float32Array>} */ (new Map());
/** F(ν) at the knots for one β (= b / a²): the mean of the transform of a clipped value of mean ν (units of a). @param {number} beta */
export function clipTable(beta) {
  const key = Math.round(beta * 1e6) / 1e6, have = tables.get(key);
  if (have) return have;
  const F = new Float32Array(KNOTS), zs = [], ws = [];
  for (let z = -6; z <= 6.0001; z += 0.125) { zs.push(z); ws.push(Math.exp(-0.5 * z * z)); }
  const wsum = ws.reduce((p, q) => p + q, 0);
  for (let i = 0; i < KNOTS; i++) {
    const nu = (i / (KNOTS - 1)) ** 2 * TOP, sd = Math.sqrt(nu + key);
    let s = 0; for (let q = 0; q < zs.length; q++) s += ws[q] * 2 * Math.sqrt(Math.max(nu + sd * zs[q], 0) + 0.375 + key);
    F[i] = s / wsum;
  }
  if (tables.size > 32) tables.clear();
  tables.set(key, F);
  return F;
}
/** The three tables (red, green, blue), one after another, for the uniform. @param {{ a: number[], b: number[] }} noise */
export const clipTables = (noise) => { const out = new Float32Array(3 * KNOTS); for (let c = 0; c < 3; c++) out.set(clipTable(noise.b[c] / Math.max(noise.a[c] * noise.a[c], 1e-30)), c * KNOTS); return out; };

/** The uniform's fields the chain adds to denoise.js's (after its `w` row). */
export const WAVE_FIELDS = /* wgsl */ `g: array<vec4f, 3>,   // denoise-wave.js waveRow: k of levels 1-5, keep of levels 1-5, colour's threshold, the clipped way back's share
           f: array<vec4f, ${(3 * KNOTS) / 4}>,   // clipTables: red's, green's, blue's
           e: array<vec4i, 3>`;   // waveEdges: the rectangle inside the area the chain runs on (x, y, w, h); the area's corner on the
                                  // sensor and the frame (w 0: no frame told); the pattern mirror's residues

const lvl = (/** @type {number} */ j) => {
  const h = 1 << j;
  return /* wgsl */ `
@compute @workgroup_size(8, 8)
fn lp${j + 1}(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  let p = vec2i(id.xy); let idx = id.y * d.at.x + id.x; let me = wY[idx];
  var s = 0.0; var sc = vec2f(0.0); var ws = 0.0; var wc = 0.0;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = clamp(p + vec2i(x, y) * ${h}, vec2i(0), vec2i(d.at.xy) - 1); let qi = u32(q.y) * d.at.x + u32(q.x);
    let v = wY[qi]; let b = B3[abs(x)] * B3[abs(y)]; let e = (v - me) / ${(EDGE * SIG_Y[j] * EDGE_C[j]).toFixed(4)}; let w2 = b * exp(-0.5 * e * e);
    let w = ${EDGE_Y[j] ? `b * exp(-0.5 * (v - me) * (v - me) / ${((EDGE * SIG_Y[j]) ** 2).toFixed(5)})` : 'b'};
    s += w * v; sc += w2 * unpack2x16float(wC[qi]); ws += w; wc += w2;
  } }
  let ly = s / ws; let lc = sc / wc; oY[idx] = ly; oC[idx] = pack2x16float(lc);
  let dark = 1.0 + ${DARK}.0 * exp(-0.5 * max(ly - 2.0 * sqrt(0.375 + d.b.y / max(d.a.y * d.a.y, 1e-20)), 0.0));
  let dc = unpack2x16float(wC[idx]) - lc; let t = d.g[2].z * ${SIG_C[j].toFixed(4)} * dark;
  var kept = dc; if (t > 0.0) { let f = dc / t; kept = dc * (vec2f(1.0) - exp(-f * f)); }
  ${j === 0 ? 'aC[idx] = pack2x16float(kept);' : 'aC[idx] = pack2x16float(unpack2x16float(aC[idx]) + kept);'}
}
@compute @workgroup_size(8, 8)
fn gn${j + 1}(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  let p = vec2i(id.xy); let idx = id.y * d.at.x + id.x;
  let sg = ${SIG_Y[j].toFixed(4)}; let kk = d.g[${j >> 2}][${j & 3}] * sg; let keep = d.g[${(j + 5) >> 2}][${(j + 5) & 3}];
  var g = 1.0;
  if (keep < 0.9999 && kk > 0.0) {
    var e = 0.0;
    for (var y = -${GWIN[j]}; y <= ${GWIN[j]}; y++) { for (var x = -${GWIN[j]}; x <= ${GWIN[j]}; x++) {
      let q = clamp(p + vec2i(x, y) * ${h}, vec2i(0), vec2i(d.at.xy) - 1); let qi = u32(q.y) * d.at.x + u32(q.x); let dq = wY[qi] - oY[qi]; e += dq * dq;
    } }
    let v = max(e / ${(2 * GWIN[j] + 1) ** 2}.0 - ${GBIAS[j].toFixed(1)} * sg * sg, 0.0);
    g = keep + (1.0 - keep) * v / (v + kk * kk + 1e-12);
  }
  let acc = ${j === 0 ? '0.0' : 'aY[idx]'} + g * (wY[idx] - oY[idx]);
  ${j === 4 ? 'let c = unpack2x16float(aC[idx]) + unpack2x16float(oC[idx]); let split = d.g[2].w > 0.0; let fine = select(0.0, fY[idx], split); let yy = acc - fine + oY[idx] - 0.25 * (c.x + c.y); put2(id.xy, vec3f(yy + c.x, yy, yy + c.y), fine, split);' : j === 1 ? 'aY[idx] = acc; fY[idx] = acc;' : 'aY[idx] = acc;'}
}`;
};

export const WAVE = /* wgsl */ `
@group(0) @binding(12) var<storage, read> wY: array<f32>;            // a level's input: brightness
@group(0) @binding(13) var<storage, read> wC: array<u32>;            // and colour (half floats)
@group(0) @binding(14) var<storage, read_write> oY: array<f32>;      // its lowpass
@group(0) @binding(15) var<storage, read_write> oC: array<u32>;
@group(0) @binding(16) var<storage, read_write> aY: array<f32>;      // the kept detail so far
@group(0) @binding(17) var<storage, read_write> aC: array<u32>;
@group(0) @binding(18) var<storage, read_write> fY: array<f32>;      // the two finest levels' kept brightness (the grain)
const B3 = array<f32, 3>(0.375, 0.25, 0.0625);
fn tab(i: u32) -> f32 { return d.f[i >> 2u][i & 3u]; }
// ν (units of a) whose clipped value's transform has mean y, for colour ch
fn unclip(y: f32, ch: u32) -> f32 {
  let o = ch * ${KNOTS}u; let beta = d.b[ch] / max(d.a[ch] * d.a[ch], 1e-20); let f0 = tab(o); let top = tab(o + ${KNOTS - 1}u);
  if (y >= top) { let h = 0.5 * y; return h * h - 0.125 - beta; }
  if (y <= f0) { return (y - f0) * ${(TOP / (KNOTS - 1) ** 2).toFixed(8)} / max(tab(o + 1u) - f0, 1e-9); }
  var lo = 0u; var hi = ${KNOTS - 1}u;
  for (var n = 0; n < 6; n++) { let m = (lo + hi) / 2u; if (tab(o + m) <= y) { lo = m; } else { hi = m; } }
  let n0 = f32(lo) / ${KNOTS - 1}.0; let n1 = f32(hi) / ${KNOTS - 1}.0; let t = (y - tab(o + lo)) / max(tab(o + hi) - tab(o + lo), 1e-9);
  return ${TOP}.0 * mix(n0 * n0, n1 * n1, t);
}
fn lin3(c: vec3f) -> vec3f { let cl = max(d.a.xyz * vec3f(unclip(c.x, 0u), unclip(c.y, 1u), unclip(c.z, 2u)), vec3f(0.0)); return mix(back(c), cl, d.g[2].w); }
// c: the picture without its fine grain, in the noise's scale; fine: that grain (brightness), laid on as \`GREY\` says
fn put2(area: vec2u, c: vec3f, fine: f32, split: bool) {
  let r = vec2i(area) - d.e[0].xy; if (any(r < vec2i(0)) || any(r >= d.e[0].zw)) { return; }   // (the margin mirrored past the frame: read, not written)
  let at = vec2u(r);
  var res = max(lin3(c), vec3f(0.0));
  if (split) {
    let wbn = vec3f(d.w.x, 1.0, d.w.y); let e = ${GREY}.0 * d.a.y;
    let ratio = (res + e / wbn) / (res.y + e);
    // Exact per-channel non-negativity bound: res + dg * ratio >= 0 (avoids crushing detail on saturated colours where one channel is small).
    let lim = min(min(res.x / max(ratio.x, 1e-9), res.y / max(ratio.y, 1e-9)), res.z / max(ratio.z, 1e-9));
    let dg = clamp(lin3(c + vec3f(fine)).y - res.y, -lim, lim);
    res = max(res + dg * ratio, vec3f(0.0));
  }
  let i = (at.y * u32(d.e[0].z) + at.x) * 2u; let o = vec3u(clamp(res * 65535.0, vec3f(0.0), vec3f(65535.0)) + 0.5);
  outp[i] = o.r | (o.g << 16u); outp[i + 1u] = o.b | (outp[i + 1u] & 0xffff0000u);
}
// One axis of a read past the frame, mirrored on the pattern as the graph's gather does it (graph/grid.js \`fold1\`, the same rule)
fn fold1(q: i32, n: i32, r: i32) -> i32 {
  if (q >= 0 && q < n) { return q; }
  var f = 0; if (q < 0) { f = ((r + 1) % 6) - 1 - q; } else { f = 2 * n - 1 - ((((2 * n - 1 - r) % 6) + 6) % 6) - q; }
  if (f >= 0 && f < n) { return f; }
  if (q < 0) { return q + 6 * ((5 - q) / 6); }
  return q - 6 * ((q - n + 6) / 6);
}
// the chain's input: the rectangle's brightness and colour, and where the rectangle meets the frame's edge the frame mirrored
// on the pattern past it (\`waveEdges\`): what the graph's tiles hold there, so a pixel near the edge comes out as the graph's
@compute @workgroup_size(8, 8)
fn lw(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= d.at.x || id.y >= d.at.y) { return; }
  var q = vec2i(id.xy) + d.e[1].xy;
  if (d.e[1].z > 0) { q = vec2i(fold1(q.x, d.e[1].z, d.e[2].x), fold1(q.y, d.e[1].w, d.e[2].y)); }
  let c = clamp(q - d.e[1].xy - d.e[0].xy, vec2i(0), d.e[0].zw - 1); let i = (u32(c.y) * u32(d.e[0].z) + u32(c.x)) * 2u;
  let v = ycc(steady(vec3f(f32(inp[i] & 0xffffu), f32(inp[i] >> 16u), f32(inp[i + 1u] & 0xffffu)) / 65535.0)); let o = id.y * d.at.x + id.x;
  yOut[o] = v.x; cOut[o] = pack2x16float(v.yz);
}
${[0, 1, 2, 3, 4].map(lvl).join('\n')}`;

/** The passes, by name, in order (each level's lowpass, then its gain; the last gain writes the result). */
export const WAVE_PASSES = ['lw', ...[1, 2, 3, 4, 5].flatMap((j) => [`lp${j}`, `gn${j}`])];
/** What the chain reads round a pixel, in pixels: the lowpasses 2 × (1 + 2 + 4 + 8) = 30, the last one's own 32 and its
 * gain's window 32 more, 94, kept on the pattern (a multiple of 6). The colour fit and the coarse colour steps do not run with it. */
export const WAVE_REACH = 96;

/** Where the chain runs for a rectangle: the rectangle, and where it meets the frame's edge `WAVE_REACH` more mirrored on the
 * pattern past it (graph/grid.js `fold1`), as the graph's gathered tiles have it, so the classic pipeline's pixels near the
 * frame's edge are the graph's (tests/lab-graph-full-browser.test.mjs). A rectangle that already reaches past the frame
 * (a graph tile, mirrored by its gather) gets none. @param {number} rx @param {number} ry @param {number} rw @param {number} rh
 * @param {{ w: number, h: number, phase?: number[] | null } | null | undefined} frame the sensor's size and its pattern's phase
 * @returns {{ w: number, h: number, e: Int32Array }} the area's size and the uniform's `e` */
export function waveEdges(rx, ry, rw, rh, frame) {
  const m = WAVE_REACH, F = frame && frame.w > 0 && frame.h > 0 ? frame : null;
  const l = F && rx === 0 ? m : 0, t = F && ry === 0 ? m : 0, r = F && rx + rw === F.w ? m : 0, b = F && ry + rh === F.h ? m : 0;
  const res = (F?.phase || [0, 0]).map((p) => (((2 - 2 * p) % 6) + 6) % 6);   // (grid.js foldResidue)
  return { w: rw + l + r, h: rh + t + b, e: Int32Array.from([l, t, rw, rh, rx - l, ry - t, F ? F.w : 0, F ? F.h : 0, res[0], res[1], 0, 0]) };
}
