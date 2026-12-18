// @ts-check
// The Book of Hours' pages, written as ink. Each page is drawn into a transparent canvas that the chapel
// multiplies over the rendered paper (surfaces.js), so the paper's grain and the candles' light stay the
// render's own and the ink only darkens them; the colours here are what each ink does to the paper under it,
// measured from round 3's pages. One day is one spread: the conversation on the right-hand page (recto), the
// day's Briefing on the left (verso); the right-hand leaf turns to show the Table, the book's index.
//
// The design is round 3's (the spaces repository, chapel/book/): Felipa, an Elizabethan italic, is the
// book's hand; Bilbo Swash Caps the asker's; UnifrakturCook the rubrics; IM FELL English the gilded initials;
// EB Garamond the versicle, the pilcrows and the fleurons. The first four reserve their names, so their
// subsets here are renamed (fonts/, each with its licence): Hours Hand, Hours Swash, Hours Rubric and Hours
// Initials. Every word is its own piece of handwriting: a
// little turned, lifted and slanted, on a line that wanders, in ink that thins as the pen runs dry and is
// darker while it is wet. A reply is written as it arrives, at the pen's own pace.

/** A page in page units (pu); the canvas may be any size of the same shape. */
export const PAGE = { W: 1400, H: 1960 };
/** The text block of each page, in pu from the page's left edge (the recto's is its gutter). */
export const RECTO = { x0: 92, x1: 955 };
export const VERSO = { x0: PAGE.W - 955, x1: PAGE.W - 92 };
/** The conversation scrolls between the running head and the writing line: its newest line rests on END_Y. */
export const SCROLL_TOP = 182;
export const END_Y = 1618;
const LEAD = 53;
/** The writing line, raised off the page's foot so the wax-seal stamp lies below it (stamp.js). */
const WRITE_Y = 1706;
/** The writing line: its rule ends at LINE_END, and the words written on it stop short of DRAFT_END (pu), clear of
 * the seal at the line's end. */
const LINE_END = 640;
const DRAFT_END = 630;
/** The wax seal the stamp lays at the writing line's end: its centre, and the width of its picture (the wax is some
 * 232 pu across at its widest; its picture has a little paper round it) (pu). */
export const SEAL = { x: 772, y: 1760, d: 271 };

/** @typedef {[number, number, number]} RGB */
/** @typedef {{ dense: RGB, thin: RGB, wet: RGB }} Ink */
/** @type {Record<string, Ink>} */
export const INKS = {
  iron: { dense: [0.21, 0.17, 0.13], thin: [0.5, 0.39, 0.27], wet: [0.62, 0.68, 0.98] },
  blueblack: { dense: [0.18, 0.19, 0.26], thin: [0.44, 0.46, 0.57], wet: [0.78, 0.82, 1] },
  red: { dense: [0.55, 0.12, 0.09], thin: [0.74, 0.37, 0.28], wet: [0.86, 0.76, 0.76] },
  blue: { dense: [0.17, 0.27, 0.66], thin: [0.42, 0.52, 0.8], wet: [0.88, 0.92, 1] },
  sepia: { dense: [0.42, 0.31, 0.2], thin: [0.55, 0.43, 0.3], wet: [0.74, 0.77, 0.95] },
  pencil: { dense: [0.7, 0.69, 0.68], thin: [0.78, 0.77, 0.76], wet: [1, 1, 1] },
};

/** The grounds of the gilded initials, and the colour of the little marks in their counters. */
const GROUNDS = {
  blue: { ground: /** @type {RGB} */ ([0.17, 0.3, 0.8]), counter: /** @type {RGB} */ ([0.78, 0.37, 0.45]) },
  rose: { ground: /** @type {RGB} */ ([0.74, 0.36, 0.5]), counter: /** @type {RGB} */ ([0.19, 0.31, 0.78]) },
};
const GOLD_HI = [0.98, 0.9, 0.62];
const GOLD_MID = [0.8, 0.65, 0.31];
const GOLD_LO = [0.5, 0.38, 0.15];
const OUTLINE = [0.22, 0.18, 0.15];

/**
 * A hand: the face and size it writes in, its ink, and how it wanders: rot (degrees), slant and base (pu)
 * per word, drift (pu) of the line, weight (a heavier pen), lps (letters a second while writing).
 * @typedef {{ face: string, size: number, ink: string, weight?: number, rot?: number, slant?: number,
 *   base?: number, drift?: number, lps?: number }} Hand
 */
/** @type {Record<string, Hand>} */
export const HANDS = {
  body: {
    face: 'EB Garamond',
    size: 35.5,
    ink: 'iron',
    weight: 0.35,
    rot: 0.14,
    slant: 0.004,
    base: 0.2,
    drift: 0.45,
    lps: 26,
  },
  asker: {
    face: 'Hours Swash',
    size: 46,
    ink: 'blueblack',
    weight: 2,
    rot: 0.7,
    slant: 0.018,
    base: 0.7,
    drift: 1.2,
    lps: 26,
  },
  rubric: { face: 'Hours Rubric', size: 30, ink: 'red', rot: 0.25, slant: 0.008, base: 0.25, drift: 0.4 },
  head: { face: 'Hours Rubric', size: 32, ink: 'red', rot: 0.2, slant: 0.006, base: 0.2, drift: 0.3 },
  versicle: { face: 'EB Garamond', size: 44, ink: 'red', rot: 0.3 },
  pilcrow: { face: 'EB Garamond', size: 34, ink: 'blue', rot: 0.1 },
  pencil: { face: 'Hours Swash', size: 42, ink: 'pencil', rot: 0.4, base: 0.4 },
  red: { face: 'Hours Hand', size: 36.5, ink: 'red', weight: 1, rot: 0.45, slant: 0.018, base: 0.45, drift: 0.9 },
  italic: { face: 'Hours Hand', size: 34, ink: 'sepia', weight: 0.7, rot: 0.3, slant: 0.012, base: 0.3, drift: 0.5 },
  mono: { face: 'Geist Mono', size: 25, ink: 'sepia', rot: 0.05 },
  dot: { face: 'Hours Initials', size: 34, ink: 'iron' },
};

/** The faces the pages use: load them before drawing. */
export const FACES = ['Hours Hand', 'Hours Swash', 'Hours Rubric', 'Hours Initials', 'EB Garamond'];

/** Resolves once every face is ready (or has failed: the pages then fall back to the browser's serif). */
export const loadFaces = () =>
  Promise.all(FACES.map((f) => document.fonts.load(`40px "${f}"`, '℣¶❧Aa').catch(() => []))).then(() => {});

// ---------------------------------------------------------------- numbers and days

/** A number in small roman numerals ("xlii"). @param {number} n */
export function roman(n) {
  /** @type {[number, string][]} */
  const R = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let out = '';
  let left = Math.max(0, Math.floor(n));
  for (const [v, s] of R) {
    while (left >= v) {
      out += s;
      left -= v;
    }
  }
  return out;
}

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** "Tuesday, the xv. day of December". @param {Date} d */
export const runningHead = (d) => `${DAYS[d.getDay()]}, the ${roman(d.getDate())}. day of ${MONTHS[d.getMonth()]}`;
/** "the xv. day of December, mmxxvi". @param {Date} d */
export const dayLine = (d) => `the ${roman(d.getDate())}. day of ${MONTHS[d.getMonth()]}, ${roman(d.getFullYear())}`;
/** "At nine of the clock", for an hour 0..23. @param {number} h */
export function clockRubric(h) {
  const N = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
  return `At ${N[h % 12]} of the clock`;
}

// ---------------------------------------------------------------- the hand

