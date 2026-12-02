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
// `k` by mode and ISO (`impulseK`): Off none; Auto 3 spreads at base ISO easing to 1.5 from ISO 6400 (where the tails
// show); Strong 1 throughout.

/** How many noise spreads past its own colour's extreme a site may read, by mode and ISO; 0: off. @param {string} mode @param {number} iso */
export function impulseK(mode, iso) {
  if (mode === 'off') return 0;
  if (mode === 'strong') return 1;
  const t = Math.max(0, Math.min(1, Math.log2(Math.max(1, iso) / 400) / 4));   // 0 at ISO 400, 1 at 6400
  return 3 - 1.5 * t;
}

/** The sites to change: [index, value] pairs (whole-mosaic, read before any is changed, so the result never depends on
 * how it is cut). @param {Uint16Array} m @param {number} W @param {number} H @param {string} cfa 36 digits (0 red, 1 green, 2 blue) from the mosaic's first site
 * @param {number} black @param {number} white @param {{ a: number, b: number }} noise @param {number} k @returns {Uint32Array} */
export function impulses(m, W, H, cfa, black, white, noise, k) {
  if (!(k > 0) || cfa?.length !== 36 || W < 6 || H < 6) return new Uint32Array(0);
  const range = Math.max(1, white - black);
  // k × the noise's spread at each recorded value, in the mosaic's own units
  const kSig = new Float32Array(65536);
  for (let v = 0; v < 65536; v++) { const x = Math.max(0, (v - black) / range); kSig[v] = k * Math.sqrt(Math.max(0, noise.a * x + noise.b)) * range; }
  /** for each place in the pattern, the offsets of its colour within two */
  const same = Array.from({ length: 36 }, (_, p) => {
    const px = p % 6, py = Math.floor(p / 6), out = /** @type {number[]} */ ([]);
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if ((i || j) && cfa[(((py + j) % 6) + 6) % 6 * 6 + (((px + i) % 6) + 6) % 6] === cfa[p]) out.push(j * W + i);
    return Int32Array.from(out);
  });
  const ring1 = Int32Array.from([-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1]);
  const ring2 = /** @type {number[]} */ ([]);
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (Math.max(Math.abs(i), Math.abs(j)) === 2) ring2.push(j * W + i);
  const r2 = Int32Array.from(ring2), out = /** @type {number[]} */ ([]);
  for (let y = 2; y < H - 2; y++) {
    const row = (y % 6) * 6;
    for (let x = 2; x < W - 2; x++) {
      const i = y * W + x, v = m[i], s = same[row + (x % 6)], n0 = m[i + s[0]], t0 = kSig[n0];
      if (v - n0 < t0 && n0 - v < t0) continue;   // within k spreads of one of its own: it cannot be past them all (nearly every site)
      let hi = 0, lo = 65535;
      for (let q = 0; q < s.length; q++) { const n = m[i + s[q]]; if (n > hi) hi = n; if (n < lo) lo = n; }
      const up = v - hi > kSig[hi], down = lo - v > kSig[lo];
      if (!up && !down) continue;
      // the sites touching it against the ring beyond: a real point of light lifts (or a real dark speck lowers) them too
      let c = 0, f = 0;
      for (let q = 0; q < 8; q++) c += m[i + ring1[q]];
      for (let q = 0; q < 16; q++) f += m[i + r2[q]];
      c /= 8; f /= 16;
      const spread = kSig[Math.min(65535, Math.max(0, Math.round(f)))] / Math.max(k, 1e-6);
      if (up ? c - f > 2 * spread : f - c > 2 * spread) continue;
      out.push(i, up ? hi : lo);
    }
  }
  return Uint32Array.from(out);
}

/** Lays the changes that fall in sites [from, to) onto `band` (a copy of those sites). @param {Uint16Array} band @param {number} from @param {number} to @param {Uint32Array} list */
export function patch(band, from, to, list) {
  for (let q = 0; q < list.length; q += 2) { const i = list[q]; if (i >= from && i < to) band[i - from] = list[q + 1]; }
}
