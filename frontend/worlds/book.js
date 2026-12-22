// @ts-check
// The book's pages, written as ink. Each page is drawn into a transparent canvas that the space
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
export const RECTO = { x0: 80, x1: 988 };
export const VERSO = { x0: PAGE.W - 988, x1: PAGE.W - 80 };
/** The conversation scrolls between the running head and the writing line: its newest line rests on END_Y. */
export const SCROLL_TOP = 168;
export const END_Y = 1636;
const LEAD = 46;
/** The writing line, raised off the page's foot so the wax seal and foot tools lie cleanly below it. */
const WRITE_Y = 1706;
/** The writing line: its rule ends at LINE_END, and the words written on it stop short of DRAFT_END (pu), clear of
 * the smaller wax seal at the line's end. */
const LINE_END = 740;
const DRAFT_END = 730;
/** The wax seal at the writing line's end: compact centre and diameter (pu), leaving generous room
 * for conversation text and foot tools. */
export const SEAL = { x: 848, y: 1756, d: 158 };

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
    size: 33.5,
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
  rubric: { face: 'Hours Rubric', size: 29, ink: 'red', rot: 0.25, slant: 0.008, base: 0.25, drift: 0.4 },
  head: { face: 'Hours Rubric', size: 31, ink: 'red', rot: 0.2, slant: 0.006, base: 0.2, drift: 0.3 },
  versicle: { face: 'EB Garamond', size: 42, ink: 'red', rot: 0.3 },
  pilcrow: { face: 'EB Garamond', size: 33, ink: 'blue', rot: 0.1 },
  pencil: { face: 'Hours Swash', size: 42, ink: 'pencil', rot: 0.4, base: 0.4 },
  red: { face: 'Hours Hand', size: 35, ink: 'red', weight: 1, rot: 0.45, slant: 0.018, base: 0.45, drift: 0.9 },
  italic: { face: 'Hours Hand', size: 32, ink: 'sepia', weight: 0.65, rot: 0.3, slant: 0.012, base: 0.3, drift: 0.5 },
  mono: { face: 'Geist Mono', size: 23, ink: 'sepia', rot: 0.05 },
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
 * @typedef {{ words: Word[], lines: number, lead: number, drift: { a: number, k: number, ph: number, slope: number }[],
 *   cap: { letter: string, x: number, dy: number, side: number, ground: 'blue' | 'rose' } | null,
 *   height: number, chars: number, x0: number }} Para
 */

/** @type {Map<string, Para>} */
const cache = new Map();
const MAX_CACHE = 350;

/**
 * Sets runs of words between x0 and x1 (pu), each run in its own hand: lines broken by width, a gilded
 * initial `drop.lines` lines tall if asked. Cached unless `noCache` is set.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ text: string, hand: Hand }[]} runs
 * @param {number} x0 @param {number} x1
 * @param {{ lead?: number, drop?: { letter: string, ground: 'blue' | 'rose', lines: number }, seed?: string,
 *   align?: 'left' | 'center' | 'right', noCache?: boolean }} [o]
 * @returns {Para}
 */
