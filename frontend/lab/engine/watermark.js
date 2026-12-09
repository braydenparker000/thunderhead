// @ts-check
// Streaming 16-bit export watermark writer wrapper: rasterizes crisp translucent text (with a subtle drop shadow so it
// stays legible on both bright snow and dark shadows) once onto a small OffscreenCanvas, then alpha-blends only the
// rows intersecting its bounding box as 16-bit RGB bands pass through to files.js. Zero overhead on all other rows.

/** @typedef {{ text: string, pos?: 'br' | 'bl' | 'tr' | 'tl' | 'c', opacity?: number, scale?: number }} WatermarkSpec */
/** @typedef {{ data: Uint8ClampedArray, width: number, height: number }} Stamp */

/** Computes the watermark's top-left pixel placement inside a `w × h` output image.
 * @param {number} w @param {number} h @param {number} sw @param {number} sh @param {WatermarkSpec['pos']} [pos] */
export function watermarkRect(w, h, sw, sh, pos = 'br') {
  const pad = Math.max(8, Math.round(Math.min(w, h) * 0.03));
  const x = pos === 'bl' || pos === 'tl' ? pad : pos === 'c' ? Math.round((w - sw) / 2) : Math.max(0, w - sw - pad);
  const y = pos === 'tl' || pos === 'tr' ? pad : pos === 'c' ? Math.round((h - sh) / 2) : Math.max(0, h - sh - pad);
  return { x: Math.max(0, Math.min(w - sw, x)), y: Math.max(0, Math.min(h - sh, y)) };
}

/** Rasterizes the watermark text onto a compact OffscreenCanvas (bounded to the text box, never the full 40 MP frame).
 * Returns null if OffscreenCanvas is unavailable or the text is empty. @param {number} w @param {number} h @param {WatermarkSpec} wm @returns {Stamp | null} */
export function rasterizeWatermark(w, h, wm) {
  const text = String(wm?.text || '').trim().slice(0, 80);
  if (!text || typeof OffscreenCanvas !== 'function') return null;
  const pct = Math.max(1, Math.min(10, Number(wm.scale) || 3)) / 100;
  const px = Math.max(12, Math.min(260, Math.round(Math.min(w, h) * pct)));
  const font = `600 ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const pad = Math.ceil(px * 0.35);
  const probe = new OffscreenCanvas(16, 16).getContext('2d');
  if (!probe) return null;
  probe.font = font;
  const met = probe.measureText(text);
  const sw = Math.min(w, Math.max(16, Math.ceil(met.width) + pad * 2));
  const sh = Math.min(h, Math.max(16, Math.ceil(px * 1.4) + pad * 2));
  const c = new OffscreenCanvas(sw, sh), ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = Math.max(2, px * 0.14);
  ctx.shadowOffsetY = Math.max(1, px * 0.04);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, pad, sh / 2, sw - pad * 2);
  const im = ctx.getImageData(0, 0, sw, sh);
  return { data: im.data, width: sw, height: sh };
}

/** Alpha-blends a single stamp row `sy` into 16-bit RGB band `px` at row `r` and column `x0`.
 * @param {Uint16Array} px @param {number} w @param {number} r @param {Stamp} stamp @param {number} x0 @param {number} sy @param {number} opacity 0..1 */
export function blendWatermarkRow(px, w, r, stamp, x0, sy, opacity) {
  const rowOff = r * w * 3, sOff = sy * stamp.width * 4, n = Math.min(stamp.width, w - x0);
  for (let x = 0; x < n; x++) {
    const a = (stamp.data[sOff + x * 4 + 3] / 255) * opacity;
    if (a <= 0) continue;
    const inv = 1 - a, o = rowOff + (x0 + x) * 3;
    const sr = stamp.data[sOff + x * 4] * 257, sg = stamp.data[sOff + x * 4 + 1] * 257, sb = stamp.data[sOff + x * 4 + 2] * 257;
    px[o] = Math.round(px[o] * inv + sr * a);
    px[o + 1] = Math.round(px[o + 1] * inv + sg * a);
    px[o + 2] = Math.round(px[o + 2] * inv + sb * a);
  }
}

/** Wraps a `files.js` Writer to composite `wm` onto exported 16-bit RGB rows on the fly.
 * @param {import('./files.js').Writer} out @param {number} w @param {number} h @param {WatermarkSpec} wm
 * @param {(w: number, h: number, wm: WatermarkSpec) => Stamp | null} [raster] @returns {import('./files.js').Writer} */
export function withWatermark(out, w, h, wm, raster = rasterizeWatermark) {
  const opacity = Math.max(0.05, Math.min(1, (Number(wm?.opacity) || 60) / 100));
  const stamp = wm?.text?.trim() ? raster(w, h, wm) : null;
  if (!stamp) return out;
  const { x: x0, y: y0 } = watermarkRect(w, h, stamp.width, stamp.height, wm.pos);
  const y1 = y0 + stamp.height;
  let y = 0;
  return {
    async rows(px, n) {
      const end = y + n;
      if (end > y0 && y < y1) {
        const copy = new Uint16Array(px);
        const r0 = Math.max(0, y0 - y), r1 = Math.min(n, y1 - y);
        for (let r = r0; r < r1; r++) blendWatermarkRow(copy, w, r, stamp, x0, y + r - y0, opacity);
        y = end;
        await out.rows(copy, n);
        return;
      }
      y = end;
      await out.rows(px, n);
    },
    done: () => out.done(),
  };
}
