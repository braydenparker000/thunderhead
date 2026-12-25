// @ts-check
// The book's hand: how its pages are written and painted. Each page is drawn into a transparent canvas that the space lays
// on the rendered vellum as ink (surfaces.js); the colours here are what each ink does to the skin under it. The pages
// themselves are laid out in pages.js.
//
// The book's own words are printed (PRINT, the one place where the type is chosen): Grenze Gotisch, a black letter drawn for
// reading, a quarter lighter than its medium, as the owner chose it, its capital I redrawn with one stroke. It stands straight
// on its line, in full columns with words broken where English breaks them (hyphen.js), its stresses in red and a quarter
// heavier. The owner's words are written, in Bilbo Swash Caps, blue-black, and wander a little. UnifrakturCook is the rubrics.
// These are subsets, renamed (fonts/, each with its licence): Hours Print, Hours Swash and Hours Rubric; Felipa, Hours Hand,
// is still the hand of the sheet on the organ (sheet.js).
//
// The painter's part (initials, seals, silk, scrolls, flourishes, each month's KL) comes with the release as one painted
// sheet, most of it cut from leaves painted in the fifteenth century (`takeSheet`).

import { breaks } from './hyphen.js';

/** A page in page units (pu), a little wider than a phone's screen; the canvas may be any size of the same shape. */
export const PAGE = { W: 1120, H: 2080 };
/** Inside the painted bars of each page, and its words' own margins. The right-hand page's border is on its right. */
export const FRAME = { R: { x0: 34, x1: 934, y0: 88, y1: 1992 }, L: { x0: 186, x1: 1086, y0: 88, y1: 1992 } };
export const RECTO = { x0: 76, x1: 894 };
export const VERSO = { x0: 226, x1: 1044 };
/** From one line of the book's hand to the next. */
export const LEAD = 57;

/** @typedef {CanvasRenderingContext2D} Ctx */
/** @typedef {[number, number, number]} RGB */
/** As it lies thick, and where the pen ran thin. @typedef {{ dense: RGB, thin: RGB }} Ink */
/** @type {Record<string, Ink>} */
export const INKS = {
  iron: { dense: [0.21, 0.17, 0.13], thin: [0.5, 0.39, 0.27] },
  blueblack: { dense: [0.18, 0.19, 0.26], thin: [0.44, 0.46, 0.57] },
  red: { dense: [0.55, 0.12, 0.09], thin: [0.74, 0.37, 0.28] },
  blue: { dense: [0.17, 0.27, 0.66], thin: [0.42, 0.52, 0.8] },
  quill: { dense: [0.1, 0.16, 0.42], thin: [0.17, 0.25, 0.52] },
  sepia: { dense: [0.42, 0.31, 0.2], thin: [0.55, 0.43, 0.3] },
  pencil: { dense: [0.7, 0.69, 0.68], thin: [0.78, 0.77, 0.76] },
};

/**
 * A hand: the face and size it writes in, its ink, and how it wanders: rot (degrees), slant and base (pu)
 * per word, drift (pu) of the line; weight: a heavier pen; bold: the face's heavier cut; press: printed, so it stands still.
 * @typedef {{ face: string, size: number, ink: string, weight?: number, bold?: boolean, press?: boolean, rot?: number,
 *   slant?: number, base?: number, drift?: number }} Hand
 */
/** The type the book's own words are printed in: another face, and how large it is set, is chosen here (`weight`: a line drawn
 * round every letter, pu, for a face too light by itself). */
const PRINT = { face: 'Hours Print', size: 45.7, weight: 0, press: true };
/** @type {Record<string, Hand>} */
export const HANDS = {
  body: { ...PRINT, ink: 'iron' },
  strong: { ...PRINT, ink: 'red', bold: true },
  red: { ...PRINT, size: 41, ink: 'red' },
  italic: { ...PRINT, size: 38, ink: 'sepia' },
  asker: { face: 'Hours Swash', size: 58, ink: 'quill', weight: 2.6, rot: 0.6, slant: 0.018, base: 0.7, drift: 1.2 },
  pencil: { face: 'Hours Swash', size: 52, ink: 'pencil', weight: 1, rot: 0.4, base: 0.4 },
  rubric: { face: 'Hours Rubric', size: 30, ink: 'red', press: true },
  head: { face: 'Hours Rubric', size: 38, ink: 'red', press: true },
  mono: { face: 'Geist Mono', size: 23, ink: 'sepia', press: true },
};

/** The faces the pages use: load them before drawing. */
export const FACES = ['Hours Print', 'Hours Swash', 'Hours Rubric', 'EB Garamond'];

/** Who is told when the faces come: what was set before that was set in another one, and is wrong. @type {Set<() => void>} */
const hears = new Set();
/** @param {() => void} fn */
export const onFaces = (fn) => {
  hears.add(fn);
  return () => void hears.delete(fn);
};
/** Asks for the faces until each has come. A face that is asked for before the space's sheet is in is not known yet: the
 * browser then says it is done, with none (2026-12-25: the book was once drawn in another face, and kept it). */
async function fetchFaces() {
  let left = [...FACES.map((f) => `40px "${f}"`), `700 40px "${PRINT.face}"`];
  for (let n = 0; left.length; n++) {
    if (n) await new Promise((r) => setTimeout(r, Math.min(3000, 40 * 1.6 ** n)));
    const got = await Promise.all(left.map((f) => document.fonts.load(f, '℣¶❧Aa').then((l) => l.length > 0, () => false)));
    left = left.filter((_, i) => !got[i]);
  }
  cache.clear();
  for (const fn of hears) fn();
}
/** @type {Promise<void> | null} */
let faces = null;
/** Resolves once every face is ready; or after four seconds, when the pages begin in the browser's serif, and are set and
 * drawn again as soon as the faces are here (`onFaces`). */
