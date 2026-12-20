// @ts-check
// The Book of Hours on the desk, live: its two pages are ink the phone writes (book.js) multiplied over the
// rendered paper, plus a lazily allocated paired 'over' layer for tipped-in colour photographic plates (lit by
// the desk candle), so photos stay crisp and true-to-colour while text-only conversations keep GPU memory light.
// While open flat, mipmaps are skipped on hot keystrokes/scrolls and refreshed once when returning to the room.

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
export function createBookView({ chapel, book, scale = 0.72, date = () => new Date() }) {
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
  const bodyCache = makeCanvas();
  const deskGroup = GROUPS.findIndex((g) => g.name === 'desk');
  const verso = surfaces.add(mesh.verso, pages.verso.tex, 'multiply', { order: 4 });
  const recto = surfaces.add(mesh.recto, pages.recto.tex, 'multiply', { order: 4 });

  // Lazily allocated tipped-in colour photo layer (zero RAM/VRAM cost when no images are in today's chat)
  /** @type {{ c: HTMLCanvasElement, ctx: CanvasRenderingContext2D, tex: WebGLTexture, body: { c: HTMLCanvasElement, ctx: CanvasRenderingContext2D }, surf: ReturnType<typeof surfaces.add>, drawn: boolean } | null} */
  let photoLayer = null;
  const ensurePhotos = () => {
    if (photoLayer) return photoLayer;
    const main = makeCanvas();
    const body = makeCanvas();
    const tex = surfaces.canvasTexture();
    const surf = surfaces.add(mesh.recto, tex, 'over', {
      order: 4.5,
      ...(deskGroup >= 0 ? { lit: { group: deskGroup, share: 0.55 } } : {}),
    });
    surf.show = false;
    photoLayer = { ...main, tex, body, surf, drawn: false };
    return photoLayer;
  };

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
    photoDirty: false,
    /** @type {PageHit[]} */
    bodyHits: [],
    /** @type {PageHit[]} */
    footHits: [],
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
    find: '',
    findIndex: -1,
    /** which occurrence of the query in the found item is the current one (from 0) */
    findN: 0,
    /** @type {'idle' | 'listening' | 'finishing'} */
    voice: 'idle',
    playingPick: '',
    /** The owner's settings the page honours (th/pref.js words by key) and reduced motion; see ChatEnv. */
    /** @type {Record<string, any>} */
    prefs: {},
    motion: false,
    /** The page's UI state (setPageState), namespaced by area: the painters' env.state. A new object at each change.
     * @type {Record<string, any>} */
    pageState: {},
    /** a reply came in below while the owner was reading back (scroll > 0); cleared at the newest line */
    newBelow: false,
  };

  let raf = 0;
  let lastChat = 0;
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

  /** @param {'R' | 'L' | 'T'} [p] */
  const glidingNow = (p) => (p ? Math.abs(state.vel[p]) > 8 : Object.values(state.vel).some((v) => Math.abs(v) > 8));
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
      if (!s) state.newBelow = false;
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

    const mips = !state.live;

    // Recto: cached scrolled conversation + fast keystroke foot overlay
    if (pages.recto.dirty && ts - lastChat >= every) {
      lastChat = ts;
      pages.recto.dirty = false;
      const nextEndY = chatEndY(bodyCache.ctx, state.draft, state.pending.length, {
        about: state.about,
        hint: state.hint,
      });
      if (nextEndY !== state.endY) {
        state.endY = nextEndY;
        state.scroll.R = Math.min(state.scroll.R, maxScrollR());
        state.bodyDirty = true;
      }
      const needPhotos = anyImages();
      const pl = needPhotos ? ensurePhotos() : photoLayer;
      let uploadPhoto = state.photoDirty;
      state.photoDirty = false;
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
            otr: state.otr,
            status: state.status,
            find: state.find,
            findIndex: state.findIndex,
            findN: state.findN,
            playingPick: state.playingPick,
            state: state.pageState,
            prefs: state.prefs,
            motion: state.motion,
          },
          pl ? pl.body.ctx : null,
        );
        state.bodyHits = r.hits;
        state.itemTops = r.itemTops;
        if (r.hasPhotos || state.bodyHasPhotos) uploadPhoto = true;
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

      const rc = ensure(pages.recto);
      rc.ctx.setTransform(1, 0, 0, 1, 0, 0);
      rc.ctx.clearRect(0, 0, W, H);
      rc.ctx.drawImage(bodyCache.c, 0, 0);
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
          stamp: !!state.stamp,
          seal: state.stamp && state.sealA > 0 ? { img: state.stamp, a: state.sealA } : null,
          pending: state.pending,
          otr: state.otr,
          about: state.about,
          hint: state.hint,
          voice: state.voice,
          findActive: Boolean(state.find),
          state: state.pageState,
          prefs: state.prefs,
          motion: state.motion,
        },
        pl && uploadPhoto ? pl.ctx : null,
      );
      state.footHits = foot.hits;
      const showPhotos = state.shown && state.leaf <= 0 && (state.bodyHasPhotos || foot.hasPhotos);
      if (pl) {
        pl.surf.show = showPhotos;
        if (showPhotos && uploadPhoto) {
          surfaces.fill(pl.tex, pl.c, mips);
          pl.drawn = true;
        }
      }
      surfaces.fill(pages.recto.tex, rc.c, mips);
      pages.recto.drawn = true;
      chapel.changed();
    }
    if (pages.verso.dirty) {
      pages.verso.dirty = false;
      const vc = ensure(pages.verso);
      const r = drawVerso(vc.ctx, state.briefing, state.scroll.L);
      state.height.L = r.height;
      surfaces.fill(pages.verso.tex, vc.c, mips);
      pages.verso.drawn = true;
      chapel.changed();
    }
    if (pages.table.dirty) {
      pages.table.dirty = false;
      const tc = ensure(pages.table);
      const r = drawTable(tc.ctx, { groups: state.table, scroll: state.scroll.T });
      state.height.T = r.height;
      surfaces.fill(pages.table.tex, tc.c, mips);
      pages.table.drawn = true;
      chapel.changed();
    }
    if (again || pages.recto.dirty || pages.verso.dirty || pages.table.dirty) wake();
  }

  return {
    mesh,
    /** Toggles live reading mode: skips mipmap generation on hot updates and restores mipmaps when leaving.
     * @param {boolean} v */
    setLive(v) {
      if (v === state.live) return;
      state.live = v;
      if (!v && typeof surfaces.refreshMips === 'function') {
        if (pages.recto.drawn) surfaces.refreshMips(pages.recto.tex);
        if (pages.verso.drawn) surfaces.refreshMips(pages.verso.tex);
        if (pages.table.drawn) surfaces.refreshMips(pages.table.tex);
        if (photoLayer?.drawn) surfaces.refreshMips(photoLayer.tex);
        chapel.changed();
      }
    },
    /** Updates page chrome & interactive metadata (OTR, status banner, quote strip, command hint, find, voice, music
     * pick, the owner's settings and reduced motion).
     * @param {Partial<{ otr: boolean, status: { kind: string, text: string } | null, about: string, hint: string,
     *   find: string, findIndex: number, findN: number, voice: 'idle' | 'listening' | 'finishing',
     *   playingPick: string, prefs: Record<string, any>, motion: boolean }>} patch */
    setMeta(patch) {
      let bodyChanged = false;
      let footChanged = false;
      if (patch.otr !== undefined && patch.otr !== state.otr) {
        state.otr = patch.otr;
        bodyChanged = true;
        footChanged = true;
      }
      if (patch.status !== undefined) {
        const same = patch.status?.kind === state.status?.kind && patch.status?.text === state.status?.text;
        if (!same) {
          state.status = patch.status;
          bodyChanged = true;
        }
      }
      if (patch.about !== undefined && patch.about !== state.about) {
        state.about = patch.about;
        footChanged = true;
      }
      if (patch.hint !== undefined && patch.hint !== state.hint) {
        state.hint = patch.hint;
        footChanged = true;
      }
      if (patch.find !== undefined && patch.find !== state.find) {
        state.find = patch.find;
        bodyChanged = true;
        footChanged = true;
      }
      if (patch.findIndex !== undefined && patch.findIndex !== state.findIndex) {
        state.findIndex = patch.findIndex;
        bodyChanged = true;
      }
      if (patch.findN !== undefined && patch.findN !== state.findN) {
        state.findN = patch.findN;
        bodyChanged = true;
      }
      if (patch.prefs !== undefined && JSON.stringify(patch.prefs) !== JSON.stringify(state.prefs)) {
        state.prefs = patch.prefs;
        bodyChanged = true;
        footChanged = true;
      }
      if (patch.motion !== undefined && patch.motion !== state.motion) {
        state.motion = patch.motion;
        bodyChanged = true;
        footChanged = true;
      }
      if (patch.voice !== undefined && patch.voice !== state.voice) {
        state.voice = patch.voice;
        footChanged = true;
      }
      if (patch.playingPick !== undefined && patch.playingPick !== state.playingPick) {
        state.playingPick = patch.playingPick;
        bodyChanged = true;
      }
      if (bodyChanged) state.bodyDirty = true;
      if (bodyChanged || footChanged) {
        pages.recto.dirty = true;
        wake();
      }
    },
    /**
     * Merges `patch` into the page's UI state (env.state for every painter of the recto, body and foot): a key set to
     * undefined is removed. Keys are namespaced by area (actions*, code*, chart*, memo*, find*, ...). The state is a
     * new object after each change, and the page is drawn again only when something changed.
     * @param {Record<string, any>} patch
     */
    setPageState(patch) {
      const next = { ...state.pageState };
      let changed = false;
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) {
          if (Object.hasOwn(next, k)) {
            delete next[k];
            changed = true;
          }
        } else if (next[k] !== v) {
          next[k] = v;
          changed = true;
        }
      }
      if (!changed) return;
      state.pageState = next;
      state.bodyDirty = true;
      pages.recto.dirty = true;
      wake();
    },
    /** The page's UI state as last set (read it; change it only through setPageState). */
    pageState() {
      return state.pageState;
    },
    /** Scrolls the conversation so item `index` sits comfortably in view. @param {number} index */
    scrollToItem(index) {
      const top = state.itemTops.find((t) => t.index === index);
      if (!top) return;
      state.vel.R = 0;
      const midOffset = (state.endY - SCROLL_TOP) * 0.42;
      const target = Math.max(0, Math.min(maxScrollR(), state.height.R - top.y - midOffset));
      if (Math.abs(target - state.scroll.R) < 2) return;
      state.scroll.R = target;
      state.bodyDirty = true;
      pages.recto.dirty = true;
      wake();
    },
    /** The conversation, oldest first. @param {Item[]} items */
    setChat(items) {
      if (state.scroll.R > 0 && items.length > state.items.length) state.newBelow = true;
      state.items = items;
      state.bodyDirty = true;
      pages.recto.dirty = true;
      wake();
    },
    /** Forces a chat-body redraw when an attachment photo, waveform, or upload ring updates. */
    touchChat() {
      state.bodyDirty = true;
      state.photoDirty = true;
      pages.recto.dirty = true;
      wake();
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
    /** Whether a reply came in below while the owner was reading back (for the foot's "a new reply" catchword). */
    newBelow() {
      return state.newBelow;
    },
    /** Whether a page is still gliding from a fling. @param {'R' | 'L' | 'T'} [p] all pages when left out */
    gliding(p) {
      return glidingNow(p);
    },
    /** Stops a glide (a touch on a gliding page holds it); returns whether one was stopped.
     * @param {'R' | 'L' | 'T'} [p] all pages when left out */
    stopGlide(p) {
      const was = glidingNow(p);
      for (const k of /** @type {const} */ (['R', 'L', 'T'])) if (!p || p === k) state.vel[k] = 0;
      return was;
    },
    /** Page units per CSS pixel down the page at a screen point (how far the page moves under a finger there), or
     * null off the pages. @param {number} x @param {number} y CSS pixels */
    puPerPx(x, y) {
      const a = pageAt(mesh.recto, chapel.toScreen, x, y) ?? pageAt(mesh.verso, chapel.toScreen, x, y);
      const b = pageAt(mesh.recto, chapel.toScreen, x, y + 1) ?? pageAt(mesh.verso, chapel.toScreen, x, y + 1);
      return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : null;
    },
    /** Back to the newest line. */
    toEnd() {
      state.newBelow = false;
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
      if (photoLayer) {
        photoLayer.surf.show =
          state.shown && !up && (state.bodyHasPhotos || state.pending.some((a) => a.type.startsWith('image/')));
      }
      chapel.changed();
    },
    /** Where a screen point is on a page (CSS pixels in, page units out). @param {number} x @param {number} y */
    hit(x, y) {
      const r = pageAt(mesh.recto, chapel.toScreen, x, y);
      if (r) return { page: state.leaf > 0 ? 'table' : 'recto', ...r };
      const l = pageAt(mesh.verso, chapel.toScreen, x, y);
      return l ? { page: 'verso', ...l } : null;
    },
    /** Interactive control, inline button, attachment, draft, or reply region under (x, y) in pu on recto.
     * Explicit foot buttons & inline actions take priority over draft and reply body hits.
     * @param {number} x @param {number} y */
    hitTarget(x, y) {
      /** @type {PageHit | null} */
      let fallback = null;
      for (const h of [...state.footHits, ...state.bodyHits]) {
        if (x < h.x0 || x > h.x1 || y < h.y0 || y > h.y1) continue;
        if (h.kind !== 'draft' && h.kind !== 'reply') return h;
        if (!fallback || (fallback.kind === 'reply' && h.kind === 'draft')) fallback = h;
      }
      return fallback;
    },
    /** Character offset in the current draft closest to (x, y) in pu. @param {number} x @param {number} y */
    charAt(x, y) {
      const rc = ensure(pages.recto);
      return draftCharAt(rc.ctx, state.draft, x, y);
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
      if (photoLayer) {
        photoLayer.surf.show =
          v && state.leaf <= 0 && (state.bodyHasPhotos || state.pending.some((a) => a.type.startsWith('image/')));
      }
      chapel.changed();
    },
    destroy() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

/** @typedef {ReturnType<typeof createBookView>} BookView */
