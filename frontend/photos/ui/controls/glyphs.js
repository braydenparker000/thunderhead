// @ts-check
// Photos' own icons (2027-01-01, docs/design/EDITOR.md "Photos' own drawings"): one family for the editor, the Library
// and the masks, in place of three borrowed line sets. Each is drawn on a 28 px square with round corners and round
// ends, in at most two tones. The five tools are a white outline round a core; on the tool in hand the core turns red
// (`.gl-b`, each screen's CSS), so the red is always what the tool is about: the picture in the crop, the mask in its
// frame, the film out of its cassette. Pick and Reject are a tick and a cross as a pen leaves them.
//
// A glyph is a list of shapes, `<kind> <path data>`: F solid, E solid with holes (even-odd), S a line of the width that
// follows it, O an outline; the same in small letters for the second tone.
const SVG = 'http://www.w3.org/2000/svg';
const n = (/** @type {number} */ x) => String(Math.round(x * 100) / 100);
/** A point on a circle about the middle; 0 is up, clockwise, in turns. @param {number} r @param {number} t */
const at = (r, t) => `${n(14 + r * Math.sin(t * 2 * Math.PI))} ${n(14 - r * Math.cos(t * 2 * Math.PI))}`;
const ring = (/** @type {number} */ r, x = 14, y = 14) =>
  `M${n(x - r)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const turns = (/** @type {number} */ k, /** @type {(t: number) => string} */ f) =>
  Array.from({ length: k }, (_, i) => f(i / k)).join('');

/** A lens's iris: seven blades. `open` 0..1 is how far. @param {number} open */
export const iris = (open) => turns(7, (t) => `M${at(10.6, t)}L${at(11 * open, t + 0.165)}`);
/** The star a small aperture makes of a light: long, thin points. @param {number} r @param {number} cy @param {number} k */
function sunstar(r, cy, k) {
  const p = (/** @type {number} */ q, /** @type {number} */ t) =>
      `${n(14 + q * Math.sin(t * 2 * Math.PI))} ${n(cy - q * Math.cos(t * 2 * Math.PI))}`,
    s = 1 / k;
  return `M${p(r, 0)}${turns(k, (t) => `Q${p(r * 0.43, t + s * 0.27)} ${p(r * 0.35, t + s / 2)}Q${p(r * 0.43, t + s * 0.73)} ${p(r, t + s)}`)}z`;
}
// the tone disc's left half, engraved
const hatch = [6.2, 8.8, 11.4, 14, 16.6, 19.2, 21.8]
  .map((y) => `M${n(14 - Math.sqrt(100 - (y - 14) ** 2))} ${y}H12.4`)
  .join('');
/** A star with points soft enough to sit beside the rest. */
const STAR = `M${Array.from({ length: 10 }, (_, k) => { const q = k % 2 ? 5.2 : 10.8, t = (k * Math.PI) / 5; return `${n(14 + q * Math.sin(t))} ${n(14.9 - q * Math.cos(t))}`; }).join('L')}z`,
  FRAME = 'M4.5 4h19A1.5 1.5 0 0 1 25 5.5v17a1.5 1.5 0 0 1-1.5 1.5h-19A1.5 1.5 0 0 1 3 22.5v-17A1.5 1.5 0 0 1 4.5 4z';
const LEFT = 'S2.6 M17 5.5 8.5 14l8.5 8.5',
  RIGHT = 'S2.6 M11 5.5l8.5 8.5-8.5 8.5',
  DOWN = 'S2.6 M5.5 10.5l8.5 8.5 8.5-8.5';
const UNDO = ['S2.5 M8 10.5h9.5a6 6 0 0 1 0 12H10.5', 'F M11 4.5v12L3.5 10.5z'],
  REDO = ['S2.5 M20 10.5h-9.5a6 6 0 0 0 0 12h7', 'F M17 4.5v12l7.5-6z'];
const RESET = ['S2.4 M8.1 8.1a8.7 8.7 0 1 1-2.4 8', 'F M4 3.8l8.3 1.3-6.3 6.4z'];
const MORE = [`F ${ring(1.7, 6)}${ring(1.7)}${ring(1.7, 22)}`];
const TRAY = 'S2.4 M4 16.5v6A1.5 1.5 0 0 0 5.5 24h17a1.5 1.5 0 0 0 1.5-1.5v-6';
const SEND = [TRAY, 'S2.6 M14 18.5V10', 'F M14 3l6.2 8H7.8z'],
  TAKE = [TRAY, 'S2.6 M14 3v8', 'F M14 18.5l6.2-8H7.8z'];
const COPY = [
  's2 M10 7V5a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-2',
  'F M5.3 9.5h11.4a1.3 1.3 0 0 1 1.3 1.3v11.9a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 22.7V10.8a1.3 1.3 0 0 1 1.3-1.3z',
];
const PASTE = [
  'S2.2 M9 6H6.5A1.5 1.5 0 0 0 5 7.5v15A1.5 1.5 0 0 0 6.5 24h15a1.5 1.5 0 0 0 1.5-1.5v-15A1.5 1.5 0 0 0 21.5 6H19',
  'F M10.5 3.5h7a1 1 0 0 1 1 1v4h-9v-4a1 1 0 0 1 1-1z',
  's2 M9.5 14h9M9.5 18.5h6',
];
const TRASH = [
  'S2.4 M4.5 7.5h19M10.5 7V4.2h7V7',
  'E M6.8 10.5h14.4l-.9 12.1a1.5 1.5 0 0 1-1.5 1.4H9.2a1.5 1.5 0 0 1-1.5-1.4zM10.7 13l.4 8h1.7l-.3-8zM15.5 13l-.3 8h1.7l.4-8z',
];
const SEARCH = ['S2.4 M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z', 'S3.8 M18.3 18.3l5.2 5.2'];
const FILM = ['E M6 4.4h16a3.2 3.2 0 0 1 3.2 3.2v12.8a3.2 3.2 0 0 1 -3.2 3.2h-16a3.2 3.2 0 0 1 -3.2 -3.2v-12.8a3.2 3.2 0 0 1 3.2 -3.2zM6.8 7h1.4a.6 .6 0 0 1 .6 .6v1a.6 .6 0 0 1 -.6 .6h-1.4a.6 .6 0 0 1 -.6 -.6v-1a.6 .6 0 0 1 .6 -.6zM13.3 7h1.4a.6 .6 0 0 1 .6 .6v1a.6 .6 0 0 1 -.6 .6h-1.4a.6 .6 0 0 1 -.6 -.6v-1a.6 .6 0 0 1 .6 -.6zM19.8 7h1.4a.6 .6 0 0 1 .6 .6v1a.6 .6 0 0 1 -.6 .6h-1.4a.6 .6 0 0 1 -.6 -.6v-1a.6 .6 0 0 1 .6 -.6zM6.8 18.8h1.4a.6 .6 0 0 1 .6 .6v1a.6 .6 0 0 1 -.6 .6h-1.4a.6 .6 0 0 1 -.6 -.6v-1a.6 .6 0 0 1 .6 -.6zM13.3 18.8h1.4a.6 .6 0 0 1 .6 .6v1a.6 .6 0 0 1 -.6 .6h-1.4a.6 .6 0 0 1 -.6 -.6v-1a.6 .6 0 0 1 .6 -.6zM19.8 18.8h1.4a.6 .6 0 0 1 .6 .6v1a.6 .6 0 0 1 -.6 .6h-1.4a.6 .6 0 0 1 -.6 -.6v-1a.6 .6 0 0 1 .6 -.6z'];
const INFO = [`S2.3 ${ring(10)}`, 'F M12.7 12.5h2.6v7.7h-2.6zM12.5 7.8h3v2.7h-3z'];
const DIAL = [`S2.4 ${ring(6.4)}`, 'S2.4 M14 13.5V7.8', `F ${Array.from({ length: 7 }, (_, k) => { const [x, y] = at(11, (k - 3) * 0.118).split(' '); return ring(1.15, +x, +y); }).join('')}`];
const IRIS = [`S2.2 ${ring(10.8)}`, `S1.8 ${iris(0.42)}`],
  HALVES = ['s2.2 M11.5 5H7a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h4.5', 'S2.2 M16.5 5H21a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-4.5z'];
// the two marks a photo is given, as a pen leaves them: thick where it starts, thin where it lifts
const TICK = 'F M4.3 13.7c1.8.7 4 2.7 5.7 5.4C13 13 17.6 7.7 23.7 3.9c.9-.5 1.6.4.9 1.1-5.2 5-9 10.9-11.9 17.8-.7 1.7-3.1 1.8-4 .2-1.5-2.8-3.3-5.2-5.3-6.8-1.3-1.1-.6-3.1.9-2.5z',
  CROSS = 'F M5.8 4.6c6 4.4 11.7 10 17 17 .8 1.1-.7 2.4-1.7 1.5C15.3 17.6 9.9 12.7 4.2 7.1 2.7 5.6 4.2 3.4 5.8 4.6zM23.3 5.7c-5.7 4.6-10.7 10.2-15.6 17.1-1.3 1.8-3.9.1-2.7-1.8C9.7 14 15.3 8.6 22.1 4.3c1.2-.7 2.2.6 1.2 1.4z';
const CASSETTE = ['S2.4 M6 6.6h6.4a2 2 0 0 1 2 2v11.8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8.6a2 2 0 0 1 2-2zM7.6 3.6h3.2M7.6 25.4h3.2', 'f M18.3 9.3h3.4a2.3 2.3 0 0 1 2.3 2.3v5.8a2.3 2.3 0 0 1-2.3 2.3h-3.4z'];
const PEN = ['F M18.6 3.9l5.5 5.5L11.3 22.2l-5.5-5.5z', 'f M4.8 18.3l4.9 4.9L3.5 24.5z'];

/** @type {Record<string, string[]>} */
export const GLYPHS = {
  // the five tools
  tone: [`S2.4 ${ring(9.8)}`, 'f M15 8.4a5.7 5.7 0 0 1 0 11.2z'],
  crop: ['S2.4 M4 9.5V8a4 4 0 0 1 4-4h1.5M18.5 4H20a4 4 0 0 1 4 4v1.5M24 18.5V20a4 4 0 0 1-4 4h-1.5M9.5 24H8a4 4 0 0 1-4-4v-1.5', 'f M11.2 9.5h5.6a1.7 1.7 0 0 1 1.7 1.7v5.6a1.7 1.7 0 0 1-1.7 1.7h-5.6a1.7 1.7 0 0 1-1.700-1.7v-5.6a1.7 1.7 0 0 1 1.700-1.7z'],
  mask: ['S2.4 M9 4h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5z', `f ${ring(5.2)}`],
  bandaids: ['S2.4 M5.3 16.1l10.8-10.8a4.67 4.67 0 0 1 6.6 6.6L11.9 22.7a4.67 4.67 0 0 1-6.6-6.6z', 'f M9.9 13.3l4.8 4.8 3.4-3.4-4.8-4.8z'],
  cassette: CASSETTE,
  // ways to go
  'caret-left': [LEFT],
  back: [LEFT],
  left: [LEFT],
  'caret-right': [RIGHT],
  right: [RIGHT],
  'caret-down': [DOWN],
  caret: [DOWN],
  undo: UNDO,
  redo: REDO,
  'arrow-counter-clockwise': RESET,
  'arrow-clockwise': ['S2.4 M19.9 8.1a8.7 8.7 0 1 0 2.4 8', 'F M24 3.8l-8.3 1.3 6.3 6.4z'],
  'clock-counter-clockwise': [...RESET, 'S2.2 M14.5 9.5V15l3.8 2.3'],
  'arrows-left-right': ['S2.4 M4.5 9.5H18M10 18.5h13.5', 'F M17.5 4.2l7.5 5.3-7.5 5.3zM10.5 13.2 3 18.5l7.5 5.3z'],
  sync: ['S2.4 M4.5 9.5H18M10 18.5h13.5', 'F M17.5 4.2l7.5 5.3-7.5 5.3zM10.5 13.2 3 18.5l7.5 5.3z'],
  'dots-three': MORE,
  more: MORE,
  minus: ['S2.6 M6 14h16'],
  plus: ['S2.6 M14 6v16M6 14h16'],
  x: ['S2.6 M7 7l14 14M21 7 7 21'],
  reject: [CROSS],
  prohibit: ['S3.2 M7 7l14 14M21 7 7 21'],
  check: ['S2.9 M5 14.8l6.2 6.2L23 7.5'],
  // what a photo is, and is given
  'circle-half': ['f M6.6 4.5h3.2a2.6 2.6 0 0 1 2.6 2.6v13.8a2.6 2.6 0 0 1 -2.6 2.6h-3.2a2.6 2.6 0 0 1 -2.6 -2.6v-13.8a2.6 2.6 0 0 1 2.6 -2.6z', 'S2.2 M7.6 4.5h12.8a3.6 3.6 0 0 1 3.6 3.6v11.8a3.6 3.6 0 0 1 -3.6 3.6h-12.8a3.6 3.6 0 0 1 -3.6 -3.6v-11.8a3.6 3.6 0 0 1 3.6 -3.6z', 'S2.2 M14 2.5v23'],
  'chart-bar': ['F M2.5 23.5c4.5 0 4.6-15 8.4-15 3 0 2.8 7 5.4 7 2.8 0 2.3-11 5.2-11 2.7 0 2.5 19 4 19z'],
  'sliders-horizontal': [`S2.2 M4 9.5h9.5M20.5 9.5H24M4 18.5h3.5M14.5 18.5H24`, `S2.2 ${ring(3, 17, 9.5)}`, `s2.2 ${ring(3, 11, 18.5)}`],
  eyedropper: [
    'F M17.3 5.2a4 4 0 0 1 5.6 5.6l-2.6 2.6-5.7-5.6z',
    'S2.6 M12.6 7l8.4 8.4',
    'S2 M14 9.9l-8.6 8.6v4.1h4.1l8.6-8.6',
  ],
  eye: ['S2.3 M2.8 14S7 6.5 14 6.5 25.2 14 25.2 14 21 21.5 14 21.5 2.8 14 2.8 14z', `F ${ring(3.8)}`],
  'eye-slash': ['s2.3 M2.8 14S7 6.5 14 6.5 25.2 14 25.2 14 21 21.5 14 21.5 2.8 14 2.8 14z', 'S2.6 M6 4l16 20'],
  star: [`O ${STAR}`],
  'star-fill': [`F ${STAR}`],
  sparkle: [`F ${sunstar(9.7, 16.3, 4)}`, 'f M22.5 2.5l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3L18 7l3.3-1.2z'],
  search: SEARCH,
  'magnifying-glass': SEARCH,
  'magnifying-glass-plus': [...SEARCH, 'S2 M12 9v6M9 12h6'],
  zoom: [...SEARCH, 'S2 M12 9v6M9 12h6'],
  export: SEND,
  'upload-simple': SEND,
  import: TAKE,
  'file-arrow-up': [
    'S2.2 M9 24H7a1.5 1.5 0 0 1-1.5-1.5v-17A1.5 1.5 0 0 1 7 4h9.5l6 6v12.5A1.5 1.5 0 0 1 21 24h-2',
    'S2.5 M14 25v-7',
    'F M14 12l5 6.5H9z',
  ],
  'file-arrow-down': [
    'S2.2 M9 24H7a1.5 1.5 0 0 1-1.5-1.5v-17A1.5 1.5 0 0 1 7 4h9.5l6 6v12.5A1.5 1.5 0 0 1 21 24h-2',
    'S2.5 M14 12.5V19',
    'F M14 25.5l5-6.5H9z',
  ],
  copy: COPY,
  paste: PASTE,
  'clipboard-text': PASTE,
  trash: TRASH,
  info: INFO,
  'gear-six': DIAL,
  gear: DIAL,
  aperture: IRIS,
  'magic-wand': IRIS,
  camera: [
    `E M4 9h2.5V7H10v2h14a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 24 23H4a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 4 9z${ring(5, 13.5, 16)}M20 11.2v2.3h3.3v-2.3z`,
    `f ${ring(2.8, 13.5, 16)}`,
  ],
  'pencil-simple': PEN,
  edit: PEN,
  keyboard: [
    'E M4 7h20a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 24 21H4a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 4 7zM6 10v2h2v-2zM10.5 10v2h2v-2zM15 10v2h2v-2zM19.5 10v2h2v-2zM8 15.5v2h12v-2z',
  ],
  'squares-four': ['F M6.2 4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2zM6.2 15.4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2zM17.6 15.4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2z', 'f M17.6 4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2z'],
  grid: ['F M6.2 4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2zM6.2 15.4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2zM17.6 15.4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2z', 'f M17.6 4h4.2a2.2 2.2 0 0 1 2.2 2.2v4.2a2.2 2.2 0 0 1 -2.2 2.2h-4.2a2.2 2.2 0 0 1 -2.2 -2.2v-4.2a2.2 2.2 0 0 1 2.2 -2.2z'],
  'grid-four': ['S2.2 M8.1 4.5h11.8a3.6 3.6 0 0 1 3.6 3.6v11.8a3.6 3.6 0 0 1 -3.6 3.6h-11.8a3.6 3.6 0 0 1 -3.6 -3.6v-11.8a3.6 3.6 0 0 1 3.6 -3.6z', 'S1.8 M14 5v18M5 14h18'],
  sun: [`F ${ring(4.8)}`, `S2.3 ${turns(8, (t) => `M${at(8.3, t)}L${at(11.5, t)}`)}`],
  'sun-dim': [`F ${ring(4.8)}`, `s2.3 ${turns(8, (t) => `M${at(8.3, t)}L${at(10, t)}`)}`],
  palette: [
    `F M14 3.5a10.5 10.5 0 0 1 9.1 15.7L14 14z`,
    'f M4.9 19.2A10.5 10.5 0 0 1 14 3.5V14z',
    'S2 M6 20.8a10.5 10.5 0 0 0 16 0L14 16.3z',
  ],
  drop: [
    'F M14 3c4.5 5 7.5 8.8 7.5 13.3V17a7.5 7.5 0 0 1-7.5 7.5z',
    'S2 M13 4.5C9 9 6.5 12.6 6.5 16.5A7.5 7.5 0 0 0 13 24',
  ],
  'drop-half': [
    'F M14 3c4.5 5 7.5 8.8 7.5 13.3V17a7.5 7.5 0 0 1-7.5 7.5z',
    'S2 M13 4.5C9 9 6.5 12.6 6.5 16.5A7.5 7.5 0 0 0 13 24',
  ],
  stack: [
    'F M5.3 11h13.4a1.3 1.3 0 0 1 1.3 1.3v10.4a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 22.7V12.3A1.3 1.3 0 0 1 5.3 11z',
    'S2 M7 7.7h14.8a1.5 1.5 0 0 1 1.5 1.5V20',
    's2 M10.5 4H25a1.5 1.5 0 0 1 1.5 1.5v11',
  ],
  'film-strip': FILM,
  cull: FILM,
  columns: HALVES,
  compare: HALVES,
  match: HALVES,
  filter: ['S2.6 M4 8h20M8 14h12M12 20h4'],
  sort: ['S2.5 M8.5 22V9M19.5 6v13', 'F M8.5 3.5l5 7h-10zM19.5 24.5l5-7h-10z'],
  select: ['S2.4 M9.5 4.5h9a5 5 0 0 1 5 5v9a5 5 0 0 1 -5 5h-9a5 5 0 0 1 -5 -5v-9a5 5 0 0 1 5 -5z', 'S2.5 M9.5 14.3l3.3 3.3 5.9-6.7'],
  flag: [TICK],
  pick: [TICK],
  circle: [`S2.3 ${ring(9)}`],
  tag: ['F M4 5.5h11.5L25 14l-9.5 8.5H4z'],
  folder: [
    'F M3 7.5A1.5 1.5 0 0 1 4.5 6h6.3l2.7 3h10A1.5 1.5 0 0 1 25 10.5v11a1.5 1.5 0 0 1-1.5 1.5h-19A1.5 1.5 0 0 1 3 21.5z',
  ],
  style: CASSETTE,
  album: ['E M5.5 3.5h17A1.5 1.5 0 0 1 24 5v18a1.5 1.5 0 0 1-1.5 1.5h-17zM9 8v8.5h11V8z', 's2 M9 20.5h11'],
  disk: [
    'E M5 4h18a1.5 1.5 0 0 1 1.5 1.5V13h-21V5.5A1.5 1.5 0 0 1 5 4zM7 7.3v2.5h7V7.3z',
    'e M3.5 15h21v7.5A1.5 1.5 0 0 1 23 24H5a1.5 1.5 0 0 1-1.5-1.5zM7 18.3v2.5h7v-2.5z',
  ],
  card: [
    'E M7 3h9.5L22 8.5V23.5A1.5 1.5 0 0 1 20.5 25h-13A1.5 1.5 0 0 1 6 23.5V4a1 1 0 0 1 1-1zM9 6v4.5h1.8V6zM12.3 6v4.5h1.8V6zM15.6 7.5v3h1.8v-3z',
  ],
  warn: ['E M14 3.5 26 24H2zM12.7 11v6.5h2.6V11zM12.7 19v2.6h2.6V19z'],
  // the shapes of a mask, a crop and a spot
  'frame-corners': ['S2.4 M4 10V5.5h5.5M18.5 5.5H24V10M24 18v4.5h-5.5M9.5 22.5H4V18'],
  rectangle: ['S2.4 M6.5 7h15a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-15a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3z'],
  square: ['S2.4 M8.6 5h10.8a3.6 3.6 0 0 1 3.6 3.6v10.8a3.6 3.6 0 0 1 -3.6 3.6h-10.8a3.6 3.6 0 0 1 -3.6 -3.6v-10.8a3.6 3.6 0 0 1 3.6 -3.6z'],
  lasso: [
    'S2.3 M9 17.8c-3.3-1-5.5-3-5.5-5.8 0-4 4.7-7 10.5-7s10.5 3 10.5 7-4.7 7-10.5 7c-1.3 0-2.5-.1-3.7-.4',
    `F ${ring(2.6, 9.5, 18.5)}`,
    'S2 M9.5 20.5c0 2-1 3.2-3 4',
  ],
  'selection-foreground': ['F M14 6.5a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM7 24v-2a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v2z'],
  'selection-inverse': [
    `E ${FRAME}M14 8a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM8 24v-2a5.5 5.5 0 0 1 5.5-5.5h1A5.5 5.5 0 0 1 20 22v2z`,
  ],
  'cloud-sun': [
    'F M5 9.5h18c1.7 0 2.3 1.5.8 2.3-2.3 1.2-5 1.4-6.3 3.7-.7 1.3-.3 3 .8 4.5H11c1-1.5 1.3-3 .6-4.3-1.2-2.3-4.3-2.6-6.7-3.9C3.5 11 3.7 9.5 5 9.5z',
  ],
  'users-three': [
    'F M10 8a3.2 3.2 0 1 1 0 6.4A3.2 3.2 0 0 1 10 8zM3.5 23v-2.5a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5V23z',
    'f M19 6a2.8 2.8 0 1 1 0 5.6A2.8 2.8 0 0 1 19 6zM18.5 23v-3a7 7 0 0 0-2.3-5.2 5 5 0 0 1 1.8-.8h2a5 5 0 0 1 5 5v4z',
  ],
  user: ['F M14 5a4.3 4.3 0 1 1 0 8.6A4.3 4.3 0 0 1 14 5zM6 24v-2a6.5 6.5 0 0 1 6.5-6.5h3A6.5 6.5 0 0 1 22 22v2z'],
  person: ['F M14 5a4.3 4.3 0 1 1 0 8.6A4.3 4.3 0 0 1 14 5zM6 24v-2a6.5 6.5 0 0 1 6.5-6.5h3A6.5 6.5 0 0 1 22 22v2z'],
  'image-square': [`E ${FRAME}M6 20.5h16v-3.5l-4.5-5-4.5 4.8L10 14l-4 4z`],
  mountains: ['F M2.5 22l7.5-12 4.5 7 3-4.5 8 9.5z', `f ${ring(2.8, 19, 7.5)}`],
  'paint-brush': [
    'F M24 4c.8 3.5-5 10-9.8 13.3L10.7 13.8C14 9 20.5 3.2 24 4z',
    'f M9.3 15.2l3.5 3.5c-.5 4-4 5.8-9 5.3 2-1.5 1.7-3 2-5 .3-2.2 1.7-3.6 3.5-3.8z',
  ],
  eraser: [
    'F M15.5 5.1l7.4 7.4-6.6 6.6-7.4-7.4z',
    'S2 M8 12.6l-3.3 3.3a1.4 1.4 0 0 0 0 2l4.6 4.6h3.5l2.6-2.6',
    's2.2 M17.5 23H25',
  ],
  gradient: ['F M4 4h20v4.5H4z', 'S1.8 M4 12.5h20', 's1.8 M4 16.5h20M4 20h20M4 23.5h20'],
  'circle-dashed': [`F ${ring(4.5)}`, `S2.2 ${turns(10, (t) => `M${at(10, t)}A10 10 0 0 1 ${at(10, t + 0.055)}`)}`],
  'flip-horizontal': ['F M11.8 5.5v17H2.5z', 'S1.9 M16.5 9v12.5h7z', 's1.6 M14.2 3v3M14.2 8.5v3M14.2 14v3M14.2 19.5v3'],
  'flip-vertical': ['F M5.5 11.8h17V2.5z', 'S1.9 M9 16.5h12.5v7z', 's1.6 M3 14.2h3M8.5 14.2h3M14 14.2h3M19.5 14.2h3'],
  'arrow-u-up-left': ['f M15.3 13h5.9a2.8 2.8 0 0 1 2.8 2.8v5.9a2.8 2.8 0 0 1 -2.8 2.8h-5.9a2.8 2.8 0 0 1 -2.8 -2.8v-5.9a2.8 2.8 0 0 1 2.8 -2.8z', 'S2.4 M5 15v-2.5A6.5 6.5 0 0 1 11.5 6H20', 'S2.4 M2 11.5 5 15.2l3.5-3.4'],
  'arrow-u-up-right': ['f M6.8 13h5.9a2.8 2.8 0 0 1 2.8 2.8v5.9a2.8 2.8 0 0 1 -2.8 2.8h-5.9a2.8 2.8 0 0 1 -2.8 -2.8v-5.9a2.8 2.8 0 0 1 2.8 -2.8z', 'S2.4 M23 15v-2.5A6.5 6.5 0 0 0 16.5 6H8', 'S2.4 M26 11.5 23 15.2l-3.5-3.4'],
  swap: ['S2.4 M7 4h6a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z', 's2.4 M19 11.5h2a3 3 0 0 1 3 3V21a3 3 0 0 1-3 3h-2'],
  ruler: ['S2.2 M5.4 9h17.2a2.6 2.6 0 0 1 2.6 2.6v4.8a2.6 2.6 0 0 1 -2.6 2.6h-17.2a2.6 2.6 0 0 1 -2.6 -2.6v-4.8a2.6 2.6 0 0 1 2.6 -2.6z', 'S2 M8.4 9.5v3.6M14 9.5v5M19.6 9.5v3.6'],
  'line-segment': ['S2.4 M7 19.5 21 8.5', `F ${ring(3.2, 5.8, 20.5)}${ring(3.2, 22.2, 7.5)}`],
  perspective: ['S2 M4 8.5 24 4v20L4 19.5z', 's1.7 M14 6.3v15.4M4 14h20'],
  stamp: [
    'F M10.3 3.5h7.4a1 1 0 0 1 1 1.1l-1.4 8.9h4.2A1.5 1.5 0 0 1 23 15v4H5v-4a1.5 1.5 0 0 1 1.5-1.5h4.2L9.3 4.6a1 1 0 0 1 1-1.1z',
    'f M5 21.5h18V24H5z',
  ],
  'lock-simple': ['F M8.5 12h11a3 3 0 0 1 3 3v6a3 3 0 0 1 -3 3h-11a3 3 0 0 1 -3 -3v-6a3 3 0 0 1 3 -3z', 'S2.4 M9.5 12V9a4.5 4.5 0 0 1 9 0v3'],
  'lock-simple-open': ['F M8.5 12h11a3 3 0 0 1 3 3v6a3 3 0 0 1 -3 3h-11a3 3 0 0 1 -3 -3v-6a3 3 0 0 1 3 -3z', 'S2.4 M9.5 12V8.5a4.5 4.5 0 0 1 8.7-1.6'],
  intersect: [
    's2 M10.5 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM17.5 9a7 7 0 1 0 0 14 7 7 0 0 0 0-14z',
    'F M17.3 10.3a7 7 0 0 1-6.6 7.4 7 7 0 0 1 6.6-7.4z',
  ],
  unite: ['F M10.5 4.5a7.5 7.5 0 0 1 7.4 6.3A7.5 7.5 0 1 1 10.1 19.5a7.5 7.5 0 0 1 .4-15z'],
  subtract: [
    'F M10.5 4.5a7.5 7.5 0 0 1 7.1 5A8 8 0 0 0 9.6 19.4a7.5 7.5 0 0 1 .9-14.9z',
    's2 M17.5 11.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
  ],
  crosshair: [`S2.2 ${ring(8)}`, 'S2.2 M14 2.5v6M14 19.5v6M2.5 14h6M19.5 14h6'],
  vanish: [
    `S2.2 ${turns(10, (t) => `M${at(10.5, t)}A10.5 10.5 0 0 1 ${at(10.5, t + 0.055)}`)}`,
    'f M14 9.2l1.2 3.6 3.6 1.2-3.6 1.2-1.2 3.6-1.2-3.6L9.2 14l3.6-1.2z',
  ],
  'dots-six-vertical': [`F ${[7.5, 14, 20.5].map((y) => ring(1.4, 10.5, y) + ring(1.4, 17.5, y)).join('')}`],
  // the machine: what runs, and where
  'arrow-up': ['S2.6 M14 24V12', 'F M14 3.5l7 9.5H7z'],
  'arrow-down': ['S2.6 M14 4v12', 'F M14 24.5l7-9.5H7z'],
  'download-simple': TAKE,
  play: ['F M8 4.5v19L23.5 14z'],
  pause: ['F M7 5h4.8v18H7zM16.2 5H21v18h-4.8z'],
  waveform: ['S2.3 M4 12v4M8 8.5v11M12 5v18M16 9.5v9M20 6.5v15M24 12v4'],
  'warning-circle': [
    'E M14 3.5a10.5 10.5 0 1 0 0 21 10.5 10.5 0 0 0 0-21zM12.6 8h2.8v7.5h-2.8zM12.6 17.3h2.8v2.8h-2.8z',
  ],
  'hand-pointing': [
    'F M10.5 4.8a1.9 1.9 0 0 1 3.8 0V11l6.2 1.7a2.5 2.5 0 0 1 1.8 2.8l-.9 6.3a2.6 2.6 0 0 1-2.6 2.2h-5.6a3 3 0 0 1-2.3-1.1l-5.6-6.9a1.7 1.7 0 0 1 2.4-2.4l2.8 2.3z',
    's1.8 M7.5 7.5a5 5 0 0 1 9.8 0',
  ],
  'device-mobile': [
    'E M8.5 2.5h11A1.5 1.5 0 0 1 21 4v20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 7 24V4a1.5 1.5 0 0 1 1.5-1.5zM9.3 6v13h9.4V6zM12.5 21.3v1.8h3v-1.8z',
  ],
  'split-v': HALVES,
  'split-h': ['s2.2 M5 11.5V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v4.5', 'S2.2 M5 16.5V21a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-4.5z'],
  beside: ['S2.2 M5.6 7h4.3a2.6 2.6 0 0 1 2.6 2.6v8.8a2.6 2.6 0 0 1 -2.6 2.6h-4.3a2.6 2.6 0 0 1 -2.6 -2.6v-8.8a2.6 2.6 0 0 1 2.6 -2.6z', 's2.2 M18.1 7h4.3a2.6 2.6 0 0 1 2.6 2.6v8.8a2.6 2.6 0 0 1 -2.6 2.6h-4.3a2.6 2.6 0 0 1 -2.6 -2.6v-8.8a2.6 2.6 0 0 1 2.6 -2.6z'],
};
/** The glyph as an SVG element (empty for a name the family has not: tests/photos-glyphs.test.mjs holds every name the
 * screens use to it). @param {string} name @param {number} size @param {string} [cls] @returns {SVGElement} */
export function glyph(name, size, cls = '') {
  const g = GLYPHS[name] || [];
  const s = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 28 28',
    width: String(size),
    height: String(size),
    'aria-hidden': 'true',
    class: `gl${cls ? ` ${cls}` : ''}`,
    fill: 'none',
  }))
    s.setAttribute(k, v);
  for (const part of g) {
    const sp = part.indexOf(' '),
      kind = part.slice(0, sp),
      K = kind[0],
      up = K.toUpperCase(),
      p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', part.slice(sp + 1));
    if (K !== up) p.setAttribute('class', 'gl-b');
    if (up === 'S' || up === 'O') {
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', String(+(Number(kind.slice(1) || 2.2) * 0.86).toFixed(2)));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    } else {
      // (a solid shape's corners are rounded by the line round it)
      p.setAttribute('fill', 'currentColor');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', up === 'E' ? '0.7' : '1.2');
      p.setAttribute('stroke-linejoin', 'round');
      if (up === 'E') p.setAttribute('fill-rule', 'evenodd');
    }
    s.append(p);
  }
  return s;
}
/** A rating as `n` small stars in one picture (filled; rimmed with dark so it reads over any photo).
 * @param {number} n @param {number} size px, each @param {string} [cls] */
export function starRow(n, size, cls = '') {
  const s = document.createElementNS(SVG, 'svg'),
    p = document.createElementNS(SVG, 'path');
  for (const [k, v] of Object.entries({
    viewBox: `0 0 ${28 * n} 28`,
    width: String(size * n),
    height: String(size),
    'aria-hidden': 'true',
    class: `gl gl-stars${cls ? ` ${cls}` : ''}`,
    fill: 'currentColor',
  }))
    s.setAttribute(k, v);
  p.setAttribute(
    'd',
    Array.from({ length: n }, (_, k) =>
      STAR.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_m, x, y) => `${(+x + 28 * k).toFixed(2)} ${y}`),
    ).join(''),
  );
  s.append(p);
  return s;
}
