// @ts-check
// A sign for every control (docs/design/EDITOR.md "Photos' own drawings"; the owner, 2027-01-02, chose "camera signs"):
// the marks cameras have always used (the plus and minus of exposure, the half disc of contrast, the sun of white balance)
// and, where no camera has one, a drawing of what the control moves. Each is a function of the control's value, −1 to 1, so
// it moves with the finger: contrast's disc turns, whites' bar rises, the grain grows. A shape in the second tone is the
// part the control moves (red while the control is in hand or changed: tools.css).
import { at, arc, bend, box, ink, ln, n, poly, ring, sheetOf } from './pen.js';

/** @typedef {import('./pen.js').Shape} Shape @typedef {(v: number) => Shape[]} Sign */
const BOX = box(3, 3, 18, 18, 3), R9 = ring(12, 12, 9), FOOT = 19.5;
const HUMP = bend([[3, FOOT], [6.5, 17.5], [10, 6.5], [14, 7], [17.5, 17.5], [21, FOOT]], false, 2.6);
const mark = (/** @type {number} */ x, y = 17.2) => poly([[x, y], [x + 2.5, y + 4.4], [x - 2.5, y + 4.4]]);
const up = (/** @type {number} */ v) => Math.max(0, v), dn = (/** @type {number} */ v) => Math.max(0, -v), u = (/** @type {number} */ v) => (1 + v) / 2;

/** A light drawn as a lamp's halo. @param {number} v @returns {Shape[]} */
const halo = (v) => [['F', ring(12, 12, 2.2)], ['s', [0, 90, 180, 270].map((t) => arc(12, 12, 5.2 + v * 0.9, t + 16, t + 74)).join('')], ['S', [0, 90, 180, 270].map((t) => arc(12, 12, 8.6 + v * 1.2, t - 24, t + 24)).join('')]];
/** Where a light begins to glow: a peak, and the line it has to pass. @param {number} v @returns {Shape[]} */
const over = (v) => { const y = 14.5 - v * 6; return [['S', bend([[3, 20.5], [7.5, 19], [11, 4.5], [13, 4.5], [16.5, 19], [21, 20.5]], false, 2.4)], ['s', ln(3, y, 5.4, y, 8.2, y, 10, y, 14, y, 15.8, y, 18.6, y, 21, y)]]; };
/** How far it spreads. @param {number} v @returns {Shape[]} */
const spread = (v) => { const r = 6.2 + v * 2.6; return [['F', ring(12, 12, 2.2)], ['S', [45, 135, 225, 315].map((t) => ln(...at(12, 12, 4.6, t), ...at(12, 12, r, t))).join('')], ['s', [45, 135, 225, 315].map((t) => bend([at(12, 12, r - 0.2, t - 24), at(12, 12, r + 2, t), at(12, 12, r - 0.2, t + 24)], false, 0.4)).join('')]]; };
/** A hue: a disc and its hand. @param {number} v @returns {Shape[]} */
const hue = (v) => [['S', ring(12, 12, 9)], ['s', ln(12, 12, ...at(12, 12, 5.6, v * 130))], ['f', ring(.../** @type {[number, number]} */ (at(12, 12, 5.6, v * 130)), 1.9)]];
/** One of three overlapped colours. @param {number} i @param {'h' | 's'} a @returns {Sign} */
const primary = (i, a) => (v) => { const c = /** @type {[number, number][]} */ ([[12, 8.4], [15.8, 14.8], [8.2, 14.8]]); return [['S', c.map((p, k) => (k === i ? '' : ring(...p, 4.9))).join('')], ['s', ring(...c[i], 4.9)], ['f', a === 'h' ? ring(.../** @type {[number, number]} */ (at(...c[i], 2.3, v * 130)), 1.3) : ring(...c[i], 1 + u(v) * 2.2)]]; };
/** Three patches that grow alike. @param {number} v @returns {Shape[]} */
const even = (v) => { const k = u(v); return [['S', R9], ['f', ring(7.6, 12, 2.9 - k * 0.9) + ring(12, 12, 1 + k) + ring(16.4, 12, 1.5 + k * 0.5)]]; };
/** A range on the colour disc: where it starts or ends. @param {number} w @returns {Sign} */
const reach = (w) => (v) => { const t = -110 + u(v) * 220; return [['S', arc(12, 13, 8.4, -110, 110)], ['s', ln(...at(12, 13, 5.4, t), ...at(12, 13, 11, t))], ['f', w ? poly([at(12, 13, 4, t), at(12, 13, 1.6, t - 70), at(12, 13, 1.6, t + 70)]) : ring(12, 13, 1.6)]]; };
/** The fringe beside an edge. @param {number} v @returns {Shape[]} */
const fringe = (v) => { const d = 1.3 + v * 1.3; return [['s', arc(12 + d, 12, 7.4, -20, 200)], ['S', ring(12 - d * 0.7, 12, 7.4)]]; };
/** The ramp a level's output runs on. @param {1 | -1} s @returns {Sign} */
const out = (s) => (v) => [['S', box(3, 5, 18, 7, 1.6)], ['f', poly(s > 0 ? [[19.8, 6.2], [19.8, 10.8], [8, 10.8]] : [[4.2, 6.2], [4.2, 10.8], [16, 10.8]])], ['F', mark(s > 0 ? 20 - dn(v) * 6 : 4 + up(v) * 6, 15)]];

