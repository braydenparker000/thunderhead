// @ts-check
// The book's hand: how its pages are written and painted. Each page is drawn into a transparent canvas that the space
// multiplies over the rendered vellum (surfaces.js), so the skin's grain, its painted borders and the candles' light stay
// the render's own and the ink only darkens them; the colours here are what each ink does to the vellum under it. The
// pages themselves are laid out in pages.js.
//
// The hands: Felipa, an Elizabethan italic, is the book's own; Bilbo Swash Caps the owner's; UnifrakturCook the rubrics;
// IM FELL English the gilded initials; EB Garamond the versicle, the pilcrows and the fleurons. The first four reserve
// their names, so their subsets here are renamed (fonts/, each with its licence): Hours Hand, Hours Swash, Hours Rubric
// and Hours Initials. Every word is its own piece of handwriting: a little turned, lifted and slanted, on a line that
// wanders, in ink that thins as the pen runs dry and is darker while it is wet. A reply is written as it arrives, at the
// pen's own pace.

/** A page in page units (pu), the shape of a phone's screen; the canvas may be any size of the same shape. */
export const PAGE = { W: 1000, H: 2080 };
/** Inside the painted bars of each page, and its words' own margins. The right-hand page's border is on its right. */
export const FRAME = { R: { x0: 34, x1: 814, y0: 88, y1: 1992 }, L: { x0: 186, x1: 966, y0: 88, y1: 1992 } };
export const RECTO = { x0: 72, x1: 780 };
export const VERSO = { x0: 220, x1: 928 };
/** From one line of the book's hand to the next. */
export const LEAD = 56;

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
export const GOLD_HI = [0.98, 0.9, 0.62];
export const GOLD_MID = [0.8, 0.65, 0.31];
export const GOLD_LO = [0.5, 0.38, 0.15];
export const OUTLINE = [0.22, 0.18, 0.15];

/**
 * A hand: the face and size it writes in, its ink, and how it wanders: rot (degrees), slant and base (pu)
 * per word, drift (pu) of the line, weight (a heavier pen), lps (letters a second while writing).
 * @typedef {{ face: string, size: number, ink: string, weight?: number, rot?: number, slant?: number,
 *   base?: number, drift?: number, lps?: number }} Hand
 */
