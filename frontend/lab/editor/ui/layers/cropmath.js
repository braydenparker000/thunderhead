// @ts-check
// The Crop tab's maths (EDITOR-ARCHITECTURE.md §4.2 Crop): aspect presets and a custom ratio, the frame's handles with
// the ratio locked or free, moving it, the output size, a drawn horizon line as a straighten angle, and the guided
// keystone (two lines that should be upright). Pure: the box is the upright picture turned by the quarter turns, in its
// own pixels; the rect a share of it as engine/crop.js keeps it. Node tests check each against crop.js `frame`.
import { crop as C } from './engine.js';
import { inverse, through } from './coords.js';
const { frame, isNone, NONE } = C;

/** @typedef {import('./engine.js').Crop} Crop @typedef {{ x: number, y: number, w: number, h: number }} R */

/** The presets in the order the tab offers them (§4.2; 9:16 and 5:4 as their swaps are offered too). */
export const PRESETS = ['Original', 'Free', '1:1', '4:5', '5:4', '3:2', '2:3', '16:9', '9:16'];
/** 'a:b' → [a, b] (a ratio typed or a preset), or null. @param {string} t */
export function parseRatio(t) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)\s*$/.exec(String(t || ''));
  if (!m) return null;
  const a = Number(m[1]), b = Number(m[2]);
  return a > 0 && b > 0 && a / b <= 20 && b / a <= 20 ? /** @type {[number, number]} */ ([a, b]) : null;
}
/** The frame's width over height for an aspect, or null for Free. Original is the box's own (the picture as turned);
 * `portrait` swaps a ratio (3:2 ↔ 2:3, Original too: CropPlate.js kept Original unswapped, which left no way to crop
 * a landscape photo to its own shape standing up). @param {string} aspect @param {boolean} portrait @param {number} bw @param {number} bh */
export function ratioOf(aspect, portrait, bw, bh) {
  if (aspect === 'Free') return null;
  const p = aspect === 'Original' ? [bw, bh] : parseRatio(aspect);
  if (!p) return null;
  return portrait ? p[1] / p[0] : p[0] / p[1];
}
/** The largest frame of ratio r in the box, centred. @param {number} r @param {number} bw @param {number} bh @returns {R} */
export function fit(r, bw, bh) { let w = bw, h = w / r; if (h > bh) { h = bh; w = h * r; } return { x: (bw - w) / 2, y: (bh - h) / 2, w, h }; }
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));

/** A handle dragged by (dx, dy) box pixels: `fx`, `fy` 0 (left/top), 1 (right/bottom) or 0.5 (the middle of a side).
 * A corner moves its two sides, the opposite corner stays; a side moves one, and with a ratio the other dimension
 * follows about the middle. The frame stays in the box and at least `least` across; with a ratio it keeps it exactly.
 * @param {R} r @param {number} fx @param {number} fy @param {number} dx @param {number} dy @param {number | null} ratio @param {number} bw @param {number} bh @param {number} [least] */
export function resize(r, fx, fy, dx, dy, ratio, bw, bh, least = 16) {
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (fx === 1) x1 = clamp(x1 + dx, x0 + least, bw); else if (fx === 0) x0 = clamp(x0 + dx, 0, x1 - least);
  if (fy === 1) y1 = clamp(y1 + dy, y0 + least, bh); else if (fy === 0) y0 = clamp(y0 + dy, 0, y1 - least);
  if (!ratio) return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const corner = fx !== 0.5 && fy !== 0.5;
  // the dimension the finger moved most leads; the other follows, from the fixed corner (or about the middle for a side)
  let w = x1 - x0, h = y1 - y0;
  if (corner) { if (Math.abs(dx) * r.h >= Math.abs(dy) * r.w) h = w / ratio; else w = h * ratio; }
  else if (fx !== 0.5) h = w / ratio; else w = h * ratio;
  // the room the fixed point leaves in each direction: the frame shrinks to fit it, keeping the ratio
  const ax = fx === 0 ? r.x + r.w : fx === 1 ? r.x : r.x + r.w / 2, ay = fy === 0 ? r.y + r.h : fy === 1 ? r.y : r.y + r.h / 2;
  const roomW = fx === 0.5 ? 2 * Math.min(ax, bw - ax) : fx === 0 ? ax : bw - ax, roomH = fy === 0.5 ? 2 * Math.min(ay, bh - ay) : fy === 0 ? ay : bh - ay;
  const k = Math.min(1, roomW / w, roomH / h); w *= k; h *= k;
  if (w < least) { w = least; h = w / ratio; }
  const x = fx === 0 ? ax - w : fx === 1 ? ax : ax - w / 2, y = fy === 0 ? ay - h : fy === 1 ? ay : ay - h / 2;
  return { x, y, w, h };
}
/** The frame moved by (dx, dy), kept inside the box. @param {R} r @param {number} dx @param {number} dy @param {number} bw @param {number} bh */
export const move = (r, dx, dy, bw, bh) => ({ ...r, x: clamp(r.x + dx, 0, bw - r.w), y: clamp(r.y + dy, 0, bh - r.h) });
/** A frame given a new ratio, about its middle, as large as its area allows inside the box. @param {R} r @param {number} ratio @param {number} bw @param {number} bh */
export function reshape(r, ratio, bw, bh) {
  const area = r.w * r.h, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  let w = Math.sqrt(area * ratio), h = w / ratio;
  const k = Math.min(1, bw / w, bh / h); w *= k; h *= k;
  return { x: clamp(cx - w / 2, 0, bw - w), y: clamp(cy - h / 2, 0, bh - h), w, h };
}

