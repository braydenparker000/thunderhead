// @ts-check
// Photos' own icons for everything that is not a control (docs/design/EDITOR.md "Photos' own drawings"; the controls' are
// signs.js): the tools, the ways to go, what a photo is given, the masks. All of one pen (pen.js): one line weight on a
// 24 px square, straight lines and quarter turns, a second tone for what the icon is about (`.gl-b`: at half
// strength, full where the tool is on: base.css).
import { at, arc, bend, box, ink, ln, n, poly, ring, sheetOf, turns } from './pen.js';

/** @typedef {import('./pen.js').Shape} Shape */
const P = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r, /** @type {number} */ t) => at(x, y, r, t);
const half = (/** @type {number} */ r, /** @type {number} */ t) => { const a = P(12, 12, r, t), b = P(12, 12, r, t + 180); return `M${a.map(n).join(' ')}A${r} ${r} 0 0 1 ${b.map(n).join(' ')}z`; };
/** A lens's iris: six blades; `open` 0..1 is how far. @param {number} open @param {number} [r] */
const iris = (open, r = 9) => turns(6, (t) => ln(...P(12, 12, r, t), ...P(12, 12, r * (0.3 + open * 0.55), t + 62)));
/** A star with five points. @param {number} x @param {number} y @param {number} r */
const starAt = (x, y, r) => Array.from({ length: 10 }, (_, k) => P(x, y, k % 2 ? r * 0.44 : r, k * 36));
const spark = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) => { const q = r * 0.24; return poly([[x, y - r], [x + q, y - q], [x + r, y], [x + q, y + q], [x, y + r], [x - q, y + q], [x - r, y], [x - q, y - q]]); };
const wand = (/** @type {number} */ x, /** @type {number} */ y) => [12 + (x - y) * Math.SQRT1_2, 12 + (x + y) * Math.SQRT1_2];
const LEFT = /** @type {Shape} */ (['S', bend([[14.5, 5], [7.5, 12], [14.5, 19]], false, 0)]), RIGHT = /** @type {Shape} */ (['S', bend([[9.5, 5], [16.5, 12], [9.5, 19]], false, 0)]), DOWN = /** @type {Shape} */ (['S', bend([[5, 9.5], [12, 16.5], [19, 9.5]], false, 0)]);
const UNDO = /** @type {Shape[]} */ ([['S', bend([[8.5, 3.5], [4, 8], [8.5, 12.5]], false, 0)], ['S', bend([[4, 8], [20, 8], [20, 19.5], [9, 19.5]], false, 5.6)]]);
const REDO = /** @type {Shape[]} */ ([['S', bend([[15.5, 3.5], [20, 8], [15.5, 12.5]], false, 0)], ['S', bend([[20, 8], [4, 8], [4, 19.5], [15, 19.5]], false, 5.6)]]);
const RESET = /** @type {Shape[]} */ ([['S', arc(12, 12.5, 8, -48, 250)], ['S', bend([[5.2, 2.8], [5.8, 7.3], [10.3, 6.8]], false, 0)]]);
const MORE = /** @type {Shape[]} */ ([['F', ring(5.6, 12, 1.15) + ring(12, 12, 1.15) + ring(18.4, 12, 1.15)]]);
const TRAY = bend([[4, 14.5], [4, 20.5], [20, 20.5], [20, 14.5]], false, 2.8);
const SEND = /** @type {Shape[]} */ ([['S', TRAY], ['s', ln(12, 16, 12, 3.5) + bend([[7.2, 8.3], [12, 3.5], [16.8, 8.3]], false, 0)]]);
const TAKE = /** @type {Shape[]} */ ([['S', TRAY], ['s', ln(12, 3, 12, 15.5) + bend([[7.2, 10.7], [12, 15.5], [16.8, 10.7]], false, 0)]]);
const SEARCH = /** @type {Shape[]} */ ([['S', ring(10.3, 10.3, 6.8) + ln(15.4, 15.4, 21, 21)]]), ZOOM = /** @type {Shape[]} */ ([...SEARCH, ['s', ln(7.3, 10.3, 13.3, 10.3, 10.3, 7.3, 10.3, 13.3)]]);
const PAGE = bend([[8, 21], [5, 21], [5, 3], [14, 3], [19, 8], [19, 21], [16, 21]], false, 2.2);
const COPY = /** @type {Shape[]} */ ([['S', box(8.5, 8.5, 12.5, 12.5, 2.6)], ['s', bend([[5.5, 15.5], [3, 15.5], [3, 3], [15.5, 3], [15.5, 5.5]], false, 2.6)]]);
const PASTE = /** @type {Shape[]} */ ([['S', bend([[8, 4.5], [4.5, 4.5], [4.5, 21], [19.5, 21], [19.5, 4.5], [16, 4.5]], false, 2.6) + box(8.5, 2.8, 7, 4, 1.4)], ['s', ln(8.5, 12, 15.5, 12, 8.5, 16, 13, 16)]]);
const FILM = /** @type {Shape[]} */ ([['S', box(2.5, 4.5, 19, 15, 2.6) + ln(2.5, 8.8, 21.5, 8.8, 2.5, 15.2, 21.5, 15.2)], ['s', ln(6.7, 4.8, 6.7, 8.5, 12, 4.8, 12, 8.5, 17.3, 4.8, 17.3, 8.5, 6.7, 15.5, 6.7, 19.2, 12, 15.5, 12, 19.2, 17.3, 15.5, 17.3, 19.2)]]);
const INFO = /** @type {Shape[]} */ ([['S', ring(12, 12, 9)], ['s', ln(12, 11.3, 12, 16.4)], ['f', ring(12, 7.7, 1.15)]]);
const GEAR = /** @type {Shape[]} */ ([['S', 'M9.90 5.22L10.29 2.86L13.71 2.86L14.10 5.22L15.31 5.72L17.25 4.33L19.67 6.75L18.28 8.69L18.78 9.90L21.14 10.29L21.14 13.71L18.78 14.10L18.28 15.31L19.67 17.25L17.25 19.67L15.31 18.28L14.10 18.78L13.71 21.14L10.29 21.14L9.90 18.78L8.69 18.28L6.75 19.67L4.33 17.25L5.72 15.31L5.22 14.10L2.86 13.71L2.86 10.29L5.22 9.90L5.72 8.69L4.33 6.75L6.75 4.33L8.69 5.72Z'], ['S', ring(12, 12, 3)]]);
const SUN = /** @type {Shape[]} */ ([['S', ring(12, 12, 4.1)], ['s', turns(8, (t) => ln(...P(12, 12, 7, t), ...P(12, 12, 9.8, t)))]]);
const IRIS = /** @type {Shape[]} */ ([['S', ring(12, 12, 9.2)], ['s', iris(0.36, 9.2)]]);
const HALVES = /** @type {Shape[]} */ ([['S', bend([[10, 4.5], [3, 4.5], [3, 19.5], [10, 19.5]], false, 2.8) + bend([[14, 4.5], [21, 4.5], [21, 19.5], [14, 19.5]], false, 2.8)], ['s', ln(12, 2, 12, 22)]]);
const TICK = bend([[4, 12.8], [9.6, 18.4], [20.2, 6.2]], false, 0), X = ln(5.8, 5.8, 18.2, 18.2, 18.2, 5.8, 5.8, 18.2);
const CASSETTE = /** @type {Shape[]} */ ([['S', box(4, 5.5, 10.5, 15, 1.6) + ln(7.2, 2.8, 11.3, 2.8, 9.25, 2.8, 9.25, 5.5)], ['s', bend([[14.5, 8.5], [21, 8.5], [21, 17.5], [14.5, 17.5]], false, 1.2)], ['S', ln(4, 10.3, 14.5, 10.3, 4, 15.7, 14.5, 15.7)]]);
const PEN = /** @type {Shape[]} */ ([['S', bend([[15.8, 3.7], [20.3, 8.2], [8.3, 20.2], [3.5, 20.5], [3.8, 15.7]], true, 1)], ['s', ln(13.3, 6.4, 17.6, 10.7)]]);
const PERSON = /** @type {Shape[]} */ ([['s', ring(12, 7.6, 3.9)], ['S', bend([[4.5, 20.8], [4.5, 14.7], [19.5, 14.7], [19.5, 20.8]], false, 5)]]);