export function setPara(ctx, runs, x0, x1, o = {}) {
  const lead = o.lead ?? LEAD;
  const drop = o.drop ? `${o.drop.letter}${o.drop.ground}${o.drop.lines}` : '';
  const text = runs.map((r) => `${r.hand.face}${r.hand.size}:${r.text}`).join('\u0001');
  const key = o.noCache ? '' : `${x0}|${x1}|${lead}|${o.align}|${drop}|${o.seed}|${text}`;
  if (key) {
    const hit = cache.get(key);
    if (hit) return hit;
  }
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
  const para = { words, lines: lines.length, lead, drift, cap, height, chars, x0 };
  if (key) {
    if (cache.size >= MAX_CACHE) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
    cache.set(key, para);
  }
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
  const lead = p.lead ?? LEAD;
  const reveal = pen.reveal ?? Number.POSITIVE_INFINITY;
  const capMs = p.cap ? 700 : 0;
  let wet = false;
  if (p.cap) {
    const a = pen.fade ? pen.fade(y) : 1;
    const inClip = !pen.clip || (y >= pen.clip[0] && y <= pen.clip[1] + lead);
    const shown = pen.start == null ? 1 : Math.min(1, Math.max(0, (now - pen.start) / capMs));
    if (inClip && a > 0.01 && shown > 0)
      initial(ctx, p.cap.letter, p.cap.x, y + p.cap.dy, p.cap.side, p.cap.ground, a * shown);
    if (shown < 1) return true;
  }
  for (const wd of p.words) {
    if (wd.c0 >= reveal) break;
    const yb = y + wd.line * lead;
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

/** A red wax seal with an eight-pointed star pressed into it, or an arrow while it can send.
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} r @param {boolean} [send] */
export function seal(ctx, x, y, r, send = false) {
  const rand = seeded('seal');
  ctx.save();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.05);
  g.addColorStop(0, css([0.78, 0.24, 0.17]));
  g.addColorStop(0.55, css([0.55, 0.08, 0.06]));
  g.addColorStop(1, css([0.34, 0.03, 0.02]));
  ctx.fillStyle = g;
  // the wax as it ran out round the matrix
  ctx.beginPath();
  const n = 14;
  const at = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (1 + 0.055 * gauss(rand));
    return [x + Math.cos(a) * rr, y + Math.sin(a) * rr];
  });
  const mid = (/** @type {number} */ i) => [0, 1].map((k) => (at[i % n][k] + at[(i + 1) % n][k]) / 2);
  ctx.moveTo(mid(0)[0], mid(0)[1]);
  for (let i = 1; i <= n; i++) ctx.quadraticCurveTo(at[i % n][0], at[i % n][1], mid(i)[0], mid(i)[1]);
  ctx.closePath();
  ctx.fill();
  // the pressed rim, and what the matrix bore: a star, or an arrow once there is something to send
  ctx.strokeStyle = css([0.3, 0.03, 0.02], 0.9);
  ctx.lineWidth = r * 0.055;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,190,160,0.28)';
  ctx.lineWidth = r * 0.03;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.765, Math.PI * 0.05, Math.PI * 0.75);
  ctx.stroke();
  const mark = (/** @type {number} */ dy) => {
    ctx.beginPath();
    if (send) {
      ctx.moveTo(x, y + dy + r * 0.42);
      ctx.lineTo(x, y + dy - r * 0.38);
      ctx.moveTo(x - r * 0.32, y + dy - r * 0.08);
      ctx.lineTo(x, y + dy - r * 0.4);
      ctx.lineTo(x + r * 0.32, y + dy - r * 0.08);
      ctx.stroke();
      return;
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
      const rr = i % 2 ? r * 0.2 : r * 0.52;
      if (i) ctx.lineTo(x + Math.cos(a) * rr, y + dy + Math.sin(a) * rr);
      else ctx.moveTo(x + Math.cos(a) * rr, y + dy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  };
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = r * 0.15;
  ctx.strokeStyle = ctx.fillStyle = 'rgba(255,196,170,0.4)';
  mark(r * 0.035);
  ctx.strokeStyle = ctx.fillStyle = send ? css([0.97, 0.82, 0.66], 0.92) : css([0.36, 0.04, 0.03], 0.95);
  mark(0);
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
/** @typedef {{ lang?: string, text: string }} BookCode */
/** @typedef {{ ref: string, label: string }} BookCite */
/** @typedef {{ app: string, path: string, label: string }} BookChip */
/** @typedef {{ label: string, choice?: boolean }} BookFollow */
/**
 * One turn of the page's conversation.
 * @typedef {{ kind: 'rubric', text: string }
 *   | { kind: 'ask', id?: string, text: string, attachments?: BookAttachment[], why?: string, state?: string }
 *   | { kind: 'reply', id?: string, text: string, rawBody?: string, start?: number, lps?: number,
 *       attachments?: BookAttachment[], codeBlocks?: BookCode[], picks?: string[], blocks?: any[],
 *       cites?: BookCite[], chip?: BookChip, followups?: BookFollow[], using?: any[] }
 *   | { kind: 'thinking', start?: number, title?: string, note?: string,
 *       stop?: 'none' | 'button' | 'stopping', using?: { kind: string, label: string }[] }
 *   | { kind: 'note', id?: string, text: string, retryId?: string, reminder?: boolean,
 *       night?: boolean, undoId?: string, settings?: string }} Item
 */
/**
 * An interactive hit region laid onto the recto page (page units).
 * @typedef {{ kind: 'photo', id: string, att: BookAttachment, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'file', id: string, name: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'memo', id: string, att: BookAttachment, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'pending-remove', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'about-clear', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'attach', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'voice', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'find', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'draft', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'otr-end', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'status', kindName: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'newest', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'stop', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'retry', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'undo', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'mind-settings', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'chip', chip: BookChip, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'followup', text: string, replyId: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'cite', ref: string, label: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'code-copy', text: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'pick', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'block-open', block: any, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'using', using: any[], x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'reply', id: string, rawBody: string, using?: any[], x0: number, y0: number, x1: number, y1: number }} PageHit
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
/** Truncates `s` to fit `maxW` px in the current canvas font. @param {CanvasRenderingContext2D} ctx @param {string} s @param {number} maxW */
function clipText(ctx, s, maxW) {
  let out = s;
  if (ctx.measureText(out).width <= maxW) return out;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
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
    const h = 320;
    boxes.push({ kind: 'photo', att: photos[0], x: x0, y, w, h });
    y += h + 20;
  } else if (photos.length > 1) {
    const gap = 16;
    const w = Math.min(410, (colW - gap) / 2);
    const h = 240;
    photos.forEach((p, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      boxes.push({ kind: 'photo', att: p, x: x0 + col * (w + gap), y: y + row * (h + gap), w, h });
    });
    const rows = Math.ceil(photos.length / 2);
    y += rows * h + (rows - 1) * gap + 20;
  }
  for (const a of rest) {
    if (a.type.startsWith('audio/')) {
      const w = Math.min(640, colW - 10);
      const h = 76;
      const transcript = a.text?.trim()
        ? setPara(ctx, [{ text: a.text.trim(), hand: HANDS.italic }], x0 + 18, x0 + w - 12, { lead: 38 })
        : undefined;
      boxes.push({ kind: 'memo', att: a, x: x0, y, w, h, transcript });
      y += h + (transcript ? transcript.height + 6 : 0) + 16;
    } else {
      const w = Math.min(620, colW - 10);
      const h = 84;
      boxes.push({ kind: 'file', att: a, x: x0, y, w, h });
      y += h + 16;
    }
  }
  return { boxes, height: y };
}

/** Measures a fenced code block so layout and drawing stay aligned.
 * @param {CanvasRenderingContext2D} ctx @param {BookCode} code @param {number} x0 @param {number} x1 */
function layoutCode(ctx, code, x0, x1) {
  const maxLines = 14;
  const rawLines = code.text.replace(/\r/g, '').split('\n');
  const maxW = x1 - x0 - 36;
  ctx.font = fontOf(HANDS.mono);
  /** @type {string[]} */
  const lines = [];
  for (const raw of rawLines) {
    if (lines.length >= maxLines) break;
    let s = raw.replace(/\t/g, '  ');
    if (!s) {
      lines.push('');
      continue;
    }
    while (s.length && lines.length < maxLines) {
      if (ctx.measureText(s).width <= maxW) {
        lines.push(s);
        break;
      }
      let cut = Math.max(1, Math.floor((s.length * maxW) / Math.max(1, ctx.measureText(s).width)));
      while (cut > 1 && ctx.measureText(s.slice(0, cut)).width > maxW) cut--;
      while (cut < s.length && ctx.measureText(s.slice(0, cut + 1)).width <= maxW) cut++;
      lines.push(s.slice(0, cut));
      s = s.slice(cut);
    }
  }
  const truncated = rawLines.length > lines.length;
  const h = 44 + Math.max(1, lines.length) * 30 + (truncated ? 28 : 14);
  return { code, lines, truncated, x: x0, w: x1 - x0, h };
}

/** Measures one structured `meta.blocks` item cleanly in manuscript proportions.
 * @param {CanvasRenderingContext2D} ctx @param {any} b @param {number} x0 @param {number} x1 */
function layoutBlock(ctx, b, x0, x1) {
  const type = typeof b?.type === 'string' ? b.type : '';
  const bodyHand = { ...HANDS.body, size: 30 };
  const smallLead = 38;
  const title = typeof b?.title === 'string' ? b.title.trim() : '';
  /** @type {{ kind: string, raw: any, title?: string, paras: { para: Para, dy: number }[], stats?: { v: string, l: string, d?: string }[], interactive?: boolean, h: number }} */
  const out = { kind: type, raw: b, paras: [], h: 0 };
  if (type === 'prose') {
    const p = setPara(ctx, [{ text: String(b.text || ''), hand: bodyHand }], x0, x1, { lead: smallLead });
    out.paras.push({ para: p, dy: 30 });
    out.h = p.height + 12;
  } else if (type === 'quote') {
    const p = setPara(ctx, [{ text: `“${String(b.text || '')}”`, hand: HANDS.italic }], x0 + 24, x1 - 8, {
      lead: smallLead,
    });
    out.paras.push({ para: p, dy: 30 });
    const who = [b.speaker, b.role].filter((x) => typeof x === 'string' && x.trim()).join(', ');
    let h = p.height + 10;
    if (who) {
      const wp = setPara(ctx, [{ text: `— ${who}`, hand: { ...HANDS.italic, size: 27 } }], x0 + 24, x1 - 8, {
        align: 'right',
        lead: 32,
      });
      out.paras.push({ para: wp, dy: h + 22 });
      h += wp.height + 8;
    }
    out.h = h + 10;
  } else if (type === 'callout') {
    const kindLabels = /** @type {Record<string, string>} */ ({
      unknown: 'Not known yet',
      context: 'Context',
      correction: 'Correction',
      watch: 'Worth watching',
    });
    out.title = title || kindLabels[String(b.kind || '')] || 'Note';
    const p = setPara(ctx, [{ text: String(b.text || ''), hand: bodyHand }], x0 + 24, x1 - 12, { lead: smallLead });
    out.paras.push({ para: p, dy: 64 });
    out.h = 54 + p.height + 14;
  } else if (type === 'stats' && Array.isArray(b.items)) {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    const items = b.items.slice(0, 6).map((/** @type {any} */ x) => {
      const arrow = x.direction === 'up' ? '▲ ' : x.direction === 'down' ? '▼ ' : '';
      return { v: String(x.value ?? ''), l: String(x.label ?? ''), d: x.change ? `${arrow}${x.change}` : '' };
    });
    out.stats = items;
    const rows = Math.ceil(items.length / 2);
    out.h = (out.title ? 44 : 10) + rows * 76 + 12;
  } else if (type === 'chart' || type === 'perspectives') {
    out.title = title || (typeof b.text === 'string' && b.text.trim()) || (type === 'chart' ? 'Chart' : 'Perspectives');
    out.interactive = true;
    const sub =
      type === 'chart'
        ? Array.isArray(b.labels)
          ? `${b.labels[0] ?? ''} → ${b.labels[b.labels.length - 1] ?? ''}${b.unit ? ` (${b.unit})` : ''}`
          : 'Tap to inspect chart'
        : Array.isArray(b.tabs)
          ? b.tabs
              .slice(0, 4)
              .map((/** @type {any} */ t) => String(t.label ?? ''))
              .filter(Boolean)
              .join(' · ')
          : 'Tap to view perspectives';
    const p = setPara(ctx, [{ text: sub, hand: { ...HANDS.italic, size: 28 } }], x0 + 20, x1 - 150, { lead: 34 });
    out.paras.push({ para: p, dy: 66 });
    out.h = Math.max(92, 56 + p.height + 14);
  } else {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    let dy = out.title ? 58 : 30;
    const entries =
      type === 'explanation' && Array.isArray(b.steps)
        ? b.steps.slice(0, 6).map((/** @type {any} */ s, /** @type {number} */ i) => `${i + 1}. ${String(s)}`)
        : Array.isArray(b.items)
          ? b.items.slice(0, 6).map((/** @type {any} */ x) => {
              const head = [x.date || x.at, x.label].filter(Boolean).join(' · ');
              const body = [x.place, x.text].filter(Boolean).join(' — ');
              return [head, body].filter(Boolean).join(': ');
            })
          : [];
    for (const row of entries) {
      if (!row) continue;
      const p = setPara(ctx, [{ text: row, hand: bodyHand }], x0 + 18, x1 - 8, { lead: smallLead });
      out.paras.push({ para: p, dy });
      dy += p.height + 6;
    }
    out.h = Math.max(54, dy + 8);
  }
  return out;
}

/** Wraps a list of labeled pill items across rows inside [x0, x1].
 * @param {CanvasRenderingContext2D} ctx @param {{ label: string, data: any }[]} items
 * @param {number} x0 @param {number} x1 @param {Hand} hand @param {number} padX @param {number} h */
function wrapPills(ctx, items, x0, x1, hand, padX = 20, h = 44) {
  ctx.font = fontOf(hand);
  const gapX = 12;
  const gapY = 10;
  const maxW = x1 - x0;
  /** @type {{ x: number, y: number, w: number, h: number, label: string, data: any }[]} */
  const pills = [];
  let cx = x0;
  let cy = 0;
  for (const it of items) {
    const label = clipText(ctx, it.label, maxW - padX * 2);
    const w = Math.min(maxW, Math.ceil(ctx.measureText(label).width + padX * 2));
    if (cx > x0 && cx + w > x1) {
      cx = x0;
      cy += h + gapY;
    }
    pills.push({ x: cx, y: cy, w, h, label, data: it.data });
    cx += w + gapX;
  }
  return { pills, height: pills.length ? cy + h : 0 };
}

/** Draws a single manuscript pill button (crimson or sepia ink border, subtle warm wash, centered label).
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {string} label @param {{ ink?: 'red' | 'sepia', fill?: number, hand?: Hand, alpha?: number }} [o] */
function drawPill(ctx, x, y, w, h, label, o = {}) {
  const a = o.alpha ?? 1;
  if (a <= 0.01) return;
  const ink = INKS[o.ink ?? 'sepia'];
  const hand = o.hand ?? { ...HANDS.body, size: 27, ink: o.ink ?? 'sepia' };
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = css(ink.thin, o.fill ?? 0.09);
  ctx.strokeStyle = css(ink.dense, 0.72);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h * 0.45);
  ctx.fill();
  ctx.stroke();
  ctx.font = fontOf(hand);
  ctx.fillStyle = css(ink.dense, 0.96);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
}