export const loadFaces = () =>
  Promise.race([(faces ??= fetchFaces()), new Promise((r) => setTimeout(r, 4000))]).then(() => {});

// ---------------------------------------------------------------- numbers and days

/** A number in small roman numerals ("xlii"). @param {number} n */
export function roman(n) {
  /** @type {[number, string][]} */
  const R = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'],
    [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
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
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November',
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
export const fontOf = (h) => `${h.bold ? '700 ' : ''}${h.size}px "${h.face}", "EB Garamond", Georgia, serif`;

/** @param {number[]} c @param {number} [a] */
export const css = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
/** @param {number[]} a @param {number[]} b @param {number} t @returns {RGB} */
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A word set on a line, or as much of one as stands there (`of`: all of it), with its own small wandering if it is written.
 * `glue`: it goes on from the last with no space; `on`: it is the next piece of what was too wide for a line.
 * @typedef {{ s: string, of?: string, hand: Hand, glue: boolean, on?: boolean, x: number, line: number, w: number, rot: number,
 *   slant: number, scale: number, base: number, load: number }} Word
 */
/**
 * A paragraph set between two margins: its words, its lines' drift, and its initial.
 * @typedef {{ words: Word[], lines: number, lead: number, drift: { a: number, k: number, ph: number, slope: number }[],
 *   cap: { letter: string, x: number, dy: number, side: number, ground: 'blue' | 'rose' } | null,
 *   height: number, x0: number }} Para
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

/** How far a space may close up and open in a full line, of its own width; past that a line is left short. */
const GIVE = { less: 0.2, more: 1.1 };
/**
 * Breaks a printed paragraph where its lines come out most even, all of them weighed together (as Knuth and Plass do it):
 * each line is as good as its spaces are near their own width, and a broken word costs a little, two running more.
 * @param {Ctx} ctx @param {Word[]} words @param {(line: number) => number} room how wide each line is
 * @param {(wd: Word) => number} space how wide the space before a word is @returns {Word[][]}
 */
function evenly(ctx, words, room, space) {
  /** What there is to set: words, or their parts, each with where a line may end after it.
   * @type {{ wd: Word, gap: number, w: number, cut: number }[]} `cut`: how wide the hyphen is, there; -1: the word ends */
  const bits = [];
  for (const wd of words) {
    ctx.font = fontOf(wd.hand);
    const gap = wd.glue ? 0 : space(wd);
    const letters = /^([^A-Za-z]*)([a-z]{6,})([^A-Za-z0-9]*)$/.exec(wd.s);
    const at = letters && wd.hand.press && wd.hand.face !== HANDS.mono.face ? breaks(letters[2]) : [];
    let from = 0;
    let was = 0;
    for (const b of at) {
      const to = b + (letters?.[1].length ?? 0);
      const w = ctx.measureText(wd.s.slice(0, to)).width;
      const part = { ...wd, s: wd.s.slice(from, to), of: wd.s, glue: from > 0 || wd.glue, w: w - was };
      bits.push({ wd: part, gap: from ? 0 : gap, w: w - was, cut: ctx.measureText('-').width });
      from = to;
      was = w;
    }
    const last = from ? { ...wd, s: wd.s.slice(from), of: wd.s, glue: true, w: wd.w - was } : wd;
    bits.push({ wd: last, gap: from ? 0 : gap, w: wd.w - was, cut: -1 });
  }
  const n = bits.length;
  /** The best way to have come to each bit as a line's first. @type {{ cost: number, from: number, line: number, cut: boolean }[]} */
  const best = [{ cost: 0, from: -1, line: 0, cut: false }];
  for (let i = 0; i < n; i++) {
    const b = best[i];
    if (!b) continue;
    const wide = room(b.line);
    let w = 0;
    let gaps = 0;
    let went = false;
    for (let j = i; j < n; j++) {
      const { gap, w: own, cut } = bits[j];
      if (j > i) gaps += gap;
      w += own + (j > i ? gap : 0);
      const extra = wide - w - Math.max(0, cut);
      if (extra < -GIVE.less * gaps && j > i) {
        if (w > wide + gaps) break;
        continue;
      }
      const next = bits[j + 1]?.wd;
      if (next?.glue && !next.on && cut < 0) continue; // (a comma after a word stressed goes with it)
      const end = j === n - 1;
      const r = end ? Math.min(0, extra / (gaps || 1)) : extra / (gaps || 1);
      const bad = r < 0 ? (r / GIVE.less) ** 2 : Math.min(400, (r / 0.55) ** 2);
      const lone = end && w < wide * 0.2 && i > 0 ? 1.5 : 0; // a last line of one short word
      const cost = b.cost + (0.6 + bad) ** 2 + (cut > 0 ? (b.cut ? 6 : 0.9) : 0) + lone;
      const to = best[j + 1];
      went = true;
      if (!to || cost < to.cost) best[j + 1] = { cost, from: i, line: b.line + 1, cut: cut > 0 };
    }
    if (!went) best[i + 1] ??= { cost: b.cost + 1e6, from: i, line: b.line + 1, cut: false };
  }
  /** @type {Word[][]} */
  const lines = [];
  for (let to = n; to > 0; to = best[to].from) {
    const { from } = best[to];
    const line = best[to].line - 1;
    const row = bits.slice(from, to);
    const cut = Math.max(0, row[row.length - 1].cut);
    const own = row.reduce((w, b, i) => w + b.w + (i ? b.gap : 0), 0) + cut;
    const gaps = row.reduce((w, b, i) => w + (i ? b.gap : 0), 0);
    const r = (room(line) - own) / (gaps || 1);
    const k = to === n ? Math.min(0, r) : r > GIVE.more ? 0.3 : r;
    let x = 0;
    /** @type {Word[]} */
    const out = [];
    for (const [i, b] of row.entries()) {
      if (i) x += b.gap * (1 + k);
      const had = out[out.length - 1];
      if (i && had?.of && b.wd.of && b.wd.glue && !b.gap && had.of === b.wd.of) {
        // the parts of a word that stand together are one
        Object.assign(had, { s: had.s + b.wd.s, w: had.w + b.w });
        if (had.s === had.of) had.of = undefined;
      } else out.push({ ...b.wd, x });
      x += b.w;
    }
    if (cut) {
      const end = out[out.length - 1];
      Object.assign(end, { s: `${end.s}-`, w: end.w + cut });
    }
    for (const wd of out) wd.line = line;
    lines.unshift(out);
  }
  return lines;
}

/**
 * Sets runs of words between x0 and x1 (pu), each run in its own hand: lines broken by width, a gilded
 * initial `drop.lines` lines tall if asked. Cached unless `noCache` is set.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ text: string, hand: Hand, glue?: boolean }[]} runs `glue`: goes on from the last with no space between
 * @param {number} x0 @param {number} x1
 * @param {{ lead?: number, drop?: { letter: string, ground: 'blue' | 'rose', lines: number }, seed?: string,
 *   align?: 'left' | 'center' | 'right', full?: boolean, noCache?: boolean }} [o] `full`: a column, both its sides even
 * @returns {Para}
 */
export function setPara(ctx, runs, x0, x1, o = {}) {
  const lead = o.lead ?? LEAD;
  const drop = o.drop ? `${o.drop.letter}${o.drop.ground}${o.drop.lines}` : '';
  const text = runs.map((r) => `${fontOf(r.hand)}:${r.text}`).join('\u0001');
  const inks = runs.map((r) => r.hand.ink).join();
  const key = o.noCache ? '' : `${x0}|${x1}|${lead}|${o.align}|${o.full}|${drop}|${o.seed}|${inks}|${text}`;
  if (key) {
    const hit = cache.get(key);
    if (hit) return hit;
  }
  const rand = seeded(o.seed ?? text);
  /** @type {Word[]} */
  const words = [];
  // the pen is dipped every 18 to 44 words, and the ink thins between
  let dipLeft = 0;
  let dipLen = 1;
  for (const run of runs) {
    const h = run.hand;
    ctx.font = fontOf(h);
    let glue = Boolean(run.glue);
    // a word wider than the page (a bare link) is broken, first where it has a joint, then where it must be
    const parts = run.text
      .split(/\s+/)
      .filter(Boolean)
      .flatMap((s) => broken(ctx, s, x1 - x0 - (o.drop ? o.drop.lines * lead : 0)).map((p, i) => ({ s: p, on: i > 0 })));
    for (const { s, on } of parts) {
      if (dipLeft <= 0) dipLeft = dipLen = 18 + Math.floor(rand() * 27);
      const load = h.press ? 1 : 0.5 + (0.5 * dipLeft) / dipLen;
      dipLeft--;
      const scale = h.press ? 1 : 1 + 0.012 * gauss(rand);
      words.push({
        s,
        hand: h,
        glue: glue || on,
        ...(on ? { on } : {}),
        x: 0,
        line: 0,
        w: ctx.measureText(s).width * scale,
        rot: ((h.rot ?? 0) * gauss(rand) * Math.PI) / 180,
        slant: (h.slant ?? 0) * gauss(rand),
        scale,
        base: (h.base ?? 0) * gauss(rand),
        load,
      });
      glue = false;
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
    for (let i = 0; i < o.drop.lines; i++) indents[i] = side + (o.drop.lines > 2 ? 0.38 : 0.2) * lead;
    cap = { letter: o.drop.letter, x: x0, dy: top, side, ground: o.drop.ground };
  }
  const room = (/** @type {number} */ i) => x1 - x0 - (indents[i] ?? 0);
  /** @type {Map<string, number>} */
  const spaces = new Map();
  const space = (/** @type {Word} */ wd) => {
    const f = fontOf(wd.hand);
    let w = spaces.get(f);
    if (w === undefined) {
      ctx.font = f;
      w = ctx.measureText(' ').width;
      spaces.set(f, w);
    }
    return w;
  };
  const rtl = RTL.test(words.find((wd) => RTL.test(wd.s) || LTR.test(wd.s))?.s ?? '');
  /** @type {Word[][]} */
  let lines = [[]];
  let set = words;
  if (o.full && words.length && !words.some((wd) => RTL.test(wd.s))) {
    lines = evenly(ctx, words, room, space);
    set = lines.flat();
  } else {
    let line = 0;
    let w = 0;
    for (const wd of words) {
      const sp = wd.glue ? 0 : space(wd);
      if (lines[line].length && w + sp + wd.w > room(line)) {
        line++;
        lines.push([]);
        w = 0;
      }
      const ln = lines[line];
      if (ln.length) w += sp * (wd.hand.press ? 1 : 1 + 0.1 * gauss(rand));
      wd.x = w;
      wd.line = line;
      w += wd.w;
      ln.push(wd);
    }
  }
  // place: alignment and each line's indent; Hebrew and Arabic run from the right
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
    slope: ln[0]?.hand.press ? 0 : 0.0018 * gauss(rand),
  }));
  let height = lines.length * lead;
  if (cap) height = Math.max(height, cap.dy + cap.side + 0.85 * lead);
  const para = { words: set, lines: lines.length, lead, drift, cap, height, x0 };
  if (key) {
    if (cache.size >= MAX_CACHE) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
    cache.set(key, para);
  }
  return para;
}