/** The box a crop's quarter turns make of an upright w × h. @param {Crop | null} c @param {number} w @param {number} h */
export const boxOf = (c, w, h) => /** @type {[number, number]} */ ((c?.quarter || 0) % 2 ? [h, w] : [w, h]);
/** A rect in box pixels as the crop keeps it (shares, null for all of it). @param {R} r @param {number} bw @param {number} bh */
export function shares(r, bw, bh) {
  const q = { x: r.x / bw, y: r.y / bh, w: r.w / bw, h: r.h / bh }, near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 1e-4;
  return near(q.x, 0) && near(q.y, 0) && near(q.w, 1) && near(q.h, 1) ? null : q;
}
/** The crop's rect in box pixels (all of the box when it has none). @param {Crop | null} c @param {number} bw @param {number} bh @returns {R} */
export const rectOf = (c, bw, bh) => (c?.rect ? { x: c.rect.x * bw, y: c.rect.y * bh, w: c.rect.w * bw, h: c.rect.h * bh } : { x: 0, y: 0, w: bw, h: bh });
/** A crop with nothing set. */
export const none = () => /** @type {Crop} */ ({ ...NONE });

/** The size the crop leaves, as an export makes it before its long edge is set (app/shown.js `outSize`, warp.js `geometry`:
 * whole editing-copy pixels of `cell` sensor pixels). @param {Crop | null} c @param {number} w @param {number} h @param {number} [cell] */
export function outSize(c, w, h, cell = 3) {
  if (!c || isNone(c)) return /** @type {[number, number]} */ ([w, h]);
  const f = frame(c, w, h), whole = (/** @type {number} */ v) => Math.max(8 * cell, Math.round(v / cell) * cell);
  return /** @type {[number, number]} */ ([whole(f.ow), whole(f.oh)]);
}

/** A line drawn on the picture as it is shown (straightened by `angle`, clockwise degrees) made level, or upright when
 * it is nearer that: the new straighten angle, within ±45. @param {number[]} p0 @param {number[]} p1 screen points @param {number} angle */
export function horizon(p0, p1, angle) {
  let t = (Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180) / Math.PI;   // the line's lean on screen, clockwise
  t = ((t % 180) + 180) % 180; if (t > 90) t -= 180;   // −90..90
  const lean = Math.abs(t) > 45 ? t - Math.sign(t) * 90 : t;   // from the nearer of level and upright
  return Math.round(clamp(angle - lean, -45, 45) * 100) / 100;
}

/** Guided keystone: two lines, each given by two points of the upright picture (pixels), that should stand upright.
 * Finds the Vertical (and the straighten angle with it) for which both do, as crop.js lays the picture out, keeping
 * the rest of the crop; Horizontal is kept. Returns the crop with them set, and how far from upright the lines end
 * (degrees, the worse of the two). @param {number[][][]} lines @param {Crop} c @param {number} w @param {number} h */
export function guided(lines, c, w, h) {
  const lean = (/** @type {Crop} */ g) => {
    const to = inverse(frame(g, w, h).h);   // upright picture → box
    return lines.map(([a, b]) => { const p = through(to, a[0], a[1]), q = through(to, b[0], b[1]); return (Math.atan2(q[0] - p[0], q[1] - p[1]) * 180) / Math.PI; })
      .map((t) => { let x = ((t % 180) + 180) % 180; if (x > 90) x -= 180; return x; });
  };
  const cost = (/** @type {Crop} */ g) => lean(g).reduce((s, t) => s + t * t, 0);
  let best = { ...c }, least = cost(best);
  // a coarse search over both, then finer about the best: the cost is smooth and has one valley in range
  for (const [span, step] of [[100, 5], [6, 0.5], [0.6, 0.05]]) {
    const v0 = best.vertical, a0 = best.angle;
    for (let v = Math.max(-100, v0 - span); v <= Math.min(100, v0 + span) + 1e-9; v += step) {
      for (let a = Math.max(-45, a0 - span / 4); a <= Math.min(45, a0 + span / 4) + 1e-9; a += step / 4) {
        const g = { ...c, vertical: Math.round(v * 100) / 100, angle: Math.round(a * 100) / 100 }, k = cost(g);
        if (k < least) { least = k; best = g; }
      }
    }
  }
  return { crop: best, off: Math.max(...lean(best).map(Math.abs)) };
}
