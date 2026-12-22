// @ts-check
// The great banner in the hall: the menu and Settings, worked in gold thread on crimson velvet (the owner,
// 2026-12-22: "Settings can live on a stylized banner in a hall way outside the great doors"). The velvet, its border
// and the light on it are rendered; the thread is the phone's, laid over the cloth where it hangs. At rest it shows
// the conversations (Now, Every conversation, Search everything) and Settings' headings as Settings has them
// (apps/settings/pages.js), each with its emblem and its pages named under it. A heading opens its leaf: its pages,
// each of which opens over the hall; Look's own controls are on its leaf. "Plain menu" at the foot is home's own.

import { partOfDay } from '/th/convos/model.js';
import { mindName } from '/th/copy.js';
import { haptic } from '/th/motion.js';
import { SECTIONS } from '../apps/settings/pages.js';
import { loadFaces } from './book.js';
import { meshUv } from './surfaces.js';

/**
 * What a place on the banner does: home's (now, every, search, plain, a Settings page) or the banner's own (a leaf,
 * back to the rest, Look's controls).
 * @typedef {{ kind: 'now' | 'every' | 'search' | 'plain' | 'rest' | 'still' }
 *   | { kind: 'leaf', leaf: string } | { kind: 'page', page: string, focus?: string }
 *   | { kind: 'text', v: 's' | 'm' | 'l' }} Go
 */
/** A place on the banner (in its units) and what it does. @typedef {{ rect: number[], go: Go, label: string }} Hit */

/** The part of the day as one says it: this morning, tonight. @param {string} part */
const todayAs = (part) => (/night/i.test(part) ? 'tonight' : `this ${part.toLowerCase()}`);

/** The banner's units: its cloth from the staff to the tips of its tongues, about a millimetre each. */
export const CLOTH = { W: 1024, H: 2380 };
/** Settings' headings' emblems, in the order Settings has them. */
const EMBLEMS = ['look', 'home', 'apps', 'mind', 'account', 'about'];
/** A page's thread goes, and the next comes, over these (ms). */
const OUT = 130;
const IN = 220;

const ROOT = document.documentElement;
const GOLD = '#f3c878';
const CREAM = '#fbeed2';
const DIM = '#d9b98c';

/** @typedef {{ face: string, size: number, ink: string, track?: number }} Thread */
const T = /** @type {Record<string, Thread>} */ ({
  title: { face: 'Hours Rubric', size: 118, ink: GOLD },
  label: { face: 'EB Garamond', size: 74, ink: CREAM },
  page: { face: 'EB Garamond', size: 72, ink: CREAM },
  note: { face: 'EB Garamond', size: 43, ink: DIM },
  side: { face: 'EB Garamond', size: 48, ink: DIM },
  link: { face: 'EB Garamond', size: 60, ink: GOLD },
  caps: { face: 'EB Garamond', size: 40, ink: GOLD, track: 7 },
  choice: { face: 'EB Garamond', size: 58, ink: DIM },
  chosen: { face: 'EB Garamond', size: 58, ink: CREAM },
});

/** @param {string} s */
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
/** @param {string} key @param {string} def */
const stored = (key, def) => {
  try {
    return localStorage.getItem(key) || def;
  } catch {
    return def;
  }
};

// ---------------------------------------------------------------------------------------------- the needle's means

/** Sets a hand. @param {CanvasRenderingContext2D} ctx @param {Thread} h */
function hand(ctx, h) {
  ctx.font = `${h.face === 'EB Garamond' ? '500 ' : ''}${h.size}px "${h.face}", "EB Garamond", Georgia, serif`;
  /** @type {any} */ (ctx).letterSpacing = `${h.track ?? 0}px`;
}
/** Sews one line and gives its width: a shadow in the nap, then the thread standing off it.
 * @param {CanvasRenderingContext2D} ctx @param {Thread} h @param {string} text @param {number} x @param {number} y
 * @param {'left' | 'center' | 'right'} [align] */
function sew(ctx, h, text, x, y, align = 'left') {
  hand(ctx, h);
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  const s = h.size / 74;
  ctx.fillStyle = 'rgba(16,0,2,.62)';
  ctx.fillText(text, x + 2.6 * s, y + 3.4 * s);
  ctx.fillStyle = h.ink;
  ctx.fillText(text, x, y);
  return ctx.measureText(text).width;
}
/** The hand a little smaller, if it must be, to sew a text within a width.
 * @param {CanvasRenderingContext2D} ctx @param {Thread} h @param {string} text @param {number} max */
