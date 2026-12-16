// @ts-check
// The organ: Music's place, and Podcasts' (the owner, 2026-12-15: "podcasts can be shared by the organ"). The
// gilt band over its pipes says what plays and how far it is; the console's screen shows the same with its three
// keys, which work the player, and its cover. Both read the island's player (th/island), whichever of the two apps
// plays, and say so when nothing does. A tap on the glass works the player and a tap on the band's line moves the
// song or episode there: neither ever opens Music (only the rest of the organ does). Nothing here keeps or sends
// what plays.
import { meshUv } from './bookview.js';
import { drawOLED, OLED_H, OLED_W, oledKey } from './oled.js';

const GOLD = 'rgb(255,196,110)';
const GOLD_DIM = 'rgb(200,150,84)';
const GLOW = 'rgba(255,170,80,0.9)';
const TEXT_W = 1080;
/** The band's canvas, and its line: how far the song is, and where a tap on it moves it to. */
const BAND = { w: 2400, h: 300, x0: 770, x1: 1630, y: 262 };
/** How long a pressed key stays lit, ms. */
const LIT_MS = 220;

/** A surface's quad grown about its middle, `sx` times across and `sy` times up (its uv grows with it), so a tap
 * just off its edge still counts. @param {{ pos: number[][], uv: number[][], idx: number[] }} def
 * @param {number} sx @param {number} sy */
export function grown(def, sx, sy) {
  const at = (/** @type {number} */ u, /** @type {number} */ v) => def.uv.findIndex((q) => q[0] === u && q[1] === v);
  const [a, b, d] = [at(0, 0), at(1, 0), at(0, 1)];
  if (a < 0 || b < 0 || d < 0) return def;
  const A = def.pos[a];
  const U = def.pos[b].map((n, i) => n - A[i]);
  const V = def.pos[d].map((n, i) => n - A[i]);
  return {
    pos: def.uv.map(([u, v]) => A.map((n, i) => n + (0.5 + (u - 0.5) * sx) * U[i] + (0.5 + (v - 0.5) * sy) * V[i])),
    uv: def.uv.map(([u, v]) => [0.5 + (u - 0.5) * sx, 0.5 + (v - 0.5) * sy]),
    idx: def.idx,
  };
}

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

/** A cover's picture, fetched in its app (its worker, its CSP) so that it is the page's own and can be drawn on the
 * glass; null when it cannot be had that way (a host that does not share it, an SVG). @param {any} m @param {string} src
 * @returns {Promise<ImageBitmap | HTMLImageElement | null>} */
async function fetchCover(m, src) {
  try {
    if (src.startsWith('data:image/')) {
      const i = new Image();
      i.src = src;
      await i.decode();
      return i;
    }
    const r = await m.w.fetch(src, { referrerPolicy: 'no-referrer' });
    return r.ok ? await createImageBitmap(await r.blob()) : null;
  } catch {
    return null;
  }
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
  return {
    kind: m.kind,
    title: String(t?.title || meta?.title || ''),
    by: String(t?.artist || meta?.artist || ''),
    pos: a?.currentTime || 0,
    dur: a && Number.isFinite(a.duration) ? a.duration : 0,
    playing: Boolean(a && !a.paused && !a.ended),
  };
}

/** @param {CanvasRenderingContext2D} ctx @param {number} W @param {number} y @param {string} s @param {number} [track] */
export function centerText(ctx, W, y, s, track = 0) {
  if (!track) return void ctx.fillText(s, (W - ctx.measureText(s).width) / 2, y);
  const chars = [...s];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  let x = (W - (widths.reduce((a, b) => a + b, 0) + track * (chars.length - 1))) / 2;
  chars.forEach((ch, i) => {
    ctx.fillText(ch, x, y);
    x += widths[i] + track;
  });
}

/** Sets the largest size up to `px` at which `s` fits `maxW`. @param {CanvasRenderingContext2D} ctx @param {string} s
 * @param {number} px @param {number} weight @param {number} maxW @param {number} [track] */
export function fitFont(ctx, s, px, weight, maxW, track = 0) {
  let size = px;
  for (let i = 0; i < 12; i++) {
    ctx.font = `${weight} ${size}px 'EB Garamond', serif`;
    const w = ctx.measureText(s).width + track * (size / px) * ([...s].length - 1);
    if (w <= maxW) break;
    size *= Math.max(0.6, (maxW / w) * 0.995);
  }
  ctx.font = `${weight} ${size}px 'EB Garamond', serif`;
  return { size, track: track * (size / px) };
}