/** A small generator: the same words get the same hand every time they are drawn. @param {string} s */
function seeded(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Roughly normal, mean 0 and deviation 1. @param {() => number} r */
const gauss = (r) => (r() + r() + r() - 1.5) * 2;

/** @param {Hand} h */
const fontOf = (h) => `${h.size}px "${h.face}", "EB Garamond", Georgia, serif`;

/** @param {number[]} c @param {number} [a] */
const css = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
/** @param {number[]} a @param {number[]} b @param {number} t @returns {RGB} */
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A word set on a line, with its own small wandering and the pen's load when it was written.
 * @typedef {{ s: string, hand: Hand, x: number, line: number, w: number, rot: number, slant: number,
 *   scale: number, base: number, load: number, c0: number, c1: number }} Word
 */
/**
 * A paragraph set between two margins: its words, its lines' drift, and its initial.
 * @typedef {{ words: Word[], lines: number, drift: { a: number, k: number, ph: number, slope: number }[],
 *   cap: { letter: string, x: number, dy: number, side: number, ground: 'blue' | 'rose' } | null,
 *   height: number, chars: number, x0: number }} Para
 */

/** @type {Map<string, Para>} */
const cache = new Map();

/**
 * Sets runs of words between x0 and x1 (pu), each run in its own hand: lines broken by width, a gilded
 * initial `drop.lines` lines tall if asked. Cached: the same text sets the same way every time.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ text: string, hand: Hand }[]} runs
 * @param {number} x0 @param {number} x1
 * @param {{ lead?: number, drop?: { letter: string, ground: 'blue' | 'rose', lines: number }, seed?: string,
 *   align?: 'left' | 'center' | 'right' }} [o]
 * @returns {Para}
 */
export function setPara(ctx, runs, x0, x1, o = {}) {
  const lead = o.lead ?? LEAD;
  const drop = o.drop ? `${o.drop.letter}${o.drop.ground}${o.drop.lines}` : '';
  const text = runs.map((r) => `${r.hand.face}${r.hand.size}:${r.text}`).join('\u0001');
  const key = `${x0}|${x1}|${lead}|${o.align}|${drop}|${o.seed}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const rand = seeded(o.seed ?? text);
  /** @type {Word[]} */
  const words = [];
  let chars = 0;
  // the pen is dipped every 18 to 44 words, and thins between
  let dipLeft = 0;
  let dipLen = 1;
  for (const run of runs) {
    ctx.font = fontOf(run.hand);
    for (const s of run.text.split(/\s+/).filter(Boolean)) {
      if (dipLeft <= 0) {
        dipLen = 18 + Math.floor(rand() * 27);
        dipLeft = dipLen;
      }
      const load = 1 - 0.7 * (1 - dipLeft / dipLen);
      dipLeft--;
      const h = run.hand;
      const scale = 1 + 0.012 * gauss(rand);
      words.push({
        s,
        hand: h,
        x: 0,
        line: 0,
        w: ctx.measureText(s).width * scale,
        rot: ((h.rot ?? 0) * gauss(rand) * Math.PI) / 180,
        slant: (h.slant ?? 0) * gauss(rand),
        scale,
        base: (h.base ?? 0) * gauss(rand),
        load,
        c0: chars,
        c1: chars + s.length,
      });
      chars += s.length + 1;
    }
  }
  // the initial's square, from the body's capital height
  /** @type {Para['cap']} */
  let cap = null;
  /** @type {Record<number, number>} */
  const indents = {};
  if (o.drop && words.length) {
    ctx.font = fontOf(words[0].hand);
    const capH = ctx.measureText('H').actualBoundingBoxAscent || words[0].hand.size * 0.62;
    const m = 0.28 * capH;
    const top = -capH - m;
    const bottom = (o.drop.lines - 1) * lead + 0.55 * m;
    const side = bottom - top;
    for (let i = 0; i < o.drop.lines; i++) indents[i] = side + 0.2 * lead;
    cap = { letter: o.drop.letter, x: x0, dy: top, side, ground: o.drop.ground };
  }
  // greedy lines
  let line = 0;
  let w = 0;
  /** @type {Word[][]} */
  const lines = [[]];
  for (const wd of words) {
    ctx.font = fontOf(wd.hand);
    const sp = ctx.measureText(' ').width;
    const avail = x1 - x0 - (indents[line] ?? 0);
    if (lines[line].length && w + sp + wd.w > avail) {
      line++;
      lines.push([]);
      w = 0;
    }
    const ln = lines[line];
    if (ln.length) w += sp * (1 + 0.1 * gauss(rand));
    wd.x = w;
    wd.line = line;
    w += wd.w;
    ln.push(wd);
  }
  // place: alignment and each line's indent
  for (const [i, ln] of lines.entries()) {
    if (!ln.length) continue;
    const ind = indents[i] ?? 0;
    const last = ln[ln.length - 1];
    const extra = x1 - x0 - ind - (last.x + last.w);
    const shift = ind + (o.align === 'center' ? extra / 2 : o.align === 'right' ? extra : 0);
    for (const wd of ln) wd.x += x0 + shift;
  }
  const drift = lines.map((ln) => ({
    a: (ln[0]?.hand.drift ?? 0) * gauss(rand),
    k: (2 * Math.PI) / (500 + 400 * rand()),
    ph: 6.3 * rand(),
    slope: 0.0018 * gauss(rand),
  }));
  let height = lines.length * lead;
  if (cap) height = Math.max(height, cap.dy + cap.side + 0.85 * lead);
  const para = { words, lines: lines.length, drift, cap, height, chars, x0 };
  if (cache.size > 600) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, para);
  return para;
}

/**
 * How a paragraph is drawn now: how much of it is written, how wet, how faded.
 * @typedef {{ reveal?: number, start?: number, now?: number, lps?: number, fade?: (y: number) => number,
 *   clip?: [number, number] }} Pen
 * reveal: characters written (all if absent); start and now (ms): the pen's clock, so that each word dries in
 * its own time (wet for about a second after the pen leaves it); fade: an opacity for each baseline; clip:
 * the baselines drawn.
 */

/** Draws one word with the hand's wandering. @param {CanvasRenderingContext2D} ctx @param {Word} wd
 * @param {number} x @param {number} y @param {RGB} col @param {number} alpha @param {number} part 0..1 written */
function word(ctx, wd, x, y, col, alpha, part) {
  const c = Math.cos(wd.rot);
  const s = Math.sin(wd.rot);
  const k = wd.scale;
  ctx.save();
  ctx.transform(k * c, k * s, k * (-c * wd.slant - s), k * (-s * wd.slant + c), x, y + wd.base);
  if (part < 1) {
    ctx.beginPath();
    ctx.rect(-4, -wd.hand.size * 1.4, (wd.w / k) * part + 2, wd.hand.size * 2.2);
    ctx.clip();
  }
  ctx.font = fontOf(wd.hand);
  ctx.fillStyle = css(col, alpha);
  ctx.fillText(wd.s, 0, 0);
  if (wd.hand.weight) {
    ctx.strokeStyle = css(col, alpha * 0.85);
    ctx.lineWidth = wd.hand.weight * 0.45;
    ctx.lineJoin = 'round';
    ctx.strokeText(wd.s, 0, 0);
  }
  ctx.restore();
}

/**
 * Draws a set paragraph from baseline y. Returns whether any of it is still being written or wet.
 * @param {CanvasRenderingContext2D} ctx @param {Para} p @param {number} y @param {Pen} [pen]
 */
export function drawPara(ctx, p, y, pen = {}) {
  const now = pen.now ?? 0;
  const lps = pen.lps ?? 22;
  const reveal = pen.reveal ?? Number.POSITIVE_INFINITY;
  const capMs = p.cap ? 700 : 0;
  let wet = false;
  if (p.cap) {
    const a = pen.fade ? pen.fade(y) : 1;
    const inClip = !pen.clip || (y >= pen.clip[0] && y <= pen.clip[1] + LEAD);
    const shown = pen.start == null ? 1 : Math.min(1, Math.max(0, (now - pen.start) / capMs));
    if (inClip && a > 0.01 && shown > 0)
      initial(ctx, p.cap.letter, p.cap.x, y + p.cap.dy, p.cap.side, p.cap.ground, a * shown);
    if (shown < 1) return true;
  }
  for (const wd of p.words) {
    if (wd.c0 >= reveal) break;
    const yb = y + wd.line * LEAD;
    if (pen.clip && (yb < pen.clip[0] || yb > pen.clip[1])) continue;
    const a = pen.fade ? pen.fade(yb) : 1;
    if (a <= 0.01) continue;
    const d = p.drift[wd.line];
    const dy = d.a * Math.sin(d.k * wd.x + d.ph) + d.slope * (wd.x - p.x0);
    const ink = INKS[wd.hand.ink] ?? INKS.iron;
    let col = mix(ink.thin, ink.dense, 0.42 + 0.58 * wd.load);
    const part = Math.min(1, (reveal - wd.c0) / Math.max(1, wd.s.length));
    if (pen.start != null) {
      const done = pen.start + capMs + (Math.min(reveal, wd.c1) / lps) * 1000;
      const w = part < 1 ? 1 : Math.exp(-Math.max(0, now - done) / 900);
      if (w > 0.02) {
        wet = true;
        col = mix(col, [col[0] * ink.wet[0], col[1] * ink.wet[1], col[2] * ink.wet[2]], w);
      }
    }
    word(ctx, wd, wd.x, yb + dy, col, a * (wd.hand.ink === 'pencil' ? 0.62 : 0.97), part);
  }
  return wet || reveal < p.chars;
}

// ---------------------------------------------------------------- illumination

/**
 * A gilded initial: a burnished gold letter on a painted ground, outlined, with white tracery and two marks
 * of the other colour. @param {CanvasRenderingContext2D} ctx @param {string} letter @param {number} x
 * @param {number} y top @param {number} side @param {'blue' | 'rose'} ground @param {number} [alpha]
 */
export function initial(ctx, letter, x, y, side, ground, alpha = 1) {
  const g = GROUNDS[ground];
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = css(g.ground);
  ctx.fillRect(x, y, side, side);
  // a fine dark line round the ground, and a gold one inside it
  ctx.strokeStyle = css(OUTLINE);
  ctx.lineWidth = 1.3;
  ctx.strokeRect(x + 0.6, y + 0.6, side - 1.2, side - 1.2);
  ctx.strokeStyle = css(GOLD_MID);
  ctx.lineWidth = 1.6;
  const ins = side * 0.07;
  ctx.strokeRect(x + ins, y + ins, side - 2 * ins, side - 2 * ins);
  // white tracery: small curls in the corners, and dots along the gold line
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 1.1;
  const r = side * 0.09;
  /** @type {[number, number, number][]} */
  const corners = [
    [x + ins * 2 + r, y + ins * 2 + r, 0],
    [x + side - ins * 2 - r, y + ins * 2 + r, Math.PI / 2],
    [x + side - ins * 2 - r, y + side - ins * 2 - r, Math.PI],
    [x + ins * 2 + r, y + side - ins * 2 - r, -Math.PI / 2],
  ];
  for (const [cx, cy, a0] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0 + Math.PI, a0 + Math.PI * 2.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 1; i < 6; i++) {
    for (const [px, py] of [
      [x + (side * i) / 6, y + ins * 0.5],
      [x + (side * i) / 6, y + side - ins * 0.5],
      [x + ins * 0.5, y + (side * i) / 6],
      [x + side - ins * 0.5, y + (side * i) / 6],
    ]) {
      ctx.beginPath();
      ctx.arc(px, py, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // two marks of the other colour
  ctx.fillStyle = css(g.counter);
  for (const py of [y + ins * 2.2, y + side - ins * 2.2]) {
    ctx.beginPath();
    ctx.arc(x + side * 0.5, py, side * 0.028, 0, Math.PI * 2);
    ctx.fill();
  }
  // the gold letter: raised, so it throws a little shadow; burnished, so it is lighter where it faces up
  ctx.font = `${side * 0.84}px "Hours Initials", "EB Garamond", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const bx = x + side / 2;
  const by = y + side * 0.79;
  ctx.fillStyle = css([0.32, 0.25, 0.2], 0.55);
  ctx.fillText(letter, bx + side * 0.018, by + side * 0.026);
  const grad = ctx.createLinearGradient(x, y + side * 0.12, x + side * 0.3, y + side * 0.86);
  grad.addColorStop(0, css(GOLD_HI));
  grad.addColorStop(0.45, css(GOLD_MID));
  grad.addColorStop(0.7, css([0.9, 0.78, 0.45]));
  grad.addColorStop(1, css(GOLD_LO));
  ctx.fillStyle = grad;
  ctx.fillText(letter, bx, by);
  ctx.strokeStyle = css(OUTLINE, 0.9);
  ctx.lineWidth = 1.1;
  ctx.strokeText(letter, bx, by);
  ctx.restore();
}

/** A raised gold dot, or a lozenge. @param {CanvasRenderingContext2D} ctx @param {number} cx @param {number} cy
 * @param {number} r @param {boolean} [lozenge] */
function goldDot(ctx, cx, cy, r, lozenge = false) {
  ctx.save();
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r * 1.1);
  g.addColorStop(0, css(GOLD_HI));
  g.addColorStop(0.6, css(GOLD_MID));
  g.addColorStop(1, css(GOLD_LO));
  ctx.fillStyle = g;
  ctx.strokeStyle = css(OUTLINE, 0.8);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  if (lozenge) {
    ctx.moveTo(cx, cy - r * 1.25);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r * 1.25);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
  } else {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** A ruled line, a little uneven, in an ink. @param {CanvasRenderingContext2D} ctx @param {number} x0
 * @param {number} x1 @param {number} y @param {number} width @param {string} ink @param {number} [alpha] */
function ruled(ctx, x0, x1, y, width, ink, alpha = 0.95) {
  const rand = seeded(`${x0}${x1}${y}${width}`);
  ctx.save();
  ctx.strokeStyle = css(INKS[ink].dense, alpha);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const yy = y + (i && i < n ? 0.35 * gauss(rand) : 0);
    if (i) ctx.lineTo(x, yy);
    else ctx.moveTo(x, yy);
  }
  ctx.stroke();
  ctx.restore();
}

