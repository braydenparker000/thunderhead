// @ts-check
// The Book of Hours on the desk, live: its two pages are ink the phone writes (book.js) multiplied over the
// rendered paper, plus a paired 'over' layer for tipped-in colour photographic plates (lit by the desk candle),
// so photos stay crisp and true-to-colour on the page while ink darkens the paper grain naturally. The scrolled
// conversation is cached between keystrokes so typing stays instant on mid-range phones.

import {
  chatEndY,
  draftCharAt,
  drawChatBody,
  drawTable,
  drawVerso,
  drawWritingArea,
  END_Y,
  PAGE,
  SCROLL_TOP,
} from './book.js';
import { GROUPS } from './flicker.js';

/** @typedef {import('./surfaces.js').MeshDef} MeshDef */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').Briefing} Briefing */
/** @typedef {import('./book.js').TableGroup} TableGroup */
/** @typedef {import('./book.js').BookAttachment} BookAttachment */
/** @typedef {import('./book.js').PageHit} PageHit */

/** The seal the stamp laid goes over this long once the next words are begun (seconds). */
const SEAL_GOES = 0.6;

/**
 * Splits the open book's mesh (one spread, u across both pages) into its two pages, each in its own page's
 * coordinates: the verso's u from its outer edge to the gutter, the recto's from the gutter out.
 * @param {MeshDef} def @returns {{ verso: MeshDef, recto: MeshDef }}
 */
export function splitSpread(def) {
  /** @param {(u: number) => boolean} side @param {(u: number) => number} map @returns {MeshDef} */
  const take = (side, map) => {
    /** @type {Map<number, number>} */
    const at = new Map();
    /** @type {MeshDef} */
    const out = { pos: [], uv: [], idx: [] };
    for (let k = 0; k < def.idx.length; k += 3) {
      const tri = [def.idx[k], def.idx[k + 1], def.idx[k + 2]];
      if (!tri.every((i) => side(def.uv[i][0]))) continue;
      for (const i of tri) {
        let j = at.get(i);
        if (j === undefined) {
          j = out.pos.length;
          at.set(i, j);
          out.pos.push(def.pos[i]);
          out.uv.push([map(def.uv[i][0]), def.uv[i][1]]);
        }
        out.idx.push(j);
      }
    }
    return out;
  };
  return {
    verso: take(
      (u) => u <= 0.5 + 1e-6,
      (u) => Math.min(1, 2 * u),
    ),
    recto: take(
      (u) => u >= 0.5 - 1e-6,
      (u) => Math.max(0, 2 * u - 1),
    ),
  };
}

/**
 * Where a screen point falls on a mesh, as its texture coordinates, or null.
 * @param {MeshDef} def
 * @param {(p: [number, number, number]) => { x: number, y: number, front: boolean }} toScreen
 * @param {number} x @param {number} y CSS pixels @param {number} [slack]
 */
export function meshUv(def, toScreen, x, y, slack = 1e-4) {
  const s = def.pos.map((p) => toScreen(/** @type {[number, number, number]} */ (p)));
  for (let k = 0; k < def.idx.length; k += 3) {
    const [a, b, c] = [def.idx[k], def.idx[k + 1], def.idx[k + 2]];
    const [A, B, C] = [s[a], s[b], s[c]];
    if (!A.front || !B.front || !C.front) continue;
    const d = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y);
    if (Math.abs(d) < 1e-9) continue;
    const l1 = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / d;
    const l2 = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -slack || l2 < -slack || l3 < -slack) continue;
    return {
      u: l1 * def.uv[a][0] + l2 * def.uv[b][0] + l3 * def.uv[c][0],
      v: l1 * def.uv[a][1] + l2 * def.uv[b][1] + l3 * def.uv[c][1],
    };
  }
  return null;
}

/** Where a screen point is on a page mesh, in page units (y down from the page's head), or null.
 * @param {MeshDef} def @param {Parameters<typeof meshUv>[1]} toScreen @param {number} x @param {number} y */