function fit(ctx, h, text, max) {
  hand(ctx, h);
  const w = ctx.measureText(text).width;
  return w <= max ? h : { ...h, size: Math.floor((h.size * max) / w) };
}
/** Names joined with a point between, as many as fit in a width, and an ellipsis for the rest.
 * @param {CanvasRenderingContext2D} ctx @param {Thread} h @param {string[]} names @param {number} max */
function listed(ctx, h, names, max) {
  hand(ctx, h);
  for (let n = names.length; n > 0; n--) {
    const s = names.slice(0, n).join(' · ') + (n < names.length ? ' …' : '');
    if (ctx.measureText(s).width <= max) return s;
  }
  return names[0] ?? '';
}
/** Draws a shape as couched gold: its shadow, then itself. @param {CanvasRenderingContext2D} ctx
 * @param {(c: CanvasRenderingContext2D) => void} shape @param {{ fill?: string, line?: number, ink?: string }} o */
function couch(ctx, shape, o) {
  for (const [dx, dy, ink] of /** @type {[number, number, string][]} */ ([
    [2.2, 3, 'rgba(16,0,2,.6)'],
    [0, 0, o.ink ?? GOLD],
  ])) {
    ctx.save();
    ctx.translate(dx, dy);
    ctx.beginPath();
    shape(ctx);
    if (o.line) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = o.line;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.stroke();
    } else {
      ctx.fillStyle = ink;
      ctx.fill('evenodd');
    }
    ctx.restore();
  }
}
/** A running stitch between two rows. @param {CanvasRenderingContext2D} ctx @param {number} x0 @param {number} x1
 * @param {number} y */
function stitch(ctx, x0, x1, y) {
  ctx.save();
  ctx.strokeStyle = 'rgba(243,200,120,.5)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.setLineDash([13, 11]);
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.restore();
}
/** @param {CanvasRenderingContext2D} c @param {number} x @param {number} y @param {number} r0 @param {number} r1
 * @param {number} n @param {number} [turn] */
