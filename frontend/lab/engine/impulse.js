// @ts-check
// Impulse noise on the mosaic (Detail › Hot pixels; graph/nodes/raw.js runs it as the sensor goes to the GPU, so the
// classic demosaic and Starfish both start from a clean mosaic). The decoder already mends the plainly hot sensels
// (engine/raw/src/hot.rs, three times every neighbour: cautious). What it leaves at high ISO are single sites a few noise
// spreads out: the noise's own tails and flickering (RTS) sites, which on a red or blue site (one in five, their own
// colour two or more apart) the demosaic spreads into a blue or red dot no colour noise reduction takes out, since it is
// one site and far from its surroundings. Every raw developer takes them out before the demosaic (darktable's "hot
// pixels", RawTherapee's "impulse noise", Lightroom silently). Here: a site further above the brightest of its own colour
// within two (or below the darkest) than `k` × the noise there (noise-fit.js: variance a·x + b of the range) is held to
// that brightest (darkest) — the neighbours' own extreme, so nothing is invented — unless the sites touching it are lifted
// with it (a lens spreads a real point of light, a glint or a star, over its neighbours; an impulse stands alone).
// Since 2026-12-03 a touching site of its own colour counts among them only if it is not itself past those two away (part
// of the same cluster), and lifted means the other colours round the cluster's brightest site (`light`, `LIFT`): at
// ISO 6400 the survivors were two or
// three raised sites of one colour side by side (X-Trans greens come in pairs and Ls), each the other's brightest neighbour
// and each counting the other as "lifted with it". A real point of light is spread by the lens over every colour round it;
// a cluster of defects is one colour (tests/lab-impulse-units). A fine line of one colour still has its own colour two away
// along it.
// `k` by mode and ISO (`impulseK`): Off none; Auto none under ISO 1600, then 3 spreads easing to 1.5 from ISO 6400
// (where the tails show); Strong 1 throughout. The classic pipeline (full.js, Settings › Rendering › Classic) does not run it.

/** How many noise spreads past its own colour's extreme a site may read, by mode and ISO; 0: off. Auto leaves photos under
 * ISO 1600 alone (their tails are under a level's step, and a lone bright site there is more often real: a star, a glint
 * on a wire) and goes from 3 spreads at 1600 to 1.5 from 6400; Strong is 1 at every ISO. @param {string} mode @param {number} iso */
export function impulseK(mode, iso) {
  if (mode === 'off') return 0;
  if (mode === 'strong') return 1;
  if (!(iso >= 1600)) return 0;
  const t = Math.max(0, Math.min(1, Math.log2(iso / 1600) / 2));   // 0 at ISO 1600, 1 at 6400
  return 3 - 1.5 * t;
}
/** A floor under k × the noise, as a share of the range (hot.rs's margin, a quarter of it): a site within it of its
 * neighbours is never an impulse, whatever the noise model says (a photo whose model is near zero). */
export const FLOOR = 0.004;
/** How far (in noise spreads) the two most lifted sites of other colours round a cluster's brightest must stand over the rest
 * of the 5 × 5 for it to count as light the lens spread, not a defect (`light`). The noise's own two highest of four to six
 * stand about 1 up; a star of 1.5 pixels across at half height, 20 spreads bright, puts them 4 up. On 30 made-up frames
 * (tests/lab-impulse-units' kind): 1.3 % of the defects stay and no site a star lights changes (2.5: 0.5 % and 4 sites; the
 * rule before 2026-12-03 left 83 % of the defects, every cluster, and no star site). */
const LIFT = 2;

/** The sites to change: [index, value] pairs (whole-mosaic, read before any is changed, so the result never depends on
 * how it is cut). @param {Uint16Array} m @param {number} W @param {number} H @param {string} cfa 36 digits (0 red, 1 green, 2 blue) from the mosaic's first site
 * @param {number} black @param {number} white @param {{ a: number, b: number }} noise @param {number} k @returns {Uint32Array} */