/** Draws one written word with the hand's wandering. @param {CanvasRenderingContext2D} ctx @param {Word} wd
 * @param {number} x @param {number} y @param {RGB} col @param {number} alpha */
function word(ctx, wd, x, y, col, alpha) {
  const c = Math.cos(wd.rot);
  const s = Math.sin(wd.rot);
  const k = wd.scale;
  ctx.save();
  ctx.transform(k * c, k * s, k * (-c * wd.slant - s), k * (-s * wd.slant + c), x, y + wd.base);
  ctx.fillStyle = css(col, alpha);
  ctx.fillText(wd.s, 0, 0);
  if (wd.hand.weight) stroke(ctx, wd, 0, 0, css(col, alpha * 0.85));
  ctx.restore();
}
/** A heavier pen: a line round every letter. @param {Ctx} ctx @param {Word} wd @param {number} x @param {number} y
 * @param {string} ink */
function stroke(ctx, wd, x, y, ink) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = (wd.hand.weight ?? 0) * 0.45;
  ctx.lineJoin = 'round';
  ctx.strokeText(wd.s, x, y);
}

/**
 * Draws a set paragraph from baseline y; `clip`: only what stands between two baselines.
 * @param {CanvasRenderingContext2D} ctx @param {Para} p @param {number} y @param {{ clip?: [number, number] }} [o]
 */