function starPath(c, x, y, r0, r1, n, turn = 0) {
  for (let i = 0; i < 2 * n; i++) {
    const a = (i / (2 * n)) * Math.PI * 2 - Math.PI / 2 + turn;
    const r = i % 2 ? r0 : r1;
    if (i) c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    else c.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  c.closePath();
}
/** Between two parts: a star between two stitched lines. @param {CanvasRenderingContext2D} ctx @param {number} y */
function ornament(ctx, y) {
  const x = CLOTH.W / 2;
  for (const s of [-1, 1]) {
    couch(
      ctx,
      (c) => {
        c.moveTo(x + s * 58, y);
        c.lineTo(x + s * 330, y);
      },
      { line: 3.4 },
    );
    couch(ctx, (c) => starPath(c, x + s * 352, y, 4, 13, 4), {});
  }
  couch(ctx, (c) => starPath(c, x, y, 13, 36, 8), {});
}
/** An arrowhead: right (1) or left (−1). @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y
 * @param {number} s @param {number} [dir] */
const chevron = (ctx, x, y, s, dir = 1) =>
  couch(
    ctx,
    (c) => {
      c.moveTo(x - dir * s * 0.32, y - s * 0.6);
      c.lineTo(x + dir * s * 0.32, y);
      c.lineTo(x - dir * s * 0.32, y + s * 0.6);
    },
    { line: s * 0.22 },
  );
/** The drawn switch. @param {CanvasRenderingContext2D} ctx @param {number[]} r [x0, y0, x1, y1] @param {boolean} on */
function toggle(ctx, r, on) {
  const [x0, y0, x1, y1] = r;
  const h = (y1 - y0) / 2;
  if (on) {
    ctx.fillStyle = 'rgba(243,200,120,.24)';
    ctx.beginPath();
    ctx.roundRect(x0, y0, x1 - x0, y1 - y0, h);
    ctx.fill();
  }
  couch(ctx, (c) => c.roundRect(x0, y0, x1 - x0, y1 - y0, h), { line: 5, ink: on ? GOLD : DIM });
  couch(ctx, (c) => c.arc(on ? x1 - h : x0 + h, y0 + h, h - 12, 0, Math.PI * 2), { ink: on ? CREAM : DIM });
}

/** The emblems, each sewn within a ring. @type {Record<string, (c: CanvasRenderingContext2D, r: number) => void>} */
const EMBLEM = {
  // the sun, for the conversation of the day
  now: (c, r) => {
    starPath(c, 0, 0, r * 0.4, r * 0.72, 12);
    c.moveTo(r * 0.26, 0);
    c.arc(0, 0, r * 0.26, 0, Math.PI * 2);
  },
  // the moon and stars, for the days gone by
  every: (c, r) => {
    c.arc(-r * 0.06, 0, r * 0.62, -0.95, 0.95, true);
    c.arc(r * 0.2, 0, r * 0.5, 1.45, -1.45);
    c.closePath();
    starPath(c, r * 0.36, -r * 0.2, r * 0.07, r * 0.19, 5);
    starPath(c, r * 0.42, r * 0.26, r * 0.05, r * 0.13, 5);
  },
  // a pilgrim's compass, for finding things
  search: (c, r) => {
    starPath(c, 0, 0, r * 0.13, r * 0.74, 4);
    starPath(c, 0, 0, r * 0.13, r * 0.42, 4, Math.PI / 4);
  },
  // a rose
  look: (c, r) => {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      c.moveTo(Math.cos(a) * r * 0.4 + r * 0.27, Math.sin(a) * r * 0.4);
      c.arc(Math.cos(a) * r * 0.4, Math.sin(a) * r * 0.4, r * 0.27, 0, Math.PI * 2);
    }
    c.moveTo(r * 0.15, 0);
    c.arc(0, 0, r * 0.15, 0, Math.PI * 2);
  },
  // the hive
  home: (c, r) => {
    for (const [i, w] of [0.3, 0.48, 0.58, 0.6].entries()) {
      const y = -r * 0.62 + i * r * 0.31;
      c.roundRect(-r * w, y, r * w * 2, r * 0.25, r * 0.12);
    }
    c.roundRect(-r * 0.13, r * 0.36, r * 0.26, r * 0.22, r * 0.05);
  },
  // a lily
  apps: (c, r) => {
    c.moveTo(0, -r * 0.74);
    c.bezierCurveTo(r * 0.3, -r * 0.36, r * 0.2, -r * 0.08, r * 0.1, r * 0.12);
    c.lineTo(-r * 0.1, r * 0.12);
    c.bezierCurveTo(-r * 0.2, -r * 0.08, -r * 0.3, -r * 0.36, 0, -r * 0.74);
    for (const s of [-1, 1]) {
      c.moveTo(s * r * 0.16, r * 0.12);
      c.bezierCurveTo(s * r * 0.2, -r * 0.3, s * r * 0.62, -r * 0.44, s * r * 0.66, -r * 0.06);
      c.bezierCurveTo(s * r * 0.62, r * 0.1, s * r * 0.5, r * 0.06, s * r * 0.5, -r * 0.05);
      c.bezierCurveTo(s * r * 0.4, -r * 0.12, s * r * 0.32, 0, s * r * 0.3, r * 0.12);
      c.closePath();
    }
    c.roundRect(-r * 0.36, r * 0.18, r * 0.72, r * 0.12, r * 0.05);
    c.moveTo(-r * 0.1, r * 0.36);
    c.lineTo(r * 0.1, r * 0.36);
    c.lineTo(r * 0.2, r * 0.6);
    c.lineTo(0, r * 0.74);
    c.lineTo(-r * 0.2, r * 0.6);
    c.closePath();
  },
  // a lamp's flame
  mind: (c, r) => {
    c.moveTo(0, -r * 0.76);
    c.bezierCurveTo(r * 0.5, -r * 0.2, r * 0.42, r * 0.3, 0, r * 0.32);
    c.bezierCurveTo(-r * 0.42, r * 0.3, -r * 0.42, -r * 0.1, 0, -r * 0.76);
    c.moveTo(0, -r * 0.18);
    c.bezierCurveTo(-r * 0.18, r * 0.02, -r * 0.14, r * 0.2, 0, r * 0.2);
    c.bezierCurveTo(r * 0.14, r * 0.2, r * 0.18, r * 0.02, 0, -r * 0.18);
    c.moveTo(-r * 0.6, r * 0.42);
    c.quadraticCurveTo(0, r * 0.98, r * 0.6, r * 0.42);
    c.closePath();
  },
  // the keys
  account: (c, r) => {
    c.arc(0, -r * 0.4, r * 0.28, 0, Math.PI * 2);
    c.moveTo(r * 0.14, -r * 0.4);
    c.arc(0, -r * 0.4, r * 0.14, 0, Math.PI * 2);
    c.rect(-r * 0.07, -r * 0.12, r * 0.14, r * 0.82);
    c.rect(r * 0.07, r * 0.4, r * 0.24, r * 0.12);
    c.rect(r * 0.07, r * 0.58, r * 0.3, r * 0.12);
  },
  // the open book
  about: (c, r) => {
    for (const s of [-1, 1]) {
      c.moveTo(s * r * 0.04, -r * 0.32);
      c.quadraticCurveTo(s * r * 0.36, -r * 0.6, s * r * 0.7, -r * 0.42);
      c.lineTo(s * r * 0.7, r * 0.36);
      c.quadraticCurveTo(s * r * 0.36, r * 0.2, s * r * 0.04, r * 0.46);
      c.closePath();
    }
  },
};
/** @param {CanvasRenderingContext2D} ctx @param {string} id @param {number} x @param {number} y @param {number} r */
function emblem(ctx, id, x, y, r) {
  couch(ctx, (c) => c.arc(x, y, r, 0, Math.PI * 2), { line: r * 0.07 });
  couch(
    ctx,
    (c) => {
      c.translate(x, y);
      (EMBLEM[id] ?? EMBLEM.search)(c, r * 0.94);
    },
    {},
  );
}
/** The threads' own lay, across everything sewn. @param {CanvasRenderingContext2D} ctx */
function lay(ctx) {
  const p = document.createElement('canvas');
  p.width = p.height = 8;
  const c = /** @type {CanvasRenderingContext2D} */ (p.getContext('2d'));
  c.strokeStyle = 'rgba(70,24,0,.34)';
  c.lineWidth = 1.5;
  c.beginPath();
  for (const o of [-8, -4, 0, 4, 8]) {
    c.moveTo(o, 8);
    c.lineTo(o + 8, 0);
  }
  c.stroke();
  const pat = ctx.createPattern(p, 'repeat');
  if (!pat) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, CLOTH.W, CLOTH.H);
  ctx.restore();
}

