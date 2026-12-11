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
 * @param {number} black @param {number} white @param {{ a: number, b: number }} noise @param {number} k
 * @param {number} [y0] @param {number} [y1] only the sites of rows [y0, y1) (a band as it is uploaded: graph/nodes/raw.js) @returns {Uint32Array} */
export function impulses(m, W, H, cfa, black, white, noise, k, y0 = 0, y1 = H) {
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
  for (let y = Math.max(2, y0), yn = Math.min(H - 2, y1); y < yn; y++) {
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