/** @type {Record<string, Sign>} */
export const SIGNS = {
  exposure: (v) => { const a = 1 + up(v) * 0.55, b = 1 + dn(v) * 0.55; return [['S', BOX], ['S', ln(6, 18, 18, 6)], ['s', ln(8.2 - 2 * a, 8.2, 8.2 + 2 * a, 8.2, 8.2, 8.2 - 2 * a, 8.2, 8.2 + 2 * a)], ['s', ln(15.8 - 2.2 * b, 16, 15.8 + 2.2 * b, 16)]]; },
  brightness: (v) => [['S', ring(12, 12, 4.1)], ['f', [0, 45, 90, 135, 180, 225, 270, 315].map((t) => ring(.../** @type {[number, number]} */ (at(12, 12, 8.9, t)), 1.05 + v * 0.6)).join('')]],
  contrast: (v) => { const p = at(12, 12, 9, v * 60), q = at(12, 12, 9, v * 60 + 180); return [['S', R9], ['f', `M${n(p[0])} ${n(p[1])}A9 9 0 0 1 ${n(q[0])} ${n(q[1])}z`]]; },
  highlights: (v) => [['S', arc(12, 16, 4.6, -90, 90) + ln(7.4, 16, 16.6, 16, 2.5, 20.5, 21.5, 20.5)], ['s', [-90, -45, 0, 45, 90].map((t) => ln(...at(12, 16, 7.6, t), ...at(12, 16, 9.9 + v * 1.7, t))).join('')]],
  shadows: (v) => { const d = 5.2 + v * 4.2, r = 8.6, y = Math.sqrt(r * r - (d * d) / 4); return [['S', ring(12, 12, r)], ['f', `M${n(12 + d / 2)} ${n(12 - y)}A${r} ${r} 0 1 0 ${n(12 + d / 2)} ${n(12 + y)}A${r} ${r} 0 0 1 ${n(12 + d / 2)} ${n(12 - y)}z`]]; },
  whites: (v) => [['S', bend([[3, FOOT], [6.5, 18], [9.5, 8.5], [12.5, 8], [15.5, 16], [18, FOOT]], false, 2.6) + ln(3, FOOT, 20.5, FOOT)], ['s', ln(20.5, FOOT, 20.5, 12.5 - v * 5)]],
  blacks: (v) => [['S', bend([[6, FOOT], [8.5, 16], [11.5, 8], [14.5, 8.5], [17.5, 18], [21, FOOT]], false, 2.6) + ln(3.5, FOOT, 21, FOOT)], ['s', ln(3.5, FOOT, 3.5, 12.5 - v * 5)]],
  purity: (v) => [['S', bend([[12, 2.6, 0.4], [18.4, 11.6], [18.4, 20.8], [5.6, 20.8], [5.6, 11.6]], true, 5.4)], ['s', arc(12, 14.4, 3.4, 180 - 60 * (1.2 + v * 0.8), 180)]],
  tonemap: () => [['S', BOX], ['s', 'M6 18C13 18 11 6 18 6']],
  curve: (v) => [['S', BOX], ['s', `M6 18C${n(10 + v * 3)} 17 ${n(14 + v * 3)} 7 18 6`], ['f', ring(10.4, 14.4, 1.6) + ring(14, 9.3, 1.6)]],
  levels: () => [['S', bend([[3, 14.5], [7, 13], [10, 4], [14, 4.6], [17.5, 13], [21, 14.5]], false, 2.6)], ['f', mark(4.5) + mark(12) + mark(19.5)]],
  gamma: (v) => [['S', bend([[3, 14.5], [7, 13], [10, 4], [14, 4.6], [17.5, 13], [21, 14.5]], false, 2.6)], ['f', mark(12 + v * 5)]],
  inBlack: (v) => [['S', bend([[3, 14.5], [7, 13], [10, 4], [14, 4.6], [17.5, 13], [21, 14.5]], false, 2.6)], ['f', mark(4.5 + up(v) * 7)]],
  inWhite: (v) => [['S', bend([[3, 14.5], [7, 13], [10, 4], [14, 4.6], [17.5, 13], [21, 14.5]], false, 2.6)], ['f', mark(19.5 - dn(v) * 7)]],
  outBlack: out(-1), outWhite: out(1),
  temp: (v) => [['S', ring(12, 12, 4.2)], ['f', ring(12, 12, 0.6 + u(v) * 2.7)], ['s', [0, 45, 90, 135, 180, 225, 270, 315].map((t) => ln(...at(12, 12, 6.6, t), ...at(12, 12, 7.4 + u(v) * 2.8, t))).join('')]],
  tint: (v) => { const x = v * 3.4; return [['S', R9], ['S', `M12 3C${n(6.5 - x)} 6.5 ${n(6.5 - x)} 9.5 12 12S${n(17.5 - x)} 17.5 12 21`], ['f', ring(16.3, 8.5, 1.3 + v * 0.7) + ring(7.7, 15.5, 1.3 - v * 0.7)]]; },
  vibrance: (v) => { const d = 3.1 + v * 1.3; return [['S', ring(12, 12 - d * 1.05, 5.3) + ring(12 - d, 12 + d * 0.75, 5.3)], ['s', ring(12 + d, 12 + d * 0.75, 5.3)]]; },
  saturation: (v) => [['S', R9], ['f', ring(12, 12, 3.6 + v * 3.2)]],
  chrome: (v) => { const k = 0.35 + u(v) * 0.6, r = 8.9; return [['S', R9], ['s', [-4.4, 0, 4.4].map((y) => { const w = Math.sqrt(r * r - y * y); return ln(12 + w - 2 * w * k, 12 + y, 12 + w - 1.4, 12 + y); }).join('')]]; },
  chromeBlue: (v) => { const y = 14 - v * 2.5; return [['S', R9], ['s', `M3.6 ${n(y)}q2.8 -2.6 5.6 0t5.6 0t5.6 0`], ['f', ring(15.6, 8, 1.4)]]; },
  texture: (v) => { const l = 2.3 + v * 1.1; let d = '', e = ''; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = 4.5 + i * 5, y = 4.5 + j * 5; if ((i + j) % 2) d += ln(x - l, y, x + l, y); else e += ln(x, y - l, x, y + l); } return [['S', d], ['s', e]]; },
  clarity: (v) => [['S', [0, 90, 180, 270].map((t) => arc(12, 12, 9, t + 14, t + 76)).join('')], ['s', ring(12, 12, 3.6 + v * 1.8)], ['f', ring(12, 12, 1.1)]],
  dehaze: (v) => { const g = up(v) * 3.4, s = -dn(v) * 2; return [['S', bend([[6.5 + s, 13.5], [4, 13.5], [4, 8.5], [8, 8.5], [8, 4], [16, 4], [16, 7.5], [20, 7.5], [20, 13.5], [17.5 - s, 13.5]], false, 2.7)], ['s', ln(5 + g * 0.4, 17, 12 - g, 17, 12 + g, 17, 19 - g * 0.4, 17, 8 + g * 0.3, 20.5, 12 - g * 0.7, 20.5, 12 + g * 0.7, 20.5, 16 - g * 0.3, 20.5)]]; },
  hue, even,
  light: (v) => [['S', ring(12, 12, 9)], ['f', `M12 ${n(12 - 5.6)}a5.6 5.6 0 0 1 0 11.2z`], ['s', arc(12, 12, 5.6, 180, 180 + 90 + v * 88)]],
  blending: (v) => { const d = 3.6 - v * 2, h = Math.sqrt(36 - d * d); return [['S', ring(12 - d, 12, 6) + ring(12 + d, 12, 6)], ['f', `M12 ${n(12 - h)}A6 6 0 0 1 12 ${n(12 + h)}A6 6 0 0 1 12 ${n(12 - h)}z`]]; },
  balance: (v) => { const y = v * 3.4; return [['S', ln(3.5, 9 - y, 20.5, 9 + y) + poly([[12, 9.6], [16, 19.5], [8, 19.5]])], ['f', ring(5 - 0, 6 - y * 0.85, 1.9)], ['S', ring(19, 5.9 + y * 0.85, 1.9)]]; },
  sharpen: (v) => { const q = 2.6 - v * 1.9; return [['S', bend([[12, 1.8], [12 + q, 12 - q], [22.2, 12], [12 + q, 12 + q], [12, 22.2], [12 - q, 12 + q], [1.8, 12], [12 - q, 12 - q]], true, 0)], ['f', ring(12, 12, 0.8 + (1 - v) * 0.5)]]; },
  radius: (v) => { const r = 5.2 + v * 3; return [['S', ring(12, 12, r)], ['s', ln(12, 12, 12 + r, 12)], ['f', ring(12, 12, 1.5)]]; },
  fine: (v) => { const k = 3 + Math.round(u(v) * 4); return [['S', R9], ['s', Array.from({ length: k }, (_, i) => { const x = 12 + (i - (k - 1) / 2) * (11 / k), w = Math.sqrt(36 - (x - 12) ** 2); return ln(x, 12 - w, x, 12 + w); }).join('')]]; },
  masking: (v) => { const x = 12 - v * 4; return [['S', BOX], ['s', ln(x, 3, x, 21)], ['f', [[1, 7], [1, 12], [1, 17]].map(([, y]) => ring((x + 21) / 2, y, 1.2)).join('')]]; },
  noise: (v) => { const o = /** @type {Shape[]} */ ([['S', R9]]); let d = '', e = ''; [[7, 9], [9.2, 14.8], [11, 7.4], [12.4, 11.8], [14.2, 16], [15.6, 8.4], [17.6, 12.4], [7.2, 12.4], [11.4, 17.6]].forEach(([x, y], i) => { const far = (x - 5) / 14, r = Math.max(0.25, 1.15 - Math.max(0, u(v) * 1.5 - far) * 1.6); if (i % 2) d += ring(x, y, r); else e += ring(x, y, r); }); o.push(['F', d], ['f', e]); return o; },
  xd: (v) => [['S', bend([[3, 8], [3, 3], [8, 3]], false, 2.6) + bend([[16, 3], [21, 3], [21, 8]], false, 2.6) + bend([[21, 16], [21, 21], [16, 21]], false, 2.6) + bend([[8, 21], [3, 21], [3, 16]], false, 2.6)], ['s', ring(12, 12, 3 + v * 1.6)], ['f', ring(12, 12, 1.2)]],
  enhance: (v) => { const s = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) => { const q = r * 0.24; return poly([[x, y - r], [x + q, y - q], [x + r, y], [x + q, y + q], [x, y + r], [x - q, y + q], [x - r, y], [x - q, y - q]]); }; return [['S', s(9.5, 13.5, 7.6)], ['f', s(18.6, 5.6, 2.8 + v * 1.2)]]; },
  hot: () => [['S', BOX + ln(9, 3, 9, 21, 15, 3, 15, 21, 3, 9, 21, 9, 3, 15, 21, 15)], ['f', box(9.8, 9.8, 4.4, 4.4, 0.4)]],
  profile: () => [['S', 'M7.5 3Q14.5 12 7.5 21Q0.5 12 7.5 3z'], ['s', 'M13.5 3.5H20.5Q15.5 12 20.5 20.5H13.5z']],
  distortion: (v) => { const c = (/** @type {number} */ x) => `M${x} 3Q${n(x + ((x - 12) / 8) * v * 5.4)} 12 ${x} 21`; return [['S', c(4.5) + c(19.5)], ['s', c(9.5) + c(14.5)], ['S', ln(12, 10.5, 12, 13.5)]]; },
  falloff: (v) => [['S', R9], ['s', ring(12, 12, 5 - v * 1.6)], ['f', ring(12, 12, 1.1)]],
  ca: () => [['S', ring(9.4, 12, 6)], ['s', ring(14.6, 12, 6)]],
  fringe, purpleFrom: reach(0), purpleTo: reach(1),
  vignette: (v) => { const g = up(v) * 1.2; return [['S', BOX], ['s', ring(12, 12, 6.3 - v * 2.3)], ['f', g > 0.06 ? ring(5.9, 5.9, g) + ring(18.1, 5.9, g) + ring(5.9, 18.1, g) + ring(18.1, 18.1, g) : 'M12 12z']]; },
  midpoint: (v) => { const r = 5 + v * 2.4; return [['S', BOX], ['s', ring(12, 12, r)], ['s', ln(12, 12, 12 + r, 12)]]; },
  roundness: (v) => [['S', BOX], ['s', bend([[6.2, 6.2 + up(v) * 0], [17.8, 6.2], [17.8, 17.8], [6.2, 17.8]], true, 3.2 + v * 2.6)]],
  feather: (v) => { const g = 1.6 + u(v) * 2.2; return [['S', ring(12, 12, 3.4)], ['s', [0, 45, 90, 135, 180, 225, 270, 315].map((t) => arc(12, 12, 3.4 + g, t + 6, t + 39)).join('')], ['s', Array.from({ length: 12 }, (_, i) => arc(12, 12, 3.4 + g * 2 - 1, i * 30 + 11, i * 30 + 15)).join('')]]; },
  keepLight: (v) => [['S', BOX], ['f', ring(8.4, 8.4, 1.8 + u(v) * 1)], ['s', ln(13.4, 8.4, 15.4, 8.4, 8.4, 13.4, 8.4, 15.4, 12, 12, 13.4, 13.4)]],
  grain: (v) => { const o = /** @type {Shape[]} */ ([['S', BOX]]); let d = '', e = ''; [[7, 7], [12, 6.5], [17, 8], [6.8, 12], [11, 11], [16, 12.5], [8, 16.8], [12.5, 16], [17, 17]].forEach((p, i) => { const r = Math.max(0.45, 0.85 + v * (i % 2 ? 0.9 : 0.45)); if (i % 2) e += ring(p[0], p[1], r); else d += ring(p[0], p[1], r); }); o.push(['F', d], ['f', e]); return o; },
  grainSize: (v) => [['F', ring(6, 15.5, 1.5)], ['F', ring(11, 14.3, 2.3)], ['f', ring(18, 12.6, 3.1 + v * 1.3)], ['S', ln(3.5, 20.5, 20.5, 20.5)]],
  rough: (v) => { const k = 2.4 + v * 2.2; return [['S', R9], ['s', bend([[5.5, 12], [7.6, 12 - k], [9.6, 12 + k * 0.7], [11.8, 12 - k * 0.8], [14, 12 + k], [16.2, 12 - k * 0.6], [18.5, 12]], false, 0.4)]]; },
  halation: (v) => [['S', bend([[8.5, 15], [8.5, 13.5], [6, 10], [6, 3], [18, 3], [18, 10], [15.5, 13.5], [15.5, 15]], false, 3.4) + ln(9, 18.2, 15, 18.2, 10.5, 21.3, 13.5, 21.3)], ['f', ring(12, 8.5, 0.8 + u(v) * 2.6)]],
  bloom: halo, over, spread,
  vertical: (v) => { const k = 2.6 + v * 2.2; return [['S', bend([[3 + k, 4], [21 - k, 4], [21, 20], [3, 20]], true, 0.8)], ['s', ln(12, 7.5, 12, 16.5) + bend([[9.8, 9.6], [12, 7.4], [14.2, 9.6]], false, 0)]]; },
  horizontal: (v) => { const k = 2.6 + v * 2.2; return [['S', bend([[4, 3 + k], [20, 3], [20, 21], [4, 21 - k]], true, 0.8)], ['s', ln(7.5, 12, 16.5, 12) + bend([[14.4, 9.8], [16.6, 12], [14.4, 14.2]], false, 0)]]; },
  scale: (v) => { const k = 2 + u(v) * 3; return [['S', box(3, 3, 18, 18, 2.6)], ['s', box(12 - k - 1, 12 - k - 1, 2 * k + 2, 2 * k + 2, 1.6)]]; },
  stretch: (v) => { const k = v * 2; return [['S', box(5 - k, 6 + k, 14 + 2 * k, 12 - 2 * k, 2.2)], ['s', ln(8.5 - k, 12, 15.5 + k, 12)]]; },
  angle: (v) => { const t = v * 22, a = at(12, 12, 8.9, 90 + t), b = at(12, 12, 8.9, 270 + t); return [['S', R9], ['s', ln(a[0], a[1], b[0], b[1])], ['S', ln(12, 3, 12, 5.4)]]; },
  strength: (v) => { const x = 5 + u(v) * 14; return [['S', box(3, 8, 18, 8, 2.4)], ['f', box(4.8, 9.8, Math.max(1.6, x - 4.8), 4.4, 1)]]; },
  cube: () => [['S', bend([[12, 2.8], [20, 7.4], [20, 16.6], [12, 21.2], [4, 16.6], [4, 7.4]], true, 1)], ['s', ln(12, 12, 12, 21, 12, 12, 4.4, 7.7, 12, 12, 19.6, 7.7)]],
  opacity: (v) => [['S', R9], ['f', `M12 3.4A8.6 8.6 0 0 1 12 20.6z`], ['S', ln(7, 8, 9.4, 8, 5.6, 12, 9.4, 12, 7, 16, 9.4, 16)]].map((s, i) => /** @type {Shape} */ (i === 1 ? ['f', `M12 ${n(12 - 8.6 * (0.35 + 0.65 * u(v)))}A8.6 8.6 0 0 1 12 ${n(12 + 8.6 * (0.35 + 0.65 * u(v)))}z`] : s)),
  density: (v) => [['S', R9], ['f', ring(12, 12, 2 + u(v) * 4.6)]],
  brushSize: (v) => [['S', ring(12, 12, 9)], ['s', ring(12, 12, 2.4 + u(v) * 4.2)]],
};

