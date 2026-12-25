// @ts-check
// The room developed like a photograph: the last step of every picture, whether one stands, looks about or walks.
// The film's own curve (shaders.js `develop`) gives one brown light all over; here the print is balanced between
// candle and moon, so stone comes out as stone and gold stands apart from it, its darks go deep and its lights roll
// off without turning orange. All of that is worked out once, into a small cube of colours (`print`) every program
// looks its own colour up in, so it costs one read of a texture a dot however much is asked of it. Over it: each
// place's exposure and balance, the lens's darker corners, and less than a step of dither, which keeps the darks from
// banding and never moves (a film's grain, new at every picture, made a walk look like gravel: the owner, 2026-12-25).

import { clamp, lerp } from './math.js';

/** Colours along each side of the cube, and the brightest it takes in (a flame's flicker goes a little over white). */
const SIDE = 33;
const TOP = 1.1;
/** The texture unit the cube stays on, out of the way of all others. */
export const UNIT = 15;

/**
 * How each place is developed: its exposure in stops, its balance (above nought toward the candle's gold, below toward
 * the moon's blue), and how much the corners fall off. On a walk, or as one place dissolves into another, the one runs
 * into the other.
 * @type {Record<string, [number, number, number]>}
 */
export const PRINTS = {
  desk: [0.32, 0, 0.3],
  book: [0.08, -0.25, 0.1],
  hall: [0.2, 0, 0.22],
  organ: [-0.12, 0, 0.2],
  parlour: [0.36, 0, 0.3],
  window: [0.12, 0, 0.3],
  media: [0.3, 0, 0.3],
  books: [0.35, 0.2, 0.3],
  icons: [0.3, 0, 0.3],
  dome: [0.68, 0.4, 0.3],
  clock: [0.3, 0, 0.3],
  gallery: [0.3, 0.1, 0.3],
};
/** The room's fill, let down: how far toward its small hours the light of the great crown and the far candles is
 * taken at any hour, so the near ones and the moon tell (each picture carries what is left then, traced). And how
 * much more of the moon there is than the film saw. */
const FILL = 0.45;
const MOON = 1.35;
/** By one in the morning the eye has opened (stops), and takes less candle for white; and a little of the evening is left
 * in the corners, or a picture on a far wall would be lost. */
const LATE = { stops: 0.5, balance: -0.7, fill: 0.84 };
/** Half a step of a screen's 256, near enough. */
export const DITHER = 0.0035;