export function drawPara(ctx, p, y, { clip } = {}) {
  const { lead } = p;
  if (p.cap && (!clip || (y + p.cap.dy + p.cap.side >= clip[0] && y + p.cap.dy <= clip[1])))
    initial(ctx, p.cap.letter, p.cap.x, y + p.cap.dy, p.cap.side, p.cap.ground);
  let font = '';
  for (const wd of p.words) {
    const yb = y + wd.line * lead;
    if (clip && (yb < clip[0] || yb > clip[1])) continue;
    const { hand } = wd;
    const f = fontOf(hand);
    if (f !== font) ctx.font = font = f;
    const ink = INKS[hand.ink] ?? INKS.iron;
    if (hand.press) {
      ctx.fillStyle = css(ink.dense);
      ctx.fillText(wd.s, wd.x, yb);
      if (hand.weight) stroke(ctx, wd, wd.x, yb, ctx.fillStyle);
      continue;
    }
    const d = p.drift[wd.line];
    const dy = d.a * Math.sin(d.k * wd.x + d.ph) + d.slope * (wd.x - p.x0);
    word(ctx, wd, wd.x, yb + dy, mix(ink.thin, ink.dense, 0.42 + 0.58 * wd.load), hand.ink === 'pencil' ? 0.8 : 0.97);
  }
}

// ---------------------------------------------------------------- the painter's work

/** The painted sheet, and where each piece is on it (its corner and its size); the day's sky, once it is here. */
const art = {
  img: /** @type {CanvasImageSource | null} */ (null),
  at: /** @type {Record<string, [number, number, number, number]>} */ ({}),
  sky: /** @type {CanvasImageSource | null} */ (null),
};
/** @type {(v?: unknown) => void} */
let came;
/** Once the painted sheet is here. */
export const painted = new Promise((r) => {
  came = r;
});
/** @param {CanvasImageSource | null} img @param {Record<string, [number, number, number, number]>} at */
export const takeSheet = (img, at) => {
  Object.assign(art, { img, at });
  came();
};
/** @param {CanvasImageSource | null} img */
export const takeSky = (img) => Object.assign(art, { sky: img });

/** Lays a painted piece on the page (pu): `h` from its own shape if left out, turned about if `w` is negative. Nothing
 * is there until the sheet is. @param {Ctx} ctx @param {string} name @param {number} x @param {number} y
 * @param {number} w @param {number} [h] @param {number} [alpha] @returns {boolean} whether it was laid */
export function stamp(ctx, name, x, y, w, h = 0, alpha = 1) {
  const s = art.at[name];
  if (!art.img || !s) return false;
  const high = h || (Math.abs(w) * s[3]) / s[2];
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.imageSmoothingQuality = 'high';
  if (w < 0) {
    ctx.translate(x - w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(art.img, s[0], s[1], s[2], s[3], 0, 0, -w, high);
  } else ctx.drawImage(art.img, s[0], s[1], s[2], s[3], x, y, w, high);
  ctx.restore();
  return true;
}
/** A painted piece drawn out over a larger place: its corners `c` (on the sheet) whole, `k` times their size there.
 * @param {Ctx} ctx @param {string} name @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {number} c @param {number} [k] @param {number} [cy] the corners' height, when it is another */
export function spread(ctx, name, x, y, w, h, c, k = 1, cy = c) {
  const s = art.at[name];
  if (!art.img || !s) return;
  const [sx, sy, sw, sh] = s;
  const X = [0, c, sw - c, sw];
  const Y = [0, cy, sh - cy, sh];
  const U = [0, c * k, w - c * k, w];
  const V = [0, cy * k, h - cy * k, h];
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 3; i++)
      if (Y[j + 1] > Y[j])
        ctx.drawImage(
          art.img, sx + X[i], sy + Y[j], X[i + 1] - X[i], Y[j + 1] - Y[j],
          x + U[i], y + V[j], U[i + 1] - U[i], V[j + 1] - V[j],
        );
}
/** The day's sky over its painted country, in a gilded arch. @param {Ctx} ctx @param {number} x @param {number} y
 * @param {number} w @param {number} h */
export function sky(ctx, x, y, w, h) {
  if (art.sky) ctx.drawImage(art.sky, x, y, w, h);
}
export const hasSky = () => art.sky !== null;

