// @ts-check
// How noisy THIS photo's sensor data is, read from the data itself: the variance of a recorded value x (0..1 of
// the sensor's range, black taken off) is a·x + b. The network (neural.js) is told each site's noise and smooths
// by it, so the numbers have to be a raw site's own. darktable's profiles (noise.js) are not: they are measured
// after its demosaic and through a wavelet's finest band, and come out about 17 times too low in variance for a
// site (the X-E5's full well and read noise say so too), which left the network taking out a quarter of the noise.
// The fit is Foi and others' (2008) idea as vkdt's nprof and Starfish's own estimator use it: in small blocks,
// green sites one whole pattern apart differ only by noise where the picture is flat; a block's mean and half
// the mean square of those differences are one point; the flattest blocks at each brightness give the line.

/** The X-Trans V sensor's megapixels, which `sensorNoise`'s figures are for. */
export const MP = 40;
const BLOCK = 12;   // two X-Trans patterns square: ~36-40 disjoint short-baseline green pairs per block
const LOW = 0.15, Z_LOW = -1.03643339;   // flattest 15% of blocks per brightness bin (handles up to 85% textured scenes)
const BINS = 28;
const chiScale = (/** @type {number} */ df) => { const d = 2 / (9 * df); return (1 - d + Z_LOW * Math.sqrt(d)) ** 3; };

/** Whether a sensor position is green, as demosaic.js and neural.js lay the pattern out. @param {number} x @param {number} y @param {number[]} phase */
const green = (x, y, phase) => ((((x + phase[0] + 6000) % 3) + ((y + phase[1] + 6000) % 3)) & 1) === 0;

/** Fits a and b to a mosaic. `ok` is false where the photo gives too little to go by (the table then stands).
 * @param {Uint16Array} mosaic @param {number} W @param {number} H @param {number} black @param {number} white
 * @param {number[]} phase @param {number} [skip] every how many blocks one is read (2: a quarter of the photo)
 * @returns {{ a: number, b: number, ok: boolean, blocks: number }} */
export function fitNoise(mosaic, W, H, black, white, phase, skip = 2) {
  const range = white - black, top = white - 0.02 * range, pts = /** @type {number[][]} */ (Array.from({ length: BINS }, () => []));
  // disjoint distance-1..2 green pairs inside a 12x12 block: 4.5x shorter baseline than STEP=6, rejecting slopes & fine texture
  const used = new Uint8Array(BLOCK * BLOCK), pairs = /** @type {number[]} */ ([]);
  const steps = [[1, 0], [0, 1], [1, 1], [-1, 1], [2, 0], [0, 2]];
  for (const [dx, dy] of steps) for (let y = 0; y < BLOCK; y++) for (let x = 0; x < BLOCK; x++) {
    const x2 = x + dx, y2 = y + dy;
    if (x2 < 0 || x2 >= BLOCK || y2 < 0 || y2 >= BLOCK || used[y * BLOCK + x] || used[y2 * BLOCK + x2]) continue;
    if (green(x, y, phase) && green(x2, y2, phase)) { used[y * BLOCK + x] = used[y2 * BLOCK + x2] = 1; pairs.push(y * W + x, y2 * W + x2); }
  }
  const np = pairs.length >> 1, lowIs = chiScale(Math.max(1, np - 1));
  let blocks = 0;
  for (let by = BLOCK; by + BLOCK < H - BLOCK; by += BLOCK * skip) for (let bx = BLOCK; bx + BLOCK < W - BLOCK; bx += BLOCK * skip) {
    const o = by * W + bx; let sum = 0, sq = 0, ds = 0, clipped = false;
    for (let i = 0; i < pairs.length; i += 2) {
      const p = mosaic[o + pairs[i]], q = mosaic[o + pairs[i + 1]];
      if (p >= top || q >= top) { clipped = true; break; }
      const d = p - q; sum += p + q; sq += d * d; ds += d;
    }
    if (clipped || np < 16) continue;
    // about the block's own mean difference: a smooth slope across the block (a sky's gradient) is not noise
    sq = ((sq - (ds * ds) / np) * np) / (np - 1);
    const x = (sum / (2 * np) - black) / range;
    if (!(x > 0.0005)) continue;
    // brightness in bins a sixth of a stop wide, from 0.0005 of the range up
    const bin = Math.min(BINS - 1, Math.floor(Math.log2(x / 0.0005) * 2.6));
    pts[bin].push(x, sq / (2 * np) / (range * range)); blocks++;
  }
  // each bin's flattest 15%: its mean brightness and the variance that quantile stands for
  const line = /** @type {number[][]} */ ([]);
  for (const p of pts) {
    const n = p.length / 2; if (n < 40) continue;
    const vs = Array.from({ length: n }, (_, i) => p[2 * i + 1]).sort((u, v) => u - v), cut = vs[Math.floor(n * LOW)];
    if (!(cut > 0)) continue;
    let xs = 0, m = 0; for (let i = 0; i < n; i++) if (p[2 * i + 1] <= cut) { xs += p[2 * i]; m++; }
    line.push([xs / m, cut / lowIs, n]);
  }
  if (line.length < 4) return { a: 0, b: 0, ok: false, blocks };
  // a straight line through them, each weighted by its blocks and by how sure a variance of that size is (its own square)
  const fit = (/** @type {number[][]} */ l) => {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, v, n] of l) { const w = n / (v * v); sw += w; sx += w * x; sy += w * v; sxx += w * x * x; sxy += w * x * v; }
    const den = sw * sxx - sx * sx, a = den > 0 ? (sw * sxy - sx * sy) / den : 0;
    return [a, (sy - a * sx) / sw];
  };
  let [a, b] = fit(line);
  // a brightness whose every block has texture stands above the line: such bins are left out and the line laid again
  const kept = line.filter(([x, v]) => v < 1.5 * Math.max(a * x + b, 1e-12));
  if (kept.length >= 4) [a, b] = fit(kept);
  const ok = a > 0 && Number.isFinite(a) && Number.isFinite(b);
  return { a: ok ? a : 0, b: ok ? Math.max(b, 0) : 0, ok, blocks };
}

