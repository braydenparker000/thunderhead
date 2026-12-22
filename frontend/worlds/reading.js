// @ts-check
// The book lying open in the library is the one being read in Study: its name, who wrote it and how far one has come,
// written on the left-hand page of the book there. Which book that is, the library's list says (the newest place in
// it, or a newer one this phone keeps); the last answer is kept with Study's own things, so that it is there offline
// and goes when they do. A finger held on it opens Study at that page.

import { fontOf, HANDS, headRule, line, loadFaces, roman, widthOf } from './book.js';

const PAGE = { W: 720, H: 980 };
/** The bare vellum within the leaf's old border. */
const BARE = { x0: 0.235 * PAGE.W, x1: 0.85 * PAGE.W, y0: 0.07 * PAGE.H, y1: 0.73 * PAGE.H };
const KEY = 'worlds:reading';
/** @typedef {{ id: string, title: string, author: string, page: number, pages: number }} Reading */
/** @typedef {import('../../shared/contract/library.ts').Book} Book */
/** @typedef {{ pdf_page: number, at: number }} At */

/**
 * The one being read, of all the library's.
 * @param {Pick<Book, 'id' | 'title' | 'author' | 'state' | 'pdf_pages' | 'position'>[]} books
 * @param {Record<string, At | undefined>} here the places this phone keeps, by book
 * @returns {Reading | null}
 */
export function newest(books, here = {}) {
  let best = null;
  let when = 0;
  for (const b of books) {
    if (b.state !== 'ready') continue;
    const mine = here[b.id];
    const at = mine && mine.at > (b.position?.at ?? 0) ? mine : b.position;
    if (!at || at.at <= when) continue;
    when = at.at;
    best = { id: b.id, title: b.title, author: b.author ?? '', page: at.pdf_page, pages: b.pdf_pages ?? 0 };
  }
  return best;
}

/** A name set in lines no wider than there is room for, the last cut short if it must be.
 * @param {(s: string) => number} wide @param {string} text @param {number} room @param {number} most lines */
export function broken(wide, text, room, most) {
  /** @type {string[]} */
  const out = [];
  let now = '';
  for (const w of text.trim().split(/\s+/)) {
    const more = now ? `${now} ${w}` : w;
    if (!now || wide(more) <= room) now = more;
    else {
      out.push(now);
      now = w;
    }
  }
  if (now) out.push(now);
  const cut = out.length > most;
  const kept = out.slice(0, most);
  const last = kept.length - 1;
  for (const [i, l] of kept.entries()) {
    let s = l;
    const dots = cut && i === last ? '…' : '';
    while (s.length > 1 && wide(s + dots) > room) s = s.slice(0, -1).trimEnd();
    kept[i] = s === l ? s + dots : `${s}…`;
  }
  return kept;
}

/** @param {CanvasRenderingContext2D} ctx @param {Reading} r */
export function drawReading(ctx, r) {
  const { x0, x1, y0, y1 } = BARE;
  const mid = (x0 + x1) / 2;
  const room = x1 - x0;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#fff'; // under 'multiply' white is bare vellum
  ctx.fillRect(0, 0, PAGE.W, PAGE.H);
  // the name as large as it goes in four lines
  let hand = HANDS.head;
  /** @type {string[]} */
  let lines = [];
  for (const size of [92, 82, 72, 62, 54]) {
    hand = { ...HANDS.head, size, ink: 'sepia' };
    ctx.font = fontOf(hand);
    lines = broken((s) => widthOf(ctx, hand, s), r.title, room, 4);
    if (lines.length < 4 && !lines.some((l) => l.endsWith('…'))) break;
  }
  const lead = hand.size * 1.08;
  const tall = lines.length * lead + (r.author ? 74 : 0) + 120;
  let y = y0 + Math.max(0, (y1 - y0 - tall) / 2) + hand.size * 0.8;
  for (const l of lines) {
    line(ctx, hand, l, mid, y, { align: 'center' });
    y += lead;
  }
  if (r.author) {
    const by = { ...HANDS.red, size: 44 };
    line(ctx, by, broken((s) => widthOf(ctx, by, s), r.author, room, 1)[0], mid, y + 12, { align: 'center' });
    y += 74;
  }
  headRule(ctx, x0 + room * 0.16, x1 - room * 0.16, y);
  const far = r.pages > 1 ? `leaf ${roman(r.page)} of ${roman(r.pages)}` : `leaf ${roman(r.page)}`;
  const small = { ...HANDS.italic, size: 40 };
  const say = widthOf(ctx, small, far) > room ? `leaf ${r.page}${r.pages > 1 ? ` of ${r.pages}` : ''}` : far;
  line(ctx, small, say, mid, y + 62, { align: 'center' });
}

/**
 * What is being read, on the library's open book.
 * @param {{ space: import('./space.js').Space }} o
 */
export function createReading({ space }) {
  const def = space.look.live.studyL;
  /** @type {Reading | null} */
  let now = null;
  let gone = false;
  /** @type {import('./surfaces.js').Surface | null} */
  let surf = null;
  /** @type {WebGLTexture | null} */
  let tex = null;

  /** @param {Reading | null} r */
  async function lay(r) {
    if (gone || !r || (now && r.id === now.id && r.page === now.page && r.title === now.title)) return;
    now = r;
    if (!def) return;
    await loadFaces();
    if (gone) return;
    const c = document.createElement('canvas');
    c.width = PAGE.W;
    c.height = PAGE.H;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    drawReading(ctx, r);
    tex ??= space.surfaces.canvasTexture();
    space.surfaces.fill(tex, c);
    surf ??= space.surfaces.add(def, tex, 'multiply', { order: 1, at: ['books'] });
    space.changed();
  }

  return {
    /** The book open there. */
    get book() {
      return now;
    },
    /** Shows the one last known, then asks the library. */
    async begin() {
      const { kv } = await import('/th/idb.js');
      const kept = kv('th-study');
      await lay((await kept.get(KEY).catch(() => null)) ?? null);
      const { api, signedIn } = await import('/th/client.js');
      /** @type {{ items: Book[] }} */
      const { items } = await signedIn((/** @type {string} */ token) => api.call('/v1/library/books', { token }));
      /** @type {Record<string, At | undefined>} */
      const here = {};
      for (const b of items) here[b.id] = await kept.get(`place:${b.id}`).catch(() => undefined);
      const r = newest(items, here);
      if (!r || gone) return;
      await lay(r);
      await kept.set(KEY, r).catch(() => {});
    },
    destroy() {
      gone = true;
      if (surf) surf.show = false;
    },
  };
}
/** @typedef {ReturnType<typeof createReading>} ReadingBook */
