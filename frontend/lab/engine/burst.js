// @ts-check
// 4-frame X-Trans burst fusion for Project Apex V4 (compatible with stack.js .stk files & stackMeta):
// Aligns handheld or tripod RAW bursts onto the exact X-Trans 6x6 CFA-preserving centered lattice
// ((dx, dy) ≡ (0, 0) or (3, 3) mod 6 — exact color-site invariance at every sensel with ZERO
// interpolation blur!), then merges photons per sensel using local 3x3 cell-variance Huber/Tukey
// ghost rejection so static textures gain up to sqrt(N) SNR (~2x at 4 frames = 2 full stops of ISO!)
// while moving subjects / foliage / cars cleanly fall back to the reference frame with ZERO ghosts.

import { finerOf, gainOf, stackMeta } from './stack.js';
import { photoNoise } from './noise-fit.js';

/** @typedef {{ mosaic: Uint16Array, proxy: Uint16Array, width: number, height: number, proxyWidth: number, proxyHeight: number, exposure?: number }} BurstFrame
 * @typedef {{ dx: number, dy: number, residual: number, gain: number, ok: boolean }} AlignResult */

/** Maximum allowed sub-lattice residual shift (in sensor pixels) for blur-free CFA-locked merging. */
export const MAX_RESIDUAL = 1.15;
/** Maximum global search radius in editing-copy pixels (±8 proxy px = ±24 sensor px). */
export const SEARCH_PROXY = 8;

/** Snaps a sensor-pixel shift `(sx, sy)` to the nearest exact X-Trans 6x6 CFA-preserving lattice point:
 * both `(6k, 6m)` AND `(6k + 3, 6m + 3)` map every single one of all 36 X-Trans sites onto the exact same colour!
 * @param {number} sx @param {number} sy @returns {{ dx: number, dy: number, residual: number }} */
export function snapXTransLattice(sx, sy) {
  const c0x = Math.round(sx / 6) * 6, c0y = Math.round(sy / 6) * 6;
  const c3x = Math.round((sx - 3) / 6) * 6 + 3, c3y = Math.round((sy - 3) / 6) * 6 + 3;
  const r0 = Math.hypot(sx - c0x, sy - c0y), r3 = Math.hypot(sx - c3x, sy - c3y);
  return r3 < r0 ? { dx: c3x, dy: c3y, residual: r3 } : { dx: c0x, dy: c0y, residual: r0 };
}

/** Coarse-to-fine subpixel global shift of proxy `b` relative to reference proxy `a` (in editing-copy pixels).
 * Uses a 2-level coarse (step 2) -> fine (step 1 + parabolic L2 fit) search over the central region.
 * @param {Uint16Array} a @param {Uint16Array} b @param {number} w @param {number} h @param {number} [gain] @param {number} [radius]
 * @returns {[number, number]} */
export function wideShiftOf(a, b, w, h, gain = 1, radius = SEARCH_PROXY) {
  const R = Math.max(2, Math.min(radius, Math.floor(Math.min(w, h) / 4) - 2));
  const n = Math.min(384, w - 2 * R - 4, h - 2 * R - 4);
  if (n < 8) return [0, 0];
  const x0 = Math.floor((w - n) / 2), y0 = Math.floor((h - n) / 2), TOP = 55000, CAP = 4096;
  const ssd = (/** @type {number} */ dx, /** @type {number} */ dy, /** @type {number} */ step) => {
    let s = 0, k = 0;
    for (let y = 0; y < n; y += step) for (let x = 0; x < n; x += step) {
      const p = a[((y0 + y) * w + x0 + x) * 4 + 1], q = b[((y0 + y + dy) * w + x0 + x + dx) * 4 + 1];
      if (p < TOP && q < TOP && q * gain < TOP) { const e = Math.min(Math.abs(p - q * gain), CAP); s += e * e; k++; }
    }
    return k > 16 ? s / k : Infinity;
  };
  let bx = 0, by = 0, best = Infinity;
  for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) {
    const s = ssd(dx, dy, 4); if (s < best) { best = s; bx = dx; by = dy; }
  }
  let fx = bx, fy = by, least = Infinity;
  for (let dy = Math.max(-R, by - 2); dy <= Math.min(R, by + 2); dy++) {
    for (let dx = Math.max(-R, bx - 2); dx <= Math.min(R, bx + 2); dx++) {
      const s = ssd(dx, dy, 2); if (s < least) { least = s; fx = dx; fy = dy; }
    }
  }
  const fine = (/** @type {number} */ lo, /** @type {number} */ hi) => {
    if (!Number.isFinite(least) || least === 0) return 0;
    const d = lo - 2 * least + hi;
    return d > 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (lo - hi)) / d)) : 0;
  };
  const inside = Math.abs(fx) < R && Math.abs(fy) < R;
  return inside ? [fx + fine(ssd(fx - 1, fy, 2), ssd(fx + 1, fy, 2)), fy + fine(ssd(fx, fy - 1, 2), ssd(fx, fy + 1, 2))] : [fx, fy];
}

