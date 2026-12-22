// @ts-check
// The sheet on the organ's music rest: Music's place, and Podcasts' (the owner, 2026-12-21: "music starts in the
// screen like Astra"). A broad leaf of vellum, its painted border rendered, on which the phone writes what plays: the
// cover tipped in, the title and whose it is, how far along, and the keys to work it. A tap on the cover or the title
// opens the app, which grows out of the sheet; with nothing playing the sheet offers both.
// Nothing here keeps or sends what plays.

import { drawPara, loadFaces, setPara } from './book.js';
import { meshUv } from './surfaces.js';

/** The sheet's units, as its picture was painted. */
export const LEAF = { W: 1540, H: 1100 };
/** The clear vellum inside its border. */
const IN = { x0: 214, x1: 1326, y0: 214, y1: 886 };
/** The cover, and the rail that says how far along. */
const COVER = { x: 236, y: 236, side: 432 };
const RAIL = { x0: 256, x1: 1284, y: 726 };
/** The keys under the rail. */
const KEYS = { y: 814, prev: 560, toggle: 770, next: 980, r: 62 };
/** How long a pressed key stays dark (ms). */
const LIT = 200;
const RED = 'rgb(140,31,23)';
const INK = 'rgb(52,42,32)';
const SEPIA = 'rgb(112,84,54)';
const GOLD = 'rgb(190,146,66)';

/** The cover's address, found as the island finds it (th/island/capsule.js). @param {any} m */
function coverOf(m) {
  const meta = m.w.navigator?.mediaSession?.metadata;
  const t = m.kind === 'music' ? m.p.track : null;
  let shown = '';
  try {
    shown = m.w.document.getElementById('player-art')?.currentSrc ?? '';
  } catch {}
  return String(t?.art?.url || meta?.artwork?.[0]?.src || (/^https?:/.test(shown) ? shown : ''));
}
/** A cover's picture, fetched in its app (its worker, its CSP), or as a plain image; null when there is none to be
 * had. @param {any} m @param {string} src @returns {Promise<ImageBitmap | HTMLImageElement | null>} */
async function fetchCover(m, src) {
  const image = async (/** @type {boolean} */ cors) => {
    const i = new Image();
    if (cors) {
      i.crossOrigin = 'anonymous';
      i.referrerPolicy = 'no-referrer';
    }
    i.src = src;
    await i.decode();
    return i;
  };
  try {
    if (src.startsWith('data:image/')) return await image(false);
    const r = await m.w.fetch(src, { referrerPolicy: 'no-referrer' });
    if (r.ok) return await createImageBitmap(await r.blob());
  } catch {}
  return image(true).catch(() => null);
}

/** @typedef {{ kind: 'music' | 'podcasts', title: string, by: string, pos: number, dur: number, playing: boolean }} Playing */

/** What plays now, from the island's player, or null. @param {typeof import('/th/island/island.js')} island
 * @returns {Playing | null} */
export function nowPlaying(island) {
  const m = island.media();
  if (!m) return null;
  /** @type {any} */
  const w = m.w;
  const meta = w.navigator?.mediaSession?.metadata;
  const t = m.kind === 'music' ? m.p.track : null;
  /** @type {HTMLAudioElement | undefined} */
  const a = m.kind === 'music' ? m.p.audio : m.a;
  const title = String(t?.title || meta?.title || '');
  if (!title && !a?.currentSrc) return null;
  return {
    kind: m.kind,
    title,
    by: String(t?.artist || meta?.artist || ''),
    pos: a?.currentTime || 0,
    dur: a && Number.isFinite(a.duration) ? a.duration : 0,
    playing: Boolean(a && !a.paused && !a.ended),
  };
}
/** @param {number} s */
export const clockOf = (s) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const mm = Math.floor(t / 60) % 60;
  return `${h ? `${h}:${String(mm).padStart(2, '0')}` : mm}:${String(t % 60).padStart(2, '0')}`;
};

/** What a point of the sheet does. @param {Playing | null} now @param {number} x @param {number} y
 * @returns {{ kind: 'open', app: 'music' | 'podcasts' } | { kind: 'seek', frac: number } |
 *   { kind: 'prev' | 'toggle' | 'next' } | null} */
export function sheetHit(now, x, y) {
  if (x < IN.x0 - 60 || x > IN.x1 + 60 || y < IN.y0 - 40 || y > IN.y1 + 60) return null;
  if (!now) return { kind: 'open', app: x < LEAF.W / 2 ? 'music' : 'podcasts' };
  if (y > 762) {
    const keys = /** @type {['prev' | 'toggle' | 'next', number][]} */ ([
      ['prev', KEYS.prev],
      ['toggle', KEYS.toggle],
      ['next', KEYS.next],
    ]);
    for (const [kind, at] of keys) if (Math.abs(x - at) < 105) return { kind };
    return { kind: 'open', app: x < LEAF.W / 2 ? 'music' : 'podcasts' };
  }
  if (y > 688 && now.dur) return { kind: 'seek', frac: Math.max(0, Math.min(1, (x - RAIL.x0) / (RAIL.x1 - RAIL.x0))) };
  return { kind: 'open', app: now.kind };
}