/** The double red rule under a heading, with gold at its middle. @param {CanvasRenderingContext2D} ctx
 * @param {number} x0 @param {number} x1 @param {number} y */
function headRule(ctx, x0, x1, y) {
  ruled(ctx, x0, x1, y, 1.3, 'red');
  ruled(ctx, x0, x1, y + 7, 0.7, 'red');
  const xm = (x0 + x1) / 2;
  goldDot(ctx, xm, y + 3.5, 6.5, true);
  for (const dx of [-26, 26]) goldDot(ctx, xm + dx, y + 3.5, 3);
}

/** A red wax seal with an eight-pointed star pressed into it (the writing line's send mark).
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} r */
export function seal(ctx, x, y, r) {
  const rand = seeded('seal');
  ctx.save();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.05);
  g.addColorStop(0, css([0.78, 0.24, 0.17]));
  g.addColorStop(0.55, css([0.55, 0.08, 0.06]));
  g.addColorStop(1, css([0.34, 0.03, 0.02]));
  ctx.fillStyle = g;
  ctx.beginPath();
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const rr = r * (1 + 0.05 * gauss(rand));
    if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  // the pressed rim, and the star
  ctx.strokeStyle = css([0.3, 0.03, 0.02], 0.9);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = css([0.36, 0.04, 0.03], 0.95);
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? r * 0.2 : r * 0.52;
    if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,236,220,0.5)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.42, y - r * 0.5, r * 0.18, r * 0.08, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Writes a short single line (a heading, a label) in a hand. @param {CanvasRenderingContext2D} ctx
 * @param {Hand} hand @param {string} text @param {number} x @param {number} y
 * @param {{ align?: 'left' | 'center' | 'right', fade?: (y: number) => number }} [o] */
function line(ctx, hand, text, x, y, o = {}) {
  const w = 4000;
  const x0 = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
  const p = setPara(ctx, [{ text, hand }], x0, x0 + w, { align: o.align });
  drawPara(ctx, p, y, { fade: o.fade });
  return p;
}

/** The width a hand gives a text. @param {CanvasRenderingContext2D} ctx @param {Hand} hand @param {string} s */
function widthOf(ctx, hand, s) {
  ctx.font = fontOf(hand);
  return ctx.measureText(s).width;
}

/** Clears a page to bare paper and sets page units. @param {CanvasRenderingContext2D} ctx */
export function blank(ctx) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.scale(ctx.canvas.width / PAGE.W, ctx.canvas.height / PAGE.H);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- the conversation (recto)

/**
 * An attachment shown directly on the Book of Hours page (photo plate, file docket slip, or voice memo waveform).
 * @typedef {{ id: string, name: string, type: string, bytes: number, seconds?: number, text?: string,
 *   thumb?: string, img?: CanvasImageSource | null, progress?: number, peaks?: number[],
 *   playing?: boolean, playFrac?: number }} BookAttachment
 */
/**
 * One turn of the page's conversation.
 * @typedef {{ kind: 'rubric', text: string }
 *   | { kind: 'ask', text: string, attachments?: BookAttachment[] }
 *   | { kind: 'reply', text: string, start?: number, lps?: number, attachments?: BookAttachment[] }
 *   | { kind: 'thinking', start?: number }
 *   | { kind: 'note', text: string, retryId?: string }} Item
 */
/**
 * An interactive hit region laid onto the recto page (page units).
 * @typedef {{ kind: 'photo', id: string, att: BookAttachment, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'file', id: string, name: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'memo', id: string, att: BookAttachment, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'pending-remove', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'attach', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'draft', x0: number, y0: number, x1: number, y1: number }} PageHit
 */

/** A text's paragraphs run on, each after the first opened by a pilcrow, as a scribe saved the page.
 * @param {string} text @param {Hand} hand @returns {{ text: string, hand: Hand }[]} */
export function runOn(text, hand) {
  const paras = text
    .split(/\n+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!paras.length) return [{ text: ' ', hand }];
  return paras.flatMap((t, i) =>
    i
      ? [
          { text: '¶', hand: HANDS.pilcrow },
          { text: t, hand },
        ]
      : [{ text: t, hand }],
  );
}

/** @param {number} n bytes */
function fmtSize(n) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
/** @param {number} s seconds */
function fmtDur(s) {
  const t = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** Measures the vertical height an attachment group needs (photos grid, file slips, voice memos).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment[]} list @param {number} x0 @param {number} x1 */
function layoutAttachments(ctx, list, x0, x1) {
  const photos = list.filter((a) => a.type.startsWith('image/'));
  const rest = list.filter((a) => !a.type.startsWith('image/'));
  const colW = x1 - x0;
  /** @type {{ kind: 'photo' | 'file' | 'memo', att: BookAttachment, x: number, y: number, w: number, h: number, transcript?: Para }[]} */
  const boxes = [];
  let y = 0;
  if (photos.length === 1) {
    const w = Math.min(540, colW - 12);
    const h = 330;
    boxes.push({ kind: 'photo', att: photos[0], x: x0, y, w, h });
    y += h + 22;
  } else if (photos.length > 1) {
    const gap = 18;
    const w = Math.min(392, (colW - gap) / 2);
    const h = 248;
    photos.forEach((p, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      boxes.push({ kind: 'photo', att: p, x: x0 + col * (w + gap), y: y + row * (h + gap), w, h });
    });
    const rows = Math.ceil(photos.length / 2);
    y += rows * h + (rows - 1) * gap + 22;
  }
  for (const a of rest) {
    if (a.type.startsWith('audio/')) {
      const w = Math.min(620, colW - 10);
      const h = 80;
      const transcript = a.text?.trim()
        ? setPara(ctx, [{ text: a.text.trim(), hand: HANDS.italic }], x0 + 18, x0 + w - 12)
        : undefined;
      boxes.push({ kind: 'memo', att: a, x: x0, y, w, h, transcript });
      y += h + (transcript ? transcript.lines * LEAD + 8 : 0) + 18;
    } else {
      const w = Math.min(600, colW - 10);
      const h = 88;
      boxes.push({ kind: 'file', att: a, x: x0, y, w, h });
      y += h + 18;
    }
  }
  return { boxes, height: y };
}