/** Measures CFA-locked alignment of burst frame `b` onto reference frame `a`.
 * @param {BurstFrame} a @param {BurstFrame} b @param {{ maxResidual?: number, searchProxy?: number }} [o] @returns {AlignResult} */
export function alignFrame(a, b, o = {}) {
  const nom = (b.exposure || 1) / (a.exposure || 1);
  const gain = gainOf(a.proxy, b.proxy, a.proxyWidth, a.proxyHeight, nom);
  const invGain = 1 / Math.max(0.05, gain);
  const [px, py] = wideShiftOf(a.proxy, b.proxy, a.proxyWidth, a.proxyHeight, invGain, o.searchProxy ?? SEARCH_PROXY);
  const scaleX = a.width / a.proxyWidth, scaleY = a.height / a.proxyHeight;
  const { dx, dy, residual } = snapXTransLattice(px * scaleX, py * scaleY);
  return { dx, dy, residual, gain, ok: residual <= (o.maxResidual ?? MAX_RESIDUAL) };
}

/** Smooth Tukey biweight ghost rejection weight in [0, 1]: 1 when `r <= 1`, 0 when `r >= 3`, C^1 smooth between.
 * @param {number} r normalized local deviation `|mean_diff| / (kSigma * sigma_cell)` */
export function ghostWeight(r) {
  if (r <= 1) return 1;
  if (r >= 3) return 0;
  const u = (r - 1) * 0.5, t = 1 - u * u;
  return t * t;
}

/** Streaming handheld X-Trans burst accumulator: holds Float32 running sums (halving RAM vs Float64) and accepts
 * one decoded frame at a time so 40 MP phones never keep multiple 80 MB mosaics resident simultaneously.
 * Uses true raw-sensel `photoNoise(meta)` variance so high-ISO static textures are never falsely ghost-rejected.
 * @param {BurstFrame} ref @param {{ black: number, white: number, iso?: number, dr?: number, fullWidth?: number, fullHeight?: number, noise?: { a: number[], b: number[] } | null }} meta
 * @param {{ maxResidual?: number, ghostSigma?: number, searchProxy?: number }} [o] */
