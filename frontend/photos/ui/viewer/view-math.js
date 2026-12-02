// @ts-check
// The viewer's geometry (docs/design/EDITOR-ARCHITECTURE.md §0.2, §4.7, §4.9, §7.2), as pure arithmetic: no DOM, no
// engine, so Node proves each round trip (tests/lab-viewer-math.test.mjs). Three spaces meet here:
//
//   client   the page's CSS pixels (a pointer's clientX/Y, an overlay's SVG);
//   window   the viewer's own layout pixels (app/zoom.js `state().f`: W × H, the photo fitted at ox, oy, w × h), which
//            are client pixels divided by the scale the viewer's ancestors put on it (`s`, 1 in the new frame);
//   shown    the developed picture (cropped, straightened, turned, flipped by the engine) in shares of it, u and v in
//            0..1: what `toPicture` gives and what masks, spots and the crop frame are taken from (ui/layers/coords.js).
//
// The zoom is a scale `z` of the fitted photo and a shift (tx, ty) from where it sits fitted; `full` is the `z` at which
// one sensor pixel is one screen pixel (100 %). Rotation, crop and flips are inside the picture the engine develops,
// so between window and shown there is only that scale and shift: exact both ways at any zoom.

/** @typedef {{ W: number, H: number, w: number, h: number, ox: number, oy: number, fw: number, fh: number }} Fit */
/** @typedef {{ z: number, tx: number, ty: number, f: Fit, full: number, most?: number }} View */
/** @typedef {{ left: number, top: number, s: number }} Box the window's top-left on the page and its scale */
/** @typedef {{ left: number, top: number, width: number, height: number }} Rect */

/** A picture pw × ph fitted (contained) in a window W × H, in the middle. @param {number} W @param {number} H @param {number} pw @param {number} ph @returns {Fit} */
export function fit(W, H, pw, ph) {
  const k = Math.min(W / pw, H / ph), w = pw * k, h = ph * k;
  return { W, H, w, h, ox: (W - w) / 2, oy: (H - h) / 2, fw: pw, fh: ph };
}

/** The shown picture's rectangle on the page. @param {View} v @param {Box} b @returns {Rect} */
export function pictureRect(v, b) {
  return { left: b.left + (v.f.ox + v.tx) * b.s, top: b.top + (v.f.oy + v.ty) * b.s, width: v.f.w * v.z * b.s, height: v.f.h * v.z * b.s };
}
/** A page point as shares of the shown picture (outside it: below 0 or above 1). @param {Rect} r @param {number} cx @param {number} cy */
export const toShown = (r, cx, cy) => ({ u: (cx - r.left) / r.width, v: (cy - r.top) / r.height });
/** Shares of the shown picture as a page point. @param {Rect} r @param {number} u @param {number} v */
export const toClient = (r, u, v) => ({ x: r.left + u * r.width, y: r.top + v * r.height });
/** A page point in the window's own pixels. @param {Box} b @param {number} cx @param {number} cy */
export const toWindow = (b, cx, cy) => ({ x: (cx - b.left) / b.s, y: (cy - b.top) / b.s });

/** The window's middle as shares of the picture (what synced views share). @param {View} v */
export function centre(v) {
  return { u: (v.f.W / 2 - v.f.ox - v.tx) / (v.f.w * v.z), v: (v.f.H / 2 - v.f.oy - v.ty) / (v.f.h * v.z) };
}
/** How much of 100 % the view shows (1: a sensor pixel a screen pixel). @param {View} v */
export const percent = (v) => v.z / v.full;
/** The scale and shift that put the picture's point (u, v) at the window's middle at scale z. @param {Fit} f @param {number} z @param {number} u @param {number} v */
export const centred = (f, z, u, v) => ({ z, tx: f.W / 2 - f.ox - u * f.w * z, ty: f.H / 2 - f.oy - v * f.h * z });

/** The shift nearest (tx, ty) at which the zoomed picture keeps covering the window, or sits in its middle where it is
 * smaller (as app/zoom.js `inside`). @param {Fit} f @param {number} z @param {number} tx @param {number} ty @returns {[number, number]} */
export function inside(f, z, tx, ty) {
  const lim = (/** @type {number} */ t, /** @type {number} */ size, /** @type {number} */ room, /** @type {number} */ o) => (size <= room ? (room - size) / 2 - o : Math.max(room - size - o, Math.min(-o, t)));
  return [lim(tx, f.w * z, f.W, f.ox), lim(ty, f.h * z, f.H, f.oy)];
}
/** Past an edge a finger moves the picture a third as far (a rubber band). @param {number} t @param {number} edge */
export const rubber = (t, edge) => edge + (t - edge) / 3;