/** How far the pen has come in a reply being written (characters), or undefined if it is all written.
 * @param {Item} it @param {number} totalChars @param {number} now */
function penAt(it, totalChars, now) {
  if (it.kind !== 'reply' || it.start == null) return undefined;
  const lps = it.lps || HANDS.body.lps || 26;
  return Math.min(totalChars, (Math.max(0, now - it.start - 700) / 1000) * lps);
}

/**
 * Lays the conversation out from baseline 0: each item's baseline, clean separated paragraphs, and inline
 * attachments (photos, files, voice memos).
 * @param {CanvasRenderingContext2D} ctx @param {Item[]} items @param {number} [now]
 */
export function layoutChat(ctx, items, now = Number.POSITIVE_INFINITY) {
  const { x0, x1 } = RECTO;
  /** @type {{ item: Item, y: number, paras: { para: Para, dy: number, cOff: number }[],
   *   att?: ReturnType<typeof layoutAttachments>, attY?: number, reveal?: number, height: number }[]} */
  const at = [];
  let y = 0;
  let replies = 0;
  let last = 0;
  for (const it of items) {
    if (it.kind === 'rubric') {
      y += 8;
      at.push({ item: it, y, paras: [], height: LEAD });
      last = y;
      y += LEAD + 6;
    } else if (it.kind === 'ask') {
      const topY = y;
      const att = it.attachments?.length ? layoutAttachments(ctx, it.attachments, x0 + 44, x1) : undefined;
      const attY = topY - 34;
      if (att) y += att.height;
      /** @type {{ para: Para, dy: number, cOff: number }[]} */
      const paras = [];
      const lines = it.text
        .split(/\n+/)
        .map((t) => t.trim())
        .filter(Boolean);
      if (lines.length) {
        let dy = y - topY;
        lines.forEach((txt, idx) => {
          const runs =
            idx === 0
              ? [
                  { text: '℣', hand: HANDS.versicle },
                  { text: txt, hand: HANDS.asker },
                ]
              : [{ text: txt, hand: HANDS.asker }];
          const para = setPara(ctx, runs, x0, x1);
          paras.push({ para, dy, cOff: 0 });
          last = topY + dy + (para.lines - 1) * LEAD;
          dy += para.lines * LEAD + (idx < lines.length - 1 ? 10 : 0);
        });
        y = topY + dy + 18;
      } else {
        // attachment-only ask: draw the versicle beside the top of the first plate
        const para = setPara(ctx, [{ text: '℣', hand: HANDS.versicle }], x0, x0 + 44);
        paras.push({ para, dy: 0, cOff: 0 });
        last = Math.max(topY, attY + (att?.height ?? 0) - 10);
        y += 8;
      }
      at.push({ item: it, y: topY, paras, att, attY, height: Math.max(LEAD, y - topY) });
    } else if (it.kind === 'note') {
      const para = setPara(ctx, runOn(it.text, { ...HANDS.red, size: HANDS.red.size * 0.9 }), x0, x1);
      at.push({ item: it, y, paras: [{ para, dy: 0, cOff: 0 }], height: para.height });
      last = y + (para.lines - 1) * LEAD;
      y += para.lines * LEAD + 18;
    } else if (it.kind === 'reply') {
      const topY = y;
      const att = it.attachments?.length ? layoutAttachments(ctx, it.attachments, x0, x1) : undefined;
      const attY = topY - 32;
      if (att) y += att.height;
      const chunks = it.text
        .split(/\n+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const ground = replies++ % 2 ? 'blue' : 'rose';
      /** @type {{ para: Para, dy: number, cOff: number }[]} */
      const paras = [];
      let dy = y - topY;
      let totalChars = 0;
      chunks.forEach((chunk, idx) => {
        const para =
          idx === 0
            ? setPara(ctx, [{ text: chunk.slice(1) || ' ', hand: HANDS.body }], x0, x1, {
                drop: { letter: chunk.slice(0, 1).toUpperCase(), ground, lines: 2 },
              })
            : setPara(ctx, [{ text: chunk, hand: HANDS.body }], x0, x1);
        paras.push({ para, dy, cOff: totalChars });
        totalChars += para.chars;
        dy += para.height + (idx < chunks.length - 1 ? 14 : 0);
      });
      const reveal = penAt(it, totalChars, now);
      let shownEnd = topY + dy;
      if (reveal != null && paras.length) {
        shownEnd = topY + Math.max(2 * LEAD, 0);
        for (const p of paras) {
          if (reveal <= p.cOff) break;
          const loc = reveal - p.cOff;
          const penWord = p.para.words.findLast((w) => w.c0 < loc);
          const ln = (penWord?.line ?? 0) + 1;
          const h = p.para.cap ? Math.max(2, ln) * LEAD : ln * LEAD;
          shownEnd = Math.max(shownEnd, topY + p.dy + h);
        }
      }
      last = Math.max(topY, shownEnd - LEAD * 0.45);
      y = shownEnd + 28;
      at.push({ item: it, y: topY, paras, att, attY, reveal, height: Math.max(LEAD, y - topY) });
    } else {
      at.push({ item: it, y, paras: [], height: LEAD });
      last = y;
      y += LEAD;
    }
  }
  return { at, height: last };
}

/** Lines rising into the running head fade, each by its own baseline; lines sinking past the newest fade
 * too. @param {number} y @param {number} [endY] */
export function chatFade(y, endY = END_Y) {
  const top = Math.min(1, Math.max(0, (y - SCROLL_TOP - 8) / 150)) ** 1.35;
  const bottom = Math.min(1, Math.max(0, (endY + 50 - y) / 40));
  return top * bottom;
}

/** Draws a tipped-in photographic plate (cream mat, subtle shadow, hairline sepia frame, antique gold corners).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha @param {boolean} [mini] */
function drawPhotoPlate(ctx, att, x, y, w, h, alpha, mini = false) {
  if (alpha <= 0.01) return;
  const mat = mini ? 5 : 10;
  ctx.save();
  ctx.globalAlpha = alpha;
  // Soft warm parchment shadow under the tipped-in print
  ctx.shadowColor = 'rgba(34, 22, 10, 0.34)';
  ctx.shadowBlur = mini ? 8 : 16;
  ctx.shadowOffsetY = mini ? 3 : 5;
  ctx.fillStyle = '#f3ead6';
  ctx.fillRect(x, y, w, h);
  ctx.shadowColor = 'transparent';

  // Inner image rect
  const ix = x + mat;
  const iy = y + mat;
  const iw = w - mat * 2;
  const ih = h - mat * 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ix, iy, iw, ih);
  ctx.clip();
  if (att.img) {
    const any = /** @type {any} */ (att.img);
    const sw = any.naturalWidth || any.width || iw;
    const sh = any.naturalHeight || any.height || ih;
    const scale = Math.max(iw / sw, ih / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(att.img, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
    // Whisper of warm desk candlelight so the print belongs on the open book
    ctx.fillStyle = 'rgba(255, 226, 178, 0.06)';
    ctx.fillRect(ix, iy, iw, ih);
  } else {
    ctx.fillStyle = '#ddd0b6';
    ctx.fillRect(ix, iy, iw, ih);
    ctx.strokeStyle = 'rgba(110, 86, 56, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ix + iw / 2, iy + ih / 2, Math.min(iw, ih) * 0.16, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Upload progress veil + brass ring while uploading
  if (att.progress !== undefined && att.progress < 1) {
    ctx.fillStyle = 'rgba(24, 18, 12, 0.42)';
    ctx.fillRect(ix, iy, iw, ih);
    const cx = ix + iw / 2;
    const cy = iy + ih / 2;
    const r = Math.min(iw, ih) * 0.18;
    ctx.strokeStyle = 'rgba(244, 224, 184, 0.35)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#e8c47a';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, att.progress));
    ctx.stroke();
  }
  ctx.restore();

  // Sepia hairline borders around the image and mat
  ctx.strokeStyle = 'rgba(84, 62, 38, 0.72)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, ih - 1);
  ctx.strokeStyle = 'rgba(130, 100, 62, 0.48)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

  // Four antique gilt triangular photo corner mounts holding the plate to the page
  if (!mini) {
    const c = 16;
    ctx.fillStyle = 'rgba(196, 156, 78, 0.85)';
    for (const [px, py, sx, sy] of [
      [x, y, 1, 1],
      [x + w, y, -1, 1],
      [x, y + h, 1, -1],
      [x + w, y + h, -1, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + sx * c, py);
      ctx.lineTo(px, py + sy * c);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Draws a tucked parchment docket slip for a file attachment directly in ink.
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha */
function drawFileSlip(ctx, att, x, y, w, h, alpha) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const fold = 16;
  ctx.strokeStyle = css(INKS.sepia.dense, 0.78);
  ctx.fillStyle = css(INKS.sepia.thin, 0.06);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - fold, y);
  ctx.lineTo(x + w, y + fold);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + w - fold, y);
  ctx.lineTo(x + w - fold, y + fold);
  ctx.lineTo(x + w, y + fold);
  ctx.stroke();

  // Small folio document glyph
  ctx.strokeStyle = css(INKS.red.dense, 0.85);
  ctx.lineWidth = 1.8;
  ctx.strokeRect(x + 18, y + 24, 28, 38);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(x + 24, y + 36 + i * 8);
    ctx.lineTo(x + 40, y + 36 + i * 8);
    ctx.stroke();
  }

  // Filename, size, and subtle red "save" cue
  ctx.font = fontOf({ ...HANDS.body, size: 30 });
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  let name = att.name || 'document';
  const maxW = w - 168;
  while (name.length > 5 && ctx.measureText(name).width > maxW) name = `${name.slice(0, -2).trimEnd()}…`;
  ctx.fillText(name, x + 62, y + 39);
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.sepia.dense, 0.78);
  ctx.fillText(fmtSize(att.bytes || 0), x + 62, y + 72);
  ctx.font = fontOf({ ...NOTE, size: 27 });
  ctx.fillStyle = css(INKS.red.dense, 0.86);
  ctx.textAlign = 'right';
  ctx.fillText('save', x + w - 22, y + 54);
  ctx.restore();
}

