// @ts-check
// The book on the desk, live: its two pages are ink the phone writes (pages.js, book.js) multiplied over the rendered
// vellum, and a layer over them, made only when it is needed, for photographs tipped in. The leaf between today and the
// past days turns as a sheet does (surfaces.js). The conversation reads down from the day's heading: what one asks goes
// up to the head of the page, and its answer is written under it. While one reads, mipmaps are skipped as the page is
// written and scrolled, and made again once the book is left.

import { FRAME, nib, PAGE, takeSheet, takeSky } from './book.js';
import {
  draftCharAt,
  drawBriefing,
  drawChatBody,
  drawHead,
  drawNewest,
  drawPast,
  drawWritingArea,
  panelOf,
  skyName,
  TOP,
} from './pages.js';
import { meshUv } from './surfaces.js';

/** @typedef {import('./surfaces.js').MeshDef} MeshDef */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./pages.js').Briefing} Briefing */
/** @typedef {import('./pages.js').Month} Month */
/** @typedef {import('./pages.js').Found} Found */
/** @typedef {import('./book.js').BookAttachment} BookAttachment */
/** @typedef {import('./book.js').PageHit} PageHit */

/** A leaf of a bound book, as it is painted: `photos` when there are pictures on it, which then go on a layer of their
 * own too. @typedef {{ photos?: boolean, draw: (ctx: CanvasRenderingContext2D, photoCtx: CanvasRenderingContext2D | null,
 *   now: number) => { hits: PageHit[], busy?: boolean } }} Painter */

/** The seal grows ready over this long once there is something to send, and rises again after a press (seconds). */
const SEAL_WAKES = 0.18;
/** What is written stops here when nothing covers the page's foot (pu). */
const FOOT = FRAME.R.y1 - 8;
/** The leaf turns over in this (ms). */
const TURN = 950;

/** Where a screen point is on a page mesh, in page units (y down from the page's head), or null.
 * @param {MeshDef} def @param {Parameters<typeof meshUv>[1]} toScreen @param {number} x @param {number} y */
export function pageAt(def, toScreen, x, y) {
  const uv = meshUv(def, toScreen, x, y);
  return uv && { x: uv.u * PAGE.W, y: (1 - uv.v) * PAGE.H };
}

/**
 * The book's live pages.
 * @param {{ space: Pick<import('./space.js').Space, 'surfaces' | 'changed' | 'toScreen' | 'look'>, scale?: number,
 *   date?: () => Date, blob?: (path: string) => Promise<Blob>, needs?: (months: string[]) => void }} o `scale`: dots of
 *   the canvas to a page unit; `blob`: a file of the release, for what is painted on the pages; `needs`: months one has
 *   come to in the past days whose own days are not here yet
 */