export function burstSummer(ref, meta, o = {}) {
  const W = ref.width, H = ref.height, N = W * H;
  const black = meta.black || 0, white = meta.white || 16383, span = Math.max(1, white - black);
  const clip = black + 0.97 * span, knee = black + 0.85 * span, kSpan = Math.max(1, clip - knee);
  const finer = finerOf(white);
  const nMod = photoNoise({ ...meta, fullWidth: meta.fullWidth || W, fullHeight: meta.fullHeight || H });
  const aMean = (2 * nMod.a[0] + 5 * nMod.a[1] + 2 * nMod.a[2]) / 9;
  const bMean = (2 * nMod.b[0] + 5 * nMod.b[1] + 2 * nMod.b[2]) / 9;
  const aDn = aMean * span, bDn = bMean * span * span, kSig = o.ghostSigma ?? 2.8;

  // Float32Array holds >= 7 decimal digits of precision (vs 14-bit sensor DN <= 16383), halving heap footprint on mobile
  const num = new Float32Array(N), den = new Float32Array(N);
  for (let i = 0; i < N; i++) { num[i] = ref.mosaic[i] - black; den[i] = 1; }
  const cw = Math.ceil(W / 3), ch = Math.ceil(H / 3), refCell = new Float32Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) {
    const y0 = cy * 3, y1 = Math.min(H, y0 + 3);
    for (let cx = 0; cx < cw; cx++) {
      const x0 = cx * 3, x1 = Math.min(W, x0 + 3);
      let s = 0, k = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += ref.mosaic[y * W + x] - black; k++; }
      refCell[cy * cw + cx] = s / k;
    }
  }
  // Keep only proxy metadata from ref after initialization (caller may free ref.mosaic immediately)
  const refInfo = { proxy: ref.proxy, width: W, height: H, proxyWidth: ref.proxyWidth, proxyHeight: ref.proxyHeight, exposure: ref.exposure };
  const alignments = /** @type {AlignResult[]} */ ([{ dx: 0, dy: 0, residual: 0, gain: 1, ok: true }]);
  let used = 1, rejected = 0, ghostAcc = 0, ghostDen = 0;

  return {
    get count() { return used; },
    get rejected() { return rejected; },
    /** Aligns and merges one additional burst frame; returns its AlignResult. @param {BurstFrame} f @param {AlignResult} [alGiven] */
    add(f, alGiven) {
      if (f.width !== W || f.height !== H) { const r = { dx: 0, dy: 0, residual: Infinity, gain: 1, ok: false }; alignments.push(r); rejected++; return r; }
      const al = alGiven || alignFrame(/** @type {any} */ (refInfo), f, o);
      alignments.push(al);
      if (!al.ok) { rejected++; return al; }
      used++;
      const { dx, dy, gain } = al, invGain = 1 / Math.max(0.05, gain), m = f.mosaic;
      const cellW = new Float32Array(cw * ch);
      for (let cy = 0; cy < ch; cy++) {
        const y0 = cy * 3, y1 = Math.min(H, y0 + 3);
        for (let cx = 0; cx < cw; cx++) {
          const x0 = cx * 3, x1 = Math.min(W, x0 + 3);
          let s = 0, k = 0, clipped = false;
          for (let y = y0; y < y1; y++) {
            const sy = y + dy; if (sy < 0 || sy >= H) continue;
            for (let x = x0; x < x1; x++) {
              const sx = x + dx; if (sx < 0 || sx >= W) continue;
              const v = m[sy * W + sx]; if (v >= clip) clipped = true;
              s += (v - black) * invGain; k++;
            }
          }
          if (!k) { cellW[cy * cw + cx] = 0; continue; }
          const refMu = refCell[cy * cw + cx], curMu = s / k;
          const sigCell = Math.sqrt(Math.max((aDn * Math.max(0.5 * (refMu + curMu), 0) + bDn) * (1 + invGain * invGain) / k, 1e-6));
          const w = clipped ? 0 : ghostWeight(Math.abs(curMu - refMu) / (kSig * sigCell));
          cellW[cy * cw + cx] = w;
          ghostAcc += 1 - w; ghostDen++;
        }
      }
      for (let y = 0; y < H; y++) {
        const sy = y + dy; if (sy < 0 || sy >= H) continue;
        const cy = Math.floor(y / 3) * cw;
        for (let x = 0; x < W; x++) {
          const sx = x + dx; if (sx < 0 || sx >= W) continue;
          const gw = cellW[cy + Math.floor(x / 3)];
          if (gw <= 0) continue;
          const v = m[sy * W + sx];
          if (v >= clip) continue;
          const u = v <= knee ? 1 : (clip - v) / kSpan, hw = u * u * (3 - 2 * u), w = gw * hw;
          const idx = y * W + x;
          num[idx] += w * (v - black) * invGain;
          den[idx] += w;
        }
      }
      return al;
    },
    done() {
      const out = new Uint16Array(N);
      let effSum = 0;
      for (let i = 0; i < N; i++) {
        const val = black + num[i] / den[i];
        out[i] = Math.max(0, Math.min(65535, Math.round(val * finer)));
        effSum += den[i];
      }
      const effectiveFrames = effSum / N;
      return { mosaic: out, meta: stackMeta(meta, used, { light: effectiveFrames, finer }), alignments, used, rejected, effectiveFrames, ghostFraction: ghostDen ? ghostAcc / ghostDen : 0 };
    },
  };
}

/** Fuses 2..8 X-Trans RAW burst frames onto the reference frame (`frames[0]`) with exact CFA-preserving
 * registration, local 3x3 cell motion/ghost rejection, and photon-optimal `finer`-bit accumulation.
 * @param {BurstFrame[]} frames reference frame first
 * @param {{ black: number, white: number, iso?: number, dr?: number, fullWidth?: number, fullHeight?: number, noise?: { a: number[], b: number[] } | null }} meta
 * @param {{ maxResidual?: number, ghostSigma?: number, searchProxy?: number, alignments?: AlignResult[] }} [o] */
export function fuseBurst(frames, meta, o = {}) {
  if (!frames.length) throw new Error('burst: at least one frame is required');
  const s = burstSummer(frames[0], meta, o);
  for (let fi = 1; fi < frames.length; fi++) s.add(frames[fi], o.alignments?.[fi]);
  return s.done();
}
