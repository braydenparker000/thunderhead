// @ts-check
// The cloister's board (EVENING-CHAPEL.md; the owner, 2026-12-15: "make the cloiste or menu a stylized live element
// like the book is that you walk up to when you open the doors, which has all the same options and the normal menu
// and settings"; 2026-12-16: "A is the most usable and 3 has the best design"): the middle panel of the triptych at
// the end of the cloister walk. Its parchment is rendered; its ink is the phone's, multiplied over the paper on the
// panel's own quad, so it lies in the render's light and flickers with the cloister's candles. At rest it is the
// menu: Now, Every conversation and Search everything under Conversations, and Settings' headings (as Settings has
// them, apps/settings/pages.js), each with its painted roundel and its pages named under it. A heading opens its
// leaf: its pages, each of which opens over the chapel as ever; Look's own controls are on its leaf. At the foot,
// "the chapel" goes back to the room and "Plain" opens home's own menu over the board. The ink comes onto the panel
// as the eye nears it on the walk (never sooner: the doors are shut from the room), and goes as the eye leaves.

import { partOfDay } from '/th/convos/model.js';
import { mindName } from '/th/copy.js';
import { haptic } from '/th/motion.js';
import { SECTIONS } from '../apps/settings/pages.js';
import { drawPara, loadFaces, setPara } from './book.js';
import { meshUv } from './bookview.js';
import { anisotropic, decode, levelsOf, put, storage, texture } from './gl.js';

/** @typedef {import('./book.js').Hand} Hand */
/** @typedef {import('./surfaces.js').MeshDef} MeshDef */
/**
 * What a place on the board does: home's (now, every, search, plain, chapel, a Settings page) or the board's own
 * (a leaf, back to the rest, Look's controls).
 * @typedef {{ kind: 'now' | 'every' | 'search' | 'plain' | 'chapel' | 'rest' | 'still' }
 *   | { kind: 'leaf', leaf: string } | { kind: 'page', page: string, focus?: string }
 *   | { kind: 'text', v: 's' | 'm' | 'l' }} Go
 */
/** A place on the board (in board units) and what it does. @typedef {{ rect: number[], go: Go, label: string }} Hit */

/** The board's units: the panel's parchment, half a millimetre each (0.49 × 1.2 m). */
export const BOARD = { W: 980, H: 2400 };
/** The painted roundels' sheet in the release, one cell each, in this order. */
export const ROUNDELS = {
  src: 'sprites/roundels.webp',
  order: ['now', 'every', 'search', 'look', 'home', 'apps', 'mind', 'account', 'about'],
};
/** How far into the walk (of its frames) the ink comes onto the panel, unless the scene says: the walk looks aside
 * (up at the roof and an arch's stars), so the board is out of the picture until about frame 62 of 90, whole from 72. */
const APPEAR = [0.7, 0.92];
/** The notes at the board's foot take a finger past the vellum, over the gilt rail under it, to here (board units),
 * so they are as easy to hit as a row. */
const FOOT_REACH = 2540;
/** A page's ink goes and the next comes over these (ms). */
const INK_OUT = 140;
const INK_IN = 220;
/** A finger that moves this far (CSS pixels) is not a tap. */
const SLOP = 12;
/** The board's paper and its picture on the panel (about 22 MB between them) are let go once the eye has been away
 * from the board this long (ms), and painted again as it next walks up. */
export const KEEP_MS = 20000;

const ROOT = document.documentElement;
/** @typedef {[number, number, number]} RGB */
const RED = /** @type {RGB} */ ([0.55, 0.12, 0.09]);
const GOLD = /** @type {RGB} */ ([0.75, 0.59, 0.28]);
const BLUE = /** @type {RGB} */ ([0.17, 0.27, 0.66]);
const SEPIA = /** @type {RGB} */ ([0.47, 0.36, 0.24]);
const VERMILION = /** @type {RGB} */ ([0.84, 0.25, 0.13]);

