// @ts-check
// The organ: Music's place, and Podcasts' (the owner, 2026-12-15: "podcasts can be shared by the organ"). The
// gilt band over its pipes says what plays and how far it is; the console's screen shows the same with its three
// keys, which work the player. Both read the island's player (th/island), whichever of the two apps plays, and
// say so when nothing does. Nothing here keeps or sends what plays.
import { meshUv } from './bookview.js';
import { drawOLED, OLED_H, OLED_W, oledHit } from './oled.js';

const GOLD = 'rgb(255,196,110)';
const GOLD_DIM = 'rgb(200,150,84)';
const GLOW = 'rgba(255,170,80,0.9)';
const TEXT_W = 1080;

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
  const band = { ...canvasOf(2400, 300), tex: S.canvasTexture() };
  S.add(scene.live.organBand, band.tex, 'add', { order: 1 });
  const screen = { ...canvasOf(OLED_W, OLED_H), tex: S.canvasTexture() };
  S.add(scene.live.oled, screen.tex, 'add', { order: 1 });
  /** @type {Playing | null} */
  let now = null;
  let said = '';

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
    const y = 262;
    if (now && now.dur > 0) {
      const x0 = 770;
      const x1 = 1630;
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
    drawOLED(screen.ctx, track, { playing: !!now?.playing, pos: now?.pos ?? 0, dur: now?.dur ?? 0 }, t, null);
    S.fill(screen.tex, screen.c);
    chapel.changed();
  }

  return {
    /** Reads the player again and redraws what changed (the band at most each second, as its time moves);
     * `bars` redraws the screen anyway, for its moving level bars. */
    update(t = performance.now() / 1000, bars = false) {
      now = nowPlaying(island);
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
    /**
     * A tap on the console's glass: its keys. Without anything to play, its play key opens Music.
     * @param {number} x @param {number} y canvas-relative CSS px @param {() => void} openMusic @returns {boolean}
     */
    tap(x, y, openMusic) {
      const uv = meshUv(scene.live.oled, chapel.toScreen, x, y);
      if (!uv) return false;
      const key = oledHit(uv.u * OLED_W, (1 - uv.v) * OLED_H);
      if (!key) return false;
      if (!island.media()) openMusic();
      else if (key === 'toggle') island.control(island.playing() ? 'pause' : 'play');
      else island.control(key === 'next' ? 'next' : 'previous');
      setTimeout(() => this.update(), 250);
      return true;
    },
  };
}
