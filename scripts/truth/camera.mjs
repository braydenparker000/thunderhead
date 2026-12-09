#!/usr/bin/env node
// Colour and geometry against the camera's own JPEG (docs/engineering/TRUTH.md): the fitted view render.mjs read from the
// editor (as the editor opens the photo: the shot's film simulation where a profile for it is present, else the engine's
// own) against the JPEG the camera embedded in the RAF (or one beside it, --jpeg). Colour: both taken to the same grid
// and compared in CIELAB by the engine's own check (frontend/lab/engine/compare.js: the brightness gap in stops, then mean
// ΔE2000 once it is taken out), with the 95th percentile added. Geometry: blocks of the two pictures lined up by
// cross-correlation (frontend/lab/selftest/metrics.js `align`), each block's shift split into its radial and tangential
// parts, a radial model r' = r (1 + k r²) fitted, and the residual left after it (lens correction disagreeing shows as k
// and as radial residual; a crop or scale mismatch as a constant).
//
//   node scripts/truth/camera.mjs --render <render>/<label> --raf <file> [--jpeg <file>] [--out <summary.json>]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compare } from '../../frontend/lab/engine/compare.js';
import { align, crop } from '../../frontend/lab/selftest/metrics.js';

const loadSharp = async () => (await import('sharp')).default;
const args = process.argv.slice(2), opt = (/** @type {string} */ k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };

/** The camera's JPEG inside a RAF: its offset and length at bytes 84 and 88, big-endian (as the editor's store reads it). @param {Buffer} raf */
export const embedded = (raf) => { const off = raf.readUInt32BE(84), len = raf.readUInt32BE(88); return raf.subarray(off, off + len); };

const lin = (/** @type {number} */ v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lab = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b, k = 1) => {
  const R = lin(r) * k, G = lin(g) * k, B = lin(b) * k, f = (/** @type {number} */ t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
};
/** CIEDE2000 (as compare.js computes it; there it is not exported). @param {number[]} p @param {number[]} q */
function de2000([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180, Cm = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2, G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7))), a1p = a1 * (1 + G), a2p = a2 * (1 + G);
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2), h = (/** @type {number} */ x, /** @type {number} */ y) => { const t = Math.atan2(y, x) / rad; return t < 0 ? t + 360 : t; };
  const h1 = h(a1p, b1), h2 = h(a2p, b2), dL = L2 - L1, dC = C2p - C1p;
  let dh = h2 - h1; if (C1p * C2p === 0) dh = 0; else if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * rad), Lm = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2;
  let hm = h1 + h2; if (C1p * C2p !== 0) hm = Math.abs(h1 - h2) > 180 ? (h1 + h2 + (h1 + h2 < 360 ? 360 : -360)) / 2 : (h1 + h2) / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2), SC = 1 + 0.045 * Cmp, SH = 1 + 0.015 * Cmp * T;
  const RT = -2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}
/** A picture at w × h, RGBA bytes. @param {Buffer | string} src @param {number} w @param {number} h */
const at = async (src, w, h) => { const sharp = await loadSharp(); const { data } = await sharp(src).rotate().resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return new Uint8ClampedArray(data); };

/** Colour: compare.js's midtone grid check, plus p95 including non-co-clipped highlights and highlight ceiling stats. @param {Uint8ClampedArray} ours @param {Uint8ClampedArray} cam */
export function colour(ours, cam) {
  const c = compare(ours, cam), k = 2 ** c.ev, d = [], hi = [];
  let hiOursMax = 0, hiCamMax = 0;
  for (let i = 0; i < ours.length; i += 4) {
    const y = (/** @type {Uint8ClampedArray} */ p) => 0.2126 * lin(p[i]) + 0.7152 * lin(p[i + 1]) + 0.0722 * lin(p[i + 2]);
    const yo = y(ours), yc = y(cam);
    if (yo > 0.01 && yc > 0.01 && !(yo >= 0.995 && yc >= 0.995)) {
      const e = de2000(lab(ours[i], ours[i + 1], ours[i + 2], k), lab(cam[i], cam[i + 1], cam[i + 2]));
      d.push(e);
      if (yo >= 0.9 || yc >= 0.9) {
        hi.push(e);
        hiOursMax = Math.max(hiOursMax, ours[i], ours[i + 1], ours[i + 2]);
        hiCamMax = Math.max(hiCamMax, cam[i], cam[i + 1], cam[i + 2]);
      }
    }
  }
  d.sort((a, b) => a - b);
  return {
    ev: +c.ev.toFixed(3), mean: +c.mean.toFixed(2), p90: +c.p90.toFixed(2), p95: +(d[Math.floor(d.length * 0.95)] || 0).toFixed(2), n: c.n,
    ...(hi.length ? { hiMean: +(hi.reduce((a, b) => a + b, 0) / hi.length).toFixed(2), hiOursMax, hiCamMax, hiN: hi.length } : {}),
  };
}

