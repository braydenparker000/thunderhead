// @ts-check
// The colour editor's maths (docs/design/EDITOR-ARCHITECTURE.md §2.2 ColorRange, §6 "Color editor advanced", "Skin tone"):
// how much a colour belongs to a picked range. A range is centred on a picked colour in Oklab (a, b); `width` (0..100)
// opens its hue span either side of the centre, `smooth` (0..100) is the share of that span that fades out rather than
// cuts; colours near grey belong to no range (their hue means nothing). The same function drives the "view selected
// range" mask here and is the reference WP3's kernel (graph/wgsl/ranges.js) is tested against. Pure: Node tests run it.

/** sRGB (0..1, display) to linear. @param {number} c */
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** Oklab of a display sRGB colour (Björn Ottosson's matrices). @param {number[]} rgb 0..1 @returns {[number, number, number]} */
export function toOklab(rgb) {
  const r = lin(rgb[0]), g = lin(rgb[1]), b = lin(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** Hue angle in degrees (0..360) of Oklab a, b. @param {number} a @param {number} b */
export const hueOf = (a, b) => ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
/** The shortest distance between two hues, 0..180. @param {number} x @param {number} y */
export const hueDistance = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };
/** Half the hue span a width opens (degrees): 6° at 0, 96° at 100. @param {number} width */
export const spanOf = (width) => 6 + Math.max(0, Math.min(100, width)) * 0.9;
const smoothstep = (/** @type {number} */ t) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };
/** Below this chroma a colour is grey: it belongs to no range; full membership from GREY_FULL. */
export const GREY = 0.012, GREY_FULL = 0.04;

/** How much the colour (Oklab a, b, optional L) belongs to a range, 0..1 (matches graph/wgsl/extras.js rangeW).
 * @param {{ center: number[], width: number, smooth: number, lWidth?: number, cWidth?: number }} r @param {number} a @param {number} b @param {number} [L] */
export function rangeWeight(r, a, b, L) {
  const span = spanOf(r.width), core = span * (1 - Math.max(0, Math.min(100, r.smooth)) / 100);
  const d = hueDistance(hueOf(a, b), hueOf(r.center[0], r.center[1]));
  const hw = d <= core ? 1 : d >= span ? 0 : smoothstep((span - d) / Math.max(1e-6, span - core));
  const ch = Math.hypot(a, b);
  let w = hw * smoothstep((ch - GREY) / (GREY_FULL - GREY));
  const lW = r.lWidth ?? 100, cW = r.cWidth ?? 100;
  if (lW < 99.5 && typeof L === 'number') {
    const L0 = typeof r.center[2] === 'number' ? r.center[2] : 0.65;
    const lSpan = 0.04 + (Math.max(0, lW) / 100) * 0.50;
    const dl = Math.abs(L - L0);
    w *= 1 - smoothstep((dl - lSpan * 0.45) / Math.max(1e-4, lSpan * 0.55));
  }
  if (cW < 99.5) {
    const c0 = Math.hypot(r.center[0] || 0, r.center[1] || 0);
    const cSpan = 0.015 + (Math.max(0, cW) / 100) * 0.22;
    const dc = Math.abs(ch - c0);
    w *= 1 - smoothstep((dc - cSpan * 0.45) / Math.max(1e-4, cSpan * 0.55));
  }
  return w;
}
/** A new range for a picked colour (the colour editor's picker). @param {number[]} rgb display sRGB 0..1 @param {string} id */
export function rangeFor(rgb, id) {
  const [L, a, b] = toOklab(rgb);
  return { id, center: [+a.toFixed(5), +b.toFixed(5), +L.toFixed(5)], width: 30, smooth: 50, lWidth: 100, cWidth: 100, h: 0, s: 0, l: 0 };
}
/** A picked colour as a CSS colour (the range's chip). @param {number[]} center Oklab a, b (+ optional L) @param {number} [L] */
export function swatchOf(center, L = typeof center[2] === 'number' ? center[2] : 0.7) {
  const [a, b] = center;
  const l = L + 0.3963377774 * a + 0.2158037573 * b, m = L - 0.1055613458 * a - 0.0638541728 * b, s = L - 0.0894841775 * a - 1.291485548 * b;
  const [l3, m3, s3] = [l ** 3, m ** 3, s ** 3];
  const lr = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3, lg = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3, lb = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;
  const g = (/** @type {number} */ c) => Math.round(255 * Math.max(0, Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));
  return `rgb(${g(lr)} ${g(lg)} ${g(lb)})`;
}
/** The mask of a range over a picture (the "view selected range" toggle): what belongs keeps its colour, the rest goes
 * grey and darker, so the selection reads at a glance. Returns new pixels. @param {ImageData} im @param {{ center: number[], width: number, smooth: number, lWidth?: number, cWidth?: number }} r */
export function rangeView(im, r) {
  const out = new ImageData(im.width, im.height), s = im.data, o = out.data;
  for (let i = 0; i < s.length; i += 4) {
    const rgb = [s[i] / 255, s[i + 1] / 255, s[i + 2] / 255], [L, a, b] = toOklab(rgb), w = rangeWeight(r, a, b, L);
    const y = 0.2126 * s[i] + 0.7152 * s[i + 1] + 0.0722 * s[i + 2], grey = y * 0.35 + 20;
    o[i] = grey + (s[i] - grey) * w; o[i + 1] = grey + (s[i + 1] - grey) * w; o[i + 2] = grey + (s[i + 2] - grey) * w; o[i + 3] = 255;
  }
  return out;
}