// ----------------------------------------------------------------------------------------------- the pages

/**
 * A section of Settings as the banner has it: its heading, emblem and pages (About's Check for update is Settings'
 * own row, which opens with it marked).
 * @typedef {{ id: string, heading: string, rows: { label: string, go: Go }[], line: string[] }} Section
 */
/** @returns {Section[]} Settings' headings and pages now (the mind as it is called) */
function sections() {
  return SECTIONS.map(([heading, pages], i) => {
    const id = EMBLEMS[i] ?? heading;
    /** @type {{ label: string, go: Go }[]} */
    const rows = pages.map(([page, name]) => ({
      label: page === 'mind' ? mindName(true) : name,
      go: { kind: 'page', page },
    }));
    if (heading === 'About')
      rows.push({ label: 'Check for update', go: { kind: 'page', page: 'settings', focus: 'update' } });
    const line =
      id === 'look'
        ? ['text size', 'still background', 'more']
        : pages.map(([page, name]) => (page === 'mind' ? mindName() : lower(name)));
    return { id, heading, rows, line };
  });
}
/** Where the rows are: the conversations', the headings', a leaf's. */
const REST = { top: 268, row: 178, ornament: 846, settings: 996, end: 2084 };
const LEAF = { top: 520, end: 2084, row: 196 };
const TEXT = { emblem: 206, x: 292, side: 872 };

/** The banner at rest: the conversations, then Settings' headings.
 * @param {CanvasRenderingContext2D} ctx @param {Section[]} secs @param {Hit[]} hits */