/** Draws an inline hand-inked voice memo bar (play/pause crimson seal + 26 ink waveform strokes + duration).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha */
function drawVoiceMemo(ctx, att, x, y, w, h, alpha) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = css(INKS.sepia.dense, 0.65);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.stroke();

  // Crimson wax-styled play / pause roundel on the left
  const cx = x + 42;
  const cy = y + h / 2;
  ctx.fillStyle = css(INKS.red.dense, 0.9);
  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8f0df';
  ctx.beginPath();
  if (att.playing) {
    ctx.rect(cx - 8, cy - 9, 5.5, 18);
    ctx.rect(cx + 2.5, cy - 9, 5.5, 18);
  } else {
    ctx.moveTo(cx - 6, cy - 10);
    ctx.lineTo(cx + 11, cy);
    ctx.lineTo(cx - 6, cy + 10);
    ctx.closePath();
  }
  ctx.fill();

  // 26 hand-inked waveform strokes sweeping from iron-gall brown to crimson as it plays
  const bars = 26;
  const wx0 = x + 84;
  const wx1 = x + w - 102;
  const step = (wx1 - wx0) / bars;
  const peaks = att.peaks?.length ? att.peaks : null;
  const frac = att.playFrac ?? 0;
  const rand = seeded(att.id || 'memo');
  for (let i = 0; i < bars; i++) {
    const amp = peaks ? peaks[Math.min(peaks.length - 1, Math.floor((i / bars) * peaks.length))] : 0.25 + 0.65 * rand();
    const bh = Math.max(8, Math.round(amp * 44));
    const played = i / bars < frac;
    ctx.strokeStyle = played ? css(INKS.red.dense, 0.92) : css(INKS.iron.dense, 0.72);
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(wx0 + i * step + step * 0.5, cy - bh / 2);
    ctx.lineTo(wx0 + i * step + step * 0.5, cy + bh / 2);
    ctx.stroke();
  }

  // Duration label
  ctx.font = fontOf({ ...HANDS.body, size: 28 });
  ctx.fillStyle = css(INKS.sepia.dense, 0.88);
  ctx.textAlign = 'right';
  const showSec = att.playing && att.seconds ? att.seconds * frac : (att.seconds ?? 0);
  ctx.fillText(fmtDur(showSec), x + w - 18, cy + 9);
  ctx.restore();
}

/** Word-wraps the owner's draft across up to 3 lines on the paper, returning each line's text, character start
 * index, and max pixel width. Single short lines stay on WRITE_Y (matching the classic layout and tests);
 * multi-line drafts expand cleanly upward without clipping a single letter.
 * @param {CanvasRenderingContext2D} ctx @param {string} draft */
