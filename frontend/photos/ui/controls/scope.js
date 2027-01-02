// @ts-check
// The photo's histogram as Photos draws it (the corner of the photo, behind the curve, the levels; the finished look,
// 2027-01-02): each colour laid over the others as light is, the light itself as a fine line. Pure drawing on a canvas.

/** A histogram ready to draw: 86 places of each colour and of the light, 0..1, smoothed; and the share of the photo's values lost
 * at either end, in percent. @typedef {{ r: number[], g: number[], b: number[], l: number[], lo: number, hi: number }} Scope */
const PLACES = 86;
/** @param {{ r: ArrayLike<number>, g: ArrayLike<number>, b: ArrayLike<number>, l?: ArrayLike<number> } | null | undefined} hg 256 bins of each @returns {Scope | null} */
export function scopeOf(hg) {
  if (!hg) return null;
  const lum = hg.l || Array.from({ length: 256 }, (_, i) => hg.r[i] * 0.2126 + hg.g[i] * 0.7152 + hg.b[i] * 0.0722);
  const fold = (/** @type {ArrayLike<number>} */ a) => { const o = new Array(PLACES).fill(0); for (let i = 0; i < 256; i++) o[Math.min(PLACES - 1, Math.floor((i * PLACES) / 256))] += a[i]; return o.map((v, i) => { const at = (/** @type {number} */ k) => o[i + k] ?? v; return (at(-2) + 3 * at(-1) + 4 * v + 3 * at(1) + at(2)) / 12; }); };
  const all = [hg.r, hg.g, hg.b, lum].map(fold), top = all.flat().sort((a, b) => b - a)[14] || 1;   // (not the very highest: a blown sky would flatten all the rest)
  const [r, g, b, l] = all.map((a) => a.map((v) => Math.min(1, Math.pow(v / top, 0.62))));
  const sum = (/** @type {ArrayLike<number>} */ a) => { let s = 0; for (let i = 0; i < 256; i++) s += a[i]; return s || 1; };
  const end = (/** @type {number[]} */ at) => Math.max(...[hg.r, hg.g, hg.b].map((a) => at.reduce((s, i) => s + a[i], 0) / sum(a))) * 100;
  return { r, g, b, l, lo: end([0, 1]), hi: end([254, 255]) };
}
export const SCOPE_INK = /** @type {Record<string, string>} */ ({ r: '255,92,78', g: '88,214,128', b: '92,150,255', l: '255,255,255' });

/** A line (or a hill) through places. @param {CanvasRenderingContext2D} x @param {number[]} a @param {number} X @param {number} Y the floor @param {number} W @param {number} H @param {boolean} [open] */
export function hill(x, a, X, Y, W, H, open) {
  x.beginPath();
  if (!open) x.moveTo(X, Y);
  a.forEach((v, i) => x[open && !i ? 'moveTo' : 'lineTo'](X + (i / (a.length - 1)) * W, Y - v * H));
  if (!open) { x.lineTo(X + W, Y); x.closePath(); }
}
/** @param {CanvasRenderingContext2D} x @param {Scope} g @param {number} X @param {number} Y @param {number} W @param {number} H @param {{ fill?: number, line?: number, light?: boolean }} [o] */
export function drawScope(x, g, X, Y, W, H, { fill = 0.3, line = 0.85, light = true } = {}) {
  x.save(); x.globalCompositeOperation = 'lighter';
  for (const k of /** @type {const} */ (['r', 'g', 'b'])) {
    hill(x, g[k], X, Y, W, H); x.fillStyle = `rgba(${SCOPE_INK[k]},${fill})`; x.fill();
    if (line) { hill(x, g[k], X, Y, W, H, true); x.strokeStyle = `rgba(${SCOPE_INK[k]},${line})`; x.lineWidth = 0.8; x.stroke(); }
  }
  x.restore();
  if (light) { hill(x, g.l, X, Y, W, H, true); x.strokeStyle = 'rgba(255,255,255,.92)'; x.lineWidth = 1; x.lineJoin = 'round'; x.stroke(); }
}
/** A canvas made ready for a drawing of w × h CSS pixels. @param {HTMLCanvasElement} c @param {number} w @param {number} h @returns {CanvasRenderingContext2D} */
export function sheet(c, w, h) {
  const q = Math.min(3, globalThis.devicePixelRatio || 1), W = Math.max(1, Math.round(w * q)), H = Math.max(1, Math.round(h * q));
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  x.setTransform(W / w, 0, 0, H / h, 0, 0); x.clearRect(0, 0, w, h);
  return x;
}