function rest(ctx, secs, hits) {
  const cx = CLOTH.W / 2;
  sew(ctx, fit(ctx, T.title, 'Conversations', 700), 'Conversations', cx, 240, 'center');
  /** @type {{ id: string, label: string, note: string, go: Go }[]} */
  const convos = [
    { id: 'now', label: 'Now', note: todayAs(partOfDay(Date.now())), go: { kind: 'now' } },
    { id: 'every', label: 'Every conversation', note: 'yesterday’s, and all before', go: { kind: 'every' } },
    { id: 'search', label: 'Search everything', note: 'words, people, days', go: { kind: 'search' } },
  ];
  /** @param {{ id: string, label: string, note: string, go: Go }} r @param {number} y0 @param {number} h
   * @param {boolean} last */
  const row = (r, y0, h, last) => {
    const cy = y0 + h / 2;
    emblem(ctx, r.id, TEXT.emblem, cy, 56);
    sew(ctx, fit(ctx, T.label, r.label, 540), r.label, TEXT.x, cy + 6);
    sew(ctx, T.note, r.note, TEXT.x + 2, cy + 60);
    if (r.go.kind === 'leaf') chevron(ctx, 862, cy, 32);
    if (!last) stitch(ctx, TEXT.x, TEXT.side, y0 + h);
    hits.push({ rect: [96, y0, CLOTH.W - 96, y0 + h], go: r.go, label: r.label });
  };
  for (const [i, r] of convos.entries()) row(r, REST.top + i * REST.row, REST.row, i === convos.length - 1);
  ornament(ctx, REST.ornament);
  sew(ctx, T.title, 'Settings', cx, 972, 'center');
  const h = (REST.end - REST.settings) / Math.max(1, secs.length);
  for (const [i, s] of secs.entries()) {
    const note = listed(ctx, T.note, s.line, 530);
    const go = /** @type {Go} */ ({ kind: 'leaf', leaf: s.id });
    row({ id: s.id, label: s.heading, note, go }, REST.settings + i * h, h, i === secs.length - 1);
  }
}

/** A heading's leaf: back to the rest, its emblem and name, its pages (Look: its controls).
 * @param {CanvasRenderingContext2D} ctx @param {Section} s @param {Hit[]} hits */
function leaf(ctx, s, hits) {
  chevron(ctx, 168, 206, 30, -1);
  sew(ctx, T.link, 'Settings', 198, 226);
  hits.push({ rect: [96, 120, 620, 296], go: { kind: 'rest' }, label: 'Back to Settings' });
  emblem(ctx, s.id, 230, 390, 78);
  sew(ctx, fit(ctx, T.title, s.heading, 540), s.heading, 340, 408);
  sew(ctx, T.note, s.id === 'look' ? 'Kept on this phone.' : 'Each opens over the hall.', 344, 466);
  if (s.id === 'look') return look(ctx, hits);
  const h = Math.min(LEAF.row, (LEAF.end - LEAF.top) / Math.max(1, s.rows.length));
  for (const [i, r] of s.rows.entries()) {
    const y0 = LEAF.top + i * h;
    const cy = y0 + h / 2;
    sew(ctx, fit(ctx, T.page, r.label, 650), r.label, 160, cy + 24);
    chevron(ctx, 862, cy, 32);
    if (i < s.rows.length - 1) stitch(ctx, 160, TEXT.side, y0 + h);
    hits.push({ rect: [96, y0, CLOTH.W - 96, y0 + h], go: r.go, label: r.label });
  }
  const end = LEAF.top + h * s.rows.length;
  if (end + 170 < LEAF.end) ornament(ctx, end + 110);
}

/** Look's own controls (as Settings › Look has them in this look, which is always night): the text size, the still
 * background, and the rest of Appearance. @param {CanvasRenderingContext2D} ctx @param {Hit[]} hits */