/** Geometry: 9 × 6 blocks lined up, their shifts split radially, r' = r (1 + k r²) fitted (r in shares of the half-diagonal).
 * @param {Uint8ClampedArray} a ours @param {Uint8ClampedArray} b the camera's, both w × h */
export function geometry(a, b, w, h) {
  const A = { data: a, width: w, height: h }, B = { data: b, width: w, height: h }, s = Math.floor(Math.min(w / 9, h / 6)), D = Math.hypot(w, h) / 2, pts = [];
  for (let j = 0; j < 6; j++) for (let i = 0; i < 9; i++) {
    const x = Math.round((i + 0.5) * (w / 9) - s / 2), y = Math.round((j + 0.5) * (h / 6) - s / 2), m = 12;
    if (x < m || y < m || x + s + m > w || y + s + m > h) continue;
    const g = align(crop(A, x, y, s, s), crop(B, x - m, y - m, s + 2 * m, s + 2 * m), m, m, m);   // where block (x, y) of ours lies in the camera's
    if (g.ncc < 0.4) continue;
    const cx = x + s / 2 - w / 2, cy = y + s / 2 - h / 2, r = Math.hypot(cx, cy) || 1, dx = g.dx - m, dy = g.dy - m;
    pts.push({ r: r / D, radial: (dx * cx + dy * cy) / r, tangential: (-dx * cy + dy * cx) / r, ncc: g.ncc });
  }
  // least squares of radial = c + k·r³ (c: a scale or crop offset; k: the distortion they disagree by), in pixels of this size
  let s11 = 0, s12 = 0, s22 = 0, t1 = 0, t2 = 0;
  for (const p of pts) { const u = p.r * D, v = p.r ** 3 * D; s11 += u * u; s12 += u * v; s22 += v * v; t1 += u * p.radial; t2 += v * p.radial; }
  const det = s11 * s22 - s12 * s12, scale = det ? (t1 * s22 - t2 * s12) / det : 0, k = det ? (s11 * t2 - s12 * t1) / det : 0;
  const res = pts.map((p) => Math.abs(p.radial - (scale * p.r * D + k * p.r ** 3 * D))).sort((x, y) => x - y), tan = pts.map((p) => Math.abs(p.tangential)).sort((x, y) => x - y);
  return { blocks: pts.length, scale: +scale.toFixed(5), k: +k.toFixed(5), residualMedianPx: +(res[res.length >> 1] || 0).toFixed(2), residualMaxPx: +(res[res.length - 1] || 0).toFixed(2), tangentialMedianPx: +(tan[tan.length >> 1] || 0).toFixed(2), width: w };
}

async function main() {
  const sharp = await loadSharp();
  const dir = resolve(opt('render')), m = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8')), fit = `${dir}/fitted.png`;
  const jpeg = opt('jpeg') ? readFileSync(resolve(opt('jpeg'))) : embedded(readFileSync(resolve(opt('raf'))));
  const meta = await sharp(fit).metadata(), w = /** @type {number} */ (meta.width), h = /** @type {number} */ (meta.height), cam = await sharp(jpeg).rotate().metadata();
  const out = { render: m.label, jpeg: opt('jpeg') ? 'beside' : 'embedded', camera: [cam.width, cam.height], fitted: [w, h], edit: m.edit || {},
    colour: colour(await at(fit, 96, 64), await at(jpeg, 96, 64)), colourFine: colour(await at(fit, 288, 192), await at(jpeg, 288, 192)), geometry: geometry(await at(fit, w, h), await at(jpeg, w, h), w, h) };
  console.log(JSON.stringify(out));
  if (opt('out')) writeFileSync(resolve(opt('out')), JSON.stringify(out, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