export function impulses(m, W, H, cfa, black, white, noise, k) {
  if (!(k > 0) || cfa?.length !== 36 || W < 6 || H < 6) return new Uint32Array(0);
  const range = Math.max(1, white - black);
  // k × the noise's spread at each recorded value, in the mosaic's own units
  const kSig = new Float32Array(65536);
  for (let v = 0; v < 65536; v++) { const x = Math.max(0, (v - black) / range); kSig[v] = Math.max(FLOOR * range, k * Math.sqrt(Math.max(0, noise.a * x + noise.b)) * range); }
  const ring1Count = (/** @type {number} */ px, /** @type {number} */ py, /** @type {number} */ p) => { let c = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if ((i || j) && cfa[(((py + j) % 6) + 6) % 6 * 6 + (((px + i) % 6) + 6) % 6] === cfa[p]) c++; return c; };
  /** for each place in the pattern, the offsets of its colour within two: those two away, then those touching */
  const same = Array.from({ length: 36 }, (_, p) => {
    const px = p % 6, py = Math.floor(p / 6), out = /** @type {number[]} */ ([]);
    for (const r of [2, 1]) for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (Math.max(Math.abs(i), Math.abs(j)) === r && cfa[(((py + j) % 6) + 6) % 6 * 6 + (((px + i) % 6) + 6) % 6] === cfa[p]) out.push(j * W + i);
    return { at: Int32Array.from(out), two: out.length - ring1Count(px, py, p) };   // two away first (X-Trans has at least two of each colour there), then touching
  });
  const out = /** @type {number[]} */ ([]);
  for (let y = 2; y < H - 2; y++) {
    const row = (y % 6) * 6;
    for (let x = 2; x < W - 2; x++) {
      const i = y * W + x, v = m[i], { at: s, two } = same[row + (x % 6)], n0 = m[i + s[0]];
      // within k spreads of one of its own two away (above it: within its own spread; kSig grows with the value, so the test
      // never skips a site the full one takes) it cannot be past them all (nearly every site)
      if (v - n0 <= kSig[n0] && n0 - v <= kSig[v]) continue;
      let hi = 0, lo = 65535;
      for (let q = 0; q < two; q++) { const n = m[i + s[q]]; if (n > hi) hi = n; if (n < lo) lo = n; }
      // a touching one of its own colour counts unless it is past those two away too: then it is of the same cluster (each of a
      // pair or an L of raised greens would otherwise be held up by the others)
      let h1 = hi, l1 = lo;
      for (let q = two; q < s.length; q++) { const n = m[i + s[q]]; if (n - hi <= kSig[hi] && n > h1) h1 = n; if (lo - n <= kSig[lo] && n < l1) l1 = n; }
      const up = v - h1 > kSig[h1], down = !up && l1 - v > kSig[l1];
      if (!up && !down) continue;
      if (!light(m, i, x, y, s, two, up, up ? hi : lo, kSig, k)) out.push(i, up ? h1 : l1);
    }
  }
  return Uint32Array.from(out);

  /** Whether the lens spread it (a star, a glint: keep it). Its cluster is it and the touching sites of its own colour past
   * those two away (`ref` their extreme); a real point of light lifts (a real dark speck lowers) the sites of the other
   * colours round the cluster's brightest (darkest), where the lens spreads it most; a cluster of defects lifts none but its
   * own colour. Both: the eight sites touching it by 2 spreads on average (as before 2026-12-03: one other raised site, a
   * defect of two colours, does not lift them), and the two most lifted of the other colours round the brightest by `LIFT`,
   * each against the rest of the 5 × 5 beyond the cluster's touching sites.
   * @param {Uint16Array} m @param {number} i @param {number} x @param {number} y @param {Int32Array} s @param {number} two
   * @param {boolean} up @param {number} ref @param {Float32Array} kSig @param {number} k */
  function light(m, i, x, y, s, two, up, ref, kSig, k) {
    const me = cfa[(y % 6) * 6 + (x % 6)], near = new Uint8Array(25);   // 0 beyond, 1 touching the cluster, 2 the cluster
    near[12] = 2;
    let peak = 12;
    for (let q = two; q < s.length; q++) {
      const n = m[i + s[q]];
      if (up ? n - ref > kSig[ref] : ref - n > kSig[ref]) {
        const o = s[q], dy = Math.round(o / W), p = (dy + 2) * 5 + o - dy * W + 2; near[p] = 2;
        const pk = m[i + (Math.floor(peak / 5) - 2) * W + (peak % 5) - 2];
        if (up ? n > pk : n < pk) peak = p;
      }
    }
    for (let p = 0; p < 25; p++) if (near[p] === 2) {
      const py = Math.floor(p / 5) - 2, px = (p % 5) - 2;
      for (let j = -1; j <= 1; j++) for (let e = -1; e <= 1; e++) { const qy = py + j, qx = px + e; if (Math.abs(qy) <= 2 && Math.abs(qx) <= 2 && !near[(qy + 2) * 5 + qx + 2]) near[(qy + 2) * 5 + qx + 2] = 1; }
    }
    const ky = Math.floor(peak / 5) - 2, kx = (peak % 5) - 2;
    let f = 0, nf = 0, c = 0, nc = 0, t1 = up ? 0 : 65535, t2 = t1;
    for (let p = 0; p < 25; p++) {
      const dy = Math.floor(p / 5) - 2, dx = (p % 5) - 2, n = m[i + dy * W + dx];
      if (near[p] === 0) { f += n; nf++; continue; }
      if (p !== 12 && Math.abs(dy) <= 1 && Math.abs(dx) <= 1) { c += n; nc++; }
      if (near[p] === 2 || Math.max(Math.abs(dy - ky), Math.abs(dx - kx)) !== 1 || cfa[(((y + dy) % 6) + 6) % 6 * 6 + (((x + dx) % 6) + 6) % 6] === me) continue;
      if (up ? n > t1 : n < t1) { t2 = t1; t1 = n; } else if (up ? n > t2 : n < t2) t2 = n;
    }
    if (!nf || !nc || t2 === (up ? 0 : 65535)) return true;   // (a cluster filling the window, or with no other colour round it: not a defect's shape)
    f /= nf; c /= nc;
    const spread = kSig[Math.min(65535, Math.max(0, Math.round(f)))] / Math.max(k, 1e-6), t = (t1 + t2) / 2;
    return up ? c - f > 2 * spread && t - f > LIFT * spread : f - c > 2 * spread && f - t > LIFT * spread;
  }

}