/** How far the pen has come in a reply being written (characters), or undefined if it is all written.
 * @param {Item} it @param {number} totalChars @param {number} now */
function penAt(it, totalChars, now) {
  if (it.kind !== 'reply' || it.start == null) return undefined;
  const lps = it.lps || HANDS.body.lps || 26;
  return Math.min(totalChars, (Math.max(0, now - it.start - 700) / 1000) * lps);
}

/**
 * Lays the conversation out from baseline 0: each item's baseline, clean separated paragraphs, inline attachments,
 * code blocks, structured blocks, citations, action chips, follow-ups, working status, and notes.
 * @param {CanvasRenderingContext2D} ctx @param {Item[]} items @param {number} [now]
 */
export function layoutChat(ctx, items, now = Number.POSITIVE_INFINITY) {
  const { x0, x1 } = RECTO;
  /** @type {{ item: Item, index: number, y: number, paras: { para: Para, dy: number, cOff: number }[],
   *   att?: ReturnType<typeof layoutAttachments>, attY?: number,
   *   codes?: { box: ReturnType<typeof layoutCode>, dy: number }[],
   *   blocks?: { box: ReturnType<typeof layoutBlock>, dy: number }[],
   *   picks?: { pills: ReturnType<typeof wrapPills>['pills'], dy: number },
   *   cites?: { pills: ReturnType<typeof wrapPills>['pills'], dy: number },
   *   chip?: { w: number, h: number, label: string, dy: number },
   *   follows?: { pills: ReturnType<typeof wrapPills>['pills'], dy: number },
   *   usingDy?: number,
   *   whyPara?: { para: Para, dy: number },
   *   workParas?: { title?: Para, note?: Para, using?: Para },
   *   reveal?: number, height: number }[]} */
  const at = [];
  let y = 0;
  let replies = 0;
  let last = 0;
  for (const [index, it] of items.entries()) {
    if (it.kind === 'rubric') {
      y += 8;
      at.push({ item: it, index, y, paras: [], height: LEAD });
      last = y;
      y += LEAD + 4;
    } else if (it.kind === 'ask') {
      const topY = y;
      const att = it.attachments?.length ? layoutAttachments(ctx, it.attachments, x0 + 42, x1) : undefined;
      const attY = topY - 32;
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
          dy += para.lines * LEAD + (idx < lines.length - 1 ? 8 : 0);
        });
        y = topY + dy + 12;
      } else {
        const para = setPara(ctx, [{ text: '℣', hand: HANDS.versicle }], x0, x0 + 44);
        paras.push({ para, dy: 0, cOff: 0 });
        last = Math.max(topY, attY + (att?.height ?? 0) - 8);
        y += 8;
      }
      const sub = it.why || (it.state === 'queued' ? 'Waiting for signal…' : '');
      /** @type {{ para: Para, dy: number } | undefined} */
      let whyPara;
      if (sub) {
        const wp = setPara(ctx, [{ text: sub, hand: { ...HANDS.italic, size: 27 } }], x0 + 44, x1, { lead: 34 });
        whyPara = { para: wp, dy: y - topY + 2 };
        last = Math.max(last, topY + whyPara.dy + wp.height - 14);
        y += wp.height + 8;
      }
      at.push({ item: it, index, y: topY, paras, att, attY, whyPara, height: Math.max(LEAD, y - topY) });
    } else if (it.kind === 'note') {
      const topY = y;
      let dy = 0;
      if (it.night) dy += 34;
      const prefix = it.reminder ? '✦ ' : '';
      const hand = { ...HANDS.red, size: HANDS.red.size * 0.88 };
      const para = setPara(ctx, runOn(prefix + it.text, hand), x0, x1, { lead: 42 });
      const actionSpace = it.retryId || it.undoId || it.settings ? 56 : 0;
      const h = dy + para.height + actionSpace;
      at.push({ item: it, index, y: topY, paras: [{ para, dy, cOff: 0 }], height: h });
      last = topY + h - 14;
      y = topY + h + (actionSpace ? 22 : 14);
    } else if (it.kind === 'reply') {
      const topY = y;
      const att = it.attachments?.length ? layoutAttachments(ctx, it.attachments, x0, x1) : undefined;
      const attY = topY - 30;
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
        dy += para.height + (idx < chunks.length - 1 ? 10 : 0);
      });
      const reveal = penAt(it, totalChars, now);
      let shownEnd = topY + dy;
      if (reveal != null && paras.length) {
        shownEnd = topY + 2 * LEAD;
        for (const p of paras) {
          if (reveal <= p.cOff) break;
          const loc = reveal - p.cOff;
          const penWord = p.para.words.findLast((w) => w.c0 < loc);
          const ln = (penWord?.line ?? 0) + 1;
          const h = p.para.cap ? Math.max(2, ln) * LEAD : ln * LEAD;
          shownEnd = Math.max(shownEnd, topY + p.dy + h);
        }
      }
      // Inline extras beneath the reply text (shown once writing finishes or immediately on settled replies)
      const doneWriting = reveal == null || reveal >= totalChars;
      /** @type {{ box: ReturnType<typeof layoutCode>, dy: number }[] | undefined} */
      let codes;
      /** @type {{ box: ReturnType<typeof layoutBlock>, dy: number }[] | undefined} */
      let blocks;
      /** @type {{ pills: ReturnType<typeof wrapPills>['pills'], dy: number } | undefined} */
      let picks;
      /** @type {{ pills: ReturnType<typeof wrapPills>['pills'], dy: number } | undefined} */
      let cites;
      /** @type {{ w: number, h: number, label: string, dy: number } | undefined} */
      let chip;
      /** @type {{ pills: ReturnType<typeof wrapPills>['pills'], dy: number } | undefined} */
      let follows;
      /** @type {number | undefined} */
      let usingDy;
      if (doneWriting) {
        let ey = dy - 10;
        if (it.codeBlocks?.length) {
          codes = [];
          for (const cb of it.codeBlocks.slice(0, 4)) {
            const box = layoutCode(ctx, cb, x0, x1);
            codes.push({ box, dy: ey });
            ey += box.h + 14;
          }
        }
        if (it.picks?.length) {
          const wp = wrapPills(
            ctx,
            it.picks.slice(0, 4).map((id, idx) => ({
              label: it.picks && it.picks.length > 1 ? `▶ Preview ${idx + 1}` : '▶ Preview',
              data: id,
            })),
            x0,
            x1,
            { ...HANDS.body, size: 27, ink: 'red' },
            20,
            42,
          );
          picks = { pills: wp.pills, dy: ey };
          ey += wp.height + 14;
        }
        if (it.blocks?.length) {
          blocks = [];
          for (const b of it.blocks.slice(0, 4)) {
            const box = layoutBlock(ctx, b, x0, x1);
            blocks.push({ box, dy: ey });
            ey += box.h + 14;
          }
        }
        if (it.cites?.length) {
          const wp = wrapPills(
            ctx,
            it.cites.slice(0, 5).map((c) => ({ label: `§ ${c.label}`, data: c })),
            x0,
            x1,
            { ...HANDS.body, size: 26, ink: 'red' },
            16,
            38,
          );
          cites = { pills: wp.pills, dy: ey + 28 };
          ey += 28 + wp.height + 14;
        }
        if (it.chip?.label) {
          const label = `→ ${it.chip.label}`;
          ctx.font = fontOf({ ...HANDS.body, size: 28, ink: 'red' });
          const w = Math.min(x1 - x0, Math.ceil(ctx.measureText(label).width + 40));
          chip = { w, h: 44, label, dy: ey };
          ey += 58;
        }
        if (it.followups?.length) {
          const wp = wrapPills(
            ctx,
            it.followups.slice(0, 4).map((f) => ({ label: f.label, data: f })),
            x0,
            x1,
            { ...HANDS.body, size: 27, ink: 'sepia' },
            18,
            42,
          );
          follows = { pills: wp.pills, dy: ey };
          ey += wp.height + 14;
        }
        if (it.using?.length) {
          usingDy = ey + 28;
          ey += 52;
        }
        if (ey > dy - 10) shownEnd = Math.max(shownEnd, topY + ey + 8);
      }
      last = Math.max(topY, shownEnd - LEAD * 0.42);
      y = shownEnd + 24;
      at.push({
        item: it,
        index,
        y: topY,
        paras,
        att,
        attY,
        codes,
        blocks,
        picks,
        cites,
        chip,
        follows,
        usingDy,
        reveal,
        height: Math.max(LEAD, y - topY),
      });
    } else {
      // thinking / working status
      const topY = y;
      const rightLim = it.stop && it.stop !== 'none' ? x1 - 150 : x1;
      const workParas = /** @type {{ title?: Para, note?: Para, using?: Para }} */ ({});
      let h = LEAD + 12;
      if (it.title || it.note || it.using?.length) {
        let dy = 0;
        if (it.title) {
          workParas.title = setPara(ctx, [{ text: it.title, hand: { ...HANDS.red, size: 30 } }], x0 + 82, rightLim, {
            lead: 36,
          });
          dy += workParas.title.height;
        }
        if (it.note) {
          workParas.note = setPara(ctx, [{ text: it.note, hand: { ...HANDS.italic, size: 27 } }], x0 + 82, rightLim, {
            lead: 34,
          });
          dy += workParas.note.height;
        }
        if (it.using?.length) {
          const names = it.using
            .slice(0, 3)
            .map((u) => u.label)
            .filter(Boolean)
            .join(' · ');
          if (names) {
            workParas.using = setPara(ctx, [{ text: names, hand: { ...HANDS.mono, size: 20 } }], x0 + 82, x1, {
              lead: 28,
            });
            dy += workParas.using.height + 4;
          }
        }
        h = Math.max(h, dy + 16);
      }
      at.push({ item: it, index, y: topY, paras: [], workParas, height: h });
      last = topY + h - 22;
      y = topY + h + 8;
    }
  }
  return { at, height: last };
}