/** A painted initial in its gilded frame: a blue letter or a red one, on gold among leaves of the other colour. `side`
 * is the frame's; its knots stand a little outside. @param {Ctx} ctx @param {string} letter @param {number} x
 * @param {number} y top @param {number} side @param {'blue' | 'rose'} ground @param {number} [alpha] */
export function initial(ctx, letter, x, y, side, ground, alpha = 1) {
  const o = side * 0.065;
  if (!stamp(ctx, letter + (ground === 'blue' ? 'b' : 'r'), x - o, y - o, side + 2 * o, 0, alpha))
    line(ctx, { ...HANDS.rubric, size: side }, letter, x + side / 2, y + side * 0.85, { align: 'center' });
}

/** A raised gold ball. @param {Ctx} ctx @param {number} cx @param {number} cy @param {number} r */
export const goldDot = (ctx, cx, cy, r) => stamp(ctx, 'ball', cx - r * 1.12, cy - r * 1.12, r * 2.24);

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

/** A line filler: the painted bar a scribe closed a short line with, blue and red under white penwork, gold between.
 * @param {Ctx} ctx @param {number} x0 @param {number} x1 @param {number} y its middle
 * @param {number} [h] @param {number} [turn] which colour it begins with */
export function filler(ctx, x0, x1, y, h = 20, turn = 0) {
  if (!art.at['bar-b']) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y - h / 2, x1 - x0, h);
  ctx.clip();
  for (let x = x0, i = turn * 2; x < x1; i++) {
    const name = `bar-${'bgrg'[i % 4]}`;
    const w = (art.at[name][2] * h) / art.at[name][3];
    stamp(ctx, name, x, y - h / 2, w, h);
    x += w - 0.5;
  }
  ctx.restore();
  for (const e of [y - h / 2, y + h / 2]) ruled(ctx, x0, x1, e, 1.5, 'iron', 0.85);
  for (const e of [x0, x1]) goldDot(ctx, e, y, h * 0.42);
}

/** A ribbon of plain silk, hanging: the two stitched edges of today's, side by side, its cut end at the foot.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} w @param {number} h */
export function silk(ctx, x, y, w, h) {
  const s = art.at['silk-R1'];
  if (!art.img || !s) {
    ruled(ctx, x + w / 2, x + w / 2 + 1, y + h, w, 'red', 0.8);
    return;
  }
  const [sx, sy, sw] = s;
  const [edge, end] = [28, 54]; // (dots of the sheet: a stitched edge, the cut end)
  const k = w / (2 * edge);
  for (const side of [0, 1]) {
    const from = sx + (side ? sw - 16 - edge : 16);
    const dx = x + (side ? w / 2 : 0);
    ctx.drawImage(art.img, from, sy + 6, edge, 40, dx, y, w / 2 + 0.4, h - end * k);
    ctx.drawImage(art.img, from, sy + s[3] - end - 8, edge, end, dx, y + h - end * k, w / 2 + 0.4, end * k);
  }
}

/** How deep a page's penwork is under its heading. */
export const RULE = 158;
/** The penwork under a page's heading, red and blue about a gilded ball. @param {Ctx} ctx
 * @param {number} x0 @param {number} x1 @param {number} y its top @param {number} [h] its depth */
export function headRule(ctx, x0, x1, y, h = RULE) {
  const w = (h * (art.at.rule?.[2] ?? 1)) / (art.at.rule?.[3] ?? 1);
  if (!stamp(ctx, 'rule', (x0 + x1 - w) / 2, y, w, h)) ruled(ctx, x0, x1, y + 14, 1.4, 'red', 0.8);
}

/** A red wax seal, and what is pressed into it: a star, an arrow while it can send, a microphone where a tap speaks, a
 * square where it stops the work, and the two marks of a voice kept.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} r
 * @param {'star' | 'send' | 'voice' | 'stop' | 'play' | 'pause'} [bears] */
export const seal = (ctx, x, y, r, bears = 'star') =>
  stamp(ctx, `seal-${bears}`, x - r * 1.25, y - r * 1.25, r * 2.5) || blot(ctx, x, y, r, 'red', SIGNS[bears]);
const SIGNS = { star: '✶', send: '↑', voice: '●', stop: '■', play: '▶', pause: '❚❚' };
/** What can be pressed, where the painted sheet is not here: a round of ink with its sign.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} r @param {string} ink @param {string} sign */
export function blot(ctx, x, y, r, ink, sign) {
  ctx.save();
  ctx.fillStyle = css(INKS[ink].dense, 1);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.fill();
  Object.assign(ctx, { fillStyle: '#f6e6cf', font: `${r}px sans-serif`, textAlign: 'center', textBaseline: 'middle' });
  ctx.fillText(sign, x, y);
  ctx.restore();
}

/** A slip of thinner skin tacked into the page with red silk: what is kept here but was not written here.
 * @param {Ctx} ctx @param {number} x @param {number} y @param {number} w @param {number} h */
const slip = (ctx, x, y, w, h) => spread(ctx, 'slip', x - 13, y - 11, w + 28, h + 30, 40);

/** Writes a short single line (a heading, a label) in a hand. @param {CanvasRenderingContext2D} ctx
 * @param {Hand} hand @param {string} text @param {number} x @param {number} y
 * @param {{ align?: 'left' | 'center' | 'right' }} [o] */
export function line(ctx, hand, text, x, y, o = {}) {
  const w = 4000;
  const x0 = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
  const p = setPara(ctx, [{ text, hand }], x0, x0 + w, { align: o.align });
  drawPara(ctx, p, y);
  return p;
}

/** The width a hand gives a text. @param {CanvasRenderingContext2D} ctx @param {Hand} hand @param {string} s */
export function widthOf(ctx, hand, s) {
  ctx.font = fontOf(hand);
  return ctx.measureText(s).width;
}