export function layoutDraftLines(ctx, draft) {
  const singleMax = DRAFT_END - 18 - (RECTO.x0 + 52); // ~468 pu
  const wideMax = RECTO.x1 - 14 - (RECTO.x0 + 52); // ~797 pu above the seal
  ctx.font = fontOf(HANDS.asker);
  const rawW = ctx.measureText(draft).width;
  if (!draft.includes('\n') && rawW * 1.04 <= singleMax) {
    return [{ text: draft, start: 0, maxW: singleMax, y: WRITE_Y }];
  }
  /** Finds a clean wrap point inside `s` starting at `cur` up to `lim` px.
   * @param {string} s @param {number} cur @param {number} segEnd @param {number} lim */
  const splitAt = (s, cur, segEnd, lim) => {
    let end = cur;
    let lastSpace = -1;
    while (end < segEnd) {
      if (s[end] === ' ') lastSpace = end;
      if (ctx.measureText(s.slice(cur, end + 1)).width * 1.03 > lim && end > cur) {
        if (lastSpace > cur) end = lastSpace;
        break;
      }
      end++;
    }
    return end;
  };
  // Word-wrap across lines (upper lines span wideMax; the final line beside the seal narrows to singleMax)
  /** @type {{ text: string, start: number, maxW: number, y: number }[]} */
  const out = [];
  let pos = 0;
  while (pos <= draft.length) {
    const nl = draft.indexOf('\n', pos);
    const segEnd = nl < 0 ? draft.length : nl;
    let cur = pos;
    if (cur === segEnd) {
      out.push({ text: '', start: cur, maxW: wideMax, y: WRITE_Y });
    } else {
      while (cur < segEnd) {
        const end = splitAt(draft, cur, segEnd, wideMax);
        out.push({ text: draft.slice(cur, end), start: cur, maxW: wideMax, y: WRITE_Y });
        cur = end < segEnd && draft[end] === ' ' ? end + 1 : end;
      }
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  // If the bottom line beside the wax seal still exceeds singleMax, wrap its tail cleanly onto a new line
  const last = out[out.length - 1];
  if (last && ctx.measureText(last.text).width * 1.03 > singleMax) {
    const cut = splitAt(last.text, 0, last.text.length, singleMax);
    if (cut > 0 && cut < last.text.length) {
      const restStart = last.text[cut] === ' ' ? cut + 1 : cut;
      const tail = last.text.slice(restStart);
      last.text = last.text.slice(0, cut);
      out.push({ text: tail, start: last.start + restStart, maxW: singleMax, y: WRITE_Y });
    }
  }
  // Keep at most the 3 lines around the end/caret and assign ruled baselines rising from WRITE_Y
  const visible = out.slice(-3);
  const n = visible.length;
  visible.forEach((ln, i) => {
    ln.y = WRITE_Y - (n - 1 - i) * 54;
    ln.maxW = i === n - 1 ? singleMax : wideMax;
  });
  return visible;
}

/** Computes how much vertical room the bottom writing area + pending attachments need, returning the chat END_Y.
 * @param {CanvasRenderingContext2D} ctx @param {string} [draft] @param {number} [pendingCount] */
export function chatEndY(ctx, draft = '', pendingCount = 0) {
  const lines = draft ? layoutDraftLines(ctx, draft).length : 1;
  const extraLines = Math.max(0, lines - 1) * 54;
  const pendingH = pendingCount > 0 ? 128 : 0;
  return END_Y - extraLines - pendingH;
}

/** Draws ONLY the running head and scrolled conversation into `ctx` (and tipped-in photos into `photoCtx`),
 * returning layout height, busy flag, and hit boxes. Used by bookview.js to cache the chat bitmap between keystrokes.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ date: Date, items: Item[], scroll?: number, now?: number, endY?: number }} page
 * @param {CanvasRenderingContext2D | null} [photoCtx]
 * @returns {{ busy: boolean, height: number, hits: PageHit[], hasPhotos: boolean }} */
export function drawChatBody(ctx, page, photoCtx = null) {
  blank(ctx);
  if (photoCtx) blank(photoCtx);
  const { x0, x1 } = RECTO;
  const xm = (x0 + x1) / 2;
  const now = page.now ?? 0;
  const endY = page.endY ?? END_Y;
  const lay = layoutChat(ctx, page.items, now);
  const y0 = endY - lay.height + (page.scroll ?? 0);
  /** @type {[number, number]} */
  const clip = [SCROLL_TOP - 30, endY + 50];
  const fade = (/** @type {number} */ yy) => chatFade(yy, endY);
  /** @type {PageHit[]} */
  const hits = [];
  let busy = false;
  let hasPhotos = false;

  for (const { item, y, paras, att, attY, reveal, height } of lay.at) {
    const yb = y0 + y;
    if (yb > clip[1] + LEAD || yb + height + LEAD < clip[0]) continue;
    if (item.kind === 'rubric') {
      const a = fade(yb);
      if (a < 0.01) continue;
      const w = widthOf(ctx, HANDS.rubric, item.text);
      line(ctx, HANDS.pilcrow, '¶', xm - w / 2 - 30, yb, { fade: () => a });
      line(ctx, HANDS.rubric, item.text, xm - w / 2, yb, { fade: () => a });
    } else if (item.kind === 'thinking') {
      const t = (now - (item.start ?? 0)) / 1000;
      const a = fade(yb) * (0.45 + 0.4 * Math.sin(t * 2.4)) * Math.min(1, Math.max(0, t * 2));
      line(ctx, { face: 'EB Garamond', size: 84, ink: 'red' }, '❧', x0 + 2, yb + 16, { fade: () => a });
      busy = true;
    } else {
      if (att && attY !== undefined) {
        const baseAy = y0 + attY;
        for (const box of att.boxes) {
          const by = baseAy + box.y;
          const midY = by + box.h / 2;
          if (by > clip[1] || by + box.h < clip[0]) continue;
          const a = fade(midY);
          if (a <= 0.01) continue;
          if (box.kind === 'photo') {
            hasPhotos = true;
            drawPhotoPlate(photoCtx ?? ctx, box.att, box.x, by, box.w, box.h, a);
            hits.push({
              kind: 'photo',
              id: box.att.id,
              att: box.att,
              x0: box.x,
              y0: by,
              x1: box.x + box.w,
              y1: by + box.h,
            });
          } else if (box.kind === 'file') {
            drawFileSlip(ctx, box.att, box.x, by, box.w, box.h, a);
            hits.push({
              kind: 'file',
              id: box.att.id,
              name: box.att.name,
              x0: box.x,
              y0: by,
              x1: box.x + box.w,
              y1: by + box.h,
            });
          } else if (box.kind === 'memo') {
            drawVoiceMemo(ctx, box.att, box.x, by, box.w, box.h, a);
            if (box.att.playing) busy = true;
            hits.push({
              kind: 'memo',
              id: box.att.id,
              att: box.att,
              x0: box.x,
              y0: by,
              x1: box.x + box.w,
              y1: by + box.h,
            });
            if (box.transcript) drawPara(ctx, box.transcript, by + box.h + 38, { fade, clip });
          }
        }
      }
      const start = item.kind === 'reply' ? item.start : undefined;
      const lps = (item.kind === 'reply' && item.lps) || HANDS.body.lps || 26;
      for (const p of paras) {
        const locReveal = reveal != null ? Math.max(0, reveal - p.cOff) : undefined;
        if (locReveal === 0 && reveal != null && p.cOff > 0) break;
        const going = drawPara(ctx, p.para, yb + p.dy, { reveal: locReveal, start, now, lps, fade, clip });
        busy ||= start != null && going;
      }
    }
  }
  // Running head and red corner notes (never scroll)
  line(ctx, HANDS.head, runningHead(page.date), xm, 126, { align: 'center' });
  headRule(ctx, x0, x1, 150);
  line(ctx, NOTE, 'the plain page', x1, 74, { align: 'right' });
  roomNote(ctx, x0);
  return { busy, height: lay.height, hits, hasPhotos };
}

/** Draws the small fine-lined manuscript folio clip icon next to "attach". @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y */
function attachClip(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = css(INKS.red.dense, 0.86);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(22, -4);
  ctx.lineTo(8, 10);
  ctx.arc(13, 15, 7, Math.PI * 0.75, Math.PI * 1.75, true);
  ctx.lineTo(31, -8);
  ctx.arc(25, -14, 9, -Math.PI * 0.25, Math.PI * 0.75, true);
  ctx.lineTo(6, 5);
  ctx.stroke();
  ctx.restore();
}

/** Draws the writing lines, pending attachment tray, attach folio-pin, and wax seal over the page foot.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ draft?: string, caret?: number, stamp?: boolean, seal?: { img: CanvasImageSource, a: number } | null,
 *   pending?: BookAttachment[] }} page
 * @param {CanvasRenderingContext2D | null} [photoCtx]
 * @returns {{ hits: PageHit[], hasPhotos: boolean }} */
export function drawWritingArea(ctx, page, photoCtx = null) {
  const { x0, x1 } = RECTO;
  /** @type {PageHit[]} */
  const hits = [];
  let hasPhotos = false;
  const draft = page.draft ?? '';
  const writing = page.caret != null && page.caret >= 0;
  const lines = layoutDraftLines(ctx, draft);
  const topLineY = lines[0]?.y ?? WRITE_Y;

  // Pending attachments strip directly above the writing lines
  const pending = page.pending ?? [];
  if (pending.length) {
    const stripY = topLineY - 144;
    ruled(ctx, x0, x1, stripY - 12, 0.9, 'pencil', 0.55);
    let px = x0;
    for (const att of pending.slice(0, 4)) {
      const isImg = att.type.startsWith('image/');
      const pw = isImg ? 98 : 174;
      const ph = isImg ? 98 : 74;
      const py = isImg ? stripY : stripY + 14;
      if (isImg) {
        hasPhotos = true;
        drawPhotoPlate(photoCtx ?? ctx, att, px, py, pw, ph, 1, true);
      } else {
        ctx.save();
        ctx.strokeStyle = css(INKS.sepia.dense, 0.75);
        ctx.lineWidth = 1.4;
        ctx.strokeRect(px, py, pw, ph);
        ctx.font = fontOf({ ...HANDS.body, size: 23 });
        ctx.fillStyle = css(INKS.iron.dense, 0.9);
        let nm = att.name || (att.type.startsWith('audio/') ? 'Voice memo' : 'File');
        while (nm.length > 4 && ctx.measureText(nm).width > pw - 26) nm = `${nm.slice(0, -2).trimEnd()}…`;
        ctx.fillText(nm, px + 10, py + 34);
        ctx.font = fontOf({ ...HANDS.mono, size: 19 });
        ctx.fillStyle = css(INKS.sepia.dense, 0.75);
        ctx.fillText(att.seconds ? fmtDur(att.seconds) : fmtSize(att.bytes || 0), px + 10, py + 58);
        ctx.restore();
      }
      // Small crimson × remove seal at top-right corner
      const rx = px + pw - 4;
      const ry = py + 4;
      const rr = 16;
      const target = isImg && photoCtx ? photoCtx : ctx;
      target.save();
      target.fillStyle = css(INKS.red.dense, 0.92);
      target.beginPath();
      target.arc(rx, ry, rr, 0, Math.PI * 2);
      target.fill();
      target.strokeStyle = '#f8f0df';
      target.lineWidth = 2.4;
      target.lineCap = 'round';
      target.beginPath();
      target.moveTo(rx - 6, ry - 6);
      target.lineTo(rx + 6, ry + 6);
      target.moveTo(rx + 6, ry - 6);
      target.lineTo(rx - 6, ry + 6);
      target.stroke();
      target.restore();
      hits.push({ kind: 'pending-remove', id: att.id, x0: rx - 28, y0: ry - 28, x1: rx + 28, y1: ry + 28 });
      px += pw + 18;
    }
  }

  // Ruled pencil writing lines & versicle
  for (const [i, ln] of lines.entries()) {
    const endX = i === lines.length - 1 ? LINE_END : x1;
    ruled(ctx, x0 + 46, endX, ln.y, 1.2, 'pencil', 0.7);
  }
  line(ctx, HANDS.versicle, '℣', x0, topLineY - 13);

  const caret = Math.min(page.caret ?? 0, draft.length);
  if (draft || writing) {
    for (const [i, ln] of lines.entries()) {
      const rightEdge = i === lines.length - 1 ? DRAFT_END : x1 - 4;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0 + 40, ln.y - 60, rightEdge - (x0 + 40), 78);
      ctx.clip();
      const set = ln.text.trim() ? setPara(ctx, [{ text: ln.text, hand: HANDS.asker }], x0 + 52, x0 + 52 + 4000) : null;
      const drawnW = set?.words.length
        ? set.words[set.words.length - 1].x + set.words[set.words.length - 1].w - (x0 + 52)
        : 0;
      const lnEnd = ln.start + ln.text.length;
      const caretHere = writing && caret >= ln.start && (caret <= lnEnd || i === lines.length - 1);
      const relCaret = Math.max(0, Math.min(ln.text.length, caret - ln.start));
      let start = x0 + 52;
      if (drawnW > rightEdge - (x0 + 66)) start = Math.min(start, rightEdge - 14 - drawnW);
      const caretOffset =
        set && caretHere ? caretIn(ctx, set, ln.text, relCaret, x0 + 52) : caretAt(ctx, ln.text, relCaret);
      if (caretHere && start + caretOffset > rightEdge - 14) start = rightEdge - 14 - caretOffset;
      if (caretHere && start + caretOffset < x0 + 52) start = x0 + 52 - caretOffset;
      if (ln.text.trim()) {
        const shifted = setPara(ctx, [{ text: ln.text, hand: HANDS.asker }], start, start + 4000);
        drawPara(ctx, shifted, ln.y - 14);
        if (caretHere) pen(ctx, start + caretIn(ctx, shifted, ln.text, relCaret, start), ln.y - 14);
      } else if (caretHere) {
        pen(ctx, start, ln.y - 14);
      }
      ctx.restore();
    }
  } else {
    line(ctx, HANDS.pencil, 'Write here…', x0 + 52, WRITE_Y - 14);
  }
  hits.push({ kind: 'draft', x0: x0, y0: topLineY - 70, x1: lines.length > 1 ? x1 : LINE_END, y1: WRITE_Y + 30 });

  // Attach folio-pin note at foot left (clear of writing line and wax seal)
  attachClip(ctx, x0 + 6, WRITING.attach.y0 + 34);
  const attachLabel = pending.length ? `attach · ${pending.length}` : 'attach';
  line(ctx, NOTE, attachLabel, x0 + 48, WRITING.attach.y0 + 44);
  hits.push({ kind: 'attach', ...WRITING.attach });

  if (page.seal && page.seal.a > 0.004) {
    ctx.save();
    ctx.globalAlpha = page.seal.a;
    ctx.drawImage(page.seal.img, SEAL.x - SEAL.d / 2, SEAL.y - SEAL.d / 2, SEAL.d, SEAL.d);
    ctx.restore();
  } else if (!page.stamp) seal(ctx, SEAL.x, SEAL.y, 33);

  return { hits, hasPhotos };
}

/**
 * The conversation's page: the running head, the turns with inline photos/files/memos, and the writing block.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ date: Date, items: Item[], draft?: string, caret?: number, scroll?: number, now?: number,
 *   stamp?: boolean, seal?: { img: CanvasImageSource, a: number } | null, pending?: BookAttachment[] }} page
 * @param {CanvasRenderingContext2D | null} [photoCtx]
 * @returns {{ busy: boolean, height: number, hits: PageHit[], hasPhotos: boolean, endY: number }}
 */
export function drawChat(ctx, page, photoCtx = null) {
  const endY = chatEndY(ctx, page.draft, page.pending?.length ?? 0);
  const body = drawChatBody(ctx, { ...page, endY }, photoCtx);
  const foot = drawWritingArea(ctx, page, photoCtx);
  return {
    busy: body.busy,
    height: body.height,
    hits: [...foot.hits, ...body.hits],
    hasPhotos: body.hasPhotos || foot.hasPhotos,
    endY,
  };
}

/** The hand of the notes that lead elsewhere: the plain page, attach, and the catchwords to this day. */
const NOTE = { ...HANDS.red, size: 31, weight: 1.4 };

/** How far into a draft a character is, as the asker's hand measures it (pu from the draft's start).
 * @param {CanvasRenderingContext2D} ctx @param {string} draft @param {number} i */
function caretAt(ctx, draft, i) {
  return widthOf(ctx, HANDS.asker, draft.slice(0, i).replace(/^\s+/, ''));
}

/** Where the caret stands among a draft's written words (pu from `start`): after the word it is in or follows.
 * @param {CanvasRenderingContext2D} ctx @param {Para} set the draft as written @param {string} draft
 * @param {number} i the caret's character @param {number} start */
function caretIn(ctx, set, draft, i, start) {
  const before = draft.slice(0, i);
  const done = before.split(/\s+/).filter(Boolean);
  if (!done.length) return 0;
  const wd = set.words[done.length - 1];
  if (!wd) return caretAt(ctx, draft, i);
  const part = /\s$/.test(before) ? wd.s : done[done.length - 1];
  ctx.font = fontOf(wd.hand);
  const gap = /\s$/.test(before) ? ctx.measureText(' ').width : 0;
  return wd.x - start + ctx.measureText(part).width * wd.scale + gap;
}

/** Finds the character index closest to a tap (x, y in pu) inside the owner's draft.
 * @param {CanvasRenderingContext2D} ctx @param {string} draft @param {number} x @param {number} y */
export function draftCharAt(ctx, draft, x, y) {
  if (!draft) return 0;
  const lines = layoutDraftLines(ctx, draft);
  let best = lines[lines.length - 1];
  let bestDy = Number.POSITIVE_INFINITY;
  for (const ln of lines) {
    const d = Math.abs(y - (ln.y - 18));
    if (d < bestDy) {
      bestDy = d;
      best = ln;
    }
  }
  ctx.font = fontOf(HANDS.asker);
  const relX = Math.max(0, x - (RECTO.x0 + 52));
  let idx = best.start;
  let prevW = 0;
  for (let i = 1; i <= best.text.length; i++) {
    const w = ctx.measureText(best.text.slice(0, i)).width;
    if (w >= relX) {
      idx = best.start + (relX - prevW < w - relX ? i - 1 : i);
      return Math.min(draft.length, idx);
    }
    prevW = w;
  }
  return Math.min(draft.length, best.start + best.text.length);
}

/** The pen resting where the owner writes: a thin stroke of blue-black, leaning as the hand leans.
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y the line's baseline */
function pen(ctx, x, y) {
  ctx.save();
  ctx.strokeStyle = css(INKS.blueblack.dense, 0.85);
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 2, y + 8);
  ctx.lineTo(x + 9, y - 38);
  ctx.stroke();
  ctx.restore();
}