/** Lines rising into the running head fade, each by its own baseline; lines sinking past the newest fade
 * too. @param {number} y @param {number} [endY] @param {number} [topY] */
export function chatFade(y, endY = END_Y, topY = SCROLL_TOP) {
  const top = Math.min(1, Math.max(0, (y - topY - 8) / 135)) ** 1.35;
  const bottom = Math.min(1, Math.max(0, (endY + 46 - y) / 38));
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
  ctx.shadowColor = 'rgba(34, 22, 10, 0.34)';
  ctx.shadowBlur = mini ? 8 : 16;
  ctx.shadowOffsetY = mini ? 3 : 5;
  ctx.fillStyle = '#f3ead6';
  ctx.fillRect(x, y, w, h);
  ctx.shadowColor = 'transparent';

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

  ctx.strokeStyle = 'rgba(84, 62, 38, 0.72)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, ih - 1);
  ctx.strokeStyle = 'rgba(130, 100, 62, 0.48)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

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

  ctx.strokeStyle = css(INKS.red.dense, 0.85);
  ctx.lineWidth = 1.8;
  ctx.strokeRect(x + 18, y + 22, 28, 38);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(x + 24, y + 34 + i * 8);
    ctx.lineTo(x + 40, y + 34 + i * 8);
    ctx.stroke();
  }

  ctx.font = fontOf({ ...HANDS.body, size: 29 });
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  const name = clipText(ctx, att.name || 'document', w - 168);
  ctx.fillText(name, x + 62, y + 38);
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.sepia.dense, 0.78);
  ctx.fillText(fmtSize(att.bytes || 0), x + 62, y + 68);
  ctx.font = fontOf({ ...NOTE, size: 26 });
  ctx.fillStyle = css(INKS.red.dense, 0.86);
  ctx.textAlign = 'right';
  ctx.fillText('save', x + w - 22, y + 52);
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

  const cx = x + 40;
  const cy = y + h / 2;
  ctx.fillStyle = css(INKS.red.dense, 0.9);
  ctx.beginPath();
  ctx.arc(cx, cy, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8f0df';
  ctx.beginPath();
  if (att.playing) {
    ctx.rect(cx - 7, cy - 8, 5, 16);
    ctx.rect(cx + 2, cy - 8, 5, 16);
  } else {
    ctx.moveTo(cx - 5, cy - 9);
    ctx.lineTo(cx + 10, cy);
    ctx.lineTo(cx - 5, cy + 9);
    ctx.closePath();
  }
  ctx.fill();

  const bars = 26;
  const wx0 = x + 80;
  const wx1 = x + w - 98;
  const step = (wx1 - wx0) / bars;
  const peaks = att.peaks?.length ? att.peaks : null;
  const frac = att.playFrac ?? 0;
  const rand = seeded(att.id || 'memo');
  for (let i = 0; i < bars; i++) {
    const amp = peaks ? peaks[Math.min(peaks.length - 1, Math.floor((i / bars) * peaks.length))] : 0.25 + 0.65 * rand();
    const bh = Math.max(8, Math.round(amp * 42));
    const played = i / bars < frac;
    ctx.strokeStyle = played ? css(INKS.red.dense, 0.92) : css(INKS.iron.dense, 0.72);
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(wx0 + i * step + step * 0.5, cy - bh / 2);
    ctx.lineTo(wx0 + i * step + step * 0.5, cy + bh / 2);
    ctx.stroke();
  }

  ctx.font = fontOf({ ...HANDS.body, size: 27 });
  ctx.fillStyle = css(INKS.sepia.dense, 0.88);
  ctx.textAlign = 'right';
  const showSec = att.playing && att.seconds ? att.seconds * frac : (att.seconds ?? 0);
  ctx.fillText(fmtDur(showSec), x + w - 18, cy + 9);
  ctx.restore();
}