/** Clears a canvas to bare paper, to be drawn on in page units, `scale` dots to one: its corner is at (x, y) of the page.
 * @param {CanvasRenderingContext2D} ctx @param {number} scale @param {number} [x] @param {number} [y] */
export function blank(ctx, scale, x = 0, y = 0) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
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
 *   | { kind: 'volume', month: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'chapter' | 'about' | 'carry', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'leaf', to: { k: string, i?: number }, x0: number, y0: number, x1: number, y1: number }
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
      const h = 92;
      const transcript = a.text?.trim()
        ? setPara(ctx, [{ text: a.text.trim(), hand: HANDS.italic }], x0 + 18, x0 + w - 12, { lead: 44 })
        : undefined;
      boxes.push({ kind: 'memo', att: a, x: x0, y, w, h, transcript });
      y += h + (transcript ? transcript.height + 12 : 0) + 22;
    } else {
      const w = Math.min(620, colW - 10);
      const h = 96;
      boxes.push({ kind: 'file', att: a, x: x0, y, w, h });
      y += h + 22;
    }
  }
  return { boxes, height: y };
}

/** Measures a fenced code block so layout and drawing stay aligned.
 * @param {CanvasRenderingContext2D} ctx @param {BookCode} code @param {number} x0 @param {number} x1 */
export function layoutCode(ctx, code, x0, x1) {
  const maxLines = 14;
  const rawLines = code.text.replace(/\r/g, '').split('\n');
  const maxW = x1 - x0 - 52;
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
  const h = 72 + Math.max(1, lines.length) * 32 + (truncated ? 40 : 8);
  return { code, lines, truncated, x: x0, w: x1 - x0, h };
}

/** A row of a table of figures (pu). */
const STAT = 112;
/** Measures one structured `meta.blocks` item cleanly in manuscript proportions.
 * @param {CanvasRenderingContext2D} ctx @param {any} b @param {number} x0 @param {number} x1 */
