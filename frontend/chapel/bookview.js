// @ts-check
// The Book of Hours on the desk, live: its two pages are ink the phone writes (book.js) multiplied over the
// rendered paper, on the book's own mesh, so they are there from every view: small on the desk from home,
// filling the phone at the reading desk. The conversation is on the right-hand page, the Briefing on the
// left; when the leaf turns, the conversation goes up with it and the Table is on the page beneath.

import { drawChat, drawTable, drawVerso, END_Y, PAGE, SCROLL_TOP } from './book.js';

/** @typedef {import('./surfaces.js').MeshDef} MeshDef */
/** @typedef {import('./book.js').Item} Item */
/** @typedef {import('./book.js').Briefing} Briefing */
/** @typedef {import('./book.js').TableGroup} TableGroup */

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
 * Where a screen point falls on a mesh, as its texture coordinates, or null: the mesh's points are put on
 * the screen and the point is found in one of its triangles. With `slack`, a point that far outside a triangle
 * (in its own measure: 0.1 is a tenth of the way across it) still counts, its coordinates carried on past the
 * mesh's edge. @param {MeshDef} def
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
 *   scale: the pages' canvases against page units (1: 1400 x 1960, about one canvas pixel to a screen
 *   pixel at the reading desk)
 */
export function createBookView({ chapel, book, scale = 1, date = () => new Date() }) {
  const { surfaces } = chapel;
  const mesh = splitSpread(book);
  const W = Math.round(PAGE.W * scale);
  const H = Math.round(PAGE.H * scale);
  const page = () => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d canvas');
    return { c, ctx, tex: surfaces.canvasTexture(), dirty: true };
  };
  const pages = { verso: page(), recto: page(), table: page() };
  const verso = surfaces.add(mesh.verso, pages.verso.tex, 'multiply', { order: 4 });
  const recto = surfaces.add(mesh.recto, pages.recto.tex, 'multiply', { order: 4 });

  const state = {
    /** @type {Item[]} */
    items: [],
    draft: '',
    /** where the owner writes in the draft (a character), or -1 while they do not */
    caret: -1,
    /** pu the conversation is moved down by the reader (older turns) */
    scroll: 0,
    /** pu it is moved down while a new line settles in (eases to 0) */
    lift: 0,
    height: 0,
    /** @type {Briefing | null} */
    briefing: null,
    /** @type {TableGroup[]} */
    table: [],
    leaf: -1,
    /** the wax-seal stamp lies by the page (its seal's picture), or null: the line's end has a seal drawn
     * @type {CanvasImageSource | null} */
    stamp: null,
    /** how much of the seal the stamp laid shows (1 when made; it goes as the next words are written) */
    sealA: 0,
    sealOn: false,
  };

  let raf = 0;
  let lastChat = 0;
  let lastT = performance.now();
  /** nothing is drawn while the room is covered; what changed meanwhile is drawn after */
  let paused = false;
  /** ms between two drawings of the conversation while the pen moves */
  let every = 48;
  const wake = () => {
    if (!raf && !paused) raf = requestAnimationFrame(tick);
  };
  /** @param {number} ts */
  function tick(ts) {
    raf = 0;
    if (paused) return;
    const dt = Math.min(0.1, (ts - lastT) / 1000);
    lastT = ts;
    let again = false;
    if (!state.sealOn && state.sealA > 0) {
      state.sealA = Math.max(0, state.sealA - dt / SEAL_GOES);
      pages.recto.dirty = true;
      again = true;
    }
    if (Math.abs(state.lift) > 0.3) {
      state.lift *= Math.exp(-9 * dt);
      pages.recto.dirty = true;
      again = true;
    } else if (state.lift) {
      state.lift = 0;
      pages.recto.dirty = true;
    }
    // the conversation redraws at most twenty times a second while the pen moves (open; less from across the room)
    if (pages.recto.dirty && ts - lastChat >= every) {
      lastChat = ts;
      pages.recto.dirty = false;
      const r = drawChat(pages.recto.ctx, {
        date: date(),
        items: state.items,
        draft: state.draft,
        caret: state.caret,
        scroll: state.scroll + state.lift,
        now: ts,
        stamp: !!state.stamp,
        seal: state.stamp && state.sealA > 0 ? { img: state.stamp, a: state.sealA } : null,
      });
      if (r.height !== state.height) {
        // a new line: the conversation rises to make room, smoothly
        if (state.height && r.height > state.height) state.lift += r.height - state.height;
        state.height = r.height;
        state.scroll = Math.min(state.scroll, maxScroll());
        pages.recto.dirty = true;
      }
      if (r.busy) pages.recto.dirty = true;
      surfaces.fill(pages.recto.tex, pages.recto.c);
      chapel.changed();
    }
    if (pages.verso.dirty) {
      pages.verso.dirty = false;
      drawVerso(pages.verso.ctx, state.briefing);
      surfaces.fill(pages.verso.tex, pages.verso.c);
      chapel.changed();
    }
    if (pages.table.dirty) {
      pages.table.dirty = false;
      drawTable(pages.table.ctx, { groups: state.table });
      surfaces.fill(pages.table.tex, pages.table.c);
      chapel.changed();
    }
    if (again || pages.recto.dirty || pages.verso.dirty || pages.table.dirty) wake();
  }
  const maxScroll = () => Math.max(0, state.height - (END_Y - SCROLL_TOP) + 60);

  return {
    mesh,
    /** The conversation, oldest first; a reply with `start` is written from then. @param {Item[]} items */
    setChat(items) {
      state.items = items;
      pages.recto.dirty = true;
      wake();
    },
    /** What the asker is writing, shown on the writing line, and where the pen is in it while they write (-1:
     * they do not). @param {string} s @param {number} [caret] */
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
      pages.verso.dirty = true;
      wake();
    },
    /** @param {TableGroup[]} groups */
    setTable(groups) {
      state.table = groups;
      pages.table.dirty = true;
      wake();
    },
    /** Scrolls the conversation by pu (down shows older turns); returns whether it moved. @param {number} d */
    scrollBy(d) {
      const s = Math.max(0, Math.min(maxScroll(), state.scroll + d));
      if (s === state.scroll) return false;
      state.scroll = s;
      pages.recto.dirty = true;
      wake();
      return true;
    },
    /** Back to the newest line. */
    toEnd() {
      if (!state.scroll) return;
      state.lift += state.scroll;
      state.scroll = 0;
      pages.recto.dirty = true;
      wake();
    },
    /** The leaf's progress in a turn (0 lying on the right, 0.55 held up), or -1 when it lies still: the
     * conversation goes up with it and the Table is on the page beneath. @param {number} t */
    leaf(t) {
      state.leaf = t;
      const up = t > 0;
      surfaces.setLeaf(up ? pages.recto.tex : null, up ? t : -1);
      recto.tex = up ? pages.table.tex : pages.recto.tex;
      chapel.changed();
    },
    /** Where a screen point is on a page (CSS pixels in, page units out). @param {number} x @param {number} y */
    hit(x, y) {
      const r = pageAt(mesh.recto, chapel.toScreen, x, y);
      if (r) return { page: state.leaf > 0 ? 'table' : 'recto', ...r };
      const l = pageAt(mesh.verso, chapel.toScreen, x, y);
      return l ? { page: 'verso', ...l } : null;
    },
    /** Draws nothing while the room is covered (`true`); what changed meanwhile is drawn once it shows.
     * @param {boolean} v */
    pause(v) {
      if (v === paused) return;
      paused = v;
      if (paused) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else wake();
    },
    /** The least time between two drawings of the conversation (ms): 48 with the book open, more from afar.
     * @param {number} ms */
    rate(ms) {
      every = ms;
    },
    /** Shows or hides the ink (an app over the room, say). @param {boolean} v */
    show(v) {
      verso.show = v;
      recto.show = v;
      chapel.changed();
    },
    destroy() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

/** @typedef {ReturnType<typeof createBookView>} BookView */