/** The board's hands (book.js's): its rubrics in fraktur, its words in Garamond, its notes in the hand. */
const HANDS = /** @type {Record<string, Hand>} */ ({
  title: { face: 'Hours Rubric', size: 124, ink: 'red', rot: 0.12, slant: 0.004, base: 0.3, drift: 0.25 },
  label: { face: 'EB Garamond', size: 78, ink: 'iron', rot: 0.08, base: 0.2 },
  initial: { face: 'Hours Initials', size: 108, ink: 'red', rot: 0.08, base: 0.2 },
  page: { face: 'EB Garamond', size: 72, ink: 'iron', rot: 0.08, base: 0.2 },
  note: { face: 'Hours Hand', size: 44, ink: 'sepia', rot: 0.35, slant: 0.012, base: 0.45, drift: 0.5 },
  side: { face: 'Hours Hand', size: 50, ink: 'sepia', rot: 0.35, slant: 0.012, base: 0.45 },
  link: { face: 'EB Garamond', size: 60, ink: 'red', rot: 0.08, base: 0.2 },
  chapel: { face: 'Hours Hand', size: 60, ink: 'red', rot: 0.3, slant: 0.01, base: 0.4 },
  caps: { face: 'EB Garamond', size: 38, ink: 'red' },
  choice: { face: 'EB Garamond', size: 62, ink: 'sepia', rot: 0.06 },
  chosen: { face: 'EB Garamond', size: 62, ink: 'iron', rot: 0.06 },
});

/** @param {RGB} c @param {number} [a] */
const css = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
/** @param {Hand} h */
const fontOf = (h) => `${h.size}px "${h.face}", "EB Garamond", Georgia, serif`;
/** @param {number} x */
const smooth = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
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

// --------------------------------------------------------------------------------------------- the ink's means

/** Writes one line in a hand (book.js's setting, its small wanderings) and gives its width.
 * @param {CanvasRenderingContext2D} ctx @param {Hand} hand @param {string} text @param {number} x @param {number} y
 * @param {'left' | 'center' | 'right'} [align] */
function write(ctx, hand, text, x, y, align = 'left') {
  const w = 4000;
  const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  const p = setPara(ctx, [{ text, hand }], x0, x0 + w, { align, seed: text });
  drawPara(ctx, p, y);
  const last = p.words[p.words.length - 1];
  return last ? last.x + last.w - p.words[0].x : 0;
}

/** The hand a little smaller, if it must be, to write a text within a width.
 * @param {CanvasRenderingContext2D} ctx @param {Hand} hand @param {string} text @param {number} max */
function fit(ctx, hand, text, max) {
  ctx.font = fontOf(hand);
  const w = ctx.measureText(text).width;
  return w <= max ? hand : { ...hand, size: Math.floor((hand.size * max) / w) };
}

/** Names joined with a point between, as many as fit in a width, and an ellipsis for the rest.
 * @param {CanvasRenderingContext2D} ctx @param {Hand} hand @param {string[]} names @param {number} max */
function listed(ctx, hand, names, max) {
  ctx.font = fontOf(hand);
  for (let n = names.length; n > 0; n--) {
    const s = names.slice(0, n).join(' · ') + (n < names.length ? ' …' : '');
    if (ctx.measureText(s).width <= max) return s;
  }
  return names[0] ?? '';
}

/** A ruled line. @param {CanvasRenderingContext2D} ctx @param {number} x0 @param {number} x1 @param {number} y
 * @param {number} w @param {RGB} c @param {number} [a] */
function rule(ctx, x0, x1, y, w, c, a = 0.9) {
  ctx.save();
  ctx.strokeStyle = css(c, a);
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.restore();
}

