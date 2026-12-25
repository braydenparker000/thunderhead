// @ts-check
// The book on the desk, live. What is on its two pages is ink the phone writes (pages.js, book.js) and lays over the rendered
// vellum, in strips: each a stretch of what a page holds, some three hundred units high, written once on a texture of its own
// and mended only when what stands on it has changed. A page that is read moves by where its strips are drawn (surfaces.js),
// so a finger moves words that are written already, as often as the screen shows a picture; the next strips are written a
// little ahead of it, one to a frame. The ribbons, the lines one writes on and the wax seal lie still, on strips of their own.
// Photographs tipped in have a strip over the ink's, where there are any. The leaf between today and the past days turns as a
// sheet does. The conversation reads down from the day's heading: what one asks goes up to the head of the page, and its
// answer comes up under it as ink does when paper takes it.

import { blank, FRAME, onFaces, PAGE, seal, takeSheet, takeSky } from './book.js';
import { createGlide } from './glide.js';
import {
  briefingRoll,
  chatRoll,
  draftCharAt,
  drawFind,
  drawHead,
  drawNewest,
  drawNotice,
  drawSprays,
  drawWritingArea,
  panelOf,
  pastRoll,
  sealOf,
  SPRAYS,
  skyName,
  TOP,
} from './pages.js';
import { meshUv } from './surfaces.js';

/** @typedef {import('./surfaces.js').MeshDef} MeshDef */
/** @typedef {import('./surfaces.js').Strip} Strip */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./pages.js').Briefing} Briefing */
/** @typedef {import('./pages.js').Month} Month */
/** @typedef {import('./pages.js').Found} Found */
/** @typedef {import('./pages.js').Roll} Roll */
/** @typedef {import('./book.js').BookAttachment} BookAttachment */
/** @typedef {import('./book.js').PageHit} PageHit */
/** @typedef {CanvasRenderingContext2D} Ctx */

/** A leaf of a bound book: writes what stands on it between two places, its photographs on a canvas of their own when there
 * are any (`photos`). @typedef {{ photos?: boolean, draw: Roll['draw'] }} Painter */
/** A strip as it lies: what can be touched on it, and whether it is to be written again.
 * @typedef {{ tex: WebGLTexture, photo: WebGLTexture | null, hits: PageHit[], old: boolean, live: boolean }} Tile */
/** A page: what it holds, how far it is read, its strips by their number from the top, and what lies still on it.
 * @typedef {{ x: number, roll: Roll, pictures: boolean, end: number, glide: import('./glide.js').Glide,
 *   tiles: Map<number, Tile>, head: Strip | null, headOld: boolean, headHits: PageHit[], foot: Strip[], whole: boolean,
 *   sheet: import('./surfaces.js').Sheet }} Paper */

/** The seal grows ready over this long once there is something to send, and rises again after a press (seconds). */
const SEAL_WAKES = 0.18;
/** What is written stops here when nothing covers the page's foot (pu). */
const FOOT = FRAME.R.y1 - 8;
/** The leaf turns over in this (ms). */
const TURN = 950;
/** A strip, in dots: as wide as a page's frame, and with a few more above and below than it shows, for what a dot is mixed
 * from at its edge. A dot of the screen has 1.3 of these at the reading distance, across and down: no letter is thinner than
 * it was drawn, and none is broken. */
const DOTS = { w: 1088, h: 400, edge: 8 };
const FINE = 1.2;
const HIGH = (DOTS.h - 2 * DOTS.edge) / FINE;
const WIDE = DOTS.w / FINE;
/** The small things that move by themselves (the seal, the way down, the penwork of a wait): a square, in dots. */
const BIT = 192;
/** Where the still head of a page begins. */
const HEAD_Y = 84;
/** How much later the end of a line comes up than its beginning, for each unit across; and over how much it does. */
const RISE = { slant: 0.09, soft: 170 };

/** Where a screen point is on a page mesh, in page units (y down from the page's head), or null.
 * @param {MeshDef} def @param {Parameters<typeof meshUv>[1]} toScreen @param {number} x @param {number} y */
export function pageAt(def, toScreen, x, y) {
  const uv = meshUv(def, toScreen, x, y);
  return uv && { x: uv.u * PAGE.W, y: (1 - uv.v) * PAGE.H };
}

/** What of a roll must be written again: from where to where in it, or null for nothing. Two that begin alike and end alike
 * differ only between. @param {Roll} was @param {Roll} is @returns {[number, number] | null} */
export function changed(was, is) {
  const [a, b] = [was.marks, is.marks];
  if (!a || !b) return [-Infinity, Infinity];
  const same = (/** @type {number} */ i, /** @type {number} */ j) => a[i].key === b[j].key && a[i].y === b[j].y;
  let i = 0;
  while (i < a.length && i < b.length && same(i, i)) i++;
  if (i === a.length && i === b.length) return null;
  let [p, q] = [a.length - 1, b.length - 1];
  while (p > i && q > i && same(p, q)) {
    p--;
    q--;
  }
  const from = Math.min(a[i]?.y ?? Infinity, b[i]?.y ?? Infinity);
  return [from - 110, p + 1 < a.length && q + 1 < b.length ? a[p + 1].y + 40 : Infinity];
}