function look(ctx, hits) {
  const { top } = LEAF;
  const h = 210;
  const x0 = 160;
  let cy = top + h / 2;
  sew(ctx, T.page, 'Text size', x0, cy - 24);
  const size = stored('th-text', 'm');
  /** @type {['s' | 'm' | 'l', string][]} */
  const sizes = [
    ['s', 'Smaller'],
    ['m', 'Default'],
    ['l', 'Larger'],
  ];
  const third = (TEXT.side - x0) / sizes.length;
  for (const [i, [v, t]] of sizes.entries()) {
    const on = v === size;
    const mid = x0 + (i + 0.5) * third;
    const w = sew(ctx, on ? T.chosen : T.choice, t, mid, cy + 58, 'center');
    if (on)
      couch(
        ctx,
        (c) => {
          c.moveTo(mid - w / 2, cy + 78);
          c.lineTo(mid + w / 2, cy + 78);
        },
        { line: 5 },
      );
    const rect = [x0 + i * third, cy - 8, x0 + (i + 1) * third, top + h];
    hits.push({ rect, go: { kind: 'text', v }, label: `Text size: ${t}` });
  }
  stitch(ctx, x0, TEXT.side, top + h);
  cy = top + h * 1.5;
  const still = ROOT.dataset.still !== undefined;
  sew(ctx, T.page, 'Still background', x0, cy + 4);
  sew(ctx, T.note, 'The candles and the dust hold still.', x0 + 2, cy + 58);
  toggle(ctx, [736, cy - 40, 872, cy + 28], still);
  hits.push({
    rect: [96, top + h, CLOTH.W - 96, top + h * 2],
    go: { kind: 'still' },
    label: `Still background: ${still ? 'on' : 'off'}`,
  });
  stitch(ctx, x0, TEXT.side, top + h * 2);
  cy = top + h * 2.5;
  sew(ctx, T.page, 'More appearance', x0, cy + 4);
  sew(ctx, T.note, 'the look, haptics, motion and the rest', x0 + 2, cy + 58);
  chevron(ctx, 862, cy, 32);
  hits.push({
    rect: [96, top + h * 2, CLOTH.W - 96, top + h * 3],
    go: { kind: 'page', page: 'appearance' },
    label: 'More appearance',
  });
  ornament(ctx, top + h * 3 + 110);
}

/**
 * The banner's thread, drawn: the page (the rest or a leaf), and the glow under a finger. Returns its places.
 * @param {CanvasRenderingContext2D} ctx @param {{ leaf: string | null, press: Hit | null }} o @returns {Hit[]}
 */
export function drawBanner(ctx, o) {
  /** @type {Hit[]} */
  const hits = [];
  const secs = sections();
  ctx.save();
  ctx.clearRect(0, 0, CLOTH.W, CLOTH.H);
  const s = o.leaf ? secs.find((x) => x.id === o.leaf) : null;
  if (s) leaf(ctx, s, hits);
  else rest(ctx, secs, hits);
  sew(ctx, T.caps, 'PLAIN MENU', CLOTH.W / 2 + 3, 2168, 'center');
  hits.push({ rect: [300, 2090, 724, 2300], go: { kind: 'plain' }, label: 'Plain menu' });
  lay(ctx);
  if (o.press) {
    const [x0, y0, x1, y1] = o.press.rect;
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    for (const [at, a] of [
      [0, 0],
      [0.14, 0.2],
      [0.86, 0.2],
      [1, 0],
    ])
      g.addColorStop(at, `rgba(255,214,140,${a})`);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = g;
    ctx.fillRect(x0, y0 + 6, x1 - x0, y1 - y0 - 12);
  }
  ctx.restore();
  return hits;
}
/** The place under a point of the banner, if any. @param {Hit[]} hits @param {number} x @param {number} y */
export const hitAt = (hits, x, y) =>
  hits.find((h) => x >= h.rect[0] && x <= h.rect[2] && y >= h.rect[1] && y <= h.rect[3]) ?? null;

// ----------------------------------------------------------------------------------------------- live

/**
 * The banner in the hall, live.
 * @param {{ space: import('./space.js').Space, canvas: HTMLCanvasElement, here: () => boolean,
 *   act: (go: Go) => void, drawn?: () => void }} o
 *   here: whether one stands before it with nothing over it; act: what home does for a place; drawn: after each
 *   drawing (its places may have changed)
 */