/** Writes what plays, or the two apps' names when nothing does.
 * @param {CanvasRenderingContext2D} ctx @param {Playing | null} now
 * @param {{ cover: boolean, lit: string, frac: number | null }} o */
export function drawSheet(ctx, now, o) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, LEAF.W, LEAF.H);
  /** @param {string} text @param {import('./book.js').Hand} hand @param {number} x0 @param {number} x1
   * @param {number} y @param {'left' | 'center' | 'right'} [align] */
  const write = (text, hand, x0, x1, y, align = 'left') => {
    const p = setPara(ctx, [{ text, hand }], x0, x1, { align, seed: text });
    drawPara(ctx, p, y);
    return p;
  };
  const face = (/** @type {string} */ f, /** @type {number} */ size, ink = 'iron', weight = 0.5) => ({
    face: f,
    size,
    ink,
    weight,
    rot: 0.12,
    base: 0.3,
    drift: 0.3,
  });
  const cx = LEAF.W / 2;
  if (!now) {
    write('What shall be played?', face('Hours Rubric', 70, 'red'), IN.x0, IN.x1, 330, 'center');
    staff(ctx, IN.x0 + 40, IN.x1 - 40, 400);
    for (const [name, x, note] of /** @type {[string, number, string][]} */ ([
      ['Music', (IN.x0 + cx) / 2, 'songs and lists'],
      ['Podcasts', (IN.x1 + cx) / 2, 'episodes, kept in place'],
    ])) {
      write(name, face('EB Garamond', 118), x - 270, x + 270, 650, 'center');
      write(note, face('Hours Hand', 50, 'sepia'), x - 270, x + 270, 726, 'center');
    }
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, 560);
    ctx.lineTo(cx, 750);
    ctx.stroke();
    return;
  }
  const x0 = o.cover ? COVER.x + COVER.side + 52 : IN.x0 + 40;
  const x1 = IN.x1 - 30;
  if (o.cover) {
    ctx.strokeStyle = SEPIA;
    ctx.lineWidth = 3;
    ctx.strokeRect(COVER.x - 8, COVER.y - 8, COVER.side + 16, COVER.side + 16);
  }
  write(now.kind === 'music' ? 'Music' : 'Podcasts', face('Hours Rubric', 50, 'red'), x0, x1, 276);
  // the title in as large a hand as lets it stand in three lines
  let size = 88;
  let p;
  do {
    p = setPara(ctx, [{ text: now.title || 'Untitled', hand: face('EB Garamond', size) }], x0, x1, {
      lead: size * 1.06,
    });
    size -= 6;
  } while (p.height > 300 && size > 44);
  drawPara(ctx, p, 372);
  if (now.by) write(now.by, face('Hours Hand', 56, 'sepia'), x0, x1, Math.min(650, 372 + p.height + 24));

  // how far along: a ruled line, red as far as it has come, with a little gilt lozenge at the place
  if (now.dur) {
    const f = o.frac ?? now.pos / now.dur;
    const x = RAIL.x0 + (RAIL.x1 - RAIL.x0) * Math.max(0, Math.min(1, f));
    ctx.lineCap = 'round';
    for (const [a, b, ink, w] of /** @type {[number, number, string, number][]} */ ([
      [RAIL.x0, RAIL.x1, 'rgba(112,84,54,.55)', 4],
      [RAIL.x0, x, RED, 8],
    ])) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(a, RAIL.y);
      ctx.lineTo(b, RAIL.y);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(x, RAIL.y);
    ctx.rotate(Math.PI / 4);
    const r = o.frac === null ? 15 : 22;
    ctx.fillStyle = GOLD;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.strokeRect(-r, -r, 2 * r, 2 * r);
    ctx.restore();
    const mono = { face: 'Geist Mono', size: 34, ink: 'sepia' };
    write(clockOf(f * now.dur), mono, RAIL.x0, RAIL.x0 + 300, 790);
    write(clockOf(now.dur), mono, RAIL.x1 - 300, RAIL.x1, 790, 'right');
  }
  const mark = (/** @type {string} */ k) => (o.lit === k ? RED : INK);
  const { y, r } = KEYS;
  skip(ctx, KEYS.prev, y, -1, mark('prev'));
  skip(ctx, KEYS.next, y, 1, mark('next'));
  ctx.strokeStyle = ctx.fillStyle = mark('toggle');
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(KEYS.toggle, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  if (now.playing) {
    ctx.rect(KEYS.toggle - 24, y - 27, 15, 54);
    ctx.rect(KEYS.toggle + 9, y - 27, 15, 54);
  } else {
    ctx.moveTo(KEYS.toggle - 17, y - 31);
    ctx.lineTo(KEYS.toggle + 33, y);
    ctx.lineTo(KEYS.toggle - 17, y + 31);
  }
  ctx.fill();
}
/** A stave with a few notes on it. @param {CanvasRenderingContext2D} ctx @param {number} x0 @param {number} x1
 * @param {number} y */