/** Draws a parchment code box with language label and tappable crimson Copy corner.
 * @param {CanvasRenderingContext2D} ctx @param {ReturnType<typeof layoutCode>} box @param {number} y
 * @param {number} alpha @param {PageHit[]} hits */
function drawCodeBox(ctx, box, y, alpha, hits) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = css(INKS.sepia.thin, 0.1);
  ctx.strokeStyle = css(INKS.sepia.dense, 0.55);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.roundRect(box.x, y, box.w, box.h, 8);
  ctx.fill();
  ctx.stroke();
  // Subtle crimson margin bar
  ctx.fillStyle = css(INKS.red.dense, 0.55);
  ctx.fillRect(box.x, y + 6, 4, box.h - 12);
  // Header: lang & Copy tag
  ctx.font = fontOf({ ...HANDS.mono, size: 19 });
  ctx.fillStyle = css(INKS.sepia.dense, 0.82);
  ctx.fillText(box.code.lang || 'code', box.x + 18, y + 26);
  ctx.font = fontOf({ ...NOTE, size: 24 });
  ctx.fillStyle = css(INKS.red.dense, 0.92);
  ctx.textAlign = 'right';
  ctx.fillText('copy', box.x + box.w - 18, y + 27);
  ctx.textAlign = 'left';
  // Code lines
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  let ly = y + 58;
  for (const ln of box.lines) {
    ctx.fillText(ln, box.x + 18, ly);
    ly += 30;
  }
  if (box.truncated) {
    ctx.font = fontOf({ ...HANDS.italic, size: 23 });
    ctx.fillStyle = css(INKS.sepia.dense, 0.82);
    ctx.fillText('… tap copy for full code', box.x + 18, y + box.h - 10);
  }
  ctx.restore();
  hits.push({
    kind: 'code-copy',
    text: box.code.text,
    x0: box.x + box.w - 130,
    y0: y - 4,
    x1: box.x + box.w + 4,
    y1: y + 48,
  });
}

/** Draws a laid-out `meta.blocks` card cleanly on the parchment.
 * @param {CanvasRenderingContext2D} ctx @param {ReturnType<typeof layoutBlock>} lb @param {number} x0
 * @param {number} x1 @param {number} y @param {(yy: number) => number} fade @param {[number, number]} clip
 * @param {PageHit[]} hits */
function drawBlock(ctx, lb, x0, x1, y, fade, clip, hits) {
  const a = fade(y + lb.h / 2);
  if (a <= 0.01) return;
  const w = x1 - x0;
  ctx.save();
  ctx.globalAlpha = a;
  if (lb.kind === 'callout' || lb.kind === 'quote') {
    ctx.fillStyle = css(lb.kind === 'callout' ? INKS.red.dense : INKS.sepia.dense, 0.72);
    ctx.fillRect(x0 + 4, y + 4, 4, lb.h - 10);
    if (lb.kind === 'callout') {
      ctx.fillStyle = css(INKS.sepia.thin, 0.07);
      ctx.fillRect(x0 + 8, y + 2, w - 8, lb.h - 6);
    }
  } else if (lb.kind !== 'prose') {
    ctx.fillStyle = css(INKS.sepia.thin, 0.07);
    ctx.strokeStyle = css(INKS.sepia.dense, 0.45);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(x0, y, w, lb.h, 8);
    ctx.fill();
    ctx.stroke();
  }
  if (lb.title) {
    ctx.font = fontOf({ ...HANDS.rubric, size: 26 });
    ctx.fillStyle = css(INKS.red.dense, 0.92);
    ctx.fillText(clipText(ctx, lb.title, w - (lb.interactive ? 160 : 36)), x0 + 20, y + 32);
  }
  if (lb.stats?.length) {
    const colW = (w - 36) / 2;
    const sy0 = y + (lb.title ? 48 : 14);
    lb.stats.forEach((st, i) => {
      const sx = x0 + 18 + (i % 2) * colW;
      const sy = sy0 + Math.floor(i / 2) * 76;
      ctx.font = fontOf({ ...HANDS.body, size: 32 });
      ctx.fillStyle = css(INKS.iron.dense, 0.95);
      ctx.fillText(clipText(ctx, st.v, colW - 14), sx, sy + 28);
      ctx.font = fontOf({ ...HANDS.italic, size: 23 });
      ctx.fillStyle = css(INKS.sepia.dense, 0.84);
      ctx.fillText(clipText(ctx, st.d ? `${st.l} · ${st.d}` : st.l, colW - 14), sx, sy + 56);
    });
  }
  ctx.restore();
  for (const p of lb.paras) drawPara(ctx, p.para, y + p.dy, { fade, clip });
  if (lb.interactive) {
    const bx = x1 - 134;
    const by = y + Math.max(12, lb.h / 2 - 20);
    drawPill(ctx, bx, by, 120, 40, 'inspect ›', { ink: 'red', fill: 0.12, alpha: a });
    hits.push({ kind: 'block-open', block: lb.raw, x0, y0: y, x1, y1: y + lb.h });
  }
}

/** Word-wraps the owner's draft across up to 3 lines on the paper, returning each line's text, character start
 * index, and max pixel width. Single short lines stay on WRITE_Y (matching the classic layout and tests);
 * multi-line drafts expand cleanly upward without clipping a single letter.
 * @param {CanvasRenderingContext2D} ctx @param {string} draft */
export function layoutDraftLines(ctx, draft) {
  const singleMax = DRAFT_END - 18 - (RECTO.x0 + 52);
  const wideMax = RECTO.x1 - 14 - (RECTO.x0 + 52);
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
  const visible = out.slice(-3);
  const n = visible.length;
  visible.forEach((ln, i) => {
    ln.y = WRITE_Y - (n - 1 - i) * 52;
    ln.maxW = i === n - 1 ? singleMax : wideMax;
  });
  return visible;
}

/** Computes how much vertical room the bottom writing area + pending attachments + quote/hint need.
 * @param {CanvasRenderingContext2D} ctx @param {string} [draft] @param {number} [pendingCount]
 * @param {{ about?: string, hint?: string }} [extras] */
export function chatEndY(ctx, draft = '', pendingCount = 0, extras = {}) {
  const lines = draft ? layoutDraftLines(ctx, draft).length : 1;
  const extraLines = Math.max(0, lines - 1) * 52;
  const pendingH = pendingCount > 0 ? 124 : 0;
  const aboutH = extras.about ? 52 : 0;
  const hintH = extras.hint ? 38 : 0;
  return END_Y - extraLines - pendingH - aboutH - hintH;
}

const OPENING = 'rite on the line below, or press voice and speak. The answer is written on this page, and kept.';
/** The first page of a conversation not begun: a great painted letter, and where to write.
 * @param {CanvasRenderingContext2D} ctx @param {number} y */