/** What the sensor itself gives for the X-Trans V (X-E5, X-T5, X-H2: a full well near 22,900 electrons at ISO 125, the
 * second gain from ISO 500; photonstophotos' measurements), for a photo too busy or too dark to fit: a per effective
 * analog ISO (accounting for Fujifilm DR200/DR400 underexposure and DR50 extended low ISO), and b from the read noise.
 * Another APS-C X-Trans's full well is that one's by its pixels' area (`mp`, the sensor's megapixels): the X-T4's 26 MP
 * gives 35,100, and its own mosaic's fit (`fitNoise`) says a is 0.64 to 0.67 of the 40 MP figure at ISO 400, 6400 and
 * 12800 (2026-12-02); before, every camera was told the 40 MP figure, half as much noise again as an X-T4 has.
 * @param {number} iso @param {number} [dr] @param {number} [mp] @returns {{ a: number, b: number }} */
export function sensorNoise(iso, dr = 100, mp = MP) {
  const eff = iso * 100 / Math.max(25, dr), a = eff / (125 * 22900 * (MP / Math.max(8, Math.min(200, mp || MP)))), read = eff < 500 ? 2.5 : 1.25;
  return { a, b: (read * a) ** 2 };
}

/** The least read noise Supercell is told of (neural.js `noiseOf`), red, green and blue: 0.7 of the sensor's own. Fitted
 * from a photo's flat places, b came out at none for 11 of 16 raws (24 Dec 2026): a line through brighter places says little of black.
 * @param {{ b: number }} own `sensorNoise` */
export const noiseFloor = (own) => [0.7 * own.b, 0.7 * own.b, 0.7 * own.b];
/** The noise as the network that runs is told it, which is also what its answer is held to and its grain counted in:
 * Supercell never less read noise than the floor; Anvil, and all before it, just what the photo's fit says.
 * @template {{ a: number[], b: number[], floor?: number[] }} T @param {T} told @param {boolean} isSuper @returns {T} */
export const toldNoise = (told, isSuper) => { const low = isSuper ? told.floor : null; return low ? { ...told, b: told.b.map((b, c) => Math.max(b, low[c])) } : told; };

/** The noise process 3's classic noise reduction measures against (denoise n2; §9.2): the photo's own where its file says it
 * (`meta.noise`), else the sensor's at the shot's ISO (`sensorNoise`, the figure Starfish is told when a photo is too busy
 * to fit), the same for red, green and blue since the demosaic's colours are the camera's own, not white-balanced. Until
 * process 3 the classic one read noise.js's table (darktable's X-E5 profile), whose numbers are in another scale: on X-H2
 * and X-T4 files at ISO 3200–12800 it put the noise at a fifteenth of the variance the mosaic shows (its own fit,
 * `fitNoise`, agrees with this within 15 %), so Luminance at its start barely moved anything there.
 * @param {Record<string, any>} meta @returns {{ a: number[], b: number[] }} */
export function photoNoise(meta) {
  const W = Number(meta?.crop?.fullWidth || meta?.fullWidth || meta?.width) || 0, H = Number(meta?.crop?.fullHeight || meta?.fullHeight || meta?.height) || 0;
  // (only a model that says something: a made-up photo with no noise laid on it, or a camera whose metadata we do not
  // know, can carry zeros or nothing, and a variance of 0 divides the noise reduction by nothing: the picture came out flat)
  const own = meta?.noise, ok = (/** @type {any} */ v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x) && x >= 0);
  if (own && ok(own.a) && ok(own.b) && [0, 1, 2].every((i) => own.a[i] > 0 || own.b[i] > 0)) return own;
  const iso = Number(meta?.iso) > 0 ? Number(meta.iso) : 200, dr = Number(meta?.dr) > 0 ? Number(meta.dr) : 100, n = sensorNoise(iso, dr, W * H > 4e6 ? (W * H) / 1e6 : MP);
  return { a: [n.a, n.a, n.a], b: [n.b, n.b, n.b] };
}

const KEEP = 0.75, QUIET = 8;   // chosen by eye on the owner's photos at 100 % (STATUS.md, 2026-11-13): a wall keeps its texture, dark brick stays clean
/** What the Noise dial asks of the network (neural.js `run`), `start` being where the dial starts for the photo's ISO
 * (session.js `noiseStart`). The network is always told at least the photo's whole noise, so colour speckle and the
 * shadows' noise go; what the dial moves is the fine grain: at its start most of it is put back as brightness only
 * (`keep`, less of it in the shadows: `quiet`), below the start more of it and at 0 all of it, above the start less,
 * and from 25 past the start none, the network told of more noise than there is the further it goes.
 * @param {number} dial 0 to 100 @param {number} start @returns {{ smooth: number, keep: number, quiet: number }} */
export function dialled(dial, start) {
  const up = Math.max(0, dial - start), down = start > 0 ? Math.max(0, start - dial) / start : 0;
  return { smooth: 1 + up / 60, keep: down > 0 ? KEEP + (1 - KEEP) * down : KEEP * Math.max(0, 1 - up / 25), quiet: QUIET * (1 - down) };
}