/** Where a tap does something on the conversation's page, in pu: the writing line, the attach folio-pin,
 * the seal, and the note to the plain page (its corner of the page, to the page's edge). */
export const WRITING = {
  line: { x0: RECTO.x0, x1: LINE_END, y0: WRITE_Y - 70, y1: WRITE_Y + 30 },
  attach: { x0: RECTO.x0 - 10, x1: RECTO.x0 + 250, y0: WRITE_Y + 34, y1: WRITE_Y + 114 },
  seal: { x: SEAL.x, y: SEAL.y, r: 116 },
  plain: { x0: RECTO.x1 - 300, x1: PAGE.W, y0: 0, y1: 102 },
};

/** The catchword at the foot of the Briefing and of the Table: back to this day (its corner of the page, to the
 * page's edge). */
export const CATCH = {
  verso: { x0: VERSO.x1 - 330, x1: PAGE.W, y0: PAGE.H - 140, y1: PAGE.H },
  table: { x0: RECTO.x1 - 330, x1: PAGE.W, y0: PAGE.H - 140, y1: PAGE.H },
};

/** The catchword "This day", and its fleuron, at a page's foot (its right end at x).
 * @param {CanvasRenderingContext2D} ctx @param {number} x */
function catchword(ctx, x) {
  const y = PAGE.H - 66;
  const fl = { face: 'EB Garamond', size: 46, ink: 'red' };
  const wf = widthOf(ctx, fl, '❧');
  line(ctx, fl, '❧', x, y + 4, { align: 'right' });
  line(ctx, NOTE, 'This day', x - wf - 12, y, { align: 'right' });
}

/** The way back to the room at the top of every page (owner, 2026-12-16: "a button to leave the book view"):
 * its corner of the page, to the page's edge. */
export const ROOM = {
  recto: { x0: 0, x1: RECTO.x0 + 330, y0: 0, y1: 120 },
  verso: { x0: VERSO.x0 - 140, x1: VERSO.x0 + 330, y0: 0, y1: 120 },
};

/** The note to the room: a hand drawn in red, pointing back, a manicule as a scribe drew one, and its words
 * (its left end at x). @param {CanvasRenderingContext2D} ctx @param {number} x */
function roomNote(ctx, x) {
  ctx.save();
  ctx.translate(x, 64);
  ctx.strokeStyle = css(INKS.red.dense, 0.88);
  ctx.fillStyle = css(INKS.red.dense, 0.22);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.rect(56, -12, 14, 34);
  ctx.fill();
  ctx.moveTo(63, -12);
  ctx.lineTo(63, 22);
  ctx.moveTo(34, -4);
  ctx.lineTo(4, -4);
  ctx.quadraticCurveTo(-3, 0, 3, 4);
  ctx.lineTo(29, 4);
  ctx.moveTo(5, -4);
  ctx.quadraticCurveTo(9, -1, 10, -4);
  ctx.moveTo(34, -4);
  ctx.quadraticCurveTo(44, -12, 56, -10);
  ctx.moveTo(37, -3);
  ctx.quadraticCurveTo(45, 3, 54, 2);
  ctx.moveTo(29, 4);
  ctx.quadraticCurveTo(26, 9, 33, 10);
  ctx.quadraticCurveTo(29, 15, 36, 16);
  ctx.quadraticCurveTo(33, 21, 42, 21);
  ctx.quadraticCurveTo(50, 22, 56, 20);
  ctx.stroke();
  ctx.restore();
  line(ctx, NOTE, 'the room', x + 84, 74);
}

/** Whether a point (pu) is inside a place on a page. @param {{ x: number, y: number }} p
 * @param {{ x0: number, x1: number, y0: number, y1: number }} r */