/** The control at a path, by its sign. */
const AT = /** @type {[RegExp, string | ((m: RegExpMatchArray) => string)][]} */ ([
  [/(^|\.)(exposure|brightness|contrast|highlights|shadows|whites|blacks|temp|tint|vibrance|saturation|texture|clarity|dehaze)$/, (m) => m[2]],
  [/^light\.agxPreserve$/, 'purity'],
  [/^levels\.(\w+)$/, (m) => /** @type {Record<string, string>} */ ({ black: 'inBlack', white: 'inWhite', gamma: 'gamma', outBlack: 'outBlack', outWhite: 'outWhite' })[m[1]]],
  [/^color\.(chrome|chromeBlue)$/, (m) => m[1]],
  [/^color\.grading\.(blending|balance)$/, (m) => m[1]],
  [/^color\.skin\.uniformity/, 'even'],
  [/^color\.calibration\.shadowTint$/, 'tint'],
  [/^color\.calibration\.(red|green|blue)(Hue|Sat)$/, (m) => m[1] + m[2]],
  [/(^|\.)(h|hue)$/, 'hue'], [/(^|\.)(s|sat)$/, 'saturation'], [/(^|\.)(l|lum)$/, 'light'],
  [/sharpen\.amount$|sharpness$/, 'sharpen'], [/sharpen\.radius$/, 'radius'], [/sharpen\.detail$/, 'fine'], [/sharpen\.masking$/, 'masking'],
  [/noise\.xd$/, 'xd'], [/noise\.enhance$/, 'enhance'], [/noise/, 'noise'],
  [/^optics\.distortion$/, 'distortion'], [/^optics\.vignetting$/, 'falloff'], [/defringe\.(amount|greenAmount)$/, 'fringe'], [/Hue\.0$/, 'purpleFrom'], [/Hue\.1$/, 'purpleTo'],
  [/vignette\.amount$/, 'vignette'], [/vignette\.midpoint$/, 'midpoint'], [/vignette\.roundness$/, 'roundness'], [/feather$/, 'feather'],
  [/grain\.amount$/, 'grain'], [/grain\.size$/, 'grainSize'], [/grain\.roughness$/, 'rough'],
  [/halation\.amount$/, 'halation'], [/bloom\.amount$/, 'bloom'], [/threshold$/, 'over'], [/(halation|bloom)\.radius$/, 'spread'],
  [/^geometry\.(vertical|horizontal|scale|angle)$/, (m) => m[1]], [/keystoneAspect$/, 'stretch'],
  [/^look\.amount$|^style\.amount$/, 'strength'], [/^look\.lut/, 'cube'],
  [/opacity$/, 'opacity'], [/density$|flow$/, 'density'], [/size$/, 'brushSize'], [/\.range$|[lc]Width$|^range\.width$/, 'reach'], [/smooth$/, 'feather'], [/amount$/, 'strength'],
]);
for (const [i, c] of ['red', 'green', 'blue'].entries()) { SIGNS[`${c}Hue`] = primary(i, 'h'); SIGNS[`${c}Sat`] = primary(i, 's'); }
SIGNS.reach = reach(1);
/** The sign of a control's path ('' where none is drawn). @param {string} path */
export function signOf(path) {
  if (path === 'effects.vignette.highlights') return 'keepLight';
  const hit = AT.find(([re]) => re.test(path));
  if (!hit) return '';
  const m = /** @type {RegExpMatchArray} */ (path.match(hit[0]));
  return typeof hit[1] === 'string' ? hit[1] : hit[1](m);
}

/** A sign as an element that follows its control: `set(v)` with the value's place, −1 to 1. @param {string} name a sign's @param {number} [size] */
export function sign(name, size = 26) {
  const el = sheetOf(size, 'sg'), draw = SIGNS[name];
  let was = NaN;
  const set = (/** @type {number} */ v) => { const q = Math.round(Math.max(-1, Math.min(1, v || 0)) * 50) / 50; if (q === was || !draw) return; was = q; ink(el, draw(q)); };
  set(0);
  return { el, set };
}
