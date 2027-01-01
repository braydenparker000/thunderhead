// @ts-check
// The dials of the peek row (docs/design/EDITOR.md "Photos' own drawings"): each of a tab's controls a round key with
// the part of the picture it moves drawn in it. A drawing is the photo's tones, light at the top and dark at the foot: Highlights
// lights its upper half, Blacks the last of its foot; Temp is half blue, half amber; the Effects and the Lens are little
// frames, their corners dark (Vignette), their grain showing. A red arc on the dial's rim says how far it has been moved, and
// which way, so the whole row reads at a glance without a number.
import { h } from './h.js';

const SVG = 'http://www.w3.org/2000/svg',
  R = 10,
  ARC = 22.6; // the dial's rim, in the 48 px it is drawn in
const f2 = (/** @type {number} */ x) => x.toFixed(2);
const half = (/** @type {number} */ y) => Math.sqrt(Math.max(0, R * R - (y - 14) ** 2));
/** The disc between two heights. @param {number} a @param {number} b */
const band = (a, b) => {
  const big = b - a > R && a < 14 - R * 0.3 && b > 14 + R * 0.3 ? 1 : 0,
    x0 = half(a),
    x1 = half(b);
  return `M${f2(14 - x0)} ${a}A${R} ${R} 0 ${big && !x0 && !x1 ? 1 : 0} 0 ${f2(14 - x1)} ${b}H${f2(14 + x1)}A${R} ${R} 0 ${big && !x0 && !x1 ? 1 : 0} 0 ${f2(14 + x0)} ${a}z`;
};
const round = (/** @type {number} */ r, x = 14, y = 14) =>
  `M${f2(x - r)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const LEFT = 'M13.4 4.02a10 10 0 0 0 0 19.96z',
  RIGHT = 'M14.6 4.02a10 10 0 0 1 0 19.96z',
  ALL = round(R);
const wedge = (/** @type {number} */ i, n = 6) => {
  const p = (/** @type {number} */ t) =>
    `${f2(14 + R * Math.sin(t * 2 * Math.PI))} ${f2(14 - R * Math.cos(t * 2 * Math.PI))}`;
  return `M14 14L${p(i / n)}A${R} ${R} 0 0 1 ${p((i + 1) / n)}z`;
};
const HUES = ['#e5484d', '#e9a23b', '#8fbf4d', '#3fae9c', '#4f86e0', '#b45fd0'];
const FRAME = 'M4.5 7.5h19v13h-19z';
/** Dots scattered as grain is, the same each time. @param {number} n @param {(x: number, y: number) => boolean} inside @param {number} r */
const grains = (n, inside, r) => {
  let d = '',
    k = 0;
  for (let i = 1; k < n && i < 400; i++) {
    const x = 4 + ((i * 0.754878) % 1) * 20,
      y = 4 + ((i * 0.56984) % 1) * 20;
    if (inside(x, y)) {
      d += `M${f2(x - r)} ${f2(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
      k++;
    }
  }
  return d;
};
const inDisc = (/** @type {number} */ x, /** @type {number} */ y) => Math.hypot(x - 14, y - 14) < R - 1.4;
const inFrame = (/** @type {number} */ x, /** @type {number} */ y) => x > 5.5 && x < 22.5 && y > 8.5 && y < 19.5;