/** @type {Record<string, Shape[]>} */
export const GLYPHS = {
  // the five tools
  tone: [['S', ln(5, 3, 5, 12.3, 5, 19.7, 5, 21, 12, 3, 12, 4.3, 12, 11.7, 12, 21, 19, 3, 19, 10.3, 19, 17.7, 19, 21)], ['s', ring(5, 16, 2.7) + ring(12, 8, 2.7) + ring(19, 14, 2.7)]],
  crop: [['S', bend([[6.5, 1.8], [6.5, 17.5], [22.2, 17.5]], false, 0)], ['s', bend([[1.8, 6.5], [17.5, 6.5], [17.5, 22.2]], false, 0)]],
  mask: [['S', arc(12, 12, 9, 180, 360)], ['s', turns(5, (t) => arc(12, 12, 9, t / 2 + 6, t / 2 + 24))], ['f', half(6.1, 180)]],
  bandaids: [['S', bend([wand(-10, -4.3), wand(10, -4.3), wand(10, 4.3), wand(-10, 4.3)].map((p) => /** @type {[number, number]} */ (p)), true, 4) + ln(.../** @type {[number, number]} */ (wand(-4.3, -4.3)), .../** @type {[number, number]} */ (wand(-4.3, 4.3)), .../** @type {[number, number]} */ (wand(4.3, -4.3)), .../** @type {[number, number]} */ (wand(4.3, 4.3)))], ['f', ring(.../** @type {[number, number]} */ (wand(-1.6, 0)), 1) + ring(.../** @type {[number, number]} */ (wand(1.6, 0)), 1)]],
  cassette: CASSETTE,
  // ways to go
  'caret-left': [LEFT], back: [LEFT], left: [LEFT], 'caret-right': [RIGHT], right: [RIGHT], 'caret-down': [DOWN], caret: [DOWN],
  undo: UNDO, redo: REDO, 'arrow-counter-clockwise': RESET, 'arrow-clockwise': [['S', arc(12, 12.5, 8, 110, 408)], ['S', bend([[18.8, 2.8], [18.2, 7.3], [13.7, 6.8]], false, 0)]],
  'clock-counter-clockwise': [...RESET, ['s', bend([[12, 8.3], [12, 12.8], [15, 14.6]], false, 0)]],
  'arrows-left-right': [['S', ln(3.5, 8, 20, 8) + bend([[15.8, 3.8], [20, 8], [15.8, 12.2]], false, 0)], ['s', ln(20.5, 16.5, 4, 16.5) + bend([[8.2, 12.8], [4, 16.5], [8.2, 20.7]], false, 0)]],
  sync: [['S', arc(12, 12, 8.2, 195, 330) + arc(12, 12, 8.2, 15, 150)], ['s', bend([[19.6, 3.6], [19.2, 8.2], [14.7, 7.6]], false, 0) + bend([[4.4, 20.4], [4.8, 15.8], [9.3, 16.4]], false, 0)]],
  'dots-three': MORE, more: MORE,
  minus: [['S', ln(5.5, 12, 18.5, 12)]], plus: [['S', ln(5.5, 12, 18.5, 12, 12, 5.5, 12, 18.5)]],
  x: [['S', X]], check: [['S', TICK]], pick: [['S', TICK]], flag: [['S', TICK]], reject: [['S', X]],
  // what a photo is, and is given
  'circle-half': HALVES, compare: HALVES, columns: [['S', box(2.5, 5, 8.2, 14, 2.4)], ['s', box(13.3, 5, 8.2, 14, 2.4)]], match: HALVES, 'split-v': HALVES,
  'split-h': [['S', bend([[4.5, 10], [4.5, 3], [19.5, 3], [19.5, 10]], false, 2.8) + bend([[4.5, 14], [4.5, 21], [19.5, 21], [19.5, 14]], false, 2.8)], ['s', ln(2, 12, 22, 12)]],
  beside: [['S', box(2.5, 6, 8.5, 12, 2.2)], ['s', box(13, 6, 8.5, 12, 2.2)]],
  'chart-bar': [['S', bend([[2.5, 20], [6, 18.5], [9, 5], [12, 11.5], [15, 8.5], [18.5, 18.5], [21.5, 20]], false, 1.8)], ['s', ln(2.5, 20, 21.5, 20)]],
  'sliders-horizontal': [['S', ln(3, 8, 11.3, 8, 18.7, 8, 21, 8, 3, 16, 5.3, 16, 12.7, 16, 21, 16)], ['s', ring(15, 8, 2.8) + ring(9, 16, 2.8)]],
  eyedropper: [['S', bend([[10.5, 9], [3.8, 15.7], [3.8, 20.2], [8.3, 20.2], [15, 13.5]], false, 1.2) + ln(9, 7.5, 16.5, 15)], ['s', bend([[12.3, 8.7], [16.2, 4.8], [19.2, 7.8], [15.3, 11.7]], false, 2)]],
  eye: [['S', 'M2.5 12Q12 1.5 21.5 12Q12 22.5 2.5 12z'], ['s', ring(12, 12, 3)]], 'eye-slash': [['s', 'M2.5 12Q12 1.5 21.5 12Q12 22.5 2.5 12z'], ['S', ln(5, 4, 19, 20)]],
  star: [['S', poly(starAt(12, 12.7, 9.6))]], 'star-fill': [['F', poly(starAt(12, 12.7, 10.2))]],
  sparkle: [['S', bend([[12, 3.4], [13.7, 10.3], [20.6, 12], [13.7, 13.7], [12, 20.6], [10.3, 13.7], [3.4, 12], [10.3, 10.3]], true, 0.5)]],
  search: SEARCH, 'magnifying-glass': SEARCH, 'magnifying-glass-plus': ZOOM, zoom: ZOOM,
  export: SEND, 'upload-simple': SEND, import: TAKE, 'download-simple': TAKE,
  'file-arrow-up': [['S', PAGE], ['s', ln(12, 21, 12, 11.5) + bend([[8.5, 15], [12, 11.5], [15.5, 15]], false, 0)]], 'file-arrow-down': [['S', PAGE], ['s', ln(12, 11.5, 12, 21) + bend([[8.5, 17.5], [12, 21], [15.5, 17.5]], false, 0)]],
  copy: COPY, paste: PASTE, 'clipboard-text': PASTE,
  trash: [['S', ln(3.5, 6.5, 20.5, 6.5) + bend([[8.5, 6.5], [8.5, 3], [15.5, 3], [15.5, 6.5]], false, 1.4) + bend([[5.8, 6.5], [6.8, 21], [17.2, 21], [18.2, 6.5]], false, 2)], ['s', ln(10, 10.5, 10.3, 17, 14, 10.5, 13.7, 17)]],
  info: INFO, 'gear-six': GEAR, gear: GEAR, aperture: IRIS,
  'magic-wand': [['S', ln(4, 20, 13.5, 10.5)], ['s', ln(16.8, 3, 16.8, 5.5, 16.8, 9.5, 16.8, 12, 12.3, 7.5, 14.8, 7.5, 18.8, 7.5, 21.3, 7.5)]],
  camera: [['S', bend([[2.5, 7.5], [7, 7.5], [8.8, 4.5], [15.2, 4.5], [17, 7.5], [21.5, 7.5], [21.5, 19.5], [2.5, 19.5]], true, 2.2)], ['s', ring(12, 13.2, 3.8)]],
  'pencil-simple': PEN, edit: PEN,
  keyboard: [['S', box(2, 5.5, 20, 13, 2.6)], ['s', ln(6, 9.5, 6.1, 9.5, 10, 9.5, 10.1, 9.5, 14, 9.5, 14.1, 9.5, 18, 9.5, 18.1, 9.5, 8, 14.5, 16, 14.5)]],
  grid: [['S', box(3, 3, 18, 18, 3)], ['s', ln(9, 3, 9, 21, 15, 3, 15, 21, 3, 9, 21, 9, 3, 15, 21, 15)]],
  sun: SUN, 'sun-dim': SUN,
  palette: [['S', ring(12, 8.7, 5.3) + ring(8.8, 14.3, 5.3)], ['s', ring(15.2, 14.3, 5.3)]],
  drop: [['S', bend([[12, 2.6, 0.4], [18.4, 11.6], [18.4, 20.8], [5.6, 20.8], [5.6, 11.6]], true, 5.4)], ['s', arc(12, 14.4, 3.4, 90, 180)]],
  stack: [['S', box(3, 8.5, 13.5, 12.5, 2.6)], ['s', bend([[7, 5.8], [19, 5.8], [19, 17]], false, 2.6) + bend([[10.5, 3], [21.7, 3], [21.7, 13.5]], false, 2.6)]],
  'film-strip': FILM, cull: FILM,
  filter: [['S', ln(3, 7, 21, 7, 9.5, 17, 14.5, 17)], ['s', ln(6.5, 12, 17.5, 12)]], sort: [['S', ln(7.5, 4, 7.5, 20) + bend([[3.8, 7.7], [7.5, 4], [11.2, 7.7]], false, 0)], ['s', ln(16.5, 4, 16.5, 20) + bend([[12.8, 16.3], [16.5, 20], [20.2, 16.3]], false, 0)]],
  select: [['S', box(3, 3, 18, 18, 3.4)], ['s', bend([[7.8, 12.3], [10.8, 15.3], [16.3, 8.9]], false, 0)]],
  circle: [['S', ring(12, 12, 8)]], tag: [['S', bend([[3, 4.5], [13, 4.5], [21, 12], [13, 19.5], [3, 19.5]], true, 2)], ['f', ring(7.7, 12, 1.5)]],
  folder: [['S', bend([[2.5, 5], [9.5, 5], [12, 8], [21.5, 8], [21.5, 19.5], [2.5, 19.5]], true, 2)]], style: CASSETTE,
  album: [['S', bend([[4.5, 3], [20, 3], [20, 21], [4.5, 21]], true, 2) + ln(8, 3, 8, 21)], ['s', box(11, 7, 5.5, 5, 1)]],
  disk: [['S', box(2.5, 5, 19, 14, 2.8) + ln(2.5, 14, 21.5, 14)], ['f', ring(17.8, 16.5, 1)]],
  card: [['S', bend([[5, 3], [14.5, 3], [19, 7.5], [19, 21], [5, 21]], true, 2)], ['s', ln(8.5, 6.3, 8.5, 9.5, 11.5, 6.3, 11.5, 9.5, 14.5, 6.8, 14.5, 9.5)]],
  warn: [['S', bend([[12, 3.5], [21.8, 20.5], [2.2, 20.5]], true, 1.4)], ['s', ln(12, 9.5, 12, 14.3)], ['f', ring(12, 17.3, 1.1)]],
  // the lights a white balance is set by
  cloud: [['S', bend([[6, 18.5], [2.5, 18.5], [2.5, 12], [7, 12], [7, 6.5], [15, 6.5], [15, 11.5], [21.5, 11.5], [21.5, 18.5]], true, 3.2)]],
  shade: [['S', bend([[3, 11.5], [12, 4], [21, 11.5]], false, 0.8) + bend([[6, 9.5], [6, 20.5], [18, 20.5], [18, 9.5]], false, 1)], ['s', ln(9.5, 20, 17.5, 12, 13.5, 20, 17.5, 16)]],
  bulb: [['S', bend([[9, 16.5], [9, 14.5], [5.8, 12], [5.8, 3], [18.2, 3], [18.2, 12], [15, 14.5], [15, 16.5]], true, 3.6) + ln(9.5, 20.5, 14.5, 20.5)], ['s', ln(12, 12, 12, 16) + bend([[9.8, 9.2], [12, 11.8], [14.2, 9.2]], false, 0)]],
  tube: [['S', box(3, 7, 18, 5, 2.5)], ['s', ln(7, 16, 6, 18.5, 12, 16, 12, 18.5, 17, 16, 18, 18.5)]],
  flash: [['S', bend([[13.5, 2.5], [5, 13.5], [11.5, 13.5], [10.5, 21.5], [19, 10.5], [12.5, 10.5]], true, 0.8)]],
  // the shapes of a mask, a crop and a spot
  square: [['S', box(4, 4, 16, 16, 2.6)]],
  'selection-foreground': [['S', bend([[8, 3], [3, 3], [3, 8]], false, 2.6) + bend([[16, 3], [21, 3], [21, 8]], false, 2.6) + bend([[3, 16], [3, 21], [8, 21]], false, 2.6) + bend([[21, 16], [21, 21], [16, 21]], false, 2.6)], ['s', ring(12, 9.8, 2.5) + bend([[7.8, 17.3], [7.8, 14.3], [16.2, 14.3], [16.2, 17.3]], false, 2.8)]],
  'cloud-sun': [['S', bend([[6, 18.5], [2.8, 18.5], [2.8, 13], [7, 13], [7, 8.5], [14.5, 8.5], [14.5, 12.5], [18.5, 12.5], [18.5, 18.5]], true, 2.6)], ['s', arc(16.5, 7.5, 3.7, -60, 150)]],
  user: PERSON, person: PERSON,
  'paint-brush': [['S', bend([[20.8, 3.2], [12.3, 14.7], [9.3, 11.7]], true, 1)], ['s', 'M8.3 13.2L10.8 15.7Q10.5 20.6 3.3 20.5Q5.8 18.8 5.7 16.3Q5.8 13.9 8.3 13.2z']],
  eraser: [['S', bend([[14.8, 3.8], [20.2, 9.2], [9.7, 19.7], [6.8, 19.7], [3.3, 16.2], [3.3, 15.3]], true, 1.4) + ln(9.5, 9.2, 14.9, 14.6)], ['s', ln(14, 20.5, 21, 20.5)]],
  gradient: [['S', box(3, 3, 18, 18, 3)], ['s', ln(6.4, 6.8, 17.6, 6.8, 6.4, 8.9, 17.6, 8.9, 6.4, 11.7, 17.6, 11.7, 6.4, 15.6, 17.6, 15.6)]],
  'circle-dashed': [['s', turns(8, (t) => arc(12, 12, 9, t + 6, t + 34))], ['S', ring(12, 12, 4.4)]],
  'flip-horizontal': [['S', bend([[9.5, 5], [9.5, 19], [2.5, 19]], true, 0.8)], ['s', bend([[14.5, 5], [14.5, 19], [21.5, 19]], true, 0.8)], ['S', ln(12, 2.5, 12, 21.5)]],
  'flip-vertical': [['S', bend([[5, 9.5], [19, 9.5], [19, 2.5]], true, 0.8)], ['s', bend([[5, 14.5], [19, 14.5], [19, 21.5]], true, 0.8)], ['S', ln(2.5, 12, 21.5, 12)]],
  'arrow-u-up-left': [['S', box(10, 11, 11, 10, 2.2)], ['s', bend([[4.5, 14], [4.5, 5.5], [14, 5.5]], false, 3.6) + bend([[1.6, 11.1], [4.5, 14], [7.4, 11.1]], false, 0)]],
  'arrow-u-up-right': [['S', box(3, 11, 11, 10, 2.2)], ['s', bend([[19.5, 14], [19.5, 5.5], [10, 5.5]], false, 3.6) + bend([[22.4, 11.1], [19.5, 14], [16.6, 11.1]], false, 0)]],
  swap: [['S', box(3, 3, 11, 18, 2.4)], ['s', bend([[17, 10], [21, 10], [21, 21], [17, 21]], false, 2.4)]],
  ruler: [['S', box(1.8, 7.5, 20.4, 9, 2.2)], ['s', ln(7, 7.5, 7, 11, 12, 7.5, 12, 12.5, 17, 7.5, 17, 11)]],
  'line-segment': [['S', ln(6.9, 17.1, 17.1, 6.9)], ['s', ring(5, 19, 2.6) + ring(19, 5, 2.6)]],
  perspective: [['S', bend([[6.5, 4], [17.5, 4], [21.5, 20], [2.5, 20]], true, 0.8)], ['s', ln(12, 4, 12, 20, 4.7, 11.3, 19.3, 11.3)]],
  stamp: [['S', bend([[9, 3], [15, 3], [14, 12.5], [20, 12.5], [20, 17], [4, 17], [4, 12.5], [10, 12.5]], true, 1.4)], ['s', ln(4, 20.8, 20, 20.8)]],
  'lock-simple': [['S', box(4.5, 10.5, 15, 10.5, 2.6)], ['s', bend([[8, 10.5], [8, 3.5], [16, 3.5], [16, 10.5]], false, 4)]], 'lock-simple-open': [['S', box(4.5, 10.5, 15, 10.5, 2.6)], ['s', bend([[8, 10.5], [8, 3.5], [16, 3.5], [16, 6.5]], false, 4)]],
  invert: [['S', ring(12, 12, 9)], ['F', 'M12 3A9 9 0 0 1 12 21z']], intersect: [['S', ring(9, 12, 6) + ring(15, 12, 6)], ['f', 'M12 6.8A6 6 0 0 1 12 17.2A6 6 0 0 1 12 6.8z']], subtract: [['S', ring(9.5, 9.5, 6.5)], ['s', ring(15.5, 15.5, 5)]],
  crosshair: [['S', ring(12, 12, 7)], ['s', ln(12, 2, 12, 7, 12, 17, 12, 22, 2, 12, 7, 12, 17, 12, 22, 12)]],
  vanish: [['S', turns(10, (t) => arc(12, 12, 9.2, t, t + 20))], ['f', spark(12, 12, 5.2)]],
  'dots-six-vertical': [['F', [6, 12, 18].map((y) => ring(8.7, y, 1.3) + ring(15.3, y, 1.3)).join('')]],
  'arrow-up': [['S', ln(12, 20.5, 12, 4) + bend([[5.5, 10.5], [12, 4], [18.5, 10.5]], false, 0)]], 'arrow-down': [['S', ln(12, 3.5, 12, 20) + bend([[5.5, 13.5], [12, 20], [18.5, 13.5]], false, 0)]],
  play: [['F', bend([[7, 3.5], [20.5, 12], [7, 20.5]], true, 1.2)]], pause: [['F', box(5.5, 4, 4.5, 16, 1.2) + box(14, 4, 4.5, 16, 1.2)]],
  waveform: [['S', ln(3, 10.5, 3, 13.5, 7.5, 7, 7.5, 17, 16.5, 8.5, 16.5, 15.5, 21, 10.5, 21, 13.5)], ['s', ln(12, 3.5, 12, 20.5)]],
  'hand-pointing': [['S', bend([[8.5, 13.5], [8.5, 4.5], [11.8, 4.5], [11.8, 11], [19, 11], [19, 20.8], [9.5, 20.8], [4.3, 14.8], [6.3, 12.9]], true, 1.7)], ['s', arc(10.1, 6, 5.3, -100, 100)]],
  // what the editor opens (the strip's doors: tools/kit.js)
  curve: [['S', box(3, 3, 18, 18, 3)], ['s', 'M6 18C11 17 13 7 18 6'], ['f', ring(10.3, 14.3, 1.6) + ring(13.8, 9.5, 1.6)]],
  levels: [['S', bend([[3, 14.5], [7, 13], [10, 4], [14, 4.6], [17.5, 13], [21, 14.5]], false, 2.6)], ['f', [4.5, 12, 19.5].map((x) => poly([[x, 17.2], [x + 2.5, 21.6], [x - 2.5, 21.6]])).join('')]],
  tonemap: [['S', box(3, 3, 18, 18, 3)], ['s', 'M6 18C13 18 11 6 18 6']],
  mixer: [['S', ln(5, 3.5, 5, 8.4, 5, 13.6, 5, 20.5, 12, 3.5, 12, 12.4, 12, 17.6, 12, 20.5, 19, 3.5, 19, 6.4, 19, 11.6, 19, 20.5)], ['s', ring(5, 11, 2.6) + ring(12, 15, 2.6) + ring(19, 9, 2.6)]],
  wheels: [['S', ring(12, 12, 9)], ['s', ring(15.2, 8.6, 2) + ln(12, 12, 13.7, 10.2)]],
  bw: [['S', box(3, 3, 18, 18, 3)], ['f', bend([[12, 6], [18, 6, 1.4], [18, 18, 1.4], [12, 18]], true, 0)]],
  ranges: [['S', ring(12, 12, 9)], ['s', ring(12, 12, 4.4) + arc(12, 12, 6.7, -40, 40)]],
  skin: [['S', bend([[15, 21], [15, 17.5], [19, 17.5], [19, 13], [21, 13], [18.5, 8.5], [18.5, 3], [5, 3], [5, 21]], false, 2.6)], ['f', ring(12, 10.5, 1.2)]],
  calibration: [['S', ring(12, 8.4, 4.9) + ring(8.2, 14.8, 4.9) + ring(15.8, 14.8, 4.9)], ['f', ring(12, 12.7, 1.3)]],
  grain: [['S', box(3, 3, 18, 18, 3)], ['f', [[7, 7, 1.4], [12, 6.5, 1], [17, 8, 1.4], [6.8, 12, 1], [11, 11, 1.4], [16, 12.5, 1], [8, 16.8, 1.4], [12.5, 16, 1], [17, 17, 1.4]].map(([x, y, r]) => ring(x, y, r)).join('')]],
  recipe: [['S', box(4, 3, 16, 18, 2.6)], ['s', ln(7.6, 8, 12, 8, 7.6, 12, 12, 12, 7.6, 16, 12, 16, 14.8, 8, 16.4, 8, 14.8, 12, 16.4, 12, 14.8, 16, 16.4, 16)]],
  'grid-key': [['S', box(3.5, 3.5, 17, 17, 2.6)], ['s', ln(12, 3.5, 12, 20.5, 3.5, 12, 20.5, 12)], ['f', ring(15.6, 8.4, 1.5)]],
  target: [['S', ring(12, 12, 8.5)], ['s', ln(12, 7.5, 12, 16.5) + bend([[9.4, 9.8], [12, 7.2], [14.6, 9.8]], false, 0) + bend([[9.4, 14.2], [12, 16.8], [14.6, 14.2]], false, 0)]],
  upright: [['S', bend([[6, 21], [6, 7.5], [12, 3], [18, 7.5], [18, 21]], false, 0.8) + ln(3, 21, 21, 21)], ['s', ln(12, 9, 12, 21)]],
};
/** The glyph as an SVG element (empty for a name the family has not: tests/photos-glyphs.test.mjs holds every name the
 * screens use to it). @param {string} name @param {number} size @param {string} [cls] @returns {SVGElement} */
export function glyph(name, size, cls = '') {
  const s = sheetOf(size, cls);
  ink(s, GLYPHS[name] || []);
  return s;
}
/** A rating as `k` small stars in one picture (filled; rimmed with dark so it reads over any photo).
 * @param {number} k @param {number} size px, each @param {string} [cls] */
export function starRow(k, size, cls = '') {
  const s = sheetOf(size, `gl-stars${cls ? ` ${cls}` : ''}`, `0 0 ${24 * k} 24`);
  s.setAttribute('width', String(size * k)); s.setAttribute('fill', 'currentColor');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', Array.from({ length: k }, (_, i) => poly(starAt(12 + 24 * i, 12.7, 10.2))).join(''));
  s.append(p);
  return s;
}