export function createBanner({ space, canvas, here, act, drawn }) {
  const def = space.look.live.banner;
  const { surfaces } = space;
  const cloth = document.createElement('canvas');
  cloth.width = CLOTH.W;
  cloth.height = CLOTH.H;
  const ctx = /** @type {CanvasRenderingContext2D} */ (cloth.getContext('2d'));
  const tex = surfaces.canvasTexture();
  const surface = surfaces.add(def, tex, 'over', { order: 2, gain: 1.9, at: ['hall'] });
  /** @type {(() => void)[]} */
  const offs = [];
  let gone = false;
  /** @type {string | null} the leaf open, or null at rest */
  let open = null;
  /** @type {Hit[]} */
  let hits = [];
  /** @type {Hit | null} */
  let press = null;
  let raf = 0;
  let fading = 0;

  function paint() {
    raf = 0;
    if (gone) return;
    hits = drawBanner(ctx, { leaf: open, press });
    surfaces.fill(tex, cloth);
    space.changed();
    drawn?.();
  }
  const redraw = () => {
    if (!raf && !gone) raf = requestAnimationFrame(paint);
  };
  void loadFaces().then(redraw, redraw);

  /** The thread goes, `then` happens, and it comes again. @param {() => void} then */
  function change(then) {
    cancelAnimationFrame(fading);
    const from = surface.opacity;
    const t0 = performance.now();
    let turned = false;
    const step = (/** @type {number} */ t) => {
      if (gone) return;
      const k = t - t0;
      if (k < OUT) surface.opacity = from * (1 - k / OUT);
      else if (!turned) {
        turned = true;
        then();
        paint();
        surface.opacity = 0;
      } else surface.opacity = Math.min(1, (k - OUT) / IN);
      space.changed();
      if (surface.opacity < 1 || !turned) fading = requestAnimationFrame(step);
    };
    fading = requestAnimationFrame(step);
  }
  /** @param {string | null} id */
  function show(id) {
    if (id === open) return;
    if (here())
      change(() => {
        open = id;
        press = null;
      });
    else {
      open = id;
      redraw();
    }
  }
  /** As Settings says when the phone keeps nothing more. */
  const full = () =>
    void Promise.all([import('/th/ui.js'), import('../apps/settings/catalog.js')])
      .then(([u, c]) => u.toast(c.FULL))
      .catch(() => {});
  /** @param {string} key @param {string | null} v */
  const store = (key, v) => {
    try {
      v === null ? localStorage.removeItem(key) : localStorage.setItem(key, v);
    } catch {
      full();
    }
  };

  /** @param {Go} go */
  function choose(go) {
    if (go.kind === 'leaf') {
      haptic('open');
      show(go.leaf);
      act(go);
    } else if (go.kind === 'text') {
      haptic('choose');
      if (go.v === 'm') delete ROOT.dataset.text;
      else ROOT.dataset.text = go.v;
      store('th-text', go.v === 'm' ? null : go.v);
      redraw();
    } else if (go.kind === 'still') {
      haptic('choose');
      const v = ROOT.dataset.still === undefined;
      if (v) ROOT.dataset.still = '';
      else delete ROOT.dataset.still;
      store('th-still', v ? '1' : null);
      redraw();
    } else {
      if (go.kind !== 'rest') haptic('open');
      act(go);
    }
  }

  /** The place under a point of the canvas (CSS px). @param {number} x @param {number} y */
  const placeAt = (x, y) => {
    const uv = meshUv(def, space.toScreen, x, y);
    return uv && hitAt(hits, uv.u * CLOTH.W, (1 - uv.v) * CLOTH.H);
  };
  // the glow where a finger is; the tap itself comes from the space, which knows a look around from a tap
  const down = (/** @type {PointerEvent} */ e) => {
    if (!here()) return;
    const r = canvas.getBoundingClientRect();
    press = placeAt(e.clientX - r.left, e.clientY - r.top);
    if (press) redraw();
  };
  const up = () => {
    if (!press) return;
    press = null;
    redraw();
  };
  for (const [type, fn] of /** @type {[string, any][]} */ ([
    ['pointerdown', down],
    ['pointerup', up],
    ['pointercancel', up],
  ])) {
    canvas.addEventListener(type, fn);
    offs.push(() => canvas.removeEventListener(type, fn));
  }

  return {
    /** The leaf open (a Settings heading's id), or null at rest. */
    get leaf() {
      return open;
    },
    /** The places of the page in sight, for a keyboard or a screen reader. */
    get places() {
      return hits.map((h) => ({ label: h.label, go: h.go }));
    },
    show,
    choose,
    /** A tap on the canvas (CSS px): whether it was on something. @param {number} x @param {number} y */
    tap(x, y) {
      const h = here() ? placeAt(x, y) : null;
      if (h) choose(h.go);
      return Boolean(h);
    },
    /** A finger that has begun to look around presses nothing. */
    letGo: up,
    /** As one comes to it: at rest, read afresh (the hour, Look's controls, the mind's name). */
    opened() {
      open = null;
      press = null;
      surface.opacity = 1;
      redraw();
    },
    /** Something it shows may have changed elsewhere (a Settings page over it closed). */
    refresh: redraw,
    destroy() {
      gone = true;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(fading);
      for (const off of offs.splice(0)) off();
      surface.show = false;
    },
  };
}
/** @typedef {ReturnType<typeof createBanner>} Banner */