/** Another pane's view kept in step with `v` (compare, survey): the same per cent of each picture's own pixels and the
 * same centre in shares, so a photo of another size is mapped by its own size (§4.7). @param {View} v @param {Fit} other
 * @param {number} otherFull the other pane's `z` at 100 % @returns {{ z: number, tx: number, ty: number }} */
export function synced(v, other, otherFull) {
  const c = centre(v), z = Math.max(1, percent(v) * otherFull), at = centred(other, z, c.u, c.v), [tx, ty] = inside(other, z, at.tx, at.ty);
  return { z, tx, ty };
}

/** What part of the picture the window shows, as shares of it (the minimap's box), clamped to the picture. @param {View} v */
export function seen(v) {
  const x0 = Math.max(0, -(v.f.ox + v.tx) / (v.f.w * v.z)), y0 = Math.max(0, -(v.f.oy + v.ty) / (v.f.h * v.z));
  const x1 = Math.min(1, (v.f.W - v.f.ox - v.tx) / (v.f.w * v.z)), y1 = Math.min(1, (v.f.H - v.f.oy - v.ty) / (v.f.h * v.z));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** The sensor-pixel rectangle the window shows (the picture's own pixels at level 0), whole pixels, inside the picture.
 * @param {View} v */
export function region(v) {
  const q = v.f.fw / (v.f.w * v.z);
  const X = Math.max(0, Math.floor(-(v.f.ox + v.tx) * q)), Y = Math.max(0, Math.floor(-(v.f.oy + v.ty) * q));
  const X1 = Math.min(v.f.fw, Math.ceil((v.f.W - v.f.ox - v.tx) * q)), Y1 = Math.min(v.f.fh, Math.ceil((v.f.H - v.f.oy - v.ty) * q));
  return { X, Y, w: Math.max(0, X1 - X), h: Math.max(0, Y1 - Y) };
}
/** Where a canvas holding the sensor rectangle (X, Y, w × h) sits in the zoomed layer: the same transform app/zoom.js
 * `place` gives its detail canvases, from the canvas's own pixel size. @param {Fit} f @param {number} cw @param {number} ch
 * @param {number} X @param {number} Y @param {number} w @param {number} h */
export function placed(f, cw, ch, X, Y, w, h) {
  const q = f.w / f.fw;
  return `translate(${X * q}px, ${Y * q}px) scale(${(w * q) / cw}, ${(h * q) / ch})`;
}

/** The zoom stops (§4.9): fit, fill, 50, 100, 200, 400 %, each as a `z`; those the view cannot reach (below fit, past
 * the most) are left out, as is fill when it is fit. @param {View} v @returns {{ id: string, label: string, z: number }[]} */
export function stops(v) {
  const most = v.most ?? 4 * v.full, fill = Math.max(v.f.W / v.f.w, v.f.H / v.f.h), out = [{ id: 'fit', label: 'Fit', z: 1 }];
  if (fill > 1.02) out.push({ id: 'fill', label: 'Fill', z: fill });
  for (const p of [50, 100, 200, 400]) { const z = (p / 100) * v.full; if (z > 1.02 && z <= most * 1.0001) out.push({ id: String(p), label: `${p} %`, z }); }
  return out.sort((a, b) => a.z - b.z);
}
/** The next stop in or out from where the view is (a key, the wheel's notch). @param {View} v @param {1 | -1} dir */
export function nextStop(v, dir) {
  const all = stops(v), z = v.z;
  if (dir > 0) return all.find((s) => s.z > z * 1.01) || all[all.length - 1];
  return [...all].reverse().find((s) => s.z < z / 1.01) || all[0];
}
/** The readout: "Fit", "Fill" or the per cent of 100 %, whole (one decimal under 10 %). @param {View} v */
export function label(v) {
  if (v.z <= 1.02) return 'Fit';
  const p = percent(v) * 100;
  return `${p < 10 ? p.toFixed(1) : Math.round(p)} %`;
}

/** Where a double tap goes (Settings › Interface › Double-tap the photo, `ui.doubleTap`): '100' fit ⇄ 100 %, '200'
 * fit ⇄ 200 %, 'fit-toggle' fit ⇄ the zoom last left. @param {View} v @param {string} how @param {number} [last] */
export function doubleTap(v, how, last = 0) {
  const most = v.most ?? 4 * v.full;
  if (v.z > 1.02) return 1;
  if (how === 'fit-toggle' && last > 1.02) return Math.min(most, last);
  return Math.min(most, v.full * (how === '200' ? 2 : 1));
}
/** A wheel's turn as a scale factor (a trackpad's pinch comes as a wheel with ctrlKey: finer). @param {number} deltaY @param {number} mode WheelEvent.deltaMode @param {boolean} pinch */
export const wheelFactor = (deltaY, mode, pinch) => Math.exp(-(mode === 1 ? deltaY * 16 : mode === 2 ? deltaY * 400 : deltaY) * (pinch ? 0.01 : 0.0025));