/** Each control's drawing: [fill, path]. `c` is the part it moves (bright), `l` the rest. @type {Record<string, [string, string][]>} */
const DRAWN = {
  'light.exposure': [
    [
      'c',
      round(5) +
        Array.from({ length: 8 }, (_, k) =>
          round(1.3, 14 + 9.1 * Math.sin((k * Math.PI) / 4), 14 - 9.1 * Math.cos((k * Math.PI) / 4)),
        ).join(''),
    ],
  ],
  'light.brightness': [
    ['l', ALL],
    ['c', round(5.5)],
  ],
  'light.contrast': [
    ['l', LEFT],
    ['c', RIGHT],
  ],
  'light.highlights': [
    ['c', band(4, 13.4)],
    ['l', band(14.6, 24)],
  ],
  'light.shadows': [
    ['l', band(4, 13.4)],
    ['c', band(14.6, 24)],
  ],
  'light.whites': [
    ['c', band(4, 8.9)],
    ['l', band(10.1, 24)],
  ],
  'light.blacks': [
    ['l', band(4, 17.9)],
    ['c', band(19.1, 24)],
  ],
  'presence.texture': [
    ['l', ALL],
    ['c', grains(34, inDisc, 0.85)],
  ],
  'presence.clarity': [
    ['l', ALL],
    ['c', 'M14 5.5L20.5 14 14 22.5 7.5 14z'],
  ],
  'presence.dehaze': [
    ['l', band(4, 5.8)],
    ['l', band(7.3, 9.4)],
    ['c', band(11, 14)],
    ['c', band(15.3, 24)],
  ],
  'wb.temp': [
    ['#5b93ee', LEFT],
    ['#f2b134', RIGHT],
  ],
  'wb.tint': [
    ['#4fb567', LEFT],
    ['#d062c4', RIGHT],
  ],
  'presence.saturation': HUES.map((c, i) => [c, wedge(i)]),
  'presence.vibrance': [
    ...HUES.map((c, i) => /** @type {[string, string]} */ ([c, wedge(i)])),
    ['#101214', round(6.8)],
    ['c', round(5.4)],
  ],
  'color.chrome': [
    ['#a82b30', band(4, 9.9)],
    ['#b97b1f', band(11.1, 16.9)],
    ['#2c7a4a', band(18.1, 24)],
  ],
  'color.chromeBlue': [
    ['#8fb4f5', band(4, 9.9)],
    ['#4a7ddd', band(11.1, 16.9)],
    ['#2450a8', band(18.1, 24)],
  ],
  'detail.sharpen.amount': [
    ['l', ALL],
    ['c', 'M14 4L21.7 20.38A10 10 0 0 1 6.3 20.38z'],
  ],
  'detail.noise.starfish': [
    ['l', LEFT],
    ['c', RIGHT],
    ['c', grains(15, (x, y) => inDisc(x, y) && x < 12, 0.95)],
  ],
  'detail.noise.enhance': [['c', 'M14 4.5Q15.3 12.7 23.5 14 15.3 15.3 14 23.5 12.7 15.3 4.5 14 12.7 12.7 14 4.5z']],
  'effects.vignette.amount': [
    ['l', FRAME],
    ['c', 'M14 9c5 0 8 2 8 5s-3 5-8 5-8-2-8-5 3-5 8-5z'],
  ],
  'effects.grain.amount': [
    ['l', FRAME],
    ['c', grains(30, inFrame, 0.8)],
  ],
  'effects.halation.amount': [
    ['#8c2329', round(R)],
    ['#e5484d', round(6.8)],
    ['c', round(4)],
  ],
  'effects.bloom.amount': [
    ['d', round(R)],
    ['l', round(7.2)],
    ['c', round(4.2)],
  ],
  'optics.distortion': [
    ['l', 'M5 9.5Q14 5 23 9.5 25 14 23 18.5 14 23 5 18.5 3 14 5 9.5z'],
    [
      'c',
      'M13.3 7.4h1.4v13.2h-1.4zM4.2 13.3h19.6v1.4H4.2zM8.2 8.2Q6.9 14 8.2 19.8h1.3Q8.2 14 9.5 8.2zM19.8 8.2Q21.1 14 19.8 19.8h-1.3Q19.8 14 18.5 8.2z',
    ],
  ],
  'optics.vignetting': [
    ['c', FRAME],
    ['l', 'M4.5 7.5h6q-5 1.2-6 5zM23.5 7.5h-6q5 1.2 6 5zM4.5 20.5h6q-5-1.2-6-5zM23.5 20.5h-6q5-1.2 6-5z'],
  ],
  'optics.defringe.amount': [
    ['#9a5ad8', round(8.6, 12.6)],
    ['#45b06a', round(8.6, 15.4)],
    ['c', round(7)],
  ],
};
const INK = /** @type {Record<string, string>} */ ({ c: 'td-c', l: 'td-l', d: 'td-d' });

/** A control's dial face. `set(part)` turns its arc: −1..1, how far from where it starts to the end that way.
 * @param {string} path @returns {{ el: HTMLElement, set: (part: number) => void }} */
export function toneDisc(path) {
  const s = document.createElementNS(SVG, 'svg'),
    arc = document.createElementNS(SVG, 'path'),
    face = document.createElementNS(SVG, 'g');
  face.setAttribute('transform', 'translate(9.3 9.3) scale(1.05)');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 48 48',
    width: '48',
    height: '48',
    'aria-hidden': 'true',
    class: 'td',
  }))
    s.setAttribute(k, v);
  for (const [ink, d] of DRAWN[path] || [['l', ALL]]) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    if (INK[ink]) p.setAttribute('class', INK[ink]);
    else p.setAttribute('fill', ink);
    face.append(p);
  }
  arc.setAttribute('class', 'td-arc');
  s.append(face, arc);
  let was = NaN;
  return {
    el: h('span', { class: 't2-disc' }, /** @type {any} */ (s)),
    set(part) {
      const v = Math.max(-1, Math.min(1, part || 0));
      if (v === was) return;
      was = v;
      if (Math.abs(v) < 0.004) {
        arc.removeAttribute('d');
        return;
      }
      const a = Math.sign(v) * Math.max(0.05, Math.abs(v) * 0.985) * Math.PI; // (half the way round is the end of the scale)
      arc.setAttribute(
        'd',
        `M24 ${f2(24 - ARC)}A${ARC} ${ARC} 0 0 ${v > 0 ? 1 : 0} ${f2(24 + ARC * Math.sin(a))} ${f2(24 - ARC * Math.cos(a))}`,
      );
    },
  };
}
/** The controls with a drawing of their own (the tests hold every peek row to them). */
export const DISCS = Object.keys(DRAWN);