function opening(ctx, y) {
  const { x0, x1 } = RECTO;
  const hand = { ...HANDS.body, size: 44 };
  const p = setPara(ctx, [{ text: OPENING, hand }], x0 + 40, x1 - 40, {
    lead: 62,
    drop: { letter: 'W', ground: 'blue', lines: 3 },
  });
  drawPara(ctx, p, y);
  const mid = (x0 + x1) / 2;
  line(ctx, { face: 'EB Garamond', size: 64, ink: 'red' }, '❧', mid, y + 290, { align: 'center' });
}

/** Draws ONLY the running head and scrolled conversation into `ctx` (and tipped-in photos into `photoCtx`),
 * returning layout height, busy flag, hit boxes, and item offsets. Used by bookview.js to cache the chat bitmap.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ date: Date, items: Item[], scroll?: number, now?: number, endY?: number,
 *   otr?: boolean, status?: { kind: string, text: string } | null, find?: string, findIndex?: number,
 *   playingPick?: string, empty?: boolean }} page
 * @param {CanvasRenderingContext2D | null} [photoCtx]
 * @returns {{ busy: boolean, height: number, hits: PageHit[], hasPhotos: boolean,
 *   itemTops: { index: number, y: number, height: number }[] }} */
export function drawChatBody(ctx, page, photoCtx = null) {
  blank(ctx);
  if (photoCtx) blank(photoCtx);
  const { x0, x1 } = RECTO;
  const xm = (x0 + x1) / 2;
  const now = page.now ?? 0;
  const endY = page.endY ?? END_Y;
  const topY = page.status ? SCROLL_TOP + 42 : SCROLL_TOP;
  const lay = layoutChat(ctx, page.items, now);
  const y0 = endY - lay.height + (page.scroll ?? 0);
  /** @type {[number, number]} */
  const clip = [topY - 26, endY + 46];
  const fade = (/** @type {number} */ yy) => chatFade(yy, endY, topY);
  /** @type {PageHit[]} */
  const topHits = [];
  /** @type {PageHit[]} */
  const actionHits = [];
  /** @type {PageHit[]} */
  const replyHits = [];
  let busy = false;
  let hasPhotos = false;
  const query = (page.find ?? '').trim().toLowerCase();
  const itemTops = lay.at.map((e) => ({ index: e.index, y: e.y, height: e.height }));
  if (page.empty && !page.otr) opening(ctx, topY + 150);

  for (const entry of lay.at) {
    const {
      item,
      index,
      y,
      paras,
      att,
      attY,
      codes,
      blocks,
      picks,
      cites,
      chip,
      follows,
      usingDy,
      whyPara,
      workParas,
      reveal,
      height,
    } = entry;
    const yb = y0 + y;
    if (yb > clip[1] + LEAD || yb + height + LEAD < clip[0]) continue;

    // Warm antique-gold highlight wash behind search matches
    if (query && item.kind !== 'rubric' && item.kind !== 'thinking') {
      const hay = ((item.kind === 'reply' ? item.rawBody : '') || item.text || '').toLowerCase();
      if (hay.includes(query)) {
        const active = page.findIndex === index;
        const ha = fade(yb + Math.min(height / 2, 120));
        if (ha > 0.02) {
          ctx.save();
          ctx.globalAlpha = ha;
          ctx.fillStyle = active ? 'rgba(208, 158, 52, 0.34)' : 'rgba(208, 158, 52, 0.16)';
          ctx.beginPath();
          ctx.roundRect(x0 - 12, yb - 32, x1 - x0 + 24, height + 6, 8);
          ctx.fill();
          if (active) {
            ctx.fillStyle = css(INKS.red.dense, 0.85);
            ctx.fillRect(x0 - 12, yb - 28, 5, height - 2);
          }
          ctx.restore();
        }
      }
    }

    if (item.kind === 'rubric') {
      const a = fade(yb);
      if (a < 0.01) continue;
      const w = widthOf(ctx, HANDS.rubric, item.text);
      line(ctx, HANDS.pilcrow, '¶', xm - w / 2 - 28, yb, { fade: () => a });
      line(ctx, HANDS.rubric, item.text, xm - w / 2, yb, { fade: () => a });
    } else if (item.kind === 'thinking') {
      const t = (now - (item.start ?? 0)) / 1000;
      const a = fade(yb) * (0.45 + 0.4 * Math.sin(t * 2.4)) * Math.min(1, Math.max(0, t * 2));
      line(ctx, { face: 'EB Garamond', size: 66, ink: 'red' }, '❧', x0 + 2, yb + 12, { fade: () => a });
      const fa = fade(yb);
      if (workParas?.title) drawPara(ctx, workParas.title, yb, { fade, clip });
      if (workParas?.note) {
        const ny = yb + (workParas.title ? workParas.title.height : 0);
        drawPara(ctx, workParas.note, ny, { fade, clip });
      }
      if (workParas?.using) {
        const uy = yb + (workParas.title?.height ?? 0) + (workParas.note?.height ?? 0) + 4;
        drawPara(ctx, workParas.using, uy, { fade, clip });
      }
      if (item.stop === 'button' && fa > 0.05) {
        const bx = x1 - 122;
        const by = yb - 24;
        drawPill(ctx, bx, by, 122, 42, 'stop', { ink: 'red', fill: 0.12, alpha: fa });
        actionHits.push({ kind: 'stop', x0: bx - 8, y0: by - 8, x1: bx + 130, y1: by + 50 });
      } else if (item.stop === 'stopping' && fa > 0.05) {
        line(ctx, { ...HANDS.italic, size: 26 }, 'stopping…', x1, yb + 2, { align: 'right', fade: () => fa });
      }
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
            actionHits.push({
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
            actionHits.push({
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
            actionHits.push({
              kind: 'memo',
              id: box.att.id,
              att: box.att,
              x0: box.x,
              y0: by,
              x1: box.x + box.w,
              y1: by + box.h,
            });
            if (box.transcript) drawPara(ctx, box.transcript, by + box.h + 34, { fade, clip });
          }
        }
      }
      if (item.kind === 'note' && item.night) {
        const na = fade(yb);
        if (na > 0.02) line(ctx, { ...HANDS.italic, size: 25 }, '☾ Overnight', x0, yb, { fade: () => na });
      }
      const start = item.kind === 'reply' ? item.start : undefined;
      const lps = (item.kind === 'reply' && item.lps) || HANDS.body.lps || 26;
      let textBottom = yb;
      for (const p of paras) {
        const locReveal = reveal != null ? Math.max(0, reveal - p.cOff) : undefined;
        if (locReveal === 0 && reveal != null && p.cOff > 0) break;
        const going = drawPara(ctx, p.para, yb + p.dy, { reveal: locReveal, start, now, lps, fade, clip });
        busy ||= start != null && going;
        textBottom = Math.max(textBottom, yb + p.dy + p.para.height);
      }
      if (item.kind === 'ask' && whyPara) {
        drawPara(ctx, whyPara.para, yb + whyPara.dy, { fade, clip });
      }
      if (item.kind === 'note') {
        const by = textBottom - 6;
        const ba = fade(by + 20);
        if (ba > 0.05) {
          if (item.retryId) {
            drawPill(ctx, x0, by, 140, 40, 'Retry', { ink: 'red', fill: 0.14, alpha: ba });
            actionHits.push({ kind: 'retry', id: item.retryId, x0: x0 - 6, y0: by - 6, x1: x0 + 148, y1: by + 46 });
          } else if (item.undoId) {
            drawPill(ctx, x0, by, 130, 40, 'Undo', { ink: 'red', fill: 0.12, alpha: ba });
            actionHits.push({ kind: 'undo', id: item.undoId, x0: x0 - 6, y0: by - 6, x1: x0 + 138, y1: by + 46 });
          } else if (item.settings === 'mind') {
            drawPill(ctx, x0, by, 184, 40, 'How I talk', { ink: 'red', fill: 0.12, alpha: ba });
            actionHits.push({ kind: 'mind-settings', x0: x0 - 6, y0: by - 6, x1: x0 + 190, y1: by + 46 });
          }
        }
      }
      if (item.kind === 'reply') {
        if (codes) {
          for (const c of codes) {
            const cy = yb + c.dy;
            if (cy <= clip[1] && cy + c.box.h >= clip[0]) {
              drawCodeBox(ctx, c.box, cy, fade(cy + c.box.h / 2), actionHits);
            }
          }
        }
        if (picks) {
          for (const pl of picks.pills) {
            const py = yb + picks.dy + pl.y;
            if (py > clip[1] || py + pl.h < clip[0]) continue;
            const on = page.playingPick === pl.data;
            drawPill(ctx, pl.x, py, pl.w, pl.h, on ? '■ Stop' : pl.label, {
              ink: 'red',
              fill: on ? 0.2 : 0.1,
              alpha: fade(py + pl.h / 2),
            });
            actionHits.push({ kind: 'pick', id: pl.data, x0: pl.x, y0: py, x1: pl.x + pl.w, y1: py + pl.h });
          }
        }
        if (blocks) {
          for (const b of blocks) {
            const by = yb + b.dy;
            if (by <= clip[1] && by + b.box.h >= clip[0]) {
              drawBlock(ctx, b.box, x0, x1, by, fade, clip, actionHits);
            }
          }
        }
        if (cites) {
          const hy = yb + cites.dy - 10;
          const ha = fade(hy);
          if (ha > 0.02 && hy >= clip[0] && hy <= clip[1]) {
            line(ctx, { ...HANDS.italic, size: 25 }, 'Where to study', x0, hy, { fade: () => ha });
          }
          for (const pl of cites.pills) {
            const py = yb + cites.dy + pl.y;
            if (py > clip[1] || py + pl.h < clip[0]) continue;
            drawPill(ctx, pl.x, py, pl.w, pl.h, pl.label, {
              ink: 'red',
              fill: 0.08,
              hand: { ...HANDS.body, size: 25, ink: 'red' },
              alpha: fade(py + pl.h / 2),
            });
            actionHits.push({
              kind: 'cite',
              ref: pl.data.ref,
              label: pl.data.label,
              x0: pl.x,
              y0: py,
              x1: pl.x + pl.w,
              y1: py + pl.h,
            });
          }
        }
        if (chip && item.chip) {
          const cy = yb + chip.dy;
          if (cy <= clip[1] && cy + chip.h >= clip[0]) {
            drawPill(ctx, x0, cy, chip.w, chip.h, chip.label, {
              ink: 'red',
              fill: 0.14,
              hand: { ...HANDS.body, size: 27, ink: 'red' },
              alpha: fade(cy + chip.h / 2),
            });
            actionHits.push({ kind: 'chip', chip: item.chip, x0, y0: cy, x1: x0 + chip.w, y1: cy + chip.h });
          }
        }
        if (follows) {
          for (const pl of follows.pills) {
            const py = yb + follows.dy + pl.y;
            if (py > clip[1] || py + pl.h < clip[0]) continue;
            drawPill(ctx, pl.x, py, pl.w, pl.h, pl.label, {
              ink: pl.data.choice ? 'red' : 'sepia',
              fill: pl.data.choice ? 0.11 : 0.07,
              alpha: fade(py + pl.h / 2),
            });
            actionHits.push({
              kind: 'followup',
              text: pl.data.label,
              replyId: item.id ?? '',
              x0: pl.x,
              y0: py,
              x1: pl.x + pl.w,
              y1: py + pl.h,
            });
          }
        }
        if (usingDy !== undefined && item.using?.length) {
          const uy = yb + usingDy;
          const ua = fade(uy);
          if (ua > 0.03 && uy >= clip[0] && uy <= clip[1]) {
            const lbl = `How I got this (${item.using.length}) ›`;
            line(ctx, { ...HANDS.italic, size: 26 }, lbl, x0, uy, { fade: () => ua });
            const uw = widthOf(ctx, { ...HANDS.italic, size: 26 }, lbl);
            actionHits.push({
              kind: 'using',
              using: item.using,
              x0: x0 - 6,
              y0: uy - 28,
              x1: x0 + uw + 16,
              y1: uy + 14,
            });
          }
        }
        if (item.id && (item.rawBody || item.text)) {
          const ry0 = Math.max(topY, yb - 30);
          const ry1 = Math.min(endY + 10, textBottom);
          if (ry1 > ry0 + 12) {
            replyHits.push({
              kind: 'reply',
              id: item.id,
              rawBody: item.rawBody || item.text,
              ...(item.using?.length ? { using: item.using } : {}),
              x0,
              y0: ry0,
              x1,
              y1: ry1,
            });
          }
        }
      }
    }
  }

  // "↓ newest" jump pill when scrolled back in the day
  if ((page.scroll ?? 0) > 140) {
    const nw = 154;
    const nh = 40;
    const nx = x1 - nw;
    const ny = endY - nh - 12;
    drawPill(ctx, nx, ny, nw, nh, '↓ newest', { ink: 'red', fill: 0.18, alpha: 0.96 });
    topHits.push({ kind: 'newest', x0: nx - 10, y0: ny - 10, x1: nx + nw + 10, y1: ny + nh + 10 });
  }

  // Running head, OTR end pill, status notice ribbon, and red corner notes (never scroll)
  if (page.otr) {
    line(ctx, HANDS.head, 'Off the record · 7 days', xm - 36, 126, { align: 'center' });
    drawPill(ctx, x1 - 96, 98, 96, 36, 'end', { ink: 'red', fill: 0.14, alpha: 0.95 });
    topHits.push({ kind: 'otr-end', x0: x1 - 104, y0: 90, x1: x1 + 8, y1: 144 });
  } else {
    line(ctx, HANDS.head, runningHead(page.date), xm, 126, { align: 'center' });
  }
  headRule(ctx, x0, x1, 148);
  if (page.status) {
    const sy = 160;
    const sh = 36;
    ctx.save();
    ctx.fillStyle = css(page.status.kind === 'quiet' ? INKS.sepia.thin : INKS.red.thin, 0.12);
    ctx.strokeStyle = css(page.status.kind === 'quiet' ? INKS.sepia.dense : INKS.red.dense, 0.52);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(x0, sy, x1 - x0, sh, 8);
    ctx.fill();
    ctx.stroke();
    ctx.font = fontOf({ ...HANDS.italic, size: 25 });
    ctx.fillStyle = css(page.status.kind === 'quiet' ? INKS.sepia.dense : INKS.red.dense, 0.94);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const msg = page.status.kind === 'quiet' ? `${page.status.text} · tap to end` : page.status.text;
    ctx.fillText(clipText(ctx, msg, x1 - x0 - 24), xm, sy + sh / 2 + 1);
    ctx.restore();
    topHits.push({ kind: 'status', kindName: page.status.kind, x0, y0: sy - 4, x1, y1: sy + sh + 4 });
  }
  line(ctx, NOTE, 'the plain page', x1, 74, { align: 'right' });
  roomNote(ctx, x0);
  return { busy, height: lay.height, hits: [...topHits, ...actionHits, ...replyHits], hasPhotos, itemTops };
}

/** Draws the small fine-lined manuscript folio clip icon next to "attach". @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y */
function attachClip(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = css(INKS.red.dense, 0.88);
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

/** Draws a fine hand-inked voice / microphone glyph next to "voice". @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {boolean} active */
function voiceGlyph(ctx, x, y, active) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = css(INKS.red.dense, active ? 1 : 0.86);
  ctx.fillStyle = css(INKS.red.dense, active ? 0.28 : 0.12);
  ctx.lineWidth = 2.3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.roundRect(4, -15, 13, 21, 6.5);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(10.5, 1, 11.5, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.moveTo(10.5, 12.5);
  ctx.lineTo(10.5, 19);
  ctx.moveTo(5, 19);
  ctx.lineTo(16, 19);
  ctx.stroke();
  ctx.restore();
}

/** Draws a fine hand-inked magnifying glass glyph next to "find". @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {boolean} active */
function findGlyph(ctx, x, y, active) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = css(INKS.red.dense, active ? 1 : 0.86);
  ctx.fillStyle = css(INKS.red.dense, active ? 0.18 : 0);
  ctx.lineWidth = 2.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(10, -2, 10, 0, Math.PI * 2);
  if (active) ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(17.5, 5.5);
  ctx.lineTo(25, 13);
  ctx.stroke();
  ctx.restore();
}

/** Draws the writing lines, quote strip, command hint, pending attachment tray, foot tools, and wax seal.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ draft?: string, caret?: number, ready?: number, pressed?: number,
 *   pending?: BookAttachment[], otr?: boolean, about?: string, hint?: string,
 *   voice?: 'idle' | 'listening' | 'finishing', findActive?: boolean }} page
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
  let stackY = topLineY - 52;

  // Live command / quiet / @muse preview directly above the writing line
  if (page.hint) {
    ctx.save();
    ctx.font = fontOf({ ...HANDS.italic, size: 25 });
    ctx.fillStyle = css(INKS.sepia.dense, 0.88);
    ctx.fillText(clipText(ctx, page.hint, x1 - (x0 + 48)), x0 + 48, stackY);
    ctx.restore();
    stackY -= 38;
  }

  // "Ask about this" quoted reply strip above the writing line
  if (page.about) {
    const ay = stackY - 34;
    const ah = 40;
    ctx.save();
    ctx.fillStyle = css(INKS.sepia.thin, 0.12);
    ctx.strokeStyle = css(INKS.sepia.dense, 0.55);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(x0, ay, x1 - x0, ah, 8);
    ctx.fill();
    ctx.stroke();
    ctx.font = fontOf({ ...HANDS.italic, size: 25 });
    ctx.fillStyle = css(INKS.iron.dense, 0.9);
    ctx.fillText(clipText(ctx, page.about, x1 - x0 - 66), x0 + 16, ay + 28);
    ctx.font = fontOf({ ...HANDS.body, size: 28 });
    ctx.fillStyle = css(INKS.red.dense, 0.9);
    ctx.textAlign = 'center';
    ctx.fillText('×', x1 - 24, ay + 29);
    ctx.restore();
    hits.push({ kind: 'about-clear', x0: x1 - 54, y0: ay - 8, x1: x1 + 6, y1: ay + ah + 8 });
    stackY -= 52;
  }

  // Pending attachments strip directly above the writing stack
  const pending = page.pending ?? [];
  if (pending.length) {
    const stripY = stackY - 94;
    ruled(ctx, x0, x1, stripY - 12, 0.9, 'pencil', 0.55);
    let px = x0;
    for (const att of pending.slice(0, 4)) {
      const isImg = att.type.startsWith('image/');
      const pw = isImg ? 94 : 174;
      const ph = isImg ? 94 : 72;
      const py = isImg ? stripY : stripY + 12;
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
        ctx.fillText(
          clipText(ctx, att.name || (att.type.startsWith('audio/') ? 'Voice memo' : 'File'), pw - 26),
          px + 10,
          py + 32,
        );
        ctx.font = fontOf({ ...HANDS.mono, size: 19 });
        ctx.fillStyle = css(INKS.sepia.dense, 0.75);
        ctx.fillText(att.seconds ? fmtDur(att.seconds) : fmtSize(att.bytes || 0), px + 10, py + 56);
        ctx.restore();
      }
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
      const set = ln.text.trim()
        ? setPara(ctx, [{ text: ln.text, hand: HANDS.asker }], x0 + 52, x0 + 52 + 4000, { noCache: true })
        : null;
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
        const shifted = setPara(ctx, [{ text: ln.text, hand: HANDS.asker }], start, start + 4000, { noCache: true });
        drawPara(ctx, shifted, ln.y - 14);
        if (caretHere) pen(ctx, start + caretIn(ctx, shifted, ln.text, relCaret, start), ln.y - 14);
      } else if (caretHere) {
        pen(ctx, start, ln.y - 14);
      }
      ctx.restore();
    }
  } else if (page.voice === 'listening' || page.voice === 'finishing') {
    line(ctx, NOTE, page.voice === 'listening' ? 'Listening…' : 'Finishing…', x0 + 52, WRITE_Y - 14);
  } else {
    line(ctx, HANDS.pencil, page.otr ? 'Off the record…' : 'Write here…', x0 + 52, WRITE_Y - 14);
  }
  hits.push({ kind: 'draft', x0, y0: topLineY - 70, x1: lines.length > 1 ? x1 : LINE_END, y1: WRITE_Y + 30 });

  // Foot manuscript tools row (generously left of the compact wax seal)
  const fy = WRITING.attach.y0 + 36;
  attachClip(ctx, x0 + 2, fy);
  line(ctx, NOTE, pending.length ? `attach · ${pending.length}` : 'attach', x0 + 44, fy + 10);
  hits.push({ kind: 'attach', ...WRITING.attach });

  const listening = page.voice === 'listening' || page.voice === 'finishing';
  voiceGlyph(ctx, WRITING.voice.x0 + 12, fy, listening);
  line(
    ctx,
    NOTE,
    page.voice === 'listening' ? 'listening…' : page.voice === 'finishing' ? '…' : 'voice',
    WRITING.voice.x0 + 46,
    fy + 10,
  );
  hits.push({ kind: 'voice', ...WRITING.voice });

  findGlyph(ctx, WRITING.find.x0 + 8, fy, Boolean(page.findActive));
  line(ctx, NOTE, 'find', WRITING.find.x0 + 44, fy + 10);
  hits.push({ kind: 'find', ...WRITING.find });

  // the wax seal at the line's end sends: small and plain until there is something to send, and it gives under a finger
  const up = page.ready ?? 0;
  seal(ctx, SEAL.x, SEAL.y, (SEAL.d / 2) * (0.62 + 0.24 * up) * (1 - 0.1 * (page.pressed ?? 0)), up > 0.5);

  return { hits, hasPhotos };
}

/** The hand of the notes that lead elsewhere: the plain page, foot tools, and the catchwords to this day. */
const NOTE = { ...HANDS.red, size: 30, weight: 1.35 };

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

/** Where a tap does something on the conversation's page, in pu: the writing line, foot tools (attach, voice, find),
 * the compact seal, and the note to the plain page (its corner of the page, to the page's edge). */
export const WRITING = {
  line: { x0: RECTO.x0, x1: LINE_END, y0: WRITE_Y - 70, y1: WRITE_Y + 30 },
  attach: { x0: RECTO.x0 - 20, x1: RECTO.x0 + 210, y0: WRITE_Y + 32, y1: WRITE_Y + 132 },
  voice: { x0: RECTO.x0 + 218, x1: RECTO.x0 + 420, y0: WRITE_Y + 32, y1: WRITE_Y + 132 },
  find: { x0: RECTO.x0 + 428, x1: RECTO.x0 + 595, y0: WRITE_Y + 32, y1: WRITE_Y + 132 },
  seal: { x: SEAL.x, y: SEAL.y, r: 96 },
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

/** The way back to the desk at the top of every page (owner, 2026-12-16: "a button to leave the book view"):
 * its corner of the page, to the page's edge. */
export const ROOM = {
  recto: { x0: 0, x1: RECTO.x0 + 330, y0: 0, y1: 120 },
  verso: { x0: VERSO.x0 - 140, x1: VERSO.x0 + 330, y0: 0, y1: 120 },
};

/** The note to the desk: a hand drawn in red, pointing back, a manicule as a scribe drew one, and its words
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
  line(ctx, NOTE, 'the desk', x + 84, 74);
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