/** A disc. @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} r @param {RGB} c */
function disc(ctx, x, y, r, c) {
  ctx.fillStyle = css(c);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** A star of `n` points. @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y
 * @param {number} r0 inner @param {number} r1 outer @param {number} n @param {RGB} c */
function star(ctx, x, y, r0, r1, n, c) {
  ctx.fillStyle = css(c);
  ctx.beginPath();
  for (let i = 0; i < 2 * n; i++) {
    const a = (i / (2 * n)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 ? r0 : r1;
    if (i) ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    else ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
}

/** A blue lozenge edged in gold, with a gold point. @param {CanvasRenderingContext2D} ctx @param {number} x
 * @param {number} y @param {number} r */
function lozenge(ctx, x, y, r) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = css(BLUE);
  ctx.fill();
  ctx.strokeStyle = css(GOLD);
  ctx.lineWidth = 2.5;
  ctx.stroke();
  disc(ctx, x, y, r * 0.28, GOLD);
  ctx.restore();
}

/** An arrowhead: right (dir 1) or left (−1). @param {CanvasRenderingContext2D} ctx @param {number} x
 * @param {number} y @param {number} s @param {RGB} c @param {number} [dir] */
function chevron(ctx, x, y, s, c, dir = 1) {
  ctx.save();
  ctx.strokeStyle = css(c);
  ctx.lineWidth = s * 0.24;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x - dir * s * 0.32, y - s * 0.6);
  ctx.lineTo(x + dir * s * 0.32, y);
  ctx.lineTo(x - dir * s * 0.32, y + s * 0.6);
  ctx.stroke();
  ctx.restore();
}

/** The illuminator's border: a gold rule and a red one inside it, lozenges at the corners and the sides' middles.
 * @param {CanvasRenderingContext2D} ctx */
function border(ctx) {
  ctx.save();
  ctx.strokeStyle = css(GOLD, 0.95);
  ctx.lineWidth = 3;
  ctx.strokeRect(26, 26, BOARD.W - 52, BOARD.H - 52);
  ctx.strokeStyle = css(RED, 0.85);
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, BOARD.W - 72, BOARD.H - 72);
  ctx.restore();
  for (const [x, y] of [
    [26, 26],
    [BOARD.W - 26, 26],
    [26, BOARD.H - 26],
    [BOARD.W - 26, BOARD.H - 26],
    [26, BOARD.H / 2],
    [BOARD.W - 26, BOARD.H / 2],
  ])
    lozenge(ctx, x, y, 11);
}

/** Between two parts: gold and red rules either side of a blue star roundel, three points at each end.
 * @param {CanvasRenderingContext2D} ctx @param {number} y @param {number} [x0] @param {number} [x1] */
function ornament(ctx, y, x0 = 104, x1 = BOARD.W - 104) {
  const xm = (x0 + x1) / 2;
  for (const s of [-1, 1]) {
    const a = s < 0 ? x0 : xm + 48;
    const b = s < 0 ? xm - 48 : x1;
    rule(ctx, a + 12, b - 12, y - 4, 2.2, GOLD);
    rule(ctx, a + (s < 0 ? 34 : 12), b - (s < 0 ? 12 : 34), y + 4, 1.6, RED, 0.8);
    const end = s < 0 ? x0 : x1;
    for (const [k, c] of /** @type {[number, RGB][]} */ ([
      [0, GOLD],
      [1, RED],
      [2, GOLD],
    ]))
      disc(ctx, end - s * (8 + 13 * k), y, 3.6, c);
  }
  disc(ctx, xm, y, 31, BLUE);
  ctx.save();
  ctx.strokeStyle = css(GOLD);
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(xm, y, 31, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  star(ctx, xm, y, 8, 24, 8, GOLD);
}

/** A painted roundel from the sheet; without the sheet, its ground and gold points alone.
 * @param {CanvasRenderingContext2D} ctx @param {ImageBitmap | null} sheet @param {string} id @param {number} x
 * @param {number} y @param {number} r */
function roundel(ctx, sheet, id, x, y, r) {
  const i = ROUNDELS.order.indexOf(id);
  const cell = sheet?.height ?? 0;
  if (sheet && i >= 0 && (i + 1) * cell <= sheet.width) {
    // paint on the paper: its white leaves what is under it (the wash under a finger) as it is
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(sheet, i * cell, 0, cell, cell, x - r, y - r, 2 * r, 2 * r);
    ctx.restore();
    return;
  }
  const settings = i < 0 || i >= 3;
  disc(ctx, x, y, r, settings ? VERMILION : BLUE);
  disc(ctx, x, y, r * 0.93, settings ? BLUE : VERMILION);
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * Math.PI * 2;
    disc(ctx, x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8, r * 0.035, GOLD);
  }
  star(ctx, x, y, r * 0.16, r * 0.42, 8, GOLD);
}

/** The drawn switch: a rounded track, its knob at the left (off) or the right, in red (on).
 * @param {CanvasRenderingContext2D} ctx @param {number[]} r [x0, y0, x1, y1] @param {boolean} on */