/**
 * The book's live pages.
 * @param {{ space: Pick<import('./space.js').Space, 'surfaces' | 'changed' | 'toScreen' | 'look'>, scale?: number,
 *   date?: () => Date, blob?: (path: string) => Promise<Blob>, needs?: (months: string[]) => void }} o `blob`: a file of the
 *   release, for what is painted on the pages; `needs`: months one has come to in the past days whose own days are not here yet
 */
export function createBookView({ space, date = () => new Date(), blob, needs }) {
  const { surfaces } = space;
  const mesh = { verso: space.look.live.pageL, recto: space.look.live.pageR };
  const at = ['book', 'desk'];
  /** @param {number} w @param {number} h @returns {Ctx} */
  const canvas = (w, h) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d canvas');
    return ctx;
  };
  // every strip is drawn on these and laid on its texture from them
  const ink = canvas(DOTS.w, DOTS.h);
  const bit = canvas(BIT, BIT);
  /** @type {Ctx | null} */
  let colour = null;

  /** Strips nothing is written on now. @type {WebGLTexture[]} */
  const spares = [];
  const take = () => spares.pop() ?? surfaces.strip(DOTS.w, DOTS.h);
  /** @param {WebGLTexture | null | undefined} t */
  const give = (t) => {
    if (!t) return;
    if (spares.length < 5) spares.push(t);
    else surfaces.drop(t);
  };
  /** Where a strip's texture is on a page, its corner at (x, y), `k` times its size. @param {number} x @param {number} y
   * @param {number} w @param {number} h its dots @param {number} edge @param {number} [k] */
  const cell = (x, y, w, h, edge, k = 1) => {
    const f = FINE / k;
    return [(-x * f) / w, (edge - y * f) / h, (PAGE.W * f) / w, (PAGE.H * f) / h];
  };

  const state = {
    /** @type {Item[]} */
    items: [],
    empty: false,
    draft: '',
    /** where the owner writes in the draft (a character), or -1 while they do not */
    caret: -1,
    /** @type {BookAttachment[]} */
    pending: [],
    /** the conversation is gliding to where it belongs */
    glides: false,
    /** where it keeps to as it grows: its last line, what one asked just now (at the head of the page, the answer
     * written under it), or a place one has scrolled to @type {'end' | 'ask' | number} */
    keeps: 'end',
    /** there is room under what one asked just now for its answer */
    asked: false,
    /** how far down the page can be seen (a keyboard covers the rest) */
    foot: FOOT,
    /** @type {Briefing | null} */
    briefing: null,
    /** @type {Month[]} */
    months: [],
    /** @type {Found | null} */
    found: null,
    finding: false,
    leaf: -1,
    /** the wax seal: whether there is something to send, how ready it looks, and how far it is pressed */
    send: false,
    ready: 0,
    pressed: 0,
    /** a leaf of a bound book that lies in the table's place @type {Painter | null} */
    laid: null,
    live: false,
    otr: false,
    /** @type {{ kind: string, text: string } | null} */
    status: null,
    about: '',
    hint: '',
    /** an answer still being worked out */
    working: false,
    /** what was found from a search, marked for a while */
    find: '',
    findIndex: -1,
    /** @type {'idle' | 'listening' | 'finishing'} */
    voice: 'idle',
    playingPick: '',
    /** @type {PageHit[]} */
    footHits: [],
  };
  /** What is to be thought over again: the conversation, the foot of its page, the Briefing, the past days. */
  const old = { R: true, foot: true, L: true, T: true };

  /** How many page units make a pixel of the screen, as the page lies now. */
  const unit = () => {
    const near = (/** @type {number} */ v) =>
      mesh.recto.uv.reduce((b, q, i, l) => (Math.hypot(q[0] - 0.5, q[1] - v) < Math.hypot(l[b][0] - 0.5, l[b][1] - v) ? i : b), 0);
    const [a, b] = [near(0.7), near(0.3)];
    const [p, q] = [space.toScreen(mesh.recto.pos[a]), space.toScreen(mesh.recto.pos[b])];
    const px = Math.hypot(p.x - q.x, p.y - q.y);
    return px > 1 ? ((mesh.recto.uv[a][1] - mesh.recto.uv[b][1]) * PAGE.H) / px : 2.8;
  };
  /** @type {Roll} */
  const bare = { top: TOP, height: 0, ink: 0, draw: () => ({ hits: [] }) };
  /** @param {number} x @param {(p: Paper) => number} most @returns {Paper} */
  const paper = (x, most) => {
    /** @type {Paper} */
    const p = {
      x: x + (FRAME.R.x1 - FRAME.R.x0 - WIDE) / 2,
      roll: bare,
      pictures: false,
      end: FOOT,
      glide: createGlide(() => most(p), unit),
      tiles: new Map(),
      head: null,
      headOld: true,
      headHits: [],
      foot: [],
      whole: false,
      sheet: { strips: [] },
    };
    return p;
  };
  const room = (/** @type {Paper} */ p) => p.end - p.roll.top;
  const day = paper(FRAME.R.x0, (p) => Math.max(0, p.roll.height - room(p), state.asked ? lastAsk() : 0));
  const brief = paper(FRAME.L.x0, (p) => Math.max(0, p.roll.height + 40 - room(p)));
  const past = () => paper(FRAME.R.x0, (p) => (state.laid ? 0 : Math.max(0, p.roll.height + 26 - room(p))));
  /** The sheet the past days are on, or the leaf of a bound book that lies there instead; and while one of those turns, a
   * second (held only as long as a volume is open). */
  let mine = past();
  /** @type {Paper | null} */
  let spare = null;
  /** What lies under the leaf that is turned over, and what is written on that one: today's page, unless a leaf of a bound
   * book goes over. */
  let under = mine;
  let over = day;
  const verso = surfaces.add(mesh.verso, null, 'ink', { order: 4, at, gain: 1.25 });
  const recto = surfaces.add(mesh.recto, null, 'ink', { order: 4, at, gain: 1.25 });
  verso.sheet = brief.sheet;
  recto.sheet = day.sheet;
  /** @param {'R' | 'L' | 'T'} p */
  const paperOf = (p) => (p === 'R' ? day : p === 'L' ? brief : mine);
  const inSight = () => (state.leaf <= 0 ? [day, brief] : turning ? [over, under, brief] : [under, brief]);

  let raf = 0;
  let turning = 0;
  let turned = () => {};
  let lastT = performance.now();
  let lastLive = 0;
  let paused = false;
  let every = 48;
  /** How far one had read in the past days when a volume was laid there. */
  let pastAt = 0;
  /** Stops a turn under way; whoever waited for it is told it did not end. */
  const stopTurn = () => {
    cancelAnimationFrame(turning);
    turning = 0;
    turned();
  };
  /** Turns the leaf from one lie to another; resolves to whether it got there.
   * @param {number} from @param {number} to @param {(t: number) => void} leaf @returns {Promise<boolean>} */
  const go = (from, to, leaf) => {
    const t0 = performance.now();
    const ms = TURN * Math.abs(to - from);
    return new Promise((done) => {
      turned = () => {
        turned = () => {};
        done(false);
      };
      const step = (/** @type {number} */ ts) => {
        const k = Math.min(1, Math.max(0, (ts - t0) / ms));
        turning = k < 1 ? requestAnimationFrame(step) : 0;
        leaf(from + (to - from) * (k * k * (3 - 2 * k)));
        if (k < 1) return;
        turned = () => {};
        done(true);
      };
      turning = requestAnimationFrame(step);
    });
  };
  const wake = () => {
    if (!raf && !paused) raf = requestAnimationFrame(tick);
  };
  /** Shown again soon. This page's own next step is asked for first, so that a picture has where the page is by then. */
  const show = () => {
    wake();
    space.changed();
  };

  // ------------------------------------------------------------ where the conversation belongs
  function lastAsk() {
    const i = state.items.findLastIndex((it) => it.kind === 'ask');
    return Math.max(0, day.roll.itemTops?.find((t) => t.index === i)?.y ?? 0);
  }
  const maxR = () => Math.max(0, day.roll.height - room(day), state.asked ? lastAsk() : 0);
  const goal = () =>
    state.keeps === 'end' ? maxR() : Math.max(0, Math.min(maxR(), state.keeps === 'ask' ? lastAsk() : state.keeps));
  /** It keeps to where one has moved it. */
  const kept = () => {
    const s = day.glide.at;
    state.keeps = state.asked && Math.abs(s - lastAsk()) < 6 ? 'ask' : maxR() - s < 6 ? 'end' : s;
  };

  /** All of it is written again: with the painter's sheet, or in the faces that have come. */
  const anew = () => {
    for (const t of bits.values()) surfaces.drop(t);
    bits.clear();
    old.R = old.L = old.T = old.foot = true;
    for (const p of [day, brief, mine]) {
      p.headOld = true;
      for (const t of p.tiles.values()) t.old = true;
    }
    wake();
  };
  const deaf = onFaces(anew);

  // What the painter did comes with the release: the sheet of initials, seals and silk, and the picture of the day's sky.
  // The words do not wait for it.
  let painted = '';
  /** @param {string} path */
  const picture = async (path) => (blob ? createImageBitmap(await blob(path)) : null);
  let asked = !space.look.hand;
  const fetchSheet = () => {
    if (asked) return;
    asked = true;
    picture('room/hand.webp')
      .then((img) => {
        takeSheet(img, space.look.hand ?? {});
        anew();
      })
      .catch(() => {
        asked = false; // again once the phone is online, or the book is opened
      });
  };
  fetchSheet();
  addEventListener('online', fetchSheet);
  /** @param {Briefing | null} b */
  const paintSky = (b) => {
    const name = b?.weather ? skyName(b.weather) : '';
    if (!name || name === painted || !space.look.hand) return;
    painted = name;
    picture(`sprites/${name}.webp`)
      .then((img) => {
        if (painted !== name) return;
        takeSky(img);
        old.L = true;
        for (const t of brief.tiles.values()) t.old = true;
        wake();
      })
      .catch(() => {
        if (painted === name) painted = '';
      });
  };


  // ------------------------------------------------------------ writing strips
  const pictures = (/** @type {BookAttachment[] | undefined} */ l) => Boolean(l?.some((a) => a.type.startsWith('image/')));
  /** Writes on a strip, in the measure of what is drawn there, from `y` down in it.
   * @template {{ hits: PageHit[], photos?: boolean }} T @param {Paper} p @param {number} y @param {boolean} photos
   * @param {(on: Ctx, photoCtx: Ctx | null) => T} draw @returns {T & { tex: WebGLTexture, photo: WebGLTexture | null }} */
  function write(p, y, photos, draw) {
    if (photos) colour ??= canvas(DOTS.w, DOTS.h);
    const two = photos ? colour : null;
    for (const c of [ink, two]) if (c) blank(c, FINE, p.x, y - DOTS.edge / FINE);
    const r = draw(ink, two);
    const tex = take();
    surfaces.lay(tex, ink.canvas);
    let photo = null;
    if (two && r.photos) {
      photo = take();
      surfaces.lay(photo, two.canvas);
    }
    return { ...r, tex, photo };
  }
  /** A strip where it lies on the page. @param {Paper} p @param {WebGLTexture} tex @param {number} y @param {number} h
   * @param {'ink' | 'over'} [mode] @returns {Strip} */
  const strip = (p, tex, y, h, mode = 'ink') => ({
    tex,
    mode,
    cell: cell(p.x, y, DOTS.w, DOTS.h, DOTS.edge),
    box: [p.x, y, p.x + WIDE, y + h],
  });
  /** @type {Map<string, WebGLTexture>} */
  const bits = new Map();
  const HALF = BIT / FINE / 2;
  /** Something small that moves: `draw`n about its middle once, and shown there `k` times its size.
   * @param {string} name @param {number} x @param {number} y @param {(on: Ctx) => unknown} draw @param {number} [k] @returns {Strip} */
  const small = (name, x, y, draw, k = 1) => {
    let tex = bits.get(name);
    if (!tex) {
      blank(bit, FINE, -HALF, -HALF);
      draw(bit);
      tex = surfaces.strip(BIT, BIT);
      surfaces.lay(tex, bit.canvas);
      bits.set(name, tex);
    }
    const r = HALF * k;
    return { tex, mode: 'ink', cell: cell(x - r, y - r, BIT, BIT, 0, k), box: [x - r, y - r, x + r, y + r] };
  };
  /** The strips of a page that are in sight, and the last there is. @param {Paper} p */
  const span = (p) => {
    const last = Math.floor(Math.max(0, p.roll.ink) / HIGH);
    const lo = Math.max(0, Math.floor((p.glide.at - 4) / HIGH));
    return { lo, hi: Math.min(last, Math.floor((p.glide.at + room(p)) / HIGH)), last };
  };
  /** @param {Paper} p @param {number} i */
  function inkTile(p, i) {
    const was = p.tiles.get(i);
    const a = i * HIGH;
    const r = write(p, a, p.pictures, (on, photoCtx) => p.roll.draw(on, photoCtx, a, a + HIGH));
    const live = r.hits.some((h) => h.kind === 'memo' || h.kind === 'photo');
    p.tiles.set(i, { tex: r.tex, photo: r.photo, hits: r.hits, old: false, live });
    give(was?.tex);
    give(was?.photo);
    if (r.wants?.length) needs?.(r.wants);
  }
  /** Lets go of a page's strips: all, or those that are no longer near. @param {Paper} p @param {(i: number) => boolean} [far] */
  function clear(p, far = () => true) {
    for (const [i, t] of p.tiles) {
      if (!far(i)) continue;
      p.tiles.delete(i);
      give(t.tex);
      give(t.photo);
    }
  }
  /** Writes what is missing on a page: what is in sight, at most `most` strips of it, then one that will soon be.
   * @param {Paper} p @param {number} most @param {number} way @returns {{ wrote: number, more: boolean }} */
  function fill(p, most, way) {
    const { lo, hi, last } = span(p);
    const stale = (/** @type {number} */ i) => i >= 0 && i <= last && (p.tiles.get(i)?.old ?? true);
    let wrote = 0;
    // what is not there at all before what has only changed
    for (const there of [false, true])
      for (let k = 0; k <= hi - lo && wrote < most; k++) {
        const i = way < 0 ? lo + k : hi - k;
        if (stale(i) && p.tiles.has(i) === there) {
          inkTile(p, i);
          wrote++;
        }
      }
    let more = false;
    for (let i = lo; i <= hi; i++) more ||= stale(i);
    if (!more) p.whole = true;
    if (state.live) {
      const near = way < 0 ? [lo - 1, lo - 2, hi + 1] : way > 0 ? [hi + 1, hi + 2, lo - 1] : [hi + 1, lo - 1];
      const next = near.filter(stale);
      if (next.length && !wrote) {
        inkTile(p, next[0]);
        next.shift();
        wrote++;
      }
      more ||= next.length > 0;
    }
    clear(p, (i) => i < lo - 3 || i > hi + 3);
    return { wrote, more };
  }
  /** Lays a page's strips where they are now. @param {Paper} p @param {number} [ts] */
  function place(p, ts = lastT) {
    const { roll } = p;
    const s = p.glide.at;
    const body = p === mine && state.laid ? undefined : [roll.top - 4, p.end, 54, 34];
    /** @type {Strip[]} */
    const strips = [];
    /** @type {Strip[]} */
    const over_ = [];
    /** @param {Strip} l */
    const moves = (l) => ({ ...l, body, off: s });
    if (p.whole)
      for (const [i, t] of p.tiles) {
        const y = roll.top + i * HIGH - s;
        if (y > p.end || y + HIGH < roll.top - 4) continue;
        strips.push(moves(strip(p, t.tex, y, HIGH)));
        if (t.photo) over_.push(moves(strip(p, t.photo, y, HIGH, 'over')));
      }
    if (p.head) strips.push(p.head);
    for (const f of p.foot) (f.mode === 'ink' ? strips : over_).push(f);
    p.sheet.rise = p.sheet.took = undefined;
    if (p === day) {
      const wax = sealOf({ ...state, now: ts }, state.foot);
      strips.push(small(wax.bears, wax.x, wax.y, (on) => seal(on, 0, 0, 60, wax.bears), wax.r / 60));
      if (newestAt()) strips.push(small('newest', wax.x, p.end - 62, (on) => drawNewest(on)));
      // the pen draws in the margin while an answer is thought of, dries, and begins again
      for (const w of roll.waits ?? []) {
        const t = (ts - w.start) / 5000;
        const u = t - Math.floor(t);
        const v = Math.floor(t) % 2 ? 1 : 0;
        const l = small(`sprays${v}`, SPRAYS.x, roll.top + w.y + SPRAYS.y - s, (on) => drawSprays(on, v));
        l.box[3] = l.box[1] + (l.box[3] - l.box[1]) * Math.min(1, u * 1.5);
        strips.push({ ...moves(l), opacity: Math.min(1, (1 - u) * 6) });
      }
      const f = roll.fresh;
      if (f && ts < rises.until) {
        const from = Math.max(roll.top, roll.top + f.y - s);
        const far = Math.min(p.end - from, f.height) + WIDE * RISE.slant + RISE.soft;
        const k = 1 - (rises.until - ts) / rises.ms;
        p.sheet.rise = [p.x, from, p.x + WIDE, roll.top + f.y + f.height - s];
        p.sheet.took = [far * k * (2 - k), RISE.soft, RISE.slant, 1];
      }
    }
    p.sheet.strips = [...strips, ...over_];
  }
  /** Words coming up: until when, and how long it takes. */
  const rises = { of: 0, until: 0, ms: 1 };
  const newestAt = () => !state.glides && day.roll.height - day.glide.at - room(day) > 70;

  /** The still head of a page: its ribbons, and what stands under them. @param {Paper} p */
  function head(p) {
    p.headOld = false;
    const was = p.head;
    p.head = null;
    if (!(p === mine && state.laid)) {
      const deep = p === mine ? 236 : state.otr || state.status ? 206 : 156;
      const r = write(p, HEAD_Y, false, (on) => ({
        hits:
          p === mine
            ? drawFind(on, state)
            : p === brief
              ? drawHead(on, 'L')
              : [...drawHead(on, 'R'), ...drawNotice(on, state)],
      }));
      p.headHits = r.hits;
      p.head = strip(p, r.tex, HEAD_Y, deep);
    } else p.headHits = [];
    give(was?.tex);
  }
  /** The foot of today's page, where one writes. */
  function foot() {
    old.foot = false;
    const now = { ...state, pending: state.pending.length };
    const panel = panelOf(ink, now);
    if (panel.top !== day.end) {
      day.end = panel.top;
      if (!state.glides) day.glide.put(goal());
    }
    const was = day.foot;
    day.foot = [];
    state.footHits = [];
    const y0 = panel.top - 16;
    const y1 = panel.foot + 6;
    for (let y = y0; y < y1; y += HIGH) {
      const r = write(day, y, pictures(state.pending), (on, photoCtx) => drawWritingArea(on, state, photoCtx));
      const h = Math.min(HIGH, y1 - y);
      day.foot.push(strip(day, r.tex, y, h));
      if (r.photo) day.foot.push(strip(day, r.photo, y, h, 'over'));
      state.footHits = r.hits;
    }
    for (const f of was) give(f.tex);
  }
  /** What a page holds has changed: only the strips where it has are written again.
   * @param {Paper} p @param {Roll} roll @param {boolean} photos */
  function hold(p, roll, photos) {
    const c = photos !== p.pictures ? [-Infinity, Infinity] : changed(p.roll, roll);
    p.roll = roll;
    p.pictures = photos;
    if (!c) return;
    const last = Math.floor(roll.ink / HIGH);
    for (const [i, t] of p.tiles) t.old ||= i * HIGH < c[1] && (i + 1) * HIGH > c[0];
    clear(p, (i) => i > last);
  }
  /** Thinks a page over again that has changed. @param {Paper} p */
  function renew(p) {
    if (p === day) {
      old.R = false;
      const fresh = !day.roll.height;
      const photos = state.items.some((it) => (it.kind === 'ask' || it.kind === 'reply') && pictures(it.attachments));
      hold(day, chatRoll(ink, { ...state, date: date() }), photos);
      const f = day.roll.fresh;
      if (f && f.start !== rises.of) {
        // an answer that has just come comes up as ink does
        const now = performance.now();
        const ms = 380 + Math.min(420, f.height * 0.4);
        Object.assign(rises, { of: f.start, ms, until: now - f.start < 3000 ? now + ms : 0 });
      }
      if (Math.abs(goal() - day.glide.at) > 0.5 && !day.glide.moving) {
        if (fresh) day.glide.put(goal());
        else state.glides = true;
      }
      return;
    }
    if (p === brief) {
      old.L = false;
      hold(p, briefingRoll(ink, state.briefing), false);
    } else {
      old.T = false;
      const found = state.found || state.finding ? state.found : null;
      hold(p, pastRoll(ink, { months: state.months, found }), false);
    }
    const most = Math.max(0, p.roll.height + (p === brief ? 40 : 26) - room(p));
    if (p.glide.at > most && !p.glide.moving) p.glide.put(most);
  }
  /** Everything of a page that is in sight, at once: before a leaf turns over from it or onto it. @param {Paper} p */
  function ready(p) {
    if (p === day ? old.R : !state.laid && old.T) renew(p);
    if (p === day && old.foot) foot();
    if (p.headOld) head(p);
    fill(p, Infinity, 0);
    place(p);
  }

  /** @param {number} ts */
  function tick(ts) {
    raf = 0;
    if (paused) return;
    const dt = Math.min(0.1, (ts - lastT) / 1000);
    lastT = ts;
    const now = performance.now();
    let again = false;
    /** @type {Set<Paper>} */
    const moved = new Set();
    for (const p of [day, brief, mine]) {
      if (p.glide.step(now)) {
        moved.add(p);
        if (p === day) kept();
      }
      again ||= p.glide.moving;
    }
    if (old.foot && (state.live || ts - lastLive >= every)) {
      foot();
      moved.add(day);
    }
    if (old.R && ts - lastLive >= every) {
      lastLive = ts;
      renew(day);
      moved.add(day);
    }
    if (old.L) {
      renew(brief);
      moved.add(brief);
    }
    const table = state.leaf > 0;
    if (table && !state.laid && old.T) {
      renew(mine);
      moved.add(mine);
    }
    const wants = state.send ? 1 : 0;
    if (state.ready !== wants || state.pressed) {
      const d = dt / SEAL_WAKES;
      state.ready = wants ? Math.min(1, state.ready + d) : Math.max(0, state.ready - d);
      state.pressed = Math.max(0, state.pressed - d);
      moved.add(day);
      again = true;
    }
    if (state.glides) {
      const d = goal() - day.glide.at;
      state.glides = Math.abs(d) > 1;
      day.glide.put(day.glide.at + (state.glides ? d * (1 - Math.exp(-7 * dt)) : d));
      again ||= state.glides;
      moved.add(day);
    }
    if (now < rises.until + 40) {
      moved.add(day);
      again = true;
    }
    // what lives by itself goes on, a little slower than a finger does
    if (state.leaf <= 0 && (day.roll.waits?.length || state.voice === 'listening')) {
      again = true;
      if (ts - lastLive >= every) {
        lastLive = ts;
        moved.add(day);
      }
    }
    let wrote = 0;
    for (const p of inSight()) {
      if (p.headOld) {
        head(p);
        moved.add(p);
      }
      const runs = p.glide.moving || p.glide.way(now) !== 0;
      const r = fill(p, runs ? 2 - wrote : Infinity, p.glide.way(now));
      wrote += r.wrote;
      if (r.wrote) moved.add(p);
      again ||= r.more;
    }
    for (const p of moved) place(p, now);
    if (again || old.R || old.L || old.foot || (table && !state.laid && old.T)) wake();
    if (moved.size) space.changed();
  }
  /** What is written on this page is written again. @param {Paper} p @param {(t: Tile) => boolean} [which] */
  const again_ = (p, which = () => true) => {
    for (const t of p.tiles.values()) t.old ||= which(t);
    wake();
  };

  return {
    mesh,
    /** Whether one reads in the book: then the strips on either side of what is in sight are written as well. @param {boolean} v */
    setLive(v) {
      if (v === state.live) return;
      state.live = v;
      if (v) fetchSheet();
      else for (const p of [day, brief, mine]) clear(p, (i) => i < span(p).lo || i > span(p).hi);
      wake();
    },
    /** Updates page chrome & interactive metadata (off the record, what is wrong, a quotation, a hint, the work under way, the voice, a preview playing).
     * @param {Partial<{ otr: boolean, status: { kind: string, text: string } | null, about: string, hint: string,
     *   working: boolean, find: string, findIndex: number, voice: 'idle' | 'listening' | 'finishing',
     *   playingPick: string }>} patch */
    setMeta(patch) {
      const now = /** @type {any} */ (state);
      for (const [k, v] of Object.entries(patch)) {
        const same =
          k === 'status'
            ? /** @type {any} */ (v)?.kind === now.status?.kind && /** @type {any} */ (v)?.text === now.status?.text
            : v === now[k];
        if (v === undefined || same) continue;
        now[k] = v;
        if (['otr', 'status', 'find', 'findIndex', 'playingPick'].includes(k)) old.R = true;
        if (k === 'otr' || k === 'status') day.headOld = true;
        old.foot = true;
        wake();
      }
    },
    /** How far down the page can be seen, in CSS pixels from the canvas's head, or null when all of it can.
     * @param {number | null} y @param {number} x */
    seenTo(y, x) {
      const p = y === null ? null : pageAt(mesh.recto, space.toScreen, x, y);
      const to = p ? Math.max(900, Math.min(FOOT, p.y - 16)) : FOOT;
      if (Math.abs(to - state.foot) < 1) return;
      state.foot = to;
      old.foot = true;
      wake();
    },
    /** Scrolls the conversation so item `index` sits comfortably in view. @param {number} index */
    scrollToItem(index) {
      if (old.R) renew(day);
      const to = day.roll.itemTops?.find((t) => t.index === index);
      if (!to) return;
      state.keeps = to.y - room(day) * 0.18;
      state.glides = true;
      wake();
    },
    /** The conversation, oldest first; or that it is empty, for certain. @param {Item[]} items @param {boolean} [empty] */
    setChat(items, empty = false) {
      const asks = (/** @type {Item[]} */ l) => l.reduce((n, it) => n + (it.kind === 'ask' ? 1 : 0), 0);
      const asked = state.items.length || state.empty ? asks(items) > asks(state.items) : false;
      state.items = items;
      state.empty = empty;
      if (asked) {
        // it goes up to the head of the page, once it is known where it stands (tick)
        state.asked = true;
        state.keeps = 'ask';
        day.glide.put(day.glide.at);
      }
      old.R = true;
      wake();
    },
    /** A photograph has come, a voice goes on, or something is sent: only what stands where it does is written again. */
    touchChat() {
      old.R = old.foot = true;
      if (state.laid) again_(mine, (t) => t.live);
      wake();
    },
    /** The bound leaf that lies open is painted again. */
    touchLeaf() {
      if (state.laid) again_(mine);
    },
    /** Lays a leaf of a bound book where the past days are, or (`null`) those again; resolves once it lies.
     * @param {Painter | null} leaf @param {-1 | 0 | 1} way turned on to, back to, or there at once
     * @returns {Promise<void>} */
    lay(leaf, way) {
      if (!leaf && !state.laid) return Promise.resolve();
      stopTurn();
      const was = mine;
      if (!state.laid) pastAt = was.glide.at;
      const next = spare ?? past();
      mine = next;
      spare = was;
      state.laid = leaf;
      clear(next);
      next.whole = false;
      next.headOld = true;
      next.glide.put(leaf ? 0 : pastAt);
      const open = state.leaf > 0; // (the past days' side of today's page is up; a leaf that came back ends its turn at 0)
      const down = () => {
        under = next;
        if (open) this.leaf(1);
        // the volume is shut: its sheet is let go once it is out of sight
        if (!state.laid && spare && spare !== under) {
          clear(spare);
          give(spare.head?.tex);
          spare = null;
        }
      };
      if (leaf) {
        const up = (/** @type {number} */ y) => y - HEAD_Y;
        next.end = FRAME.R.y1 + 4;
        hold(
          next,
          {
            top: HEAD_Y,
            height: 0,
            ink: FRAME.R.y1 - HEAD_Y,
            draw(on, photoCtx, a, b) {
              for (const c of [on, photoCtx]) c?.translate(0, -HEAD_Y);
              const r = leaf.draw(on, photoCtx, a + HEAD_Y, b + HEAD_Y);
              return { ...r, hits: r.hits.map((h) => ({ ...h, y0: up(h.y0), y1: up(h.y1) })) };
            },
          },
          Boolean(leaf.photos),
        );
      } else {
        next.end = FOOT;
        old.T = true;
      }
      ready(next);
      if (!way || !open) {
        down();
        space.changed();
        return Promise.resolve();
      }
      // on: what one read goes over, and the next lies under it; back: the last comes over from the left onto it
      over = way > 0 ? was : next;
      under = way > 0 ? next : was;
      return go(way > 0 ? 0 : 1, way > 0 ? 1 : 0, this.leaf).then((whole) => {
        if (whole) down();
      });
    },
    /** Pending attachments picked for the next message. @param {BookAttachment[]} list */
    setPending(list) {
      state.pending = list;
      old.foot = true;
      wake();
    },
    /** What the asker is writing, shown on the writing line, and where the pen is (-1: not writing).
     * @param {string} s @param {number} [caret] */
    setDraft(s, caret = -1) {
      if (s === state.draft && caret === state.caret) return;
      state.draft = s;
      state.caret = caret;
      old.foot = true;
      wake();
    },
    /** Whether there is something to send: the seal at the line's end shows it. @param {boolean} v */
    setSend(v) {
      if (v === state.send) return;
      state.send = v;
      wake();
    },
    /** The seal gives under the finger that sends. */
    press() {
      state.pressed = 1;
      wake();
    },
    /** @param {Briefing | null} b */
    setBriefing(b) {
      state.briefing = b;
      paintSky(b);
      old.L = true;
      wake();
    },
    /** The past days. @param {Month[]} months */
    setPast(months) {
      state.months = months;
      old.T = true;
      wake();
    },
    /** The search on that page: whether one is typing in it, and what it found.
     * @param {boolean} finding @param {Found | null} found */
    setFound(finding, found) {
      if (found?.q !== state.found?.q || finding !== state.finding) {
        pastAt = 0;
        if (!state.laid) mine.glide.put(0);
      }
      state.finding = finding;
      state.found = found;
      old.T = mine.headOld = true;
      wake();
    },
    /** A finger is laid on a page: it stops where it is. Whether it was moving, and the finger only stopped it.
     * @param {'R' | 'L' | 'T'} [p] @param {number} [t] when, by the finger's own event (ms) */
    grab(p = 'R', t = performance.now()) {
      const was = paperOf(p).glide.grab(t);
      if (p === 'R' && state.glides) kept();
      if (p === 'R') state.glides = false;
      return was;
    },
    /** The finger draws a page on by `d` (pu), at the time its event says; returns whether it moved.
     * @param {number} d @param {'R' | 'L' | 'T'} [p] @param {number} [t] */
    scrollBy(d, p = 'R', t = performance.now()) {
      const on = paperOf(p);
      if (p === 'R') state.glides = false;
      const moved = on.glide.by(d, t);
      if (moved && p === 'R') kept();
      if (moved) place(on);
      show();
      return moved;
    },
    /** It leaves the finger, and goes on as fast as that went. `v` (pu a second) counts where the finger's own way is not known.
     * @param {number} v @param {'R' | 'L' | 'T'} [p] @param {number} [t] */
    fling(v, p = 'R', t = performance.now()) {
      paperOf(p).glide.let(v, t, performance.now());
      wake();
    },
    /** Down to the newest line. @param {boolean} [now] at once */
    toEnd(now = false) {
      state.asked = false;
      state.keeps = 'end';
      if (now) day.glide.put(goal());
      else state.glides = true;
      old.R = true;
      wake();
    },
    /** How far the leaf has turned (0 lying on the right, 1 over on the left). @param {number} t */
    leaf(t) {
      state.leaf = t;
      const up = t > 0;
      surfaces.setLeaf(up ? over.sheet : null, t);
      recto.sheet = (up ? under : over).sheet;
      show();
    },
    /** Turns the leaf over to the table under it, or back; resolves once it lies. @param {boolean} up
     * @param {boolean} [now] at once */
    turnLeaf(up, now = false) {
      const from = Math.max(0, state.leaf);
      const to = up ? 1 : 0;
      stopTurn(); // whoever waited for a turn that this one takes over
      over = day;
      if (from !== to) {
        ready(day);
        ready(mine);
      }
      if (now || from === to) {
        this.leaf(to);
        return Promise.resolve();
      }
      return go(from, to, this.leaf).then(() => {});
    },
    /** Where a screen point is on a page (CSS pixels in, page units out). @param {number} x @param {number} y */
    hit(x, y) {
      const r = pageAt(mesh.recto, space.toScreen, x, y);
      if (r) return { page: /** @type {'table' | 'recto'} */ (state.leaf > 0 ? 'table' : 'recto'), ...r };
      const l = pageAt(mesh.verso, space.toScreen, x, y);
      return l ? { page: /** @type {const} */ ('verso'), ...l } : null;
    },
    /** What is written on a page to be touched there, at a point (pu): the ribbons and the foot before the words, and a
     * reply's own words last. @param {'recto' | 'verso' | 'table'} on @param {number} x @param {number} y */
    hitTarget(on, x, y) {
      const p = on === 'recto' ? day : on === 'verso' ? brief : mine;
      const under_ = (/** @type {PageHit} */ h, /** @type {number} */ v) => x >= h.x0 && x <= h.x1 && v >= h.y0 && v <= h.y1;
      for (const h of p.headHits) if (under_(h, y)) return h;
      if (p === day) {
        for (const h of state.footHits) if (under_(h, y)) return h;
        const n = newestAt() ? drawNewest(null, day.end - 62) : null;
        if (n && under_(n, y)) return n;
      }
      const fixed = p === mine && state.laid;
      if (!fixed && (y < p.roll.top || y > p.end)) return null;
      // the words have moved, and what can be touched with them
      const up = p.roll.top - p.glide.at;
      const { last } = span(p);
      const i = Math.max(0, Math.min(last, Math.floor((y - up) / HIGH)));
      /** @type {PageHit | null} */
      let words = null;
      for (const h of p.tiles.get(i)?.hits ?? []) {
        if (!under_(h, y - up)) continue;
        const there = { ...h, y0: h.y0 + up, y1: h.y1 + up };
        if (h.kind !== 'reply') return there;
        words = there;
      }
      return words;
    },
    /** Character offset in the current draft closest to (x, y) in pu. @param {number} x @param {number} y */
    charAt: (x, y) =>
      draftCharAt(ink, panelOf(ink, { ...state, pending: state.pending.length }), state.draft, x, y),
    /** Draws nothing while the room is covered (`true`). @param {boolean} v */
    pause(v) {
      if (v === paused) return;
      paused = v;
      if (paused) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else wake();
    },
    /** The least time between two looks at what changes by itself: a voice heard, an answer waited for (ms). @param {number} ms */
    rate(ms) {
      every = ms;
    },
    destroy() {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(turning);
      raf = 0;
      paused = true;
      removeEventListener('online', fetchSheet);
      deaf();
    },
  };
}

/** @typedef {ReturnType<typeof createBookView>} BookView */