export function layoutBlock(ctx, b, x0, x1) {
  const type = typeof b?.type === 'string' ? b.type : '';
  const bodyHand = { ...HANDS.body, size: 40 };
  const smallLead = 49;
  const title = typeof b?.title === 'string' ? b.title.trim() : '';
  /** @type {{ kind: string, raw: any, title?: string, paras: { para: Para, dy: number, n?: string }[], stats?: { v: string, l: string, d?: string }[], interactive?: boolean, h: number }} */
  const out = { kind: type, raw: b, paras: [], h: 0 };
  if (type === 'prose') {
    const p = setPara(ctx, [{ text: String(b.text || ''), hand: bodyHand }], x0, x1, { lead: smallLead, full: true });
    out.paras.push({ para: p, dy: 30 });
    out.h = p.height + 12;
  } else if (type === 'quote') {
    const p = setPara(ctx, [{ text: String(b.text || ''), hand: { ...HANDS.italic, size: 40 } }], x0 + 40, x1, {
      lead: smallLead,
      full: true,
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
    const p = setPara(ctx, [{ text: String(b.text || ''), hand: bodyHand }], x0 + 34, x1, { lead: smallLead, full: true });
    out.paras.push({ para: p, dy: 88 });
    out.h = 64 + p.height;
  } else if (type === 'stats' && Array.isArray(b.items)) {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    const items = b.items.slice(0, 6).map((/** @type {any} */ x) => {
      const arrow = x.direction === 'up' ? '▲ ' : x.direction === 'down' ? '▼ ' : '';
      return { v: String(x.value ?? ''), l: String(x.label ?? ''), d: x.change ? `${arrow}${x.change}` : '' };
    });
    out.stats = items;
    const rows = Math.ceil(items.length / 2);
    out.h = (out.title ? 62 : 14) + rows * STAT + 14;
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
    const p = setPara(ctx, [{ text: sub, hand: { ...HANDS.italic, size: 34 } }], x0 + 14, x1 - 190, { lead: 42 });
    out.paras.push({ para: p, dy: 92 });
    out.h = Math.max(126, 70 + p.height + 18);
  } else {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    let dy = out.title ? 100 : 54;
    const entries =
      type === 'explanation' && Array.isArray(b.steps)
        ? b.steps.slice(0, 6).map(String)
        : Array.isArray(b.items)
          ? b.items.slice(0, 6).map((/** @type {any} */ x) => {
              const head = [x.date || x.at, x.label].filter(Boolean).join(' · ');
              const body = [x.place, x.text].filter(Boolean).join(' — ');
              return [head, body].filter(Boolean).join(': ');
            })
          : [];
    for (const row of entries) {
      if (!row) continue;
      const n = type === 'explanation' ? `${roman(out.paras.length + 1)}.` : '';
      const p = setPara(ctx, [{ text: row, hand: bodyHand }], x0 + (n ? 62 : 14), x1 - 8, { lead: smallLead, full: true });
      out.paras.push({ para: p, dy, n });
      dy += p.height + 6;
    }
    out.h = Math.max(54, dy + 8);
  }
  return out;
}

/** Sets labels on scrolls of parchment, in rows between x0 and x1.
 * @param {CanvasRenderingContext2D} ctx @param {{ label: string, data: any }[]} items
 * @param {number} x0 @param {number} x1 @param {Hand} hand @param {number} padX @param {number} h */
export function wrapPills(ctx, items, x0, x1, hand, padX = 42, h = 70) {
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

/** A scroll of parchment with a word on it, to press. @param {Ctx} ctx @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {string} label @param {'red' | 'sepia'} [ink] */
export function drawPill(ctx, x, y, w, h, label, ink = 'sepia') {
  const k = (h * 1.2) / 88;
  spread(ctx, ink === 'red' ? 'scroll-r' : 'scroll-s', x - 4, y - h * 0.08, w + 8, h * 1.2, 46, k, 44);
  if (!art.img) ruled(ctx, x, x + w, y + h - 6, 1.3, ink, 0.6);
  line(ctx, { ...HANDS.body, size: h * 0.54, ink }, label, x + w / 2, y + h * 0.62, { align: 'center' });
}

/** A picture tipped into the page, in a gilded frame as the book's own miniatures have.
 * @param {Ctx} ctx @param {BookAttachment} att @param {number} x @param {number} y @param {number} w
 * @param {number} h @param {boolean} [mini] */
export function drawPhotoPlate(ctx, att, x, y, w, h, mini = false) {
  const k = mini ? 0.62 : 1.05;
  const m = 21 * k;
  const [ix, iy, iw, ih] = [x + m, y + m, w - m * 2, h - m * 2];
  ctx.save();
  ctx.shadowColor = 'rgba(34, 22, 10, 0.4)';
  ctx.shadowBlur = mini ? 7 : 14;
  ctx.shadowOffsetY = mini ? 3 : 5;
  ctx.fillStyle = '#ddd0b6';
  ctx.fillRect(ix - m * 0.5, iy - m * 0.5, iw + m, ih + m);
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.beginPath();
  ctx.rect(ix, iy, iw, ih);
  ctx.clip();
  if (att.img) {
    const any = /** @type {any} */ (att.img);
    const sw = any.naturalWidth || any.width || iw;
    const sh = any.naturalHeight || any.height || ih;
    const scale = Math.max(iw / sw, ih / sh);
    ctx.drawImage(att.img, ix + (iw - sw * scale) / 2, iy + (ih - sh * scale) / 2, sw * scale, sh * scale);
    ctx.fillStyle = 'rgba(255, 226, 178, 0.06)';
    ctx.fillRect(ix, iy, iw, ih);
  }
  if (att.progress !== undefined && att.progress < 1) {
    ctx.fillStyle = 'rgba(24, 18, 12, 0.42)';
    ctx.fillRect(ix, iy, iw, ih);
    const r = Math.min(iw, ih) * 0.18;
    for (const [col, to] of /** @type {[string, number][]} */ ([
      ['rgba(244, 224, 184, 0.35)', 1],
      ['#e8c47a', Math.max(0.05, att.progress)],
    ])) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(ix + iw / 2, iy + ih / 2, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * to);
      ctx.stroke();
    }
  }
  ctx.restore();
  spread(ctx, 'gilt', x, y, w, h, 34, k);
  ctx.restore();
}

/** A file, as a sealed paper laid into the page: its name, its size, and the word that keeps it.
 * @param {Ctx} ctx @param {BookAttachment} att @param {number} x @param {number} y @param {number} w @param {number} h */
export function drawFileSlip(ctx, att, x, y, w, h) {
  slip(ctx, x, y, w, h);
  seal(ctx, x + 50, y + h / 2, 27);
  const name = { ...HANDS.body, size: 42 };
  ctx.font = fontOf(name);
  line(ctx, name, clipText(ctx, att.name || 'document', w - 210), x + 96, y + h / 2 + 1);
  line(ctx, { ...HANDS.italic, size: 32 }, fmtSize(att.bytes || 0), x + 96, y + h / 2 + 34);
  line(ctx, { ...HANDS.red, size: 40 }, 'save', x + w - 26, y + h / 2 + 12, { align: 'right' });
}

/** A voice kept in the page: a seal to hear it by, and its rise and fall as a line of square notes on a stave of four
 * red lines, as chant was written; what has been heard turns red.
 * @param {Ctx} ctx @param {BookAttachment} att @param {number} x @param {number} y @param {number} w @param {number} h */
export function drawVoiceMemo(ctx, att, x, y, w, h) {
  slip(ctx, x, y, w, h);
  const cy = y + h / 2;
  seal(ctx, x + 50, cy, 31, att.playing ? 'pause' : 'play');
  const [a, b] = [x + 104, x + w - 108];
  const step = 12;
  for (let i = 0; i < 4; i++) ruled(ctx, a, b, cy - 18 + i * step, 1.1, 'red', 0.55);
  const peaks = att.peaks?.length ? att.peaks : null;
  const frac = att.playFrac ?? 0;
  const rand = seeded(att.id || 'memo');
  const n = Math.floor((b - a - 24) / 19);
  let was = 3;
  for (let i = 0; i < n; i++) {
    const amp = peaks ? peaks[Math.min(peaks.length - 1, Math.floor((i / n) * peaks.length))] : rand();
    const at = Math.round(Math.min(1, amp) * 6);
    const [nx, ny] = [a + 16 + i * 19, cy + 18 - at * (step / 2)];
    ctx.fillStyle = css(INKS[i / n < frac ? 'red' : 'iron'].dense, 0.94);
    ctx.beginPath();
    ctx.moveTo(nx, ny - 5);
    ctx.lineTo(nx + 10, ny - 6.5);
    ctx.lineTo(nx + 10.5, ny + 4.5);
    ctx.lineTo(nx + 0.4, ny + 6);
    ctx.fill();
    // notes that leap are tied by a stem
    if (Math.abs(at - was) > 2) ctx.fillRect(nx - 0.4, Math.min(ny, cy + 18 - was * (step / 2)), 1.6, Math.abs(at - was) * (step / 2));
    was = at;
  }
  const sec = att.playing && att.seconds ? att.seconds * frac : (att.seconds ?? 0);
  line(ctx, { ...HANDS.body, size: 38, ink: 'sepia' }, fmtDur(sec), x + w - 26, cy + 12, { align: 'right' });
}

/** Code, on a slip of its own, with the word that copies it.
 * @param {Ctx} ctx @param {ReturnType<typeof layoutCode>} box @param {number} y @param {PageHit[]} hits */
export function drawCodeBox(ctx, box, y, hits) {
  const { x, w, h } = box;
  slip(ctx, x, y, w, h);
  line(ctx, { ...HANDS.italic, size: 32 }, box.code.lang || 'code', x + 40, y + 38);
  line(ctx, { ...HANDS.red, size: 40 }, 'copy', x + w - 40, y + 40, { align: 'right' });
  ruled(ctx, x + 26, x + w - 26, y + 52, 1.1, 'red', 0.5);
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  for (const [i, ln] of box.lines.entries()) ctx.fillText(ln, x + 26, y + 84 + i * 32);
  if (box.truncated) line(ctx, { ...HANDS.italic, size: 32 }, '… tap copy for the whole of it', x + 26, y + h - 14);
  hits.push({ kind: 'code-copy', text: box.code.text, x0: x + w - 150, y0: y - 24, x1: x + w + 20, y1: y + 70 });
}

/** The marks a scribe set beside a quotation, one to every line of it. @param {Ctx} ctx @param {Para} p
 * @param {number} x @param {number} y */
export function diples(ctx, p, x, y) {
  ctx.save();
  ctx.strokeStyle = css(INKS.red.dense, 0.88);
  ctx.lineCap = 'round';
  for (let i = 0; i < p.lines; i++)
    for (const dx of [0, 9]) {
      const [a, b] = [x + dx, y + i * p.lead - 12];
      ctx.beginPath();
      ctx.lineWidth = 2.6;
      ctx.moveTo(a - 5, b - 9);
      ctx.quadraticCurveTo(a, b - 5, a + 4, b);
      ctx.stroke();
      ctx.beginPath();
      ctx.lineWidth = 1.3;
      ctx.moveTo(a + 4, b);
      ctx.lineTo(a - 5, b + 8);
      ctx.stroke();
    }
  ctx.restore();
}

/** A pair of red lines, as calendars and tables were ruled. @param {Ctx} ctx @param {number} x0 @param {number} x1
 * @param {number} y */
export const twice = (ctx, x0, x1, y) => {
  ruled(ctx, x0, x1, y, 1.3, 'red', 0.62);
  ruled(ctx, x0, x1, y + 6, 1.1, 'red', 0.5);
};

/** One piece of a reply that is more than words, as a book of hours would set it: a quotation marked down its margin, a
 * note a hand points to, a table ruled in red, steps numbered in it.
 * @param {Ctx} ctx @param {ReturnType<typeof layoutBlock>} lb @param {number} x0 @param {number} x1 @param {number} y
 * @param {[number, number]} clip @param {PageHit[]} hits */
export function drawBlock(ctx, lb, x0, x1, y, clip, hits) {
  const w = x1 - x0;
  const note = lb.kind === 'callout';
  const plain = lb.kind === 'prose' || lb.kind === 'quote' || note;
  if (!plain) for (const e of [y, y + lb.h - 6]) twice(ctx, x0, x1, e);
  if (lb.kind === 'quote') diples(ctx, lb.paras[0].para, x0 + 8, y + lb.paras[0].dy);
  if (note) {
    stamp(ctx, 'hand', x0 - 4, y, -84);
    ruled(ctx, x0, x1, y + lb.h - 2, 1.1, 'red', 0.5);
  }
  if (lb.title) {
    const head = { ...HANDS.rubric, size: 34 };
    const from = x0 + (note ? 96 : 14);
    ctx.font = fontOf(head);
    line(ctx, head, clipText(ctx, lb.title, x1 - from - (lb.interactive ? 190 : 20)), from, y + (note ? 34 : 46));
  }
  if (lb.stats?.length) {
    const col = w / 2;
    const top = y + (lb.title ? 62 : 14);
    const rows = Math.ceil(lb.stats.length / 2);
    if (lb.title) ruled(ctx, x0, x1, top, 1.1, 'red', 0.5);
    for (let i = 1; i < rows; i++) ruled(ctx, x0, x1, top + i * STAT, 1.1, 'red', 0.4);
    ctx.fillStyle = css(INKS.red.dense, 0.5);
    for (const dx of [-3, 3]) ctx.fillRect(x0 + col + dx, top, 1.3, rows * STAT);
    for (const [i, st] of lb.stats.entries()) {
      const sx = x0 + 14 + (i % 2) * (col + 10);
      const sy = top + Math.floor(i / 2) * STAT;
      const big = { ...HANDS.body, size: 64 };
      const small = { ...HANDS.italic, size: 34 };
      ctx.font = fontOf(big);
      line(ctx, big, clipText(ctx, st.v, col - 30), sx, sy + 58);
      ctx.font = fontOf(small);
      line(ctx, small, clipText(ctx, st.l, col - 30), sx, sy + 94);
      if (st.d) line(ctx, { ...HANDS.red, size: 34 }, st.d, sx + col - 34, sy + 52, { align: 'right' });
    }
    for (let i = 0; i <= rows; i++) goldDot(ctx, x0 + col + 0.6, top + i * STAT, 7);
  }
  for (const p of lb.paras) {
    if (p.n) line(ctx, { ...HANDS.red, size: 44 }, p.n, x0 + 44, y + p.dy, { align: 'right' });
    drawPara(ctx, p.para, y + p.dy, { clip });
  }
  if (lb.interactive) {
    drawPill(ctx, x1 - 172, y + lb.h / 2 - 34, 164, 66, 'open', 'red');
    hits.push({ kind: 'block-open', block: lb.raw, x0, y0: y, x1, y1: y + lb.h });
  }
}