/** @type {Record<string, Hand>} */
export const HANDS = {
  body: {
    face: 'Hours Hand',
    size: 45,
    ink: 'iron',
    weight: 1.1,
    rot: 0.4,
    slant: 0.014,
    base: 0.5,
    drift: 0.9,
    lps: 26,
  },
  strong: { face: 'Hours Hand', size: 45, ink: 'red', weight: 1.5, rot: 0.4, slant: 0.014, base: 0.5, drift: 0.9 },
  asker: {
    face: 'Hours Swash',
    size: 58,
    ink: 'blue',
    weight: 2.4,
    rot: 0.6,
    slant: 0.018,
    base: 0.7,
    drift: 1.2,
    lps: 26,
  },
  rubric: { face: 'Hours Rubric', size: 30, ink: 'red', rot: 0.25, slant: 0.008, base: 0.25, drift: 0.4 },
  head: { face: 'Hours Rubric', size: 38, ink: 'red', rot: 0.2, slant: 0.006, base: 0.2, drift: 0.3 },
  versicle: { face: 'EB Garamond', size: 46, ink: 'red', rot: 0.3 },
  pilcrow: { face: 'EB Garamond', size: 38, ink: 'blue', rot: 0.1 },
  pencil: { face: 'Hours Swash', size: 52, ink: 'pencil', weight: 1, rot: 0.4, base: 0.4 },
  red: { face: 'Hours Hand', size: 40, ink: 'red', weight: 1, rot: 0.45, slant: 0.018, base: 0.45, drift: 0.9 },
  italic: { face: 'Hours Hand', size: 36, ink: 'sepia', weight: 0.9, rot: 0.3, slant: 0.012, base: 0.3, drift: 0.5 },
  mono: { face: 'Geist Mono', size: 23, ink: 'sepia', rot: 0.05 },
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
export function seeded(s) {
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
export const gauss = (r) => (r() + r() + r() - 1.5) * 2;

/** @param {Hand} h */
export const fontOf = (h) => `${h.size}px "${h.face}", "EB Garamond", Georgia, serif`;

/** @param {number[]} c @param {number} [a] */
export const css = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
/** @param {number[]} a @param {number[]} b @param {number} t @returns {RGB} */
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A word set on a line, with its own small wandering and the pen's load when it was written.
 * @typedef {{ s: string, hand: Hand, glue: boolean, x: number, line: number, w: number, rot: number, slant: number,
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

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const LTR = /[A-Za-z\u00c0-\u024f\u0370-\u052f]/;

/** A word in the pieces that fit a column `w` wide: whole when it fits. @param {CanvasRenderingContext2D} ctx
 * @param {string} s @param {number} w @returns {string[]} */
function broken(ctx, s, w) {
  const fits = (/** @type {string} */ t) => ctx.measureText(t).width * 1.02 <= w;
  if (s.length < 12 || fits(s)) return [s];
  const out = [];
  for (const piece of s.split(/(?<=[/\-._?&=%+#:,])/)) {
    let left = [...piece];
    while (left.length > 1 && !fits(left.join(''))) {
      let n = left.length - 1;
      while (n > 1 && !fits(left.slice(0, n).join(''))) n = Math.ceil(n * 0.8) === n ? n - 1 : Math.ceil(n * 0.8);
      out.push(left.slice(0, n).join(''));
      left = left.slice(n);
    }
    out.push(left.join(''));
  }
  return out;
}

/** Puts a line's words, set from left to right, in the order they are read: a run of the other direction (Hebrew in an
 * English line, or English in a Hebrew one) is turned about within its own span.
 * @param {Word[]} ln @param {boolean} rtl the paragraph's own direction */
function reorder(ln, rtl) {
  const turn = (/** @type {Word[]} */ run) => {
    const a = Math.min(...run.map((wd) => wd.x));
    const b = Math.max(...run.map((wd) => wd.x + wd.w));
    for (const wd of run) wd.x = a + b - wd.x - wd.w;
  };
  if (rtl) turn(ln);
  const other = rtl ? LTR : RTL;
  for (let i = 0; i < ln.length; i++) {
    let j = i;
    while (j < ln.length && other.test(ln[j].s)) j++;
    if (j - i > 1) turn(ln.slice(i, j));
    i = Math.max(i, j);
  }
}

/**
 * Sets runs of words between x0 and x1 (pu), each run in its own hand: lines broken by width, a gilded
 * initial `drop.lines` lines tall if asked. Cached unless `noCache` is set.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ text: string, hand: Hand, glue?: boolean }[]} runs `glue`: goes on from the last with no space between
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
    let first = Boolean(run.glue);
    // a word wider than the page (a bare link) is broken, first where it has a joint, then where it must be
    const parts = run.text
      .split(/\s+/)
      .filter(Boolean)
      .flatMap((s) => broken(ctx, s, x1 - x0 - (o.drop ? o.drop.lines * lead : 0)).map((p, i) => ({ s: p, on: i > 0 })));
    for (const { s, on } of parts) {
      if (on) {
        chars--; // no space stood before it
        first = true;
      }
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
        glue: first,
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
      first = false;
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
    const sp = wd.glue ? 0 : ctx.measureText(' ').width;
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
  // place: alignment and each line's indent; Hebrew and Arabic run from the right
  const rtl = RTL.test(words.find((wd) => RTL.test(wd.s) || LTR.test(wd.s))?.s ?? '');
  for (const [i, ln] of lines.entries()) {
    if (!ln.length) continue;
    const ind = indents[i] ?? 0;
    const last = ln[ln.length - 1];
    const extra = x1 - x0 - ind - (last.x + last.w);
    const shift = ind + (o.align === 'center' ? extra / 2 : o.align === 'right' || (rtl && !o.align) ? extra : 0);
    reorder(ln, rtl);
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
export function goldDot(ctx, cx, cy, r, lozenge = false) {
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
export function ruled(ctx, x0, x1, y, width, ink, alpha = 0.95) {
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

/** A line filler: the painted bar a scribe closed a short line with, rose and blue with white tracery, gold between.
 * @param {CanvasRenderingContext2D} ctx @param {number} x0 @param {number} x1 @param {number} y its middle
 * @param {number} [h] @param {number} [turn] which colour it begins with */
export function filler(ctx, x0, x1, y, h = 20, turn = 0) {
  const n = Math.max(1, Math.round((x1 - x0) / 96));
  const w = (x1 - x0) / n;
  ctx.save();
  for (let i = 0; i < n; i++) {
    const x = x0 + i * w;
    const g = (i + turn) % 2 ? GROUNDS.rose : GROUNDS.blue;
    ctx.fillStyle = css(g.ground, 0.92);
    ctx.fillRect(x, y - h / 2, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 1.5;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    for (let t = 0; t <= 24; t++) {
      const px = x + 12 + ((w - 24) * t) / 24;
      const py = y + Math.sin((t / 24) * Math.PI * 4) * h * 0.22;
      if (t) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.strokeStyle = css(OUTLINE, 0.85);
  ctx.lineWidth = 1.3;
  ctx.strokeRect(x0, y - h / 2, x1 - x0, h);
  ctx.restore();
  for (let i = 0; i <= n; i++) goldDot(ctx, x0 + i * w, y, h * 0.34, i > 0 && i < n);
}

/** A thin rule in red with gold at its middle. @param {CanvasRenderingContext2D} ctx
 * @param {number} x0 @param {number} x1 @param {number} y */
export function headRule(ctx, x0, x1, y) {
  ruled(ctx, x0, x1, y, 1.4, 'red', 0.8);
  const xm = (x0 + x1) / 2;
  goldDot(ctx, xm, y, 8, true);
  for (const dx of [-28, 28]) goldDot(ctx, xm + dx, y, 3.6);
}

/** A red wax seal, and what is pressed into it: a star, an arrow while it can send, a microphone where a tap speaks, a
 * square where it stops the work.
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} r
 * @param {'star' | 'send' | 'voice' | 'stop'} [bears] */
export function seal(ctx, x, y, r, bears = 'star') {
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
    if (bears === 'stop') {
      ctx.roundRect(x - r * 0.26, y + dy - r * 0.26, r * 0.52, r * 0.52, r * 0.06);
      ctx.fill();
      return;
    }
    if (bears === 'voice') {
      ctx.lineWidth = r * 0.1;
      ctx.roundRect(x - r * 0.15, y + dy - r * 0.46, r * 0.3, r * 0.52, r * 0.15);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y + dy - r * 0.08, r * 0.3, Math.PI * 0.06, Math.PI * 0.94);
      ctx.moveTo(x, y + dy + r * 0.24);
      ctx.lineTo(x, y + dy + r * 0.42);
      ctx.moveTo(x - r * 0.17, y + dy + r * 0.44);
      ctx.lineTo(x + r * 0.17, y + dy + r * 0.44);
      ctx.stroke();
      return;
    }
    if (bears === 'send') {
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
  ctx.strokeStyle = ctx.fillStyle = bears === 'star' ? css([0.36, 0.04, 0.03], 0.95) : css([0.98, 0.86, 0.7], 0.95);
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
export function line(ctx, hand, text, x, y, o = {}) {
  const w = 4000;
  const x0 = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
  const p = setPara(ctx, [{ text, hand }], x0, x0 + w, { align: o.align });
  drawPara(ctx, p, y, { fade: o.fade });
  return p;
}

/** The width a hand gives a text. @param {CanvasRenderingContext2D} ctx @param {Hand} hand @param {string} s */
export function widthOf(ctx, hand, s) {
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
/** One line of a reply as the hand sets it: a paragraph, a heading, a list's item (`n`: its number) or a quotation, and
 * its words, plain, stressed (`b`, in red) or code (`c`).
 * @typedef {{ k: 'p' | 'h' | 'li' | 'q', n?: string, runs: { t: string, b?: boolean, c?: boolean }[] }} BookLine */
/** @typedef {{ lang?: string, text: string }} BookCode */
/** @typedef {{ ref: string, label: string }} BookCite */
/** @typedef {{ app: string, path: string, label: string }} BookChip */
/** @typedef {{ label: string, choice?: boolean }} BookFollow */
/**
 * One turn of the page's conversation.
 * @typedef {{ kind: 'rubric', text: string }
 *   | { kind: 'ask', id?: string, text: string, attachments?: BookAttachment[], why?: string, state?: string }
 *   | { kind: 'reply', id?: string, text: string, lines?: BookLine[], rawBody?: string, start?: number, lps?: number,
 *       attachments?: BookAttachment[], codeBlocks?: BookCode[], picks?: string[], blocks?: any[],
 *       cites?: BookCite[], chip?: BookChip, followups?: BookFollow[], using?: any[] }
 *   | { kind: 'thinking', start?: number, title?: string, note?: string,
 *       stop?: 'none' | 'button' | 'stopping', using?: { kind: string, label: string }[] }
 *   | { kind: 'note', id?: string, text: string, retryId?: string, reminder?: boolean,
 *       night?: boolean, undoId?: string, settings?: string, news?: boolean }} Item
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
 *   | { kind: 'seal', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'go', to: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'thread', id: string, focus?: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'search', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'draft', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'otr-end', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'status', kindName: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'newest', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'stop', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'retry', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'undo', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'mind-settings', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'got', x0: number, y0: number, x1: number, y1: number }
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
export function fmtSize(n) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
/** @param {number} s seconds */
export function fmtDur(s) {
  const t = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
/** Truncates `s` to fit `maxW` px in the current canvas font. @param {CanvasRenderingContext2D} ctx @param {string} s @param {number} maxW */
export function clipText(ctx, s, maxW) {
  let out = s;
  if (ctx.measureText(out).width <= maxW) return out;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

/** Measures the vertical height an attachment group needs (photos grid, file slips, voice memos).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment[]} list @param {number} x0 @param {number} x1 */
export function layoutAttachments(ctx, list, x0, x1) {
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
        ? setPara(ctx, [{ text: a.text.trim(), hand: HANDS.italic }], x0 + 18, x0 + w - 12, { lead: 44 })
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
export function layoutCode(ctx, code, x0, x1) {
  const maxLines = 14;
  const rawLines = code.text.replace(/\r/g, '').split('\n');
  const maxW = x1 - x0 - 36;
  ctx.font = fontOf(HANDS.mono);
  /** @type {string[]} */
  const lines = [];
  let took = 0;
  for (const raw of rawLines) {
    if (lines.length >= maxLines) break;
    let s = raw.replace(/\t/g, '  ');
    if (!s) {
      lines.push('');
      took++;
      continue;
    }
    while (s.length && lines.length < maxLines) {
      if (ctx.measureText(s).width <= maxW) {
        lines.push(s);
        took++;
        break;
      }
      let cut = Math.max(1, Math.floor((s.length * maxW) / Math.max(1, ctx.measureText(s).width)));
      while (cut > 1 && ctx.measureText(s.slice(0, cut)).width > maxW) cut--;
      while (cut < s.length && ctx.measureText(s.slice(0, cut + 1)).width <= maxW) cut++;
      lines.push(s.slice(0, cut));
      s = s.slice(cut);
    }
  }
  const truncated = took < rawLines.length;
  const h = 54 + Math.max(1, lines.length) * 32 + (truncated ? 34 : 14);
  return { code, lines, truncated, x: x0, w: x1 - x0, h };
}

/** Measures one structured `meta.blocks` item cleanly in manuscript proportions.
 * @param {CanvasRenderingContext2D} ctx @param {any} b @param {number} x0 @param {number} x1 */
export function layoutBlock(ctx, b, x0, x1) {
  const type = typeof b?.type === 'string' ? b.type : '';
  const bodyHand = { ...HANDS.body, size: 40 };
  const smallLead = 49;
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
      const wp = setPara(ctx, [{ text: `— ${who}`, hand: { ...HANDS.italic, size: 34 } }], x0 + 24, x1 - 8, {
        align: 'right',
        lead: 40,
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
    out.paras.push({ para: p, dy: 86 });
    out.h = 72 + p.height + 8;
  } else if (type === 'stats' && Array.isArray(b.items)) {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    const items = b.items.slice(0, 6).map((/** @type {any} */ x) => {
      const arrow = x.direction === 'up' ? '▲ ' : x.direction === 'down' ? '▼ ' : '';
      return { v: String(x.value ?? ''), l: String(x.label ?? ''), d: x.change ? `${arrow}${x.change}` : '' };
    });
    out.stats = items;
    const rows = Math.ceil(items.length / 2);
    out.h = (out.title ? 58 : 14) + rows * 98 + 12;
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
    const p = setPara(ctx, [{ text: sub, hand: { ...HANDS.italic, size: 34 } }], x0 + 20, x1 - 176, { lead: 42 });
    out.paras.push({ para: p, dy: 86 });
    out.h = Math.max(118, 72 + p.height + 12);
  } else {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    let dy = out.title ? 88 : 42;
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
export function wrapPills(ctx, items, x0, x1, hand, padX = 24, h = 70) {
  ctx.font = fontOf(hand);
  const gapX = 14;
  const gapY = 14;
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
export function drawPill(ctx, x, y, w, h, label, o = {}) {
  const a = o.alpha ?? 1;
  if (a <= 0.01) return;
  const ink = INKS[o.ink ?? 'sepia'];
  const hand = o.hand ?? { ...HANDS.body, size: 38, ink: o.ink ?? 'sepia' };
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = css(ink.thin, o.fill ?? 0.09);
  ctx.strokeStyle = css(ink.dense, 0.72);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h * 0.3);
  ctx.fill();
  ctx.stroke();
  ctx.font = fontOf(hand);
  ctx.fillStyle = css(ink.dense, 0.96);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
}

/** Draws a tipped-in photographic plate (cream mat, subtle shadow, hairline sepia frame, antique gold corners).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha @param {boolean} [mini] */
export function drawPhotoPlate(ctx, att, x, y, w, h, alpha, mini = false) {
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
export function drawFileSlip(ctx, att, x, y, w, h, alpha) {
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

  ctx.font = fontOf({ ...HANDS.body, size: 40 });
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  const name = clipText(ctx, att.name || 'document', w - 168);
  ctx.fillText(name, x + 62, y + 38);
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.sepia.dense, 0.78);
  ctx.fillText(fmtSize(att.bytes || 0), x + 62, y + 68);
  ctx.font = fontOf({ ...HANDS.red, size: 38 });
  ctx.fillStyle = css(INKS.red.dense, 0.86);
  ctx.textAlign = 'right';
  ctx.fillText('save', x + w - 22, y + 52);
  ctx.restore();
}

/** Draws an inline hand-inked voice memo bar (play/pause crimson seal + 26 ink waveform strokes + duration).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha */
export function drawVoiceMemo(ctx, att, x, y, w, h, alpha) {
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

  ctx.font = fontOf({ ...HANDS.body, size: 36 });
  ctx.fillStyle = css(INKS.sepia.dense, 0.88);
  ctx.textAlign = 'right';
  const showSec = att.playing && att.seconds ? att.seconds * frac : (att.seconds ?? 0);
  ctx.fillText(fmtDur(showSec), x + w - 18, cy + 9);
  ctx.restore();
}

/** Draws a parchment code box with language label and tappable crimson Copy corner.
 * @param {CanvasRenderingContext2D} ctx @param {ReturnType<typeof layoutCode>} box @param {number} y
 * @param {number} alpha @param {PageHit[]} hits */
export function drawCodeBox(ctx, box, y, alpha, hits) {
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
  ctx.fillText(box.code.lang || 'code', box.x + 18, y + 32);
  ctx.font = fontOf({ ...HANDS.red, size: 38 });
  ctx.fillStyle = css(INKS.red.dense, 0.92);
  ctx.textAlign = 'right';
  ctx.fillText('copy', box.x + box.w - 18, y + 34);
  ctx.textAlign = 'left';
  // Code lines
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  let ly = y + 70;
  for (const ln of box.lines) {
    ctx.fillText(ln, box.x + 18, ly);
    ly += 32;
  }
  if (box.truncated) {
    ctx.font = fontOf({ ...HANDS.italic, size: 32 });
    ctx.fillStyle = css(INKS.sepia.dense, 0.82);
    ctx.fillText('… tap copy for full code', box.x + 18, y + box.h - 10);
  }
  ctx.restore();
  hits.push({
    kind: 'code-copy',
    text: box.code.text,
    x0: box.x + box.w - 150,
    y0: y - 24,
    x1: box.x + box.w + 20,
    y1: y + 70,
  });
}

/** Draws a laid-out `meta.blocks` card cleanly on the parchment.
 * @param {CanvasRenderingContext2D} ctx @param {ReturnType<typeof layoutBlock>} lb @param {number} x0
 * @param {number} x1 @param {number} y @param {(yy: number) => number} fade @param {[number, number]} clip
 * @param {PageHit[]} hits */
export function drawBlock(ctx, lb, x0, x1, y, fade, clip, hits) {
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
    ctx.font = fontOf({ ...HANDS.rubric, size: 30 });
    ctx.fillStyle = css(INKS.red.dense, 0.92);
    ctx.fillText(clipText(ctx, lb.title, w - (lb.interactive ? 190 : 36)), x0 + 20, y + 42);
  }
  if (lb.stats?.length) {
    const colW = (w - 36) / 2;
    const sy0 = y + (lb.title ? 58 : 14);
    lb.stats.forEach((st, i) => {
      const sx = x0 + 18 + (i % 2) * colW;
      const sy = sy0 + Math.floor(i / 2) * 98;
      ctx.font = fontOf({ ...HANDS.body, size: 48 });
      ctx.fillStyle = css(INKS.iron.dense, 0.95);
      ctx.fillText(clipText(ctx, st.v, colW - 14), sx, sy + 40);
      ctx.font = fontOf({ ...HANDS.italic, size: 32 });
      ctx.fillStyle = css(INKS.sepia.dense, 0.84);
      ctx.fillText(clipText(ctx, st.d ? `${st.l} · ${st.d}` : st.l, colW - 14), sx, sy + 76);
    });
  }
  ctx.restore();
  for (const p of lb.paras) drawPara(ctx, p.para, y + p.dy, { fade, clip });
  if (lb.interactive) {
    const bx = x1 - 162;
    const by = y + Math.max(12, lb.h / 2 - 31);
    drawPill(ctx, bx, by, 144, 62, 'open', { ink: 'red', fill: 0.12, alpha: a });
    hits.push({ kind: 'block-open', block: lb.raw, x0, y0: y, x1, y1: y + lb.h });
  }
}