export function createBookView({ space, scale = 0.96, date = () => new Date(), blob, needs }) {
  const { surfaces } = space;
  const mesh = { verso: space.look.live.pageL, recto: space.look.live.pageR };
  const at = ['book', 'desk'];
  const W = Math.round(PAGE.W * scale);
  const H = Math.round(PAGE.H * scale);
  const makeCanvas = () => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d canvas');
    return { c, ctx };
  };
  /** @typedef {{ c: HTMLCanvasElement | null, ctx: CanvasRenderingContext2D | null, tex: WebGLTexture, dirty: boolean, drawn: boolean }} PageSlot */
  /** @returns {PageSlot} */
  const slot = () => ({ c: null, ctx: null, tex: surfaces.canvasTexture(), dirty: true, drawn: false });
  /** @param {PageSlot} p */
  const ensure = (p) => {
    if (!p.c || !p.ctx) {
      const m = makeCanvas();
      p.c = m.c;
      p.ctx = m.ctx;
    }
    return { c: p.c, ctx: p.ctx };
  };
  // Keep verso, recto, table texture allocation order (0, 1, 2) stable for tests
  const pages = { verso: slot(), recto: slot(), table: slot() };
  /** The sheet the past days are on, or the leaf of a bound book that lies there instead; and while one of those turns, a
   * second (held only as long as a volume is open). @type {PageSlot} */
  let mine = pages.table;
  /** @type {PageSlot | null} */
  let spare = null;
  /** What lies under the leaf that is turned over, and what is written on that one: today's page, unless a leaf of a bound
   * book goes over. */
  let under = mine;
  let over = pages.recto;
  const bodyCache = makeCanvas();
  // the ribbons, drawn once for the page that is rewritten as one types
  const headCache = makeCanvas();
  headCache.ctx.scale(scale, scale);
  /** @type {PageHit[]} */
  let headHits = [];
  let headDrawn = false;
  const verso = surfaces.add(mesh.verso, pages.verso.tex, 'ink', { order: 4, at });
  const recto = surfaces.add(mesh.recto, pages.recto.tex, 'ink', { order: 4, at });

  // Lazily allocated tipped-in colour photo layer (zero RAM/VRAM cost when no images are in today's chat)
  /** @type {{ c: HTMLCanvasElement, ctx: CanvasRenderingContext2D, tex: WebGLTexture, body: { c: HTMLCanvasElement, ctx: CanvasRenderingContext2D }, surf: ReturnType<typeof surfaces.add>, drawn: boolean } | null} */
  let photoLayer = null;
  const ensurePhotos = () => {
    if (photoLayer) return photoLayer;
    const main = makeCanvas();
    const body = makeCanvas();
    const tex = surfaces.canvasTexture();
    const surf = surfaces.add(mesh.recto, tex, 'over', { order: 4.5, gain: 1.25, at });
    surf.show = false;
    photoLayer = { ...main, tex, body, surf, drawn: false };
    return photoLayer;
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
    /** how far down each page one has read, from its head (pu) */
    scroll: { R: 0, L: 0, T: 0 },
    vel: { R: 0, L: 0, T: 0 },
    /** the conversation is gliding to where it belongs */
    glides: false,
    /** where it keeps to as it grows: its last line, what one asked just now (at the head of the page, the answer
     * written under it), or a place one has scrolled to @type {'end' | 'ask' | number} */
    keeps: 'end',
    /** there is room under what one asked just now for its answer */
    asked: false,
    height: { R: 0, L: 0, T: 0 },
    /** where the conversation begins on the page, and where the lines one writes on begin under it */
    top: TOP,
    endY: FOOT,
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
    bodyDirty: true,
    photoDirty: false,
    /** @type {PageHit[]} */
    bodyHits: [],
    /** @type {PageHit[]} */
    footHits: [],
    /** @type {{ L: PageHit[], T: PageHit[] }} */
    hits: { L: [], T: [] },
    /** a leaf of a bound book that lies in the table's place @type {Painter | null} */
    laid: null,
    laidPhotos: false,
    /** @type {{ index: number, y: number, height: number }[]} */
    itemTops: [],
    bodyHasPhotos: false,
    shown: true,
    live: false,
    // Full normal-chat page metadata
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
  };

  let raf = 0;
  let turning = 0;
  let turned = () => {};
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
  let lastChat = 0;
  let lastLeaf = 0;
  let lastT = performance.now();
  let paused = false;
  let every = 48;
  const wake = () => {
    if (!raf && !paused) raf = requestAnimationFrame(tick);
  };
  const anyImages = () =>
    state.pending.some((a) => a.type.startsWith('image/')) ||
    state.items.some(
      (it) => (it.kind === 'ask' || it.kind === 'reply') && it.attachments?.some((a) => a.type.startsWith('image/')),
    );

  const lastAsk = () => {
    const i = state.items.findLastIndex((it) => it.kind === 'ask');
    return state.itemTops.find((t) => t.index === i)?.y ?? 0;
  };
  const maxScrollR = () =>
    Math.max(0, state.height.R - (state.endY - state.top), state.asked ? Math.max(0, lastAsk()) : 0);
  /** @param {'R' | 'L' | 'T'} p */
  const maxFor = (p) => (p === 'R' ? maxScrollR() : Math.max(0, state.height[p] - (FOOT - TOP - (p === 'T' ? 150 : 40))));
  /** how much of the conversation is hidden under the lines one writes on */
  const below = () => state.height.R - state.scroll.R - (state.endY - state.top);
  /** where the conversation belongs now */
  const goal = () =>
    state.keeps === 'end'
      ? maxScrollR()
      : Math.max(0, Math.min(maxScrollR(), state.keeps === 'ask' ? lastAsk() : state.keeps));
  const redraw = () => {
    state.bodyDirty = true;
    pages.recto.dirty = true;
    wake();
  };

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
        headDrawn = false;
        state.bodyDirty = true;
        for (const p of Object.values(pages)) p.dirty ||= p.drawn;
        wake();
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
        pages.verso.dirty = true;
        wake();
      })
      .catch(() => {
        if (painted === name) painted = '';
      });
  };

  /** @param {'R' | 'L' | 'T'} p @param {number} d */
  function moveScroll(p, d) {
    if (p === 'T' && state.laid) return false; // a bound leaf is turned, not moved
    const s = Math.max(0, Math.min(maxFor(p), state.scroll[p] + d));
    if (s === state.scroll[p]) {
      state.vel[p] = 0;
      return false;
    }
    state.scroll[p] = s;
    if (p === 'R') {
      state.keeps = state.asked && Math.abs(s - lastAsk()) < 6 ? 'ask' : maxScrollR() - s < 6 ? 'end' : s;
      state.bodyDirty = true;
      pages.recto.dirty = true;
    } else if (p === 'L') pages.verso.dirty = true;
    else mine.dirty = true;
    return true;
  }

  /** Where the writing lies on each page now, and the pen: the ink keeps to its words as they move, and shines behind it.
   * @param {number} [ts] */
  function written(ts = 0) {
    const pen = [nib.x, nib.y, Math.exp((nib.at - ts) / 1500)];
    const day = { body: [state.scroll.R, state.top, state.endY - 34], pen: ts && ts - nib.at < 8000 ? pen : [0, 0, 0] };
    recto.written = state.leaf > 0 ? { body: [state.laid ? 0 : state.scroll.T, TOP, FOOT], pen: [0, 0, 0] } : day;
    verso.written = { body: [state.scroll.L, TOP, FOOT], pen: [0, 0, 0] };
    return day;
  }
  /** Whether the layer of photographs shows: over today's page, or over a bound leaf that lies still. */
  const plates = () =>
    state.shown &&
    (state.leaf <= 0
      ? state.bodyHasPhotos || state.pending.some((a) => a.type.startsWith('image/'))
      : state.laidPhotos && !turning);
  /** @param {number} ts */
  function tick(ts) {
    raf = 0;
    if (paused) return;
    const dt = Math.min(0.1, (ts - lastT) / 1000);
    lastT = ts;
    let again = false;

    for (const p of /** @type {const} */ (['R', 'L', 'T'])) {
      const v = state.vel[p];
      if (Math.abs(v) > 8) {
        moveScroll(p, v * dt);
        state.vel[p] *= Math.exp(-7 * dt);
        again = true;
      } else if (v) {
        state.vel[p] = 0;
      }
    }

    const ready = state.send ? 1 : 0;
    if (state.ready !== ready || state.pressed) {
      const d = dt / SEAL_WAKES;
      state.ready = ready ? Math.min(1, state.ready + d) : Math.max(0, state.ready - d);
      state.pressed = Math.max(0, state.pressed - d);
      pages.recto.dirty = true;
      again = true;
    }
    if (state.glides) {
      const d = goal() - state.scroll.R;
      state.glides = Math.abs(d) > 1;
      state.scroll.R += state.glides ? d * (1 - Math.exp(-7 * dt)) : d;
      again ||= state.glides;
      state.bodyDirty = true;
      pages.recto.dirty = true;
    }

    const mips = !state.live;

    // Recto: cached scrolled conversation + fast keystroke foot overlay
    if (pages.recto.dirty && ts - lastChat >= every) {
      lastChat = ts;
      pages.recto.dirty = false;
      const endY = panelOf(bodyCache.ctx, { ...state, pending: state.pending.length }).top;
      if (endY !== state.endY) {
        state.endY = endY;
        if (!state.glides) state.scroll.R = goal();
        state.bodyDirty = true;
      }
      const needPhotos = anyImages();
      const pl = needPhotos ? ensurePhotos() : photoLayer;
      let uploadPhoto = state.photoDirty;
      state.photoDirty = state.leaf > 0 && state.photoDirty; // (the layer is a bound leaf's meanwhile)
      if (state.bodyDirty) {
        state.bodyDirty = false;
        const r = drawChatBody(
          bodyCache.ctx,
          {
            date: date(),
            items: state.items,
            empty: state.empty,
            scroll: state.scroll.R,
            now: ts,
            end: state.endY,
            otr: state.otr,
            status: state.status,
            find: state.find,
            findIndex: state.findIndex,
            playingPick: state.playingPick,
          },
          pl ? pl.body.ctx : null,
        );
        state.bodyHits = r.hits;
        state.itemTops = r.itemTops;
        if (r.hasPhotos || state.bodyHasPhotos) uploadPhoto = true;
        state.bodyHasPhotos = r.hasPhotos;
        if (r.height !== state.height.R || r.top !== state.top) {
          const fresh = !state.height.R;
          state.height.R = r.height;
          state.top = r.top;
          if (Math.abs(goal() - state.scroll.R) > 0.5) {
            if (fresh) state.scroll.R = goal();
            else state.glides = true;
            state.bodyDirty = true;
            pages.recto.dirty = true;
          }
        }
        if (r.busy) {
          state.bodyDirty = true;
          pages.recto.dirty = true;
        }
      }

      const rc = ensure(pages.recto);
      rc.ctx.setTransform(1, 0, 0, 1, 0, 0);
      rc.ctx.clearRect(0, 0, W, H);
      rc.ctx.drawImage(bodyCache.c, 0, 0);
      if (!headDrawn) {
        headDrawn = true;
        headHits = drawHead(headCache.ctx, 'R');
      }
      rc.ctx.drawImage(headCache.c, 0, 0);
      rc.ctx.scale(W / PAGE.W, H / PAGE.H);
      rc.ctx.textBaseline = 'alphabetic';
      rc.ctx.textAlign = 'left';
      rc.ctx.globalAlpha = 1;

      if (pl && uploadPhoto) {
        pl.ctx.setTransform(1, 0, 0, 1, 0, 0);
        pl.ctx.clearRect(0, 0, W, H);
        if (state.bodyHasPhotos) pl.ctx.drawImage(pl.body.c, 0, 0);
        pl.ctx.scale(W / PAGE.W, H / PAGE.H);
        pl.ctx.textBaseline = 'alphabetic';
        pl.ctx.textAlign = 'left';
        pl.ctx.globalAlpha = 1;
      }

      const foot = drawWritingArea(
        rc.ctx,
        {
          draft: state.draft,
          caret: state.caret,
          ready: state.ready,
          pressed: state.pressed,
          pending: state.pending,
          otr: state.otr,
          about: state.about,
          hint: state.hint,
          voice: state.voice,
          working: state.working,
          foot: state.foot,
          now: ts,
        },
        pl && uploadPhoto ? pl.ctx : null,
      );
      state.footHits = [...headHits, ...foot.hits];
      if (!state.glides && below() > 70) state.footHits.push(drawNewest(rc.ctx, state.endY - 62));
      if (state.voice === 'listening') pages.recto.dirty = true;
      const showPhotos = state.shown && state.leaf <= 0 && (state.bodyHasPhotos || foot.hasPhotos);
      if (pl && state.leaf <= 0) {
        pl.surf.show = showPhotos;
        if (showPhotos && uploadPhoto) {
          surfaces.fill(pl.tex, pl.c, mips);
          pl.drawn = true;
        }
      }
      surfaces.fill(pages.recto.tex, rc.c, mips);
      pages.recto.drawn = true;
      written(ts);
      space.changed();
    }
    if (pages.verso.dirty) {
      pages.verso.dirty = false;
      const vc = ensure(pages.verso);
      const r = drawBriefing(vc.ctx, state.briefing, state.scroll.L);
      state.height.L = r.height;
      state.hits.L = r.hits;
      surfaces.fill(pages.verso.tex, vc.c, mips);
      pages.verso.drawn = true;
      written(ts);
      space.changed();
    }
    if (state.laid) {
      if (mine.dirty && ts - lastLeaf >= every) {
        lastLeaf = ts;
        paint(state.laid);
      }
    } else if (mine.dirty) {
      mine.dirty = false;
      const tc = ensure(mine);
      const r = drawPast(
        tc.ctx,
        state.found || state.finding
          ? { ...state, scroll: state.scroll.T }
          : { months: state.months, scroll: state.scroll.T },
      );
      state.height.T = r.height;
      state.hits.T = r.hits;
      if (r.wants.length) needs?.(r.wants);
      surfaces.fill(mine.tex, tc.c, mips);
      mine.drawn = true;
      written(ts);
      space.changed();
    }
    if (again || pages.recto.dirty || pages.verso.dirty || mine.dirty) wake();
  }

  /** Lets a sheet's memory go: some twenty megabytes. @param {PageSlot} p */
  function shed(p) {
    if (!p.c) return;
    p.c.width = p.c.height = 1;
    surfaces.fill(p.tex, p.c, false);
    Object.assign(p, { c: null, ctx: null, dirty: true, drawn: false });
  }

  /** Paints a bound leaf. Its photographs are in its ink as well, for as long as it turns. @param {Painter} leaf */
  function paint(leaf) {
    const p = mine;
    const c = ensure(p);
    const pl = leaf.photos ? ensurePhotos() : null;
    const r = leaf.draw(c.ctx, pl?.ctx ?? null, performance.now());
    if (pl) {
      surfaces.fill(pl.tex, pl.c, !state.live);
      pl.drawn = true;
      state.photoDirty = true; // today's are laid there again once it is opened
    }
    state.laidPhotos = Boolean(pl);
    state.hits.T = r.hits;
    surfaces.fill(p.tex, c.c, !state.live);
    p.drawn = true;
    p.dirty = Boolean(r.busy);
    written();
    if (photoLayer) photoLayer.surf.show = plates();
    space.changed();
  }

  return {
    mesh,
    /** Toggles live reading mode: skips mipmap generation on hot updates and restores mipmaps when leaving.
     * @param {boolean} v */
    setLive(v) {
      if (v === state.live) return;
      state.live = v;
      if (v) fetchSheet();
      if (!v && typeof surfaces.refreshMips === 'function') {
        if (pages.recto.drawn) surfaces.refreshMips(pages.recto.tex);
        if (pages.verso.drawn) surfaces.refreshMips(pages.verso.tex);
        if (mine.drawn) surfaces.refreshMips(mine.tex);
        if (photoLayer?.drawn) surfaces.refreshMips(photoLayer.tex);
        space.changed();
      }
    },
    /** Updates page chrome & interactive metadata (off the record, what is wrong, a quotation, a hint, the work under way, the voice, a preview playing).
     * @param {Partial<{ otr: boolean, status: { kind: string, text: string } | null, about: string, hint: string,
     *   working: boolean, find: string, findIndex: number, voice: 'idle' | 'listening' | 'finishing',
     *   playingPick: string }>} patch */
    setMeta(patch) {
      const now = /** @type {any} */ (state);
      let body = false;
      let any = false;
      for (const [k, v] of Object.entries(patch)) {
        const same =
          k === 'status'
            ? /** @type {any} */ (v)?.kind === now.status?.kind && /** @type {any} */ (v)?.text === now.status?.text
            : v === now[k];
        if (v === undefined || same) continue;
        now[k] = v;
        any = true;
        body ||= ['otr', 'status', 'find', 'findIndex', 'playingPick'].includes(k);
      }
      if (body) state.bodyDirty = true;
      if (any) {
        pages.recto.dirty = true;
        wake();
      }
    },
    /** How far down the page can be seen, in CSS pixels from the canvas's head, or null when all of it can.
     * @param {number | null} y @param {number} x */
    seenTo(y, x) {
      const p = y === null ? null : pageAt(mesh.recto, space.toScreen, x, y);
      const foot = p ? Math.max(900, Math.min(FOOT, p.y - 16)) : FOOT;
      if (Math.abs(foot - state.foot) < 1) return;
      state.foot = foot;
      pages.recto.dirty = true;
      wake();
    },
    /** Scrolls the conversation so item `index` sits comfortably in view. @param {number} index */
    scrollToItem(index) {
      const top = state.itemTops.find((t) => t.index === index);
      if (!top) return;
      state.vel.R = 0;
      state.keeps = top.y - (state.endY - state.top) * 0.18;
      state.glides = true;
      redraw();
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
        state.vel.R = 0;
      }
      redraw();
    },
    /** Forces a chat-body redraw when an attachment photo, waveform, or upload ring updates. */
    touchChat() {
      state.bodyDirty = true;
      state.photoDirty = true;
      // (under a volume today's page waits until one turns back to it)
      if (state.laid) mine.dirty = true;
      else pages.recto.dirty = true;
      wake();
    },
    /** The bound leaf that lies open is painted again. */
    touchLeaf() {
      if (!state.laid) return;
      mine.dirty = true;
      wake();
    },
    /** Lays a leaf of a bound book where the past days are, or (`null`) those again; resolves once it lies.
     * @param {Painter | null} leaf @param {-1 | 0 | 1} way turned on to, back to, or there at once
     * @returns {Promise<void>} */
    lay(leaf, way) {
      if (!leaf && !state.laid) return Promise.resolve();
      stopTurn();
      const was = mine;
      const next = spare ?? slot();
      mine = next;
      spare = was;
      state.laid = leaf;
      state.laidPhotos = false;
      state.vel.T = 0;
      const open = state.leaf > 0; // (the past days' side of today's page is up; a leaf that came back ends its turn at 0)
      const down = () => {
        under = next;
        if (open) this.leaf(1);
        // the volume is shut: its sheet is let go once it is out of sight
        if (!state.laid && spare && spare !== under) shed(spare);
      };
      if (leaf) paint(leaf);
      else {
        // the past days as one left them, written on their sheet before it comes over
        next.dirty = true;
        cancelAnimationFrame(raf);
        tick(performance.now());
      }
      if (!way || !open) {
        down();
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
      state.photoDirty = true;
      pages.recto.dirty = true;
      wake();
    },
    /** What the asker is writing, shown on the writing line, and where the pen is (-1: not writing).
     * @param {string} s @param {number} [caret] */
    setDraft(s, caret = -1) {
      if (s === state.draft && caret === state.caret) return;
      state.draft = s;
      state.caret = caret;
      pages.recto.dirty = true;
      wake();
    },
    /** Whether there is something to send: the seal at the line's end shows it. @param {boolean} v */
    setSend(v) {
      if (v === state.send) return;
      state.send = v;
      pages.recto.dirty = true;
      wake();
    },
    /** The seal gives under the finger that sends. */
    press() {
      state.pressed = 1;
      pages.recto.dirty = true;
      wake();
    },
    /** @param {Briefing | null} b */
    setBriefing(b) {
      state.briefing = b;
      paintSky(b);
      state.scroll.L = Math.min(state.scroll.L, maxFor('L'));
      pages.verso.dirty = true;
      wake();
    },
    /** The past days. @param {Month[]} months */
    setPast(months) {
      state.months = months;
      state.scroll.T = Math.min(state.scroll.T, maxFor('T'));
      if (!state.laid) mine.dirty = true;
      wake();
    },
    /** The search on that page: whether one is typing in it, and what it found.
     * @param {boolean} finding @param {Found | null} found */
    setFound(finding, found) {
      if (found?.q !== state.found?.q || finding !== state.finding) state.scroll.T = 0;
      state.finding = finding;
      state.found = found;
      if (!state.laid) mine.dirty = true;
      wake();
    },
    /** Scrolls a page by pu; returns whether it moved. @param {number} d @param {'R' | 'L' | 'T'} [p] */
    scrollBy(d, p = 'R') {
      state.vel[p] = 0;
      if (p === 'R') state.glides = false;
      const moved = moveScroll(p, d);
      if (moved) wake();
      return moved;
    },
    /** Starts smooth momentum glide on a page (pu / second). @param {number} v @param {'R' | 'L' | 'T'} [p] */
    fling(v, p = 'R') {
      if (Math.abs(v) < 35) return;
      state.vel[p] = Math.max(-4200, Math.min(4200, v));
      wake();
    },
    /** Down to the newest line. @param {boolean} [now] at once */
    toEnd(now = false) {
      state.vel.R = 0;
      state.asked = false;
      state.keeps = 'end';
      if (now) state.scroll.R = goal();
      else state.glides = true;
      redraw();
    },
    /** How far the leaf has turned (0 lying on the right, 1 over on the left). @param {number} t */
    leaf(t) {
      state.leaf = t;
      const up = t > 0;
      const day = written();
      surfaces.setLeaf(up ? over.tex : null, t, over === pages.recto ? day : { body: [0, TOP, FOOT], pen: [0, 0, 0] });
      recto.tex = up ? under.tex : over.tex;
      if (!up && over === pages.recto && state.photoDirty && photoLayer) {
        pages.recto.dirty = true;
        wake();
      }
      if (photoLayer) photoLayer.surf.show = plates();
      space.changed();
    },
    /** Turns the leaf over to the table under it, or back; resolves once it lies. @param {boolean} up
     * @param {boolean} [now] at once */
    turnLeaf(up, now = false) {
      const from = Math.max(0, state.leaf);
      const to = up ? 1 : 0;
      stopTurn(); // whoever waited for a turn that this one takes over
      over = pages.recto;
      if (state.bodyDirty) pages.recto.dirty = true;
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
      /** @type {PageHit | null} */
      let words = null;
      const list = on === 'recto' ? [...state.footHits, ...state.bodyHits] : state.hits[on === 'verso' ? 'L' : 'T'];
      for (const h of list) {
        if (x < h.x0 || x > h.x1 || y < h.y0 || y > h.y1) continue;
        if (h.kind !== 'reply') return h;
        words = h;
      }
      return words;
    },
    /** Character offset in the current draft closest to (x, y) in pu. @param {number} x @param {number} y */
    charAt(x, y) {
      const { ctx } = ensure(pages.recto);
      return draftCharAt(ctx, panelOf(ctx, { ...state, pending: state.pending.length }), state.draft, x, y);
    },
    /** Draws nothing while the room is covered (`true`). @param {boolean} v */
    pause(v) {
      if (v === paused) return;
      paused = v;
      if (paused) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else wake();
    },
    /** The least time between two drawings of the conversation (ms). @param {number} ms */
    rate(ms) {
      every = ms;
    },
    /** Shows or hides the ink and tipped-in plates. @param {boolean} v */
    show(v) {
      state.shown = v;
      verso.show = v;
      recto.show = v;
      if (photoLayer) photoLayer.surf.show = plates();
      space.changed();
    },
    destroy() {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(turning);
      raf = 0;
      removeEventListener('online', fetchSheet);
    },
  };
}

/** @typedef {ReturnType<typeof createBookView>} BookView */