function toggle(ctx, r, on) {
  const [x0, y0, x1, y1] = r;
  const h = (y1 - y0) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x0 + h, y0 + h, h, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.arc(x1 - h, y0 + h, h, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();
  if (on) {
    ctx.fillStyle = css(RED, 0.16);
    ctx.fill();
  }
  ctx.strokeStyle = css(on ? RED : SEPIA, 0.95);
  ctx.lineWidth = 4;
  ctx.stroke();
  disc(ctx, on ? x1 - h : x0 + h, y0 + h, h - 8, on ? RED : SEPIA);
  ctx.restore();
}

/** A soft wash where a finger is on the board. @param {CanvasRenderingContext2D} ctx @param {number[]} r */
function wash(ctx, r) {
  const [x0, y0, x1, y1] = r;
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, css(GOLD, 0));
  g.addColorStop(0.1, css(GOLD, 0.17));
  g.addColorStop(0.9, css(GOLD, 0.17));
  g.addColorStop(1, css(GOLD, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x0, y0 + 6, x1 - x0, y1 - y0 - 12);
}

// ----------------------------------------------------------------------------------------------- the pages

/**
 * A section of Settings as the board has it: its heading, roundel and pages (each opens over the chapel; About's
 * Check for update is Settings' own row, which opens with it marked).
 * @typedef {{ id: string, heading: string, rows: { label: string, go: Go }[], line: string[] }} Section
 */
/** @returns {Section[]} Settings' headings and pages now (the mind as it is called) */
function sections() {
  return SECTIONS.map(([heading, pages], i) => {
    const id = ROUNDELS.order[3 + i] ?? heading;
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

/** The words the leaves have under their headings. */
const LEAF_NOTE = { look: 'Kept on this phone.', other: 'Each opens over the chapel.' };
/** The rows and their places at rest. */
const REST = { top: 226, row: 204, ornament: 872, settings: 1032, foot: 2256 };
/** A leaf's content. */
const LEAF = { top: 424, bottom: 2250, row: 204 };

/** The foot of every page: back to the chapel, and the plain menu. @param {CanvasRenderingContext2D} ctx
 * @param {Hit[]} hits */
function foot(ctx, hits) {
  chevron(ctx, 92, 2318, 26, RED, -1);
  const w = write(ctx, HANDS.chapel, 'the chapel', 116, 2334);
  rule(ctx, 82, 116 + w * 0.32, 2354, 2, GOLD, 0.8);
  ctx.save();
  /** @type {any} */ (ctx).letterSpacing = '5px';
  write(ctx, HANDS.caps, 'PLAIN', 906, 2332, 'right');
  ctx.restore();
  hits.push({ rect: [36, REST.foot - 6, 430, FOOT_REACH], go: { kind: 'chapel' }, label: 'The chapel' });
  hits.push({ rect: [680, REST.foot - 6, BOARD.W - 36, FOOT_REACH], go: { kind: 'plain' }, label: 'Plain menu' });
}

/** The board at rest: the conversations, the ornament, Settings' headings.
 * @param {CanvasRenderingContext2D} ctx @param {ImageBitmap | null} sheet @param {Section[]} secs @param {Hit[]} hits */
function rest(ctx, sheet, secs, hits) {
  const cx = BOARD.W / 2;
  write(ctx, fit(ctx, HANDS.title, 'Conversations', 840), 'Conversations', cx, 166, 'center');
  write(ctx, HANDS.note, 'A fresh one starts on its own each morning.', cx, 214, 'center');
  /** @type {{ id: string, label: string, note: string, side?: boolean, go: Go }[]} */
  const convos = [
    { id: 'now', label: 'Now', note: partOfDay(Date.now()), side: true, go: { kind: 'now' } },
    { id: 'every', label: 'Every conversation', note: 'yesterday’s, and all before', go: { kind: 'every' } },
    { id: 'search', label: 'Search everything', note: '', go: { kind: 'search' } },
  ];
  for (const [i, r] of convos.entries()) {
    const y0 = REST.top + i * REST.row;
    const cy = y0 + REST.row / 2;
    roundel(ctx, sheet, r.id, 138, cy, 64);
    if (r.side) {
      write(ctx, HANDS.label, r.label, 236, cy + 26);
      write(ctx, HANDS.side, r.note, 906, cy + 20, 'right');
    } else if (r.note) {
      write(ctx, fit(ctx, HANDS.label, r.label, 660), r.label, 236, cy + 4);
      write(ctx, HANDS.note, r.note, 240, cy + 60);
    } else write(ctx, fit(ctx, HANDS.label, r.label, 660), r.label, 236, cy + 26);
    if (i < convos.length - 1) rule(ctx, 232, 910, y0 + REST.row, 2, GOLD, 0.55);
    hits.push({ rect: [40, y0, BOARD.W - 40, y0 + REST.row], go: r.go, label: r.label });
  }
  ornament(ctx, REST.ornament);
  write(ctx, HANDS.title, 'Settings', cx, 1000, 'center');
  const row = (REST.foot - REST.settings) / Math.max(1, secs.length);
  for (const [i, s] of secs.entries()) {
    const y0 = REST.settings + i * row;
    const cy = y0 + row / 2;
    roundel(ctx, sheet, s.id, 138, cy, Math.min(64, row * 0.32));
    const w0 = write(ctx, HANDS.initial, s.heading.charAt(0), 236, cy + 6);
    const restOf = s.heading.slice(1);
    write(ctx, fit(ctx, HANDS.label, restOf, 860 - 239 - w0), restOf, 239 + w0, cy + 6);
    write(ctx, HANDS.note, listed(ctx, HANDS.note, s.line, 640), 240, cy + 62);
    chevron(ctx, 892, cy, 30, GOLD);
    if (i < secs.length - 1) rule(ctx, 232, 910, y0 + row, 2, GOLD, 0.55);
    hits.push({ rect: [40, y0, BOARD.W - 40, y0 + row], go: { kind: 'leaf', leaf: s.id }, label: s.heading });
  }
}

/** A heading's leaf: back to Settings, its roundel and rubric, its pages (Look: its controls).
 * @param {CanvasRenderingContext2D} ctx @param {ImageBitmap | null} sheet @param {Section} s @param {Hit[]} hits */
function leaf(ctx, sheet, s, hits) {
  chevron(ctx, 90, 104, 26, RED, -1);
  write(ctx, HANDS.link, 'Settings', 114, 122);
  hits.push({ rect: [36, 36, 560, 186], go: { kind: 'rest' }, label: 'Back to Settings' });
  roundel(ctx, sheet, s.id, 168, 300, 86);
  write(ctx, fit(ctx, HANDS.title, s.heading, 610), s.heading, 290, 334);
  write(ctx, HANDS.note, s.id === 'look' ? LEAF_NOTE.look : LEAF_NOTE.other, 296, 396);
  let end = LEAF.top;
  if (s.id === 'look') end = look(ctx, hits);
  else {
    const row = Math.min(LEAF.row, (LEAF.bottom - LEAF.top) / Math.max(1, s.rows.length));
    for (const [i, r] of s.rows.entries()) {
      const y0 = LEAF.top + i * row;
      const cy = y0 + row / 2;
      write(ctx, fit(ctx, HANDS.page, r.label, 740), r.label, 86, cy + 24);
      chevron(ctx, 892, cy, 30, GOLD);
      if (i < s.rows.length - 1) rule(ctx, 86, 910, y0 + row, 2, GOLD, 0.55);
      hits.push({ rect: [40, y0, BOARD.W - 40, y0 + row], go: r.go, label: r.label });
    }
    end = LEAF.top + row * s.rows.length;
  }
  if (end + 160 < LEAF.bottom) ornament(ctx, end + 100, 250, BOARD.W - 250);
}

/** Look's own controls (as Settings › Look has them in this look, where the theme is always evening): the text
 * size, the still background, and the rest of Appearance. Returns where they end.
 * @param {CanvasRenderingContext2D} ctx @param {Hit[]} hits */
function look(ctx, hits) {
  const top = LEAF.top;
  const row = LEAF.row;
  // the text size: its three choices on a line under it, each in its own third, the chosen one underlined in red
  // with a point under it
  let cy = top + row / 2;
  write(ctx, HANDS.page, 'Text size', 86, cy - 26);
  const size = stored('th-text', 'm');
  /** @type {['s' | 'm' | 'l', string][]} */
  const sizes = [
    ['s', 'Smaller'],
    ['m', 'Default'],
    ['l', 'Larger'],
  ];
  const third = (906 - 90) / sizes.length;
  for (const [i, [v, t]] of sizes.entries()) {
    const on = v === size;
    const x0 = 90 + i * third;
    const mid = x0 + third / 2;
    const w = write(ctx, on ? HANDS.chosen : HANDS.choice, t, mid, cy + 46, 'center');
    if (on) {
      rule(ctx, mid - w / 2 - 4, mid + w / 2 + 4, cy + 62, 3.2, RED, 0.95);
      disc(ctx, mid, cy + 82, 6.5, RED);
    }
    hits.push({ rect: [x0, cy - 16, x0 + third, top + row], go: { kind: 'text', v }, label: `Text size: ${t}` });
  }
  rule(ctx, 86, 910, top + row, 2, GOLD, 0.55);
  // the still background: a switch
  cy = top + row * 1.5;
  const still = ROOT.dataset.still !== undefined;
  write(ctx, HANDS.page, 'Still background', 86, cy + 4);
  write(ctx, HANDS.note, 'Stops the field’s drift.', 90, cy + 60);
  toggle(ctx, [774, cy - 30, 906, cy + 30], still);
  hits.push({
    rect: [40, top + row, BOARD.W - 40, top + row * 2],
    go: { kind: 'still' },
    label: `Still background: ${still ? 'on' : 'off'}`,
  });
  rule(ctx, 86, 910, top + row * 2, 2, GOLD, 0.55);
  // the rest of Appearance, over the chapel
  cy = top + row * 2.5;
  write(ctx, HANDS.page, 'More appearance', 86, cy + 4);
  write(ctx, HANDS.note, 'the look, haptics, motion and the rest', 90, cy + 60);
  chevron(ctx, 892, cy, 30, GOLD);
  hits.push({
    rect: [40, top + row * 2, BOARD.W - 40, top + row * 3],
    go: { kind: 'page', page: 'appearance' },
    label: 'More appearance',
  });
  return top + row * 3;
}

/**
 * The board, drawn: the border, the page (the rest or a leaf), the wash under a finger. Returns its places.
 * @param {CanvasRenderingContext2D} ctx @param {{ leaf: string | null, press: Hit | null, sheet: ImageBitmap | null }} o
 * @returns {Hit[]}
 */
export function drawBoard(ctx, o) {
  /** @type {Hit[]} */
  const hits = [];
  const secs = sections();
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, BOARD.W, BOARD.H);
  if (o.press) wash(ctx, o.press.rect);
  border(ctx);
  const s = o.leaf ? secs.find((x) => x.id === o.leaf) : null;
  if (s) leaf(ctx, o.sheet, s, hits);
  else rest(ctx, o.sheet, secs, hits);
  foot(ctx, hits);
  ctx.restore();
  return hits;
}

/** The place under a point of the board, if any. @param {Hit[]} hits @param {number} x @param {number} y */
export const hitAt = (hits, x, y) =>
  hits.find((h) => x >= h.rect[0] && x <= h.rect[2] && y >= h.rect[1] && y <= h.rect[3]) ?? null;

// ----------------------------------------------------------------------------------------------- live

/**
 * The board on the cloister's panel, live. Null when the release has none (an older render: the doors then open
 * home's own menu).
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any, canvas: HTMLCanvasElement,
 *   blob: (path: string) => Promise<Blob>, here: () => boolean, act: (go: Go) => void, drawn?: () => void }} o
 *   canvas: the room's (the board takes its own taps there while `here()`); act: what home does for a place;
 *   drawn: after each drawing (its places may have changed)
 */
export function createCloister({ chapel, scene, canvas, blob, here, act, drawn }) {
  /** @type {(MeshDef & { canvas?: number[], appear?: number[] }) | undefined} */
  const def = scene.live?.cloister;
  const move = scene.moves?.cloister;
  if (!def || !move) return null;
  const { surfaces } = chapel;
  const [cw, ch] = def.canvas?.[0] && def.canvas?.[1] ? def.canvas : [BOARD.W, BOARD.H];
  const appear = def.appear ?? APPEAR;
  const paper = document.createElement('canvas');
  paper.width = cw;
  paper.height = ch;
  const ctx = /** @type {CanvasRenderingContext2D} */ (paper.getContext('2d'));
  const { gl } = chapel;
  const none = texture(gl); // nothing to show until the board is painted
  /** @type {WebGLTexture | null} the board's picture: made once it is painted (with all its mipmaps, as it is sent up
   * again with each page and each finger), and let go with the paper */
  let tex = null;
  /** @type {(() => void)[]} */
  const offs = [];
  /** @param {EventTarget} t @param {string} type @param {any} fn */
  const on = (t, type, fn) => {
    t.addEventListener(type, fn);
    offs.push(() => t.removeEventListener(type, fn));
  };
  let gone = false;
  /** @type {ImageBitmap | null} */
  let sheet = null;
  /** @type {string | null} the leaf open, or null at rest */
  let open = null;
  /** @type {string | null | undefined} the page asked for while the ink goes (undefined: none) */
  let next;
  /** the next page is being drawn: its ink comes once it is on the panel */
  let turning = false;
  /** @type {Hit[]} */
  let hits = [];
  /** @type {Hit | null} */
  let press = null;
  let painted = false;
  /** how much of the board is in sight: it comes on the walk and goes as the eye leaves */
  let level = 0;
  /** the page's ink: it goes (to 0) and comes back as the page changes */
  let ink = 1;
  let inkTo = 1;
  let last = performance.now();
  let raf = 0;
  let away = 0; // the timer that lets the paper go once the eye has been away a while

  /** Where the walk is: the ink's share of the panel by the frame, or the still's whole, or none. */
  const target = () => {
    const m = chapel.mode;
    if (m === 'still') return chapel.still === move.still ? 1 : 0;
    if (m !== 'move') return 0;
    const f = chapel.film;
    if (f?.name !== 'cloister') return 0;
    return smooth((f.frame / Math.max(1, f.frames - 1) - appear[0]) / Math.max(1e-3, appear[1] - appear[0]));
  };

  function paint() {
    raf = 0;
    if (gone) return;
    if (paper.width !== cw || paper.height !== ch) {
      paper.width = cw;
      paper.height = ch;
    }
    ctx.setTransform(cw / BOARD.W, 0, 0, ch / BOARD.H, 0, 0);
    hits = drawBoard(ctx, { leaf: open, press, sheet });
    if (!tex) {
      tex = storage(gl, cw, ch, levelsOf(cw, ch));
      anisotropic(gl);
      surface.tex = tex;
    }
    put(gl, tex, paper);
    gl.generateMipmap(gl.TEXTURE_2D);
    painted = true;
    if (turning) {
      turning = false;
      inkTo = 1;
    }
    chapel.changed();
    drawn?.();
  }
  const redraw = () => {
    if (!raf && !gone) raf = requestAnimationFrame(paint);
  };
  /** The eye away a while: the paper's pixels go (with its size) and the picture's; the places stay as they were. */
  const letGo = () => {
    away = 0;
    if (gone || !painted || raf || level > 0 || target() > 0) return;
    painted = false;
    surface.show = false;
    paper.width = paper.height = 0;
    gl.deleteTexture(tex);
    tex = null;
    surface.tex = none;
  };

  const surface = surfaces.add(def, none, 'multiply', {
    order: 4,
    tick: () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const t = target();
      const m = chapel.mode;
      // on the walk the frame says; at the still it is whole; leaving, it goes quickly
      level = m === 'move' ? t : t > level ? Math.min(t, level + dt * 4) : Math.max(t, level - dt * 6);
      if (t > 0 && !painted) redraw();
      if (ink !== inkTo) {
        ink = inkTo < ink ? Math.max(inkTo, ink - (dt * 1000) / INK_OUT) : Math.min(inkTo, ink + (dt * 1000) / INK_IN);
        if (ink === 0 && next !== undefined) {
          // the old page is gone: the next is drawn, and its ink comes once it is on the panel (paint)
          open = next;
          next = undefined;
          press = null;
          turning = true;
          redraw();
        }
      }
      surface.opacity = level * ink;
      surface.show = painted && surface.opacity > 0.002;
      if ((t !== level && m !== 'move') || ink !== inkTo) chapel.changed();
      if (t > 0 || level > 0) {
        clearTimeout(away);
        away = 0;
      } else if (painted && !away) away = window.setTimeout(letGo, KEEP_MS);
    },
  });
  surface.show = false;

  // the painted roundels, and the faces, as they come (the board is drawn again with each)
  blob(ROUNDELS.src)
    .then(decode)
    .then((b) => {
      if (gone) return b.close();
      sheet = b;
      if (painted) redraw();
    })
    .catch(() => {});
  loadFaces().then(() => painted && redraw());

  /** @param {string | null} id */
  function show(id) {
    if (id === open && next === undefined) return;
    if (!painted || level < 0.01) {
      // out of sight: the page changes at once, its ink whole (a change begun in sight is not left half done)
      open = id;
      next = undefined;
      press = null;
      turning = false;
      ink = inkTo = 1;
      redraw();
      return;
    }
    next = id;
    inkTo = 0;
    chapel.changed();
  }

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
      try {
        go.v === 'm' ? localStorage.removeItem('th-text') : localStorage.setItem('th-text', go.v);
      } catch {
        full();
      }
      redraw();
    } else if (go.kind === 'still') {
      haptic('choose');
      const v = ROOT.dataset.still === undefined;
      if (v) ROOT.dataset.still = '';
      else delete ROOT.dataset.still;
      try {
        v ? localStorage.setItem('th-still', '1') : localStorage.removeItem('th-still');
      } catch {
        full();
      }
      redraw();
    } else {
      if (go.kind !== 'rest') haptic('open');
      act(go);
    }
  }
  /** As Settings says when the phone keeps nothing more. */
  const full = () =>
    void Promise.all([import('/th/ui.js'), import('../apps/settings/catalog.js')])
      .then(([u, c]) => u.toast(c.FULL))
      .catch(() => {});

  // --- the finger on the board: a wash where it is, the place at a tap ------------------------------------------
  /** whether the board takes a finger: in sight, its page settled, nothing over it */
  const ready = () => here() && level > 0.99 && ink === 1 && inkTo === 1;
  /** The place under a point on the screen (CSS pixels on the room's canvas): on the vellum, or just past it (the
   * notes at its foot reach over the rail under it). @param {number} x @param {number} y */
  const placeAt = (x, y) => {
    const uv = meshUv(def, chapel.toScreen, x, y) ?? meshUv(def, chapel.toScreen, x, y, 0.1);
    return uv ? hitAt(hits, uv.u * BOARD.W, (1 - uv.v) * BOARD.H) : null;
  };
  const finger = { id: -1, x: 0, y: 0, moved: false };
  on(canvas, 'pointerdown', (/** @type {PointerEvent} */ e) => {
    if (!ready() || finger.id !== -1) return;
    const r = canvas.getBoundingClientRect();
    Object.assign(finger, { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false });
    press = placeAt(e.clientX - r.left, e.clientY - r.top);
    if (press) redraw();
  });
  on(canvas, 'pointermove', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== finger.id || finger.moved) return;
    if (Math.hypot(e.clientX - finger.x, e.clientY - finger.y) <= SLOP) return;
    finger.moved = true;
    if (press) {
      press = null;
      redraw();
    }
  });
  on(canvas, 'pointercancel', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== finger.id) return;
    finger.id = -1;
    if (press) {
      press = null;
      redraw();
    }
  });
  on(canvas, 'pointerup', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== finger.id) return;
    finger.id = -1;
    const was = press;
    if (press) {
      press = null;
      redraw();
    }
    if (finger.moved || !was || !ready()) return;
    const r = canvas.getBoundingClientRect();
    const now = placeAt(e.clientX - r.left, e.clientY - r.top);
    if (now && now.label === was.label) choose(now.go);
  });

  return {
    surface,
    /** The leaf open (a Settings heading's id), or null at rest. */
    get leaf() {
      return next === undefined ? open : next;
    },
    /** The places of the page in sight, for a keyboard or a screen reader. */
    get places() {
      return hits.map((h) => ({ label: h.label, go: h.go }));
    },
    /** Shows a leaf, or the rest (null): the page's ink goes and the next comes. @param {string | null} id */
    show,
    /** Does what a place does, as a tap on it would. @param {Go} go */
    choose,
    /** The board as the eye comes to it: at rest, read afresh (the hour, Look's controls, the mind's name). */
    opened() {
      open = null;
      next = undefined;
      press = null;
      turning = false;
      ink = inkTo = 1;
      redraw();
    },
    /** Something it shows may have changed elsewhere (a Settings page over it closed): drawn again. */
    refresh() {
      if (painted) redraw();
    },
    destroy() {
      gone = true;
      cancelAnimationFrame(raf);
      clearTimeout(away);
      for (const off of offs.splice(0).reverse()) off();
      surface.show = false;
      surface.tick = null;
      sheet?.close();
      paper.width = paper.height = 0;
      gl.deleteTexture(tex);
      gl.deleteTexture(none);
    },
  };
}

/** @typedef {NonNullable<ReturnType<typeof createCloister>>} Cloister */