export const inside = (p, r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;

// ---------------------------------------------------------------- the Briefing (verso)

/**
 * The day's Briefing, as the left page shows it.
 * @typedef {{ date: Date, verse?: { text: string, cite: string },
 *   sections: { head: string, text?: string, rows?: [string, string][] }[] }} Briefing
 */

/** @param {CanvasRenderingContext2D} ctx @param {Briefing} b @param {number} [scroll] */
export function drawBriefing(ctx, b, scroll = 0) {
  blank(ctx);
  const { x0, x1 } = VERSO;
  const mid = (x0 + x1) / 2;
  const top = 360;
  const foot = PAGE.H - 160;
  const fade = (/** @type {number} */ yy) => {
    const t = Math.min(1, Math.max(0, (yy - top) / 70));
    const bt = Math.min(1, Math.max(0, (foot + 10 - yy) / 55));
    return t * bt;
  };
  /** @type {[number, number]} */
  const clip = [top - 20, foot + 20];

  let y = 430 - scroll;
  if (b.verse) {
    const t = b.verse.text.trim();
    const p = setPara(ctx, [{ text: t.slice(1), hand: HANDS.body }], x0, x1, {
      drop: { letter: t.slice(0, 1).toUpperCase(), ground: 'blue', lines: 3 },
    });
    drawPara(ctx, p, y, { fade, clip });
    y += p.height;
    if (y >= clip[0] && y <= clip[1])
      line(ctx, { ...HANDS.red, size: HANDS.body.size * 0.82 }, b.verse.cite, x1, y - 4, { align: 'right', fade });
    y += 40;
    if (y >= clip[0] && y <= clip[1]) line(ctx, HANDS.red, 'j. j.', mid, y + 10, { align: 'center', fade });
    y += 96;
  }
  const label = { ...HANDS.red, weight: 2 };
  for (const s of b.sections) {
    if (y >= clip[0] && y <= clip[1]) {
      line(ctx, { ...HANDS.pilcrow, size: 36 }, '¶', x0, y, { fade });
      line(ctx, { ...HANDS.rubric, size: 31 }, s.head, x0 + 30, y, { fade });
    }
    y += LEAD - 4;
    if (s.text) {
      const p = setPara(ctx, [{ text: s.text, hand: HANDS.body }], x0, x1);
      drawPara(ctx, p, y, { fade, clip });
      y += p.lines * LEAD + 30;
    }
    if (s.rows?.length) {
      const indent = Math.max(...s.rows.map(([k]) => widthOf(ctx, label, k))) + 26;
      for (const [k, v] of s.rows) {
        if (y >= clip[0] && y <= clip[1]) line(ctx, label, k, x0, y, { fade });
        const p = setPara(ctx, [{ text: v, hand: HANDS.body }], x0 + indent, x1);
        drawPara(ctx, p, y, { fade, clip });
        y += p.lines * LEAD + 2;
      }
      y += 28;
    }
  }
  const fy = y + 30;
  if (fy >= clip[0] && fy <= foot + 30) {
    line(ctx, { face: 'EB Garamond', size: 64, ink: 'red' }, '❧', mid, fy, { align: 'center', fade });
  }
  // Fixed header and catchword
  roomNote(ctx, x0);
  line(ctx, { ...HANDS.head, size: 92, rot: 0.15 }, DAYS[b.date.getDay()], mid, 214, { align: 'center' });
  line(ctx, { ...HANDS.red, size: HANDS.body.size * 0.9 }, dayLine(b.date), mid, 282, { align: 'center' });
  headRule(ctx, x0, x1, 318);
  catchword(ctx, x1);
  return { height: Math.max(0, y + scroll - 430) };
}

/** The left page: the day's Briefing, or before it has come, the bare page with only its notes.
 * @param {CanvasRenderingContext2D} ctx @param {Briefing | null} b @param {number} [scroll] */
export function drawVerso(ctx, b, scroll = 0) {
  if (b) return drawBriefing(ctx, b, scroll);
  blank(ctx);
  roomNote(ctx, VERSO.x0);
  catchword(ctx, VERSO.x1);
  return { height: 0 };
}

// ---------------------------------------------------------------- the Table (recto, under the leaf)

/** @typedef {{ head: string, entries: { title: string, folio: number, id?: string }[] }} TableGroup */

/**
 * Where the Table's heads and entries stand (their baselines, pu); what would run past the foot is left out
 * (first-page view). @param {TableGroup[]} groups
 * @returns {{ heads: { y: number, head: string }[], rows: { y: number, entry: TableGroup['entries'][number] }[],
 *   end: number }}
 */
export function tableLayout(groups) {
  const lead = LEAD * 0.98;
  /** @type {{ y: number, head: string }[]} */
  const heads = [];
  /** @type {{ y: number, entry: TableGroup['entries'][number] }[]} */
  const rows = [];
  let y = 420;
  for (const g of groups) {
    if (y > PAGE.H - 240) break;
    heads.push({ y, head: g.head });
    y += lead;
    for (const entry of g.entries) {
      if (y > PAGE.H - 200) break;
      rows.push({ y, entry });
      y += lead;
    }
    y += 22;
  }
  return { heads, rows, end: y };
}

/** Full scrollable Table layout across all groups without truncating at the page foot.
 * @param {TableGroup[]} groups */
export function tableFullLayout(groups) {
  const lead = LEAD * 0.98;
  /** @type {{ y: number, head: string }[]} */
  const heads = [];
  /** @type {{ y: number, entry: TableGroup['entries'][number] }[]} */
  const rows = [];
  let y = 420;
  for (const g of groups) {
    heads.push({ y, head: g.head });
    y += lead;
    for (const entry of g.entries) {
      rows.push({ y, entry });
      y += lead;
    }
    y += 22;
  }
  return { heads, rows, end: y };
}

/** The Table's entry under a point of its page (pu), accounting for scroll offset.
 * @param {TableGroup[]} groups @param {number} y @param {number} [scroll] */
export function tableEntryAt(groups, y, scroll = 0) {
  const lead = LEAD * 0.98;
  if (y < 360 || y > PAGE.H - 150) return null;
  const lay = scroll > 0 ? tableFullLayout(groups) : tableLayout(groups);
  return lay.rows.find((r) => y + scroll > r.y - lead * 0.72 && y + scroll <= r.y + lead * 0.28)?.entry ?? null;
}

/**
 * The Table: the book's conversations by day, each with its folio, scrollable when long.
 * @param {CanvasRenderingContext2D} ctx @param {{ groups: TableGroup[], scroll?: number }} t
 */
export function drawTable(ctx, t) {
  blank(ctx);
  const { x0, x1 } = RECTO;
  const mid = (x0 + x1) / 2;
  const scroll = t.scroll ?? 0;
  const top = 355;
  const foot = PAGE.H - 160;
  const fade = (/** @type {number} */ yy) =>
    Math.min(1, Math.max(0, (yy - top) / 65)) * Math.min(1, Math.max(0, (foot + 10 - yy) / 55));
  const entry = { ...HANDS.body, size: HANDS.body.size * 0.9 };
  const folio = { ...HANDS.body, size: HANDS.body.size * 0.86 };
  const lay = tableFullLayout(t.groups);
  for (const { y, head } of lay.heads) {
    const yy = y - scroll;
    if (yy < top - 10 || yy > foot + 10) continue;
    const a = fade(yy);
    if (a <= 0.01) continue;
    line(ctx, HANDS.pilcrow, '¶', x0, yy, { fade: () => a });
    line(ctx, { ...HANDS.rubric, size: 30 }, head, x0 + 28, yy, { fade: () => a });
  }
  for (const { y, entry: e } of lay.rows) {
    const yy = y - scroll;
    if (yy < top - 10 || yy > foot + 10) continue;
    const a = fade(yy);
    if (a <= 0.01) continue;
    const f = roman(e.folio);
    const wf = widthOf(ctx, folio, f);
    let title = e.title;
    const room = x1 - wf - 60 - (x0 + 40);
    while (title.length > 4 && widthOf(ctx, entry, title) > room) title = `${title.slice(0, -2).trimEnd()}…`;
    line(ctx, entry, title, x0 + 40, yy, { fade: () => a });
    line(ctx, folio, f, x1 - wf, yy, { fade: () => a });
    const wn = widthOf(ctx, entry, title);
    ctx.font = fontOf(HANDS.dot);
    ctx.fillStyle = css(INKS.iron.dense, 0.8 * a);
    for (let x = x0 + 40 + wn + 20; x < x1 - wf - 26; x += 21) ctx.fillText('.', x, yy);
  }
  const endY = lay.end + 50 - scroll;
  if (endY >= top && endY <= foot + 30) line(ctx, HANDS.red, 's. d. g.', mid, endY, { align: 'center', fade });
  roomNote(ctx, x0);
  line(ctx, { ...HANDS.head, size: 78, rot: 0.15 }, 'The Table', mid, 214, { align: 'center' });
  line(ctx, { ...HANDS.red, size: HANDS.body.size * 0.86 }, 'of the conversations in this book', mid, 276, {
    align: 'center',
  });
  headRule(ctx, x0, x1, 312);
  catchword(ctx, x1);
  return { height: Math.max(0, lay.end - 420) };
}

/**
 * The Table's groups from a list of conversations, newest first: this day, the days of the past week by
 * name, earlier in the month, then by month. Folios count up from the book's first conversation.
 * @param {{ title: string, at: Date, id?: string }[]} list @param {Date} today @returns {TableGroup[]}
 */
export function tableGroups(list, today) {
  /** @type {TableGroup[]} */
  const groups = [];
  const day0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  for (const [i, c] of list.entries()) {
    const d = new Date(c.at.getFullYear(), c.at.getMonth(), c.at.getDate());
    const ago = Math.round((day0 - d.getTime()) / 864e5);
    const sameMonth = d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    const head =
      ago <= 0
        ? 'This day'
        : ago < 7
          ? `${DAYS[d.getDay()]}, the ${roman(d.getDate())}.`
          : sameMonth
            ? `Earlier in ${MONTHS[d.getMonth()]}`
            : MONTHS[d.getMonth()] + (d.getFullYear() === today.getFullYear() ? '' : `, ${roman(d.getFullYear())}`);
    const last = groups[groups.length - 1];
    const e = { title: c.title, folio: list.length - i, ...(c.id ? { id: c.id } : {}) };
    if (last && last.head === head) last.entries.push(e);
    else groups.push({ head, entries: [e] });
  }
  return groups;
}