function staff(ctx, x0, x1, y) {
  ctx.strokeStyle = 'rgba(140,31,23,.75)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    ctx.moveTo(x0, y + i * 24);
    ctx.lineTo(x1, y + i * 24);
  }
  ctx.stroke();
  ctx.fillStyle = INK;
  for (const [i, n] of [2, 3, 3, 4, 5, 4, 3, 2, 3, 1, 2, 3, 4, 3, 2, 2].entries()) {
    const x = x0 + 60 + (i * (x1 - x0 - 120)) / 15;
    ctx.save();
    ctx.translate(x, y + 72 - n * 12);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-10, -10, 20, 20);
    ctx.restore();
  }
}
/** Back or on. @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} d
 * @param {string} ink */
function skip(ctx, x, y, d, ink) {
  ctx.fillStyle = ink;
  ctx.beginPath();
  for (const o of [-26, 6]) {
    const at = x + d * o;
    ctx.moveTo(at, y - 25);
    ctx.lineTo(at + d * 32, y);
    ctx.lineTo(at, y + 25);
    ctx.closePath();
  }
  ctx.rect(d > 0 ? x + 38 : x - 45, y - 25, 7, 50);
  ctx.fill();
}

/**
 * The sheet, live.
 * @param {{ space: import('./space.js').Space, canvas: HTMLCanvasElement, here: () => boolean,
 *   island: typeof import('/th/island/island.js'), open: (app: 'music' | 'podcasts') => void }} o
 */