export function pageAt(def, toScreen, x, y) {
  const uv = meshUv(def, toScreen, x, y);
  return uv && { x: uv.u * PAGE.W, y: (1 - uv.v) * PAGE.H };
}

/**
 * The book's live pages.
 * @param {{ chapel: import('./chapel.js').Chapel, book: MeshDef, scale?: number, date?: () => Date }} o
 */
export function createBookView({ chapel, book, scale = 1, date = () => new Date() }) {
  const { surfaces } = chapel;
  const mesh = splitSpread(book);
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
  const page = () => ({ ...makeCanvas(), tex: surfaces.canvasTexture(), dirty: true });
  // Keep verso, recto, table texture allocation order (0, 1, 2) before the paired 'over' photo plate layer
  const pages = { verso: page(), recto: page(), table: page(), photos: page() };
  const bodyCache = makeCanvas();
  const photoBodyCache = makeCanvas();
  const deskGroup = GROUPS.findIndex((g) => g.name === 'desk');
  const verso = surfaces.add(mesh.verso, pages.verso.tex, 'multiply', { order: 4 });
  const recto = surfaces.add(mesh.recto, pages.recto.tex, 'multiply', { order: 4 });
  const photoSurf = surfaces.add(mesh.recto, pages.photos.tex, 'over', {
    order: 4.5,
    ...(deskGroup >= 0 ? { lit: { group: deskGroup, share: 0.55 } } : {}),
  });
  photoSurf.show = false;

  const state = {
    /** @type {Item[]} */
    items: [],
    draft: '',
    /** where the owner writes in the draft (a character), or -1 while they do not */
    caret: -1,
    /** @type {BookAttachment[]} */
    pending: [],
    scroll: { R: 0, L: 0, T: 0 },
    vel: { R: 0, L: 0, T: 0 },
    /** pu it is moved down while a new line settles in (eases to 0) */
    lift: 0,
    height: { R: 0, L: 0, T: 0 },
    endY: END_Y,
    /** @type {Briefing | null} */
    briefing: null,
    /** @type {TableGroup[]} */
    table: [],
    leaf: -1,
    /** @type {CanvasImageSource | null} */
    stamp: null,
    sealA: 0,
    sealOn: false,
    bodyDirty: true,
    /** @type {PageHit[]} */
    bodyHits: [],
    /** @type {PageHit[]} */
    footHits: [],
    bodyHasPhotos: false,
    shown: true,
  };

  let raf = 0;
  let lastChat = 0;
  let lastT = performance.now();
  let paused = false;
  let every = 48;
  const wake = () => {
    if (!raf && !paused) raf = requestAnimationFrame(tick);
  };

  const maxScrollR = () => Math.max(0, state.height.R - (state.endY - SCROLL_TOP) + 60);
  const maxScrollL = () => Math.max(0, state.height.L - (PAGE.H - 610));
  const maxScrollT = () => Math.max(0, state.height.T - (PAGE.H - 600));
  /** @param {'R' | 'L' | 'T'} p */
  const maxFor = (p) => (p === 'R' ? maxScrollR() : p === 'L' ? maxScrollL() : maxScrollT());

  /** @param {'R' | 'L' | 'T'} p @param {number} d */
  function moveScroll(p, d) {
    const s = Math.max(0, Math.min(maxFor(p), state.scroll[p] + d));
    if (s === state.scroll[p]) {
      state.vel[p] = 0;
      return false;
    }
    state.scroll[p] = s;
    if (p === 'R') {
      state.bodyDirty = true;
      pages.recto.dirty = true;
    } else if (p === 'L') pages.verso.dirty = true;
    else pages.table.dirty = true;
    return true;
  }

  /** @param {number} ts */
  function tick(ts) {
    raf = 0;
    if (paused) return;
    const dt = Math.min(0.1, (ts - lastT) / 1000);
    lastT = ts;
    let again = false;

    // Smooth scroll inertia across all three pages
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

    if (!state.sealOn && state.sealA > 0) {
      state.sealA = Math.max(0, state.sealA - dt / SEAL_GOES);
      pages.recto.dirty = true;
      again = true;
    }
    if (Math.abs(state.lift) > 0.3) {
      state.lift *= Math.exp(-9 * dt);
      state.bodyDirty = true;
      pages.recto.dirty = true;
      again = true;
    } else if (state.lift) {
      state.lift = 0;
      state.bodyDirty = true;
      pages.recto.dirty = true;
    }

    // Recto: cached scrolled conversation + fast keystroke foot overlay
    if (pages.recto.dirty && ts - lastChat >= every) {
      lastChat = ts;
      pages.recto.dirty = false;
      const nextEndY = chatEndY(bodyCache.ctx, state.draft, state.pending.length);
      if (nextEndY !== state.endY) {
        state.endY = nextEndY;
        state.scroll.R = Math.min(state.scroll.R, maxScrollR());
        state.bodyDirty = true;
      }
      if (state.bodyDirty) {
        state.bodyDirty = false;
        const r = drawChatBody(
          bodyCache.ctx,
          {
            date: date(),
            items: state.items,
            scroll: state.scroll.R + state.lift,
            now: ts,
            endY: state.endY,
          },
          photoBodyCache.ctx,
        );
        state.bodyHits = r.hits;
        state.bodyHasPhotos = r.hasPhotos;
        if (r.height !== state.height.R) {
          if (state.height.R && r.height > state.height.R) state.lift += r.height - state.height.R;
          state.height.R = r.height;
          state.scroll.R = Math.min(state.scroll.R, maxScrollR());
          state.bodyDirty = true;
          pages.recto.dirty = true;
        }
        if (r.busy) {
          state.bodyDirty = true;
          pages.recto.dirty = true;
        }
      }
      // Blit cached conversation ink and photo plates, then draw only the writing area + pending tray + seal
      const rctx = pages.recto.ctx;
      rctx.setTransform(1, 0, 0, 1, 0, 0);
      rctx.clearRect(0, 0, W, H);
      rctx.drawImage(bodyCache.c, 0, 0);
      rctx.scale(W / PAGE.W, H / PAGE.H);
      rctx.textBaseline = 'alphabetic';
      rctx.textAlign = 'left';
      rctx.globalAlpha = 1;

      const pctx = pages.photos.ctx;
      pctx.setTransform(1, 0, 0, 1, 0, 0);
      pctx.clearRect(0, 0, W, H);
      if (state.bodyHasPhotos) pctx.drawImage(photoBodyCache.c, 0, 0);
      pctx.scale(W / PAGE.W, H / PAGE.H);
      pctx.textBaseline = 'alphabetic';
      pctx.textAlign = 'left';
      pctx.globalAlpha = 1;

      const foot = drawWritingArea(
        rctx,
        {
          draft: state.draft,
          caret: state.caret,
          stamp: !!state.stamp,
          seal: state.stamp && state.sealA > 0 ? { img: state.stamp, a: state.sealA } : null,
          pending: state.pending,
        },
        pctx,
      );
      state.footHits = foot.hits;
      const showPhotos = state.shown && state.leaf <= 0 && (state.bodyHasPhotos || foot.hasPhotos);
      photoSurf.show = showPhotos;
      if (showPhotos) surfaces.fill(pages.photos.tex, pages.photos.c);
      surfaces.fill(pages.recto.tex, pages.recto.c);
      chapel.changed();
    }
    if (pages.verso.dirty) {
      pages.verso.dirty = false;
      const r = drawVerso(pages.verso.ctx, state.briefing, state.scroll.L);
      state.height.L = r.height;
      surfaces.fill(pages.verso.tex, pages.verso.c);
      chapel.changed();
    }
    if (pages.table.dirty) {
      pages.table.dirty = false;
      const r = drawTable(pages.table.ctx, { groups: state.table, scroll: state.scroll.T });
      state.height.T = r.height;
      surfaces.fill(pages.table.tex, pages.table.c);
      chapel.changed();
    }
    if (again || pages.recto.dirty || pages.verso.dirty || pages.table.dirty) wake();
  }

  return {
    mesh,
    /** The conversation, oldest first. @param {Item[]} items */
    setChat(items) {
      state.items = items;
      state.bodyDirty = true;
      pages.recto.dirty = true;
      wake();
    },
    /** Forces a chat-body redraw when an attachment photo, waveform, or upload ring updates. */
    touchChat() {
      state.bodyDirty = true;
      pages.recto.dirty = true;
      wake();
    },
    /** Pending attachments picked for the next message. @param {BookAttachment[]} list */
    setPending(list) {
      state.pending = list;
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
    /** The wax-seal stamp lies by the page, with its seal's picture (stamp.js). @param {CanvasImageSource} img */
    setStamp(img) {
      state.stamp = img;
      pages.recto.dirty = true;
      wake();
    },
    /** The stamp has made its seal at the line's end (true), or the next words are begun and it goes (false).
     * @param {boolean} v */
    sealed(v) {
      if (v === state.sealOn && (!v || state.sealA === 1)) return;
      state.sealOn = v;
      if (v) state.sealA = 1;
      pages.recto.dirty = true;
      wake();
    },
    /** @param {Briefing | null} b */
    setBriefing(b) {
      state.briefing = b;
      state.scroll.L = Math.min(state.scroll.L, maxScrollL());
      pages.verso.dirty = true;
      wake();
    },
    /** @param {TableGroup[]} groups */
    setTable(groups) {
      state.table = groups;
      state.scroll.T = Math.min(state.scroll.T, maxScrollT());
      pages.table.dirty = true;
      wake();
    },
    /** Scrolls a page by pu; returns whether it moved. @param {number} d @param {'R' | 'L' | 'T'} [p] */
    scrollBy(d, p = 'R') {
      state.vel[p] = 0;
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
    /** Current scroll offset of a page in pu. @param {'R' | 'L' | 'T'} p */
    scrollOf(p) {
      return state.scroll[p];
    },
    /** Back to the newest line. */
    toEnd() {
      state.vel.R = 0;
      if (!state.scroll.R) return;
      state.lift += state.scroll.R;
      state.scroll.R = 0;
      state.bodyDirty = true;
      pages.recto.dirty = true;
      wake();
    },
    /** The leaf's progress in a turn (0 lying on the right, 0.55 held up), or -1 when still. @param {number} t */
    leaf(t) {
      state.leaf = t;
      const up = t > 0;
      surfaces.setLeaf(up ? pages.recto.tex : null, up ? t : -1);
      recto.tex = up ? pages.table.tex : pages.recto.tex;
      photoSurf.show =
        state.shown && !up && (state.bodyHasPhotos || state.pending.some((a) => a.type.startsWith('image/')));
      chapel.changed();
    },
    /** Where a screen point is on a page (CSS pixels in, page units out). @param {number} x @param {number} y */
    hit(x, y) {
      const r = pageAt(mesh.recto, chapel.toScreen, x, y);
      if (r) return { page: state.leaf > 0 ? 'table' : 'recto', ...r };
      const l = pageAt(mesh.verso, chapel.toScreen, x, y);
      return l ? { page: 'verso', ...l } : null;
    },
    /** Interactive attachment, pending-remove, attach pin, or draft region under (x, y) in pu on recto.
     * @param {number} x @param {number} y */
    hitTarget(x, y) {
      for (const h of [...state.footHits, ...state.bodyHits]) {
        if (x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1) return h;
      }
      return null;
    },
    /** Character offset in the current draft closest to (x, y) in pu. @param {number} x @param {number} y */
    charAt(x, y) {
      return draftCharAt(pages.recto.ctx, state.draft, x, y);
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
      photoSurf.show =
        v && state.leaf <= 0 && (state.bodyHasPhotos || state.pending.some((a) => a.type.startsWith('image/')));
      chapel.changed();
    },
    destroy() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

/** @typedef {ReturnType<typeof createBookView>} BookView */
