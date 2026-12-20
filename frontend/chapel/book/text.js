// @ts-check
// The text engine. Every word is its own piece of handwriting: a little turned, lifted and slanted, on a line that
// wanders, in ink that thins as the pen runs dry and is darker while it is wet. A reply is written as it arrives, at
// the pen's own pace. setPara sets runs of words between two margins (cached); drawPara draws a set paragraph.
import { LEAD, PAGE } from './geometry.js';
import { fontOf, HANDS } from './hands.js';
import { initial } from './initial.js';
import { css, gauss, INKS, mix, seeded } from './inks.js';

/** @typedef {import('./hands.js').Hand} Hand */
/** @typedef {import('./inks.js').RGB} RGB */
/** @typedef {import('./types.js').Item} Item */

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
export function word(ctx, wd, x, y, col, alpha, part) {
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

/** Truncates `s` to fit `maxW` px in the current canvas font. @param {CanvasRenderingContext2D} ctx @param {string} s @param {number} maxW */
export function clipText(ctx, s, maxW) {
  let out = s;
  if (ctx.measureText(out).width <= maxW) return out;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

/** How far the pen has come in a reply being written (characters), or undefined if it is all written.
 * @param {Item} it @param {number} totalChars @param {number} now */
export function penAt(it, totalChars, now) {
  if (it.kind !== 'reply' || it.start == null) return undefined;
  const lps = it.lps || HANDS.body.lps || 26;
  return Math.min(totalChars, (Math.max(0, now - it.start - 700) / 1000) * lps);
}

/** How far one line of words of `size` can reach above and below its baseline, generously: tall letters and swashes,
 * the line's drift and slope, each word's lift and turn. @param {number} size */
export function lineReach(size) {
  return { above: size * 1.25 + 20, below: size * 0.5 + 20 };
}

/** How far a set paragraph's ink can reach above its first baseline (`above`) and below it (`below`, through its
 * last line), generously (lineReach, and the initial). For a raster of an item (padTop / padBottom). @param {Para} p */
export function inkReach(p) {
  let size = 0;
  for (const w of p.words) size = Math.max(size, w.hand.size * w.scale);
  const reach = lineReach(size);
  const above = Math.max(reach.above, p.cap ? 6 - p.cap.dy : 0);
  const below = Math.max((p.lines - 1) * p.lead + reach.below, p.cap ? p.cap.dy + p.cap.side + 8 : 0);
  return { above, below };
}