/** Draws twice: once blurred in `color` for the gilt's glow, then sharp. @param {CanvasRenderingContext2D} ctx
 * @param {() => void} fn @param {string} color @param {number} blur */
export function glowText(ctx, fn, color, blur) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.globalAlpha = 0.55;
  fn();
  ctx.restore();
  fn();
}

/** @param {number} sec */
const clock = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};

/** A canvas of this size. @param {number} w @param {number} h */
export function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, ctx: /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')) };
}

/**
 * The organ's band and screen, drawn into the chapel's live surfaces.
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any, island: typeof import('/th/island/island.js') }} o
 */
export function createOrgan({ chapel, scene, island }) {
  const S = chapel.surfaces;
  const band = { ...canvasOf(BAND.w, BAND.h), tex: S.canvasTexture() };
  S.add(scene.live.organBand, band.tex, 'add', { order: 1 });
  const screen = { ...canvasOf(OLED_W, OLED_H), tex: S.canvasTexture() };
  S.add(scene.live.oled, screen.tex, 'add', { order: 1 });
  // taps: the three panes and a little round them (its mullions count, as the pane beside); the band's line,
  // generous above and below
  const glass = grown(scene.live.oled, 1.04, 1.1);
  const bandArea = grown(scene.live.organBand, 1.04, 1.5);
  /** @type {Playing | null} */
  let now = null;
  let said = '';
  /** the cover on the glass: its address, and its picture once fetched */
  const cover = { src: '', img: /** @type {ImageBitmap | HTMLImageElement | null} */ (null) };
  let lit = /** @type {'' | 'prev' | 'toggle' | 'next'} */ ('');
  let litTimer = 0;

  /** Fetches the cover of what plays when it changes; the glass shows it once it is here. @param {any} m */
  function wantCover(m) {
    const src = m ? coverOf(m) : '';
    if (src === cover.src) return;
    cover.src = src;
    if (cover.img && 'close' in cover.img) cover.img.close();
    cover.img = null;
    if (!src) return;
    fetchCover(m, src).then((img) => {
      if (cover.src !== src) return void (img && 'close' in img && img.close());
      cover.img = img;
      said = ''; // drawn again at the next update
    });
  }

  function drawBand() {
    const { ctx, c } = band;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.textBaseline = 'top';
    const head = now
      ? [now.kind === 'music' ? 'Music' : 'Podcasts', now.by].filter(Boolean).join('  ·  ').toUpperCase()
      : 'MUSIC  ·  PODCASTS';
    const title = now?.title || 'The organ';
    ctx.fillStyle = GOLD_DIM;
    const fs = fitFont(ctx, head, 34, 520, TEXT_W, 9);
    glowText(ctx, () => centerText(ctx, c.width, 34 + (34 - fs.size) / 2, head, fs.track), GLOW, 10);
    ctx.fillStyle = GOLD;
    const ft = fitFont(ctx, title, 118, 430, TEXT_W);
    glowText(ctx, () => centerText(ctx, c.width, 66 + (118 - ft.size) * 0.55, title), GLOW, 22);
    const y = BAND.y;
    if (now && now.dur > 0) {
      const { x0, x1 } = BAND;
      const xp = x0 + (x1 - x0) * Math.min(1, now.pos / now.dur);
      ctx.fillStyle = 'rgb(70,52,30)';
      ctx.fillRect(x0, y - 1.5, x1 - x0, 3);
      ctx.fillStyle = 'rgb(220,170,96)';
      ctx.fillRect(x0, y - 1.5, xp - x0, 3);
      ctx.beginPath();
      ctx.arc(xp, y, 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgb(240,190,110)';
      ctx.fill();
      ctx.font = "500 26px 'EB Garamond', serif";
      ctx.fillStyle = GOLD_DIM;
      ctx.textAlign = 'right';
      ctx.fillText(clock(now.pos), x0 - 18, y - 14);
      ctx.textAlign = 'left';
      ctx.fillText(clock(now.dur), x1 + 18, y - 14);
    }
    if (now && !now.playing) {
      ctx.fillStyle = GOLD_DIM;
      ctx.font = "520 24px 'EB Garamond', serif";
      centerText(ctx, c.width, y + 14, 'PAUSED', 8);
    }
    S.fill(band.tex, c);
    chapel.changed();
  }

  /** @param {number} t seconds, for the level bars */
  function drawScreen(t) {
    const track = now
      ? { title: now.title || (now.kind === 'music' ? 'Music' : 'Podcasts'), sub: now.by, kind: now.kind.toUpperCase() }
      : { title: 'Nothing playing', sub: 'Tap the organ for Music, or hold for Podcasts', kind: '' };
    const media = { playing: !!now?.playing, pos: now?.pos ?? 0, dur: now?.dur ?? 0 };
    drawOLED(screen.ctx, track, media, t, now ? cover.img : null, lit);
    S.fill(screen.tex, screen.c);
    chapel.changed();
  }

  const organ = {
    /** Reads the player again and redraws what changed (the band at most each second, as its time moves);
     * `bars` redraws the screen anyway, for its moving level bars. */
    update(t = performance.now() / 1000, bars = false) {
      const m = island.media();
      now = nowPlaying(island);
      wantCover(m);
      const key = now
        ? `${now.kind}|${now.title}|${now.by}|${now.playing}|${Math.floor(now.pos)}|${Math.floor(now.dur)}`
        : '-';
      if (key !== said) {
        said = key;
        drawBand();
        drawScreen(t);
      } else if (bars && now?.playing) drawScreen(t);
    },
    /** Whether something plays (the screen's bars then move). */
    playing: () => !!now?.playing,
    /** Where the glass is on the screen, [x, y, width, height, radius] in CSS px, or null when it is out of sight:
     * Music and Podcasts grow out of it and go back into it (th/island's `st.at`). @returns {number[] | null} */
    rect() {
      const pts = scene.live.oled.pos.map((/** @type {[number, number, number]} */ p) => chapel.toScreen(p));
      if (pts.some((/** @type {{ front: boolean }} */ p) => !p.front)) return null;
      const r = /** @type {HTMLCanvasElement} */ (chapel.gl.canvas).getBoundingClientRect();
      const xs = pts.map((/** @type {{ x: number }} */ p) => p.x + r.left);
      const ys = pts.map((/** @type {{ y: number }} */ p) => p.y + r.top);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      const w = Math.max(...xs) - x;
      const h = Math.max(...ys) - y;
      if (w < 2 || h < 2 || x + w < 0 || y + h < 0 || x > innerWidth || y > innerHeight) return null;
      return [x, y, w, h, Math.min(8, h / 4)];
    },
    /** Whether a point is the organ's own control (the glass, or the band's line while something plays): a hold
     * there opens nothing. @param {number} x @param {number} y canvas-relative CSS px */
    owns(x, y) {
      return Boolean(meshUv(glass, chapel.toScreen, x, y) || (now?.dur && bandAt(x, y) !== null));
    },
    /**
     * A tap on the console's glass works the player (with nothing to play, it opens Music); a tap on the band's
     * line moves what plays there. False: neither, the organ's own tap.
     * @param {number} x @param {number} y canvas-relative CSS px @param {() => void} openMusic @returns {boolean}
     */
    tap(x, y, openMusic) {
      const uv = meshUv(glass, chapel.toScreen, x, y);
      if (uv) {
        if (!island.media()) {
          openMusic();
          return true;
        }
        const key = oledKey(Math.max(0, Math.min(1, uv.u)) * OLED_W);
        if (key === 'toggle') island.control(island.playing() ? 'pause' : 'play');
        else island.control(key === 'next' ? 'next' : 'previous');
        press(key);
        return true;
      }
      const frac = now?.dur ? bandAt(x, y) : null;
      if (frac === null) return false;
      seek(frac);
      return true;
    },
  };

  /** Where on the band's line a point is, 0 to 1, or null when it is not on the line (its lower part, near it).
   * @param {number} x @param {number} y */
  function bandAt(x, y) {
    const uv = meshUv(bandArea, chapel.toScreen, x, y);
    if (!uv) return null;
    const cx = uv.u * BAND.w;
    const cy = (1 - uv.v) * BAND.h;
    if (cy < BAND.h * 0.55 || cx < BAND.x0 - 60 || cx > BAND.x1 + 60) return null;
    return Math.max(0, Math.min(1, (cx - BAND.x0) / (BAND.x1 - BAND.x0)));
  }
  /** Moves what plays to `frac` of its length. @param {number} frac */
  function seek(frac) {
    const m = island.media();
    if (!m || !now?.dur) return;
    const to = Math.min(now.dur - 0.5, frac * now.dur);
    if (m.kind === 'music') m.p.seek(Math.round(to * 1000));
    else m.a.currentTime = to;
    said = '';
    organ.update();
  }
  /** Lights the key just pressed, then draws the glass as the player now is. @param {'prev' | 'toggle' | 'next'} key */
  function press(key) {
    lit = key;
    said = '';
    organ.update();
    clearTimeout(litTimer);
    litTimer = window.setTimeout(() => {
      lit = '';
      said = '';
      organ.update();
    }, LIT_MS);
  }
  return organ;
}