export function createSheet({ space, canvas, here, island, open }) {
  const def = space.look.live.sheet;
  const { surfaces } = space;
  const c = document.createElement('canvas');
  c.width = LEAF.W;
  c.height = LEAF.H;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const tex = surfaces.canvasTexture();
  surfaces.add(def, tex, 'multiply', { order: 2, at: ['organ'] });
  // the cover is a picture of its own, over the vellum: made when first wanted
  /** @type {{ c: HTMLCanvasElement, tex: WebGLTexture, surf: import('./surfaces.js').Surface } | null} */
  let plate = null;
  const cover = { src: '', img: /** @type {ImageBitmap | HTMLImageElement | null} */ (null) };
  /** @type {Playing | null} */
  let now = null;
  let said = '';
  let lit = '';
  let litOff = 0;
  /** @type {number | null} */
  let frac = null;
  let gone = false;

  /** Tips the cover in, or takes it out. */
  function tipIn() {
    if (!cover.img) {
      if (plate) plate.surf.show = false;
      return;
    }
    if (!plate) {
      const p = document.createElement('canvas');
      p.width = LEAF.W / 2;
      p.height = LEAF.H / 2;
      const t = surfaces.canvasTexture();
      plate = { c: p, tex: t, surf: surfaces.add(def, t, 'over', { order: 2.5, gain: 0.9, at: ['organ'] }) };
    }
    const g = /** @type {CanvasRenderingContext2D} */ (plate.c.getContext('2d'));
    g.clearRect(0, 0, plate.c.width, plate.c.height);
    const [w, h] = [cover.img.width, cover.img.height];
    const side = Math.min(w, h);
    g.imageSmoothingQuality = 'high';
    const { x, y, side: s } = COVER;
    g.drawImage(cover.img, (w - side) / 2, (h - side) / 2, side, side, x / 2, y / 2, s / 2, s / 2);
    // tipped in by its corners, it has aged with the leaf
    g.fillStyle = 'rgba(150,104,48,.1)';
    g.fillRect(x / 2, y / 2, s / 2, s / 2);
    surfaces.fill(plate.tex, plate.c);
    plate.surf.show = true;
  }
  /** @param {any} m */
  function wantCover(m) {
    const src = m && now ? coverOf(m) : '';
    if (src === cover.src) return;
    cover.src = src;
    if (cover.img && 'close' in cover.img) cover.img.close();
    cover.img = null;
    tipIn();
    if (!src) return;
    void fetchCover(m, src).then((img) => {
      if (gone || cover.src !== src) return void (img && 'close' in img && img.close());
      cover.img = img;
      tipIn();
      said = '';
      sheet.update();
    });
  }
  /** @param {number} x @param {number} y CSS px on the canvas */
  const at = (x, y) => {
    const uv = here() ? meshUv(def, space.toScreen, x, y) : null;
    return uv && { x: uv.u * LEAF.W, y: (1 - uv.v) * LEAF.H };
  };
  /** Moves what plays to a share of its length. @param {number} to */
  function seek(to) {
    const m = island.media();
    if (!m || !now?.dur) return;
    const s = Math.min(now.dur - 0.5, Math.max(0, to) * now.dur);
    if (m.kind === 'music') m.p.seek(Math.round(s * 1000));
    else m.a.currentTime = s;
  }

  // a finger along the rail
  let finger = -1;
  /** @type {[string, any][]} */
  const offs = [];
  const on = (/** @type {string} */ type, /** @type {any} */ fn) => {
    canvas.addEventListener(type, fn);
    offs.push([type, fn]);
  };
  const where = (/** @type {PointerEvent} */ e) => {
    const r = canvas.getBoundingClientRect();
    return at(e.clientX - r.left, e.clientY - r.top);
  };
  on('pointermove', (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== finger) return;
    const p = where(e);
    if (!p) return;
    frac = Math.max(0, Math.min(1, (p.x - RAIL.x0) / (RAIL.x1 - RAIL.x0)));
    sheet.update();
  });
  const let_ = (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== finger) return;
    finger = -1;
    if (frac !== null && e.type === 'pointerup') seek(frac);
    frac = null;
    said = '';
    sheet.update();
  };
  on('pointerup', let_);
  on('pointercancel', let_);

  const sheet = {
    /** Reads the player again, and writes what has changed. */
    update() {
      if (gone) return;
      const m = island.media();
      now = nowPlaying(island);
      wantCover(m);
      const near = here();
      const key = now
        ? `${now.kind}|${now.title}|${now.by}|${now.playing}|${near ? Math.floor(now.pos) : ''}|${Math.floor(now.dur)}|${lit}|${frac}|${Boolean(cover.img)}`
        : '-';
      if (key === said) return;
      said = key;
      drawSheet(ctx, now, { cover: Boolean(cover.img), lit, frac });
      surfaces.fill(tex, c, frac === null);
      space.changed();
    },
    /** Whether something plays. */
    playing: () => Boolean(now?.playing),
    /** What plays, or null. */
    get now() {
      return now;
    },
    /** Where the sheet is on the screen, [x, y, width, height, radius] in CSS px, or null when it is out of sight:
     * Music and Podcasts grow out of it and go back into it (th/island's `st.at`). @returns {number[] | null} */
    rect() {
      const pts = def.pos.map((p) => space.toScreen(p));
      if (pts.some((p) => !p.front)) return null;
      const r = canvas.getBoundingClientRect();
      const xs = pts.map((p) => p.x + r.left);
      const ys = pts.map((p) => p.y + r.top);
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
      if (w < 2 || h < 2 || x + w < 0 || y + h < 0 || x > innerWidth || y > innerHeight) return null;
      return [x, y, w, h, Math.min(8, h / 4)];
    },
    /** A finger put down on the rail is the sheet's: it moves the place. @param {PointerEvent} e */
    take(e) {
      const p = where(e);
      const hit = p && now ? sheetHit(now, p.x, p.y) : null;
      if (hit?.kind !== 'seek') return false;
      finger = e.pointerId;
      frac = hit.frac;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {}
      sheet.update();
      return true;
    },
    /** A tap on the canvas (CSS px): whether it was on the sheet. @param {number} x @param {number} y */
    tap(x, y) {
      const p = at(x, y);
      const hit = p && sheetHit(now, p.x, p.y);
      if (!hit) return false;
      if (hit.kind === 'open') open(hit.app);
      else if (hit.kind !== 'seek') {
        if (hit.kind === 'toggle') island.control(now?.playing ? 'pause' : 'play');
        else island.control(hit.kind === 'next' ? 'next' : 'previous');
        lit = hit.kind;
        clearTimeout(litOff);
        litOff = window.setTimeout(() => {
          lit = '';
          sheet.update();
        }, LIT);
        sheet.update();
      }
      return true;
    },
    destroy() {
      gone = true;
      clearTimeout(litOff);
      for (const [type, fn] of offs.splice(0)) canvas.removeEventListener(type, fn);
      if (cover.img && 'close' in cover.img) cover.img.close();
    },
  };
  void loadFaces().then(() => {
    said = '';
    sheet.update();
  });
  return sheet;
}
/** @typedef {ReturnType<typeof createSheet>} Sheet */