/** Lays the changes that fall in sites [from, to) onto `band` (a copy of those sites). @param {Uint16Array} band @param {number} from @param {number} to @param {Uint32Array} list */
export function patch(band, from, to, list) {
  for (let q = 0; q < list.length; q += 2) { const i = list[q]; if (i >= from && i < to) band[i - from] = list[q + 1]; }
}

/** The same test on the GPU (graph/nodes/raw.js: a band of the sensor at a time as it is uploaded): `tmp` holds the band's
 * sites and two rows round them as decoded, two a word from site `s0` (even); each word of sites [from, to) of the resident
 * mosaic (`raw`, from word `off`) is written cleaned. Same rule, same numbers as `impulses` (tests/lab-impulse-units). */
export const IMPULSE = /* wgsl */ `
struct U { a: vec4u,      // width, height, s0, from
           b: vec4u,      // to, word offset of the mosaic in raw, unused, unused
           n: vec4f,      // black, range, noise a, noise b
           k: vec4f,      // k, unused
           cfa: array<vec4u, 9> };
@group(0) @binding(0) var<storage, read> tmp: array<u32>;
@group(0) @binding(1) var<uniform> u: U;
@group(0) @binding(2) var<storage, read_write> raw: array<u32>;
fn site(i: i32) -> f32 { let j = u32(i) - u.a.z; return f32((tmp[j >> 1u] >> ((j & 1u) * 16u)) & 0xffffu); }
fn col(x: i32, y: i32) -> u32 { let q = u32(((y % 6) + 6) % 6 * 6 + ((x % 6) + 6) % 6); return u.cfa[q >> 2u][q & 3u]; }
fn ks(v: f32) -> f32 { let x = max(0.0, (v - u.n.x) / u.n.y); return max(${FLOOR} * u.n.y, u.k.x * sqrt(max(0.0, u.n.z * x + u.n.w)) * u.n.y); }
fn clean(i: i32) -> f32 {
  let W = i32(u.a.x); let x = i % W; let y = i / W; let v = site(i);
  if (x < 2 || y < 2 || x >= W - 2 || y >= i32(u.a.y) - 2) { return v; }
  let me = col(x, y); var hi = 0.0; var lo = 65535.0;
  for (var j = -2; j <= 2; j++) { for (var k = -2; k <= 2; k++) {
    if (max(abs(j), abs(k)) == 2 && col(x + k, y + j) == me) { let n = site(i + j * W + k); hi = max(hi, n); lo = min(lo, n); }
  } }
  var h1 = hi; var l1 = lo;   // a touching one of its own colour, unless it too is past those two away (the same cluster)
  for (var j = -1; j <= 1; j++) { for (var k = -1; k <= 1; k++) {
    if ((j != 0 || k != 0) && col(x + k, y + j) == me) { let n = site(i + j * W + k); if (n - hi <= ks(hi)) { h1 = max(h1, n); } if (lo - n <= ks(lo)) { l1 = min(l1, n); } }
  } }
  let up = v - h1 > ks(h1); let down = !up && l1 - v > ks(l1);
  if (!up && !down) { return v; }
  // light the lens spread (impulse.js \`light\`): the cluster (it and its own colour touching it past those two away), the
  // sites touching the cluster, and the other colours round the cluster's brightest (darkest) against the rest
  let rv = select(lo, hi, up);
  var near: array<u32, 25>; for (var p = 0; p < 25; p++) { near[p] = 0u; }
  near[12] = 2u; var peak = 12; var pk = v;
  for (var j = -1; j <= 1; j++) { for (var k = -1; k <= 1; k++) {
    if ((j != 0 || k != 0) && col(x + k, y + j) == me) {
      let n = site(i + j * W + k);
      if (select(rv - n, n - rv, up) > ks(rv)) { let p = (j + 2) * 5 + k + 2; near[p] = 2u; if (select((n < pk), (n > pk), up)) { peak = p; pk = n; } }
    }
  } }
  for (var p = 0; p < 25; p++) { if (near[p] == 2u) {
    let py = p / 5 - 2; let px = p % 5 - 2;
    for (var j = -1; j <= 1; j++) { for (var e = -1; e <= 1; e++) {
      let qy = py + j; let qx = px + e; if (abs(qy) <= 2 && abs(qx) <= 2 && near[(qy + 2) * 5 + qx + 2] == 0u) { near[(qy + 2) * 5 + qx + 2] = 1u; }
    } }
  } }
  let ky = peak / 5 - 2; let kx = peak % 5 - 2;
  var f = 0.0; var nf = 0.0; var c = 0.0; var nc = 0.0; var t1 = select(65535.0, 0.0, up); var t2 = t1;
  for (var p = 0; p < 25; p++) {
    let dy = p / 5 - 2; let dx = p % 5 - 2; let n = site(i + dy * W + dx);
    if (near[p] == 0u) { f += n; nf += 1.0; continue; }
    if (p != 12 && abs(dy) <= 1 && abs(dx) <= 1) { c += n; nc += 1.0; }
    if (near[p] == 2u || max(abs(dy - ky), abs(dx - kx)) != 1 || col(x + dx, y + dy) == me) { continue; }
    if (select((n < t1), (n > t1), up)) { t2 = t1; t1 = n; } else if (select((n < t2), (n > t2), up)) { t2 = n; }
  }
  if (nf == 0.0 || nc == 0.0 || t2 == select(65535.0, 0.0, up)) { return v; }
  f /= nf; c /= nc;
  let spread = ks(round(f)) / max(u.k.x, 1e-6); let t = 0.5 * (t1 + t2);
  if (select(f - c, c - f, up) > 2.0 * spread && select(f - t, t - f, up) > ${LIFT.toFixed(2)} * spread) { return v; }
  return select(l1, h1, up);
}
@compute @workgroup_size(64)
fn impulse(@builtin(global_invocation_id) id: vec3u) {
  let w = u.a.w / 2u + id.x; if (2u * w >= u.b.x) { return; }
  let i0 = i32(2u * w); let a = u32(clean(i0));
  var b = 0u; if (2u * w + 1u < u.b.x) { b = u32(clean(i0 + 1)); } else { b = raw[u.b.y + w] >> 16u; }
  raw[u.b.y + w] = a | (b << 16u);
}`;
/** The pass's settings. @param {number} W @param {number} H @param {number} s0 @param {number} from @param {number} to @param {number} off
 * @param {number} black @param {number} white @param {{ a: number, b: number }} noise @param {number} k @param {string} cfa */
export function impulseUniform(W, H, s0, from, to, off, black, white, noise, k, cfa) {
  const b = new ArrayBuffer(64 + 144), n = new Uint32Array(b), f = new Float32Array(b);
  n.set([W, H, s0, from, to, off, 0, 0]); f.set([black, Math.max(1, white - black), noise.a, noise.b, k, 0, 0, 0], 8);
  for (let q = 0; q < 36; q++) n[16 + q] = Number(cfa[q]);
  return b;
}
