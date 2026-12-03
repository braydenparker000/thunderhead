// @ts-check
// The live HDR preview (Settings › Rendering › HDR preview, `render.hdrPreview`, off by default; 2026-12-03): on a screen
// that says it is HDR (`(dynamic-range: high)`), the photo's view is shown as an Ultra HDR viewer shows the exported JPEG
// (app/hdr.js): the SDR picture the view already makes, lifted by the gain map hdr.js's own `gainMap` makes from it and the
// HDR rendition of the same request (`output.hdr`, graph/nodes/develop.js HDR_STOPS), applied as Ultra HDR v1 says a
// display applies it:
//   linear out = (linear SDR + OffsetSDR) × 2^(recovery × GainMapMax × weight) − OffsetHDR   (per channel; offsets 1/64)
//   weight = clamp(log2(headroom) / GainMapMax, 0, 1)   (HDRCapacityMin 0, HDRCapacityMax = GainMapMax, as hdr.js writes)
// with the recovery read back from the gain map's own 8-bit codes, so the view and the file agree to the code. The result
// is extended-range sRGB (the sRGB curve carried past 1), what a WebGPU canvas of `rgba16float` with
// `toneMapping: { mode: 'extended' }` takes; graph/present-hdr.js puts it there, and falls back to the SDR view, silently,
// where the browser or the screen cannot. The engine never imports this: graph-draw.js hands it to the viewport.
// Pure: Node tests check it against hdr.js.
import { gainMap, STOPS } from './hdr.js';

const OFF = 1 / 64;
const dec = (/** @type {number} */ v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const LIN = Float32Array.from({ length: 256 }, (_, i) => dec(i));
/** The sRGB curve, carried on past 1 (extended sRGB). @param {number} x linear */
export const encode = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

/** The weight an Ultra HDR display gives the gain map at a headroom (its peak over SDR white, linear). @param {number} headroom @param {number} max GainMapMax, log2 */
export const weightOf = (headroom, max) => Math.max(0, Math.min(1, Math.log2(Math.max(1, headroom)) / Math.max(1e-6, max)));

/** The extended-range picture an Ultra HDR display shows for an SDR picture and its HDR rendition (RGBA, 8-bit,
 * sRGB-encoded, the same size; `hdr` null: no gain, the SDR picture as it is), as RGBA floats in extended sRGB.
 * @param {{ data: ArrayLike<number>, width: number, height: number }} sdr @param {{ data: ArrayLike<number>, width: number, height: number } | null} hdr
 * @param {number} [headroom] the screen's (default: all the file holds, 2^STOPS) @returns {Float32Array} */
export function extendedOf(sdr, hdr, headroom = 2 ** STOPS) {
  const n = sdr.width * sdr.height, out = new Float32Array(n * 4);
  const g = hdr ? gainMap(sdr, hdr) : null, k = g ? (g.max * weightOf(headroom, g.max)) / 255 : 0;
  for (let i = 0; i < n; i++) {
    const m = g ? 2 ** (g.data[i] * k) : 1;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = encode((LIN[sdr.data[i * 4 + c]] + OFF) * m - OFF);
    out[i * 4 + 3] = 1;
  }
  return out;
}

/** Whether this screen and browser can show the HDR preview: the screen says HDR, WebGPU's canvas is there. (Whether
 * the canvas takes extended range is known only once it is configured: graph/present-hdr.js falls back there.) */
export const screenIsHdr = () => typeof matchMedia === 'function' && matchMedia('(dynamic-range: high)').matches && typeof (/** @type {any} */ (globalThis).GPUCanvasContext) !== 'undefined';

/** What the viewport is handed while the preview is on (graph/present.js `opts.hdr`): the mapping of a layer's words. */
export const mapper = Object.freeze({
  /** @param {Uint32Array} sdr the view's rgba8 words @param {Uint32Array | null} hdr the HDR rendition's, same rectangle @param {number} w @param {number} h */
  map: (sdr, hdr, w, h) => extendedOf({ data: new Uint8Array(sdr.buffer, sdr.byteOffset, w * h * 4), width: w, height: h }, hdr && { data: new Uint8Array(hdr.buffer, hdr.byteOffset, w * h * 4), width: w, height: h }),
});