/** The curve, on brightness as the screen has it. */
const CURVE = [
  [0, 0],
  [0.05, 0.026],
  [0.11, 0.075],
  [0.2, 0.17],
  [0.3, 0.29],
  [0.43, 0.445],
  [0.6, 0.65],
  [0.76, 0.83],
  [0.92, 0.95],
  [1.1, 1],
];
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const toLight = (/** @type {number} */ s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
const toScreen = (/** @type {number} */ l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
/** How steeply the curve runs through each of its points, so that it never turns back. */
const SLOPES = CURVE.map((_, i) => {
  const rise = (/** @type {number} */ k) => (CURVE[k + 1][1] - CURVE[k][1]) / (CURVE[k + 1][0] - CURVE[k][0]);
  if (!i) return rise(0);
  if (i === CURVE.length - 1) return rise(i - 1);
  return 2 / (1 / rise(i - 1) + 1 / rise(i));
});
/** @param {number} x */
function curve(x) {
  let i = 0;
  while (i < CURVE.length - 2 && x > CURVE[i + 1][0]) i++;
  const [[a, p], [b, q]] = [CURVE[i], CURVE[i + 1]];
  const w = b - a;
  const t = clamp((x - a) / w, 0, 1);
  const u = 1 - t;
  return p * u * u * (1 + 2 * t) + q * t * t * (3 - 2 * t) + w * t * u * (SLOPES[i] * u - SLOPES[i + 1] * t);
}

/** Both ways between light and the screen, and the curve on light, as tables: a step finer the darker it is, so nothing is
 * worked out by powers forty thousand times over while somebody waits for the room. */
const STEPS = 2048;
const MOST = 1.6;
const table = (/** @type {(l: number) => number} */ f) =>
  Float64Array.from({ length: STEPS + 2 }, (_, i) => f(MOST * (i / STEPS) ** 2));
const SCREEN = table(toScreen);
const CURVED = table((l) => toLight(curve(Math.min(toScreen(l), TOP))));
/** @param {Float64Array} t @param {number} l */
function look(t, l) {
  const x = Math.sqrt(Math.min(l, MOST) / MOST) * STEPS;
  const i = x | 0;
  return t[i] + (t[i + 1] - t[i]) * (x - i);
}

/** One colour as the print has it: screen colours in (up to TOP), screen colours out.
 * @param {number} r @param {number} g @param {number} b @param {number[] | Float64Array} [out] */
export const print = (r, g, b, out = [0, 0, 0]) => printed(toLight(r), toLight(g), toLight(b), out);

/** @template {number[] | Float64Array} T @param {number} R @param {number} G @param {number} B @param {T} out */
function printed(R, G, B, out) {
  // brightness and colour apart, as the eye has them (Ottosson's Oklab)
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  let x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  let y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hue = Math.atan2(y, x);
  const warm = smooth(-0.5, 0.35, hue) * (1 - smooth(1.75, 2.3, hue));
  const C = Math.sqrt(x * x + y * y);
  // the brown over everything comes off what is warm and pale in colour, stone above all; the brightest keeps some of
  // the candle, the darkest most of its own, and gold nearly all
  const off =
    warm *
    smooth(0.02, 0.34, L) *
    (1 - 0.6 * smooth(0.52, 0.9, L)) *
    Math.min(1, C / 0.045) *
    (1 - 0.6 * smooth(0.062, 0.105, C));
  x -= 0.0065 * off;
  y -= 0.0225 * off;
  // what is left of gold is worth more, and keeps to amber, short of yellow; the curve below makes orange louder of its
  // own accord, so it is let down before; the glass's blues a little less
  const gold = warm * smooth(0.95, 1.25, hue);
  const k =
    1 +
    0.14 * gold * smooth(0.055, 0.09, C) * (1 - smooth(0.105, 0.16, C)) -
    0.16 * (warm - gold) * smooth(0.07, 0.11, C) * smooth(0.62, 0.9, hue) -
    0.14 * (1 - warm) * smooth(0.1, 0.2, C);
  const deep = 1 - smooth(0.1, 0.32, L);
  x = (x + 0.09 * y * gold * smooth(0.065, 0.11, C)) * k - 0.0012 * deep;
  y = y * k - 0.0045 * deep;
  const l3 = (L + 0.3963377774 * x + 0.2158037573 * y) ** 3;
  const m3 = (L - 0.1055613458 * x - 0.0638541728 * y) ** 3;
  const s3 = (L - 0.0894841775 * x - 1.291485548 * y) ** 3;
  const r = Math.max(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3, 0);
  const g = Math.max(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3, 0);
  const b = Math.max(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3, 0);
  // the curve moves brightness and leaves the colour be, but for a quarter of it, as film does
  const Y = Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 1e-6);
  const to = look(CURVED, Y);
  const keep = (0.72 * to) / Y;
  const R1 = keep * r + 0.28 * look(CURVED, r);
  const G1 = keep * g + 0.28 * look(CURVED, g);
  const B1 = keep * b + 0.28 * look(CURVED, b);
  // what is too bright for the screen goes toward white, not toward orange
  const top = Math.max(R1, G1, B1);
  const f = top > 1 ? (1 - to) / Math.max(top - to, 1e-6) : 1;
  out[0] = Math.min(look(SCREEN, Math.max(to + (R1 - to) * f, 0)), 1);
  out[1] = Math.min(look(SCREEN, Math.max(to + (G1 - to) * f, 0)), 1);
  out[2] = Math.min(look(SCREEN, Math.max(to + (B1 - to) * f, 0)), 1);
  return out;
}

/** The cube, ten bits a colour. */
export function cube() {
  const d = new Uint32Array(SIDE ** 3);
  const at = Float64Array.from({ length: SIDE }, (_, i) => toLight((i / (SIDE - 1)) * TOP));
  const c = new Float64Array(3);
  for (let n = 0; n < d.length; n++) {
    printed(at[n % SIDE], at[((n / SIDE) | 0) % SIDE], at[(n / SIDE / SIDE) | 0], c);
    d[n] = ((3 << 30) | ((c[2] * 1023 + 0.5) << 20) | ((c[1] * 1023 + 0.5) << 10) | (c[0] * 1023 + 0.5)) >>> 0;
  }
  return d;
}

/** What every program is told of the print, and what it does with a colour at the last (`graded`); and the light of a
 * spot with the fill let down and the moon come up (`dusk`; n: what is left there in the small hours; c: its colour, for
 * the moon does nothing more for blue glass). */
export const LENS = `
layout(std140) uniform Lens {
  vec4 uPrint; // exposure and balance; how much the corners fall off
  vec4 uFrame; // two over the picture's size, how much dither
  vec4 uDusk; // how far the fill is let down, how much more moon, the flicker of all the candles
  vec4 uStir; // and the desk's own, the altar's, the crown's and the rest's
};`;
/** How the light of a spot in the room stirs with the flames that light it, as the finished pictures' own maps have it
 * (each group's part there, fitted to those maps). */
export const STIRRED = `
float stirred(vec3 p) {
  vec3 d = p - vec3(0., 1.75, 6.25), a = p - vec3(0., 1.9, -10.6);
  float y = p.y - 9.2, r = dot(p.xz, p.xz), s = r + y * y + 10.56;
  vec3 e = vec3(1.17 / (dot(d, d) + .8), 5. / (dot(a, a) + 11.2), 66. / (sqrt(max(s * s - 42.25 * r, 0.)) + 21.9) * (p.z > 13.6 ? .08 : 1.));
  return uDusk.z * (1. + (dot(e, uStir.xyz) + uStir.w) / (e.x + e.y + e.z + 1.));
}
`;
/** Which flicker (space.js `flicker`) a flame of a group keeps to, from 1: the desk's, the altar's, the crown's, the
 * rest's; 5 is the rest's too, behind red glass. @type {Record<string, number>} */
const KEEPS = { desk: 1, near: 1, console: 1, altar: 2, corona: 3, votive: 5 };
/** @param {unknown} group */
export const keepsTo = (group) => KEEPS[String(group)] ?? 4;
/** Between a step down and a step up, another for every dot of the screen, and always the same one. */
export const SPECK = `
float speck() {
  vec3 h = fract(gl_FragCoord.xyx * vec3(.1031, .1030, .0973));
  h += dot(h, h.yzx + 33.33);
  return fract((h.x + h.y) * h.z) - fract((h.x + h.z) * h.y);
}
`;
export const GRADED = `${SPECK}
uniform mediump sampler3D uGrade;
vec3 graded(vec3 c) {
  vec2 p = gl_FragCoord.xy * uFrame.xy - 1.;
  float r = dot(p, p) * .5;
  c = texture(uGrade, c * uPrint.rgb * ((1. - uPrint.a * r * r) * ${((SIDE - 1) / SIDE / TOP).toFixed(6)}) + ${(0.5 / SIDE).toFixed(6)}).rgb;
  return c + speck() * uFrame.z;
}
vec3 dusk(vec3 n, vec3 c) { return mix(vec3(1.), n, uDusk.x) * (1. + max(n.b - n.r, 0.) * smoothstep(-.06, .04, c.r - c.b) * uDusk.y * vec3(.55, .9, 1.5)); }
`;

/** Tells a new program where the cube of colours is, if it looks anything up in it.
 * @param {WebGL2RenderingContext} gl @param {WebGLProgram} p */
export function develops(gl, p) {
  const at = gl.getUniformLocation(p, 'uGrade');
  if (!at) return;
  gl.useProgram(p);
  gl.uniform1i(at, UNIT);
}

/** @param {WebGL2RenderingContext} gl */
export function createGrade(gl) {
  const lut = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + UNIT);
  gl.bindTexture(gl.TEXTURE_3D, lut);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB10_A2, SIDE, SIDE, SIDE, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, cube());
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  const told = new Float32Array(16);
  const ubo = gl.createBuffer();
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
  gl.bufferData(gl.UNIFORM_BUFFER, told.byteLength, gl.DYNAMIC_DRAW);
  /** How far the fill is let down at this hour. @param {number} late */
  const dusk = (late) => lerp(FILL, LATE.fill, late);
  return {
    dusk,
    /**
     * Before a frame is drawn. @param {{ width: number, height: number }} size @param {string} from @param {string} to
     * @param {number} share how far one has come from the one place to the other @param {number} late
     * @param {{ all: number, live: number[] }} stir the candles' flicker @param {number} [dither] none on a sheet that has more
     *   than a screen's steps
     */
    frame({ width, height }, from, to, share, late, stir, dither = DITHER) {
      const [a, b] = [PRINTS[from] ?? PRINTS.desk, PRINTS[to] ?? PRINTS.desk];
      const [stops, own, corners] = a.map((v, i) => lerp(v, b[i], share));
      const e = 2 ** ((stops + LATE.stops * late) / 2.2);
      const balance = own + LATE.balance * late;
      told.set([e * (1 + 0.05 * balance), e, e * (1 - 0.1 * balance), corners, 2 / width, 2 / height, dither, 0]);
      told.set([dusk(late), MOON, stir.all, 0, ...stir.live], 8);
      gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, told);
    },
  };
}
