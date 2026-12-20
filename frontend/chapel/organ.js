// @ts-check
// The organ: Music's place, and Podcasts'. The upper pipe band is replaced with a carved dark-walnut frieze
// panel so only one unified, realistic obsidian-glass OLED sits on the console above the manuals: large cover
// art, readable title from across the chapel, integrated tap-and-drag scrub bar, and generous transport keys.
// Nothing here keeps or sends what plays.
import { meshUv } from './bookview.js';
import { GROUPS } from './flicker.js';
import { anisotropic, levelsOf, put, putPart, storage } from './gl.js';
import { drawOLED, drawOLEDParts, MOVING, OLED_H, OLED_W, oledHit, SCRUB } from './oled.js';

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

/** Collapses a multi-pane console mesh (like the 3-pane 2026-12-16 organ bezel) into one continuous quad spanning
 * its outer corners (u 0..1, v 0..1), padded slightly so it sits cleanly inside the outer brass molding.
 * @param {{ pos: number[][], uv: number[][], idx: number[] }} def @param {number} [sx] @param {number} [sy] */
export function unifiedQuad(def, sx = 1.012, sy = 1.065) {
  const at = (/** @type {number} */ u, /** @type {number} */ v) => def.uv.findIndex((q) => q[0] === u && q[1] === v);
  const [a, b, d] = [at(0, 0), at(1, 0), at(0, 1)];
  if (a < 0 || b < 0 || d < 0) return def;
  const A = def.pos[a];
  const U = def.pos[b].map((n, i) => n - A[i]);
  const V = def.pos[d].map((n, i) => n - A[i]);
  const pt = (/** @type {number} */ u, /** @type {number} */ v) =>
    A.map((n, i) => n + (0.5 + (u - 0.5) * sx) * U[i] + (0.5 + (v - 0.5) * sy) * V[i]);
  return {
    pos: [pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)],
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    idx: [0, 1, 2, 0, 2, 3],
  };
}

/** Paints a matching aged dark-walnut carved frieze panel over the old top pipe band so the upper screen vanishes
 * cleanly into authentic organ cabinetry (lit by the organ candle group). @param {CanvasRenderingContext2D} ctx
 * @param {number} w @param {number} h */
function drawWalnutFrieze(ctx, w, h) {
  // Base aged walnut gradient matching the organ's wood case
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#130b06');
  bg.addColorStop(0.18, '#20130b');
  bg.addColorStop(0.55, '#1b1009');
  bg.addColorStop(1, '#100905');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Fine dark wood grain striations
  for (let i = 0; i < 42; i++) {
    const y = (i / 42) * h;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(48, 28, 14, 0.22)' : 'rgba(6, 3, 1, 0.25)';
    ctx.fillRect(0, y, w, 1 + (i % 3));
  }

  // Three recessed architectural wainscot bays with subtle antique gilt bead molding
  const padX = 24;
  const padY = 18;
  const gap = 24;
  const bayW = (w - padX * 2 - gap * 2) / 3;
  const bayH = h - padY * 2;
  for (let k = 0; k < 3; k++) {
    const x = padX + k * (bayW + gap);
    const pg = ctx.createLinearGradient(0, padY, 0, padY + bayH);
    pg.addColorStop(0, '#150c07');
    pg.addColorStop(0.5, '#1f120a');
    pg.addColorStop(1, '#140b06');
    ctx.fillStyle = pg;
    ctx.fillRect(x, padY, bayW, bayH);
    // recessed bevel shadow top/left, faint warm highlight bottom/right
    ctx.strokeStyle = 'rgba(4, 2, 1, 0.72)';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, padY + 1.5, bayW - 3, bayH - 3);
    ctx.strokeStyle = 'rgba(176, 134, 74, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 8, padY + 8, bayW - 16, bayH - 16);
    // subtle brass quatrefoil boss centred in each carved bay
    const cx = x + bayW / 2;
    const cy = padY + bayH / 2;
    ctx.fillStyle = 'rgba(182, 142, 82, 0.28)';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.lineTo(cx + 11, cy);
    ctx.lineTo(cx, cy + 11);
    ctx.lineTo(cx - 11, cy);
    ctx.closePath();
    ctx.fill();
  }

  // Soft cast shadows beneath the three pipe corbels above the frieze
  for (const fx of [0.16, 0.5, 0.84]) {
    const sg = ctx.createRadialGradient(w * fx, 0, 10, w * fx, 0, w * 0.16);
    sg.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
    sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, w, h);
  }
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

/** A cover's picture, fetched in its app (its worker, its CSP) with an Image(anonymous) fallback; null when
 * unavailable. @param {any} m @param {string} src @returns {Promise<ImageBitmap | HTMLImageElement | null>} */
async function fetchCover(m, src) {
  try {
    if (src.startsWith('data:image/')) {
      const i = new Image();
      i.src = src;
      await i.decode();
      return i;
    }
    const r = await m.w.fetch(src, { referrerPolicy: 'no-referrer' });
    if (r.ok) return await createImageBitmap(await r.blob());
  } catch {}
  try {
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.referrerPolicy = 'no-referrer';
    i.src = src;
    await i.decode();
    return i;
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

/** A canvas of this size. @param {number} w @param {number} h */
export function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, ctx: /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')) };
}

/**
 * The organ's unified obsidian console display and carved walnut upper frieze.
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any, island: typeof import('/th/island/island.js') }} o
 */
export function createOrgan({ chapel, scene, island }) {
  const S = chapel.surfaces;
  const organGroup = GROUPS.findIndex((g) => g.name === 'organ');
  // Replace the old glowing top pipe band with a carved dark-walnut architectural panel lit by the organ sconces
  if (scene.live.organBand) {
    const frieze = { ...canvasOf(800, 100), tex: S.canvasTexture() };
    drawWalnutFrieze(frieze.ctx, frieze.c.width, frieze.c.height);
    S.fill(frieze.tex, frieze.c);
    S.add(scene.live.organBand, frieze.tex, 'over', {
      order: 1,
      ...(organGroup >= 0 ? { lit: { group: organGroup, share: 0.72 } } : {}),
    });
  }
  const unified = unifiedQuad(scene.live.oled);
  const { gl } = chapel;
  // the glass's texture is made once, with all its mipmaps (it is sent up again and again: as a canvas texture each
  // upload made it anew), and is always drawn mipmapped
  const screen = { ...canvasOf(OLED_W, OLED_H), tex: storage(gl, OLED_W, OLED_H, levelsOf(OLED_W, OLED_H)) };
  anisotropic(gl);
  S.add(unified, screen.tex, 'over', { order: 2 });
  // generous touch hit pad around the unified glass
  const glass = grown(unified, 1.04, 1.12);
  /** @type {Playing | null} */
  let now = null;
  let said = '';
  /** the cover on the glass: its address, and its picture once fetched */
  const cover = { src: '', img: /** @type {ImageBitmap | HTMLImageElement | null} */ (null) };
  let lit = /** @type {'' | 'prev' | 'toggle' | 'next' | 'music' | 'podcasts'} */ ('');
  let litTimer = 0;
  /** @type {number | null} */
  let scrubFrac = null;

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
      said = '';
    });
  }

  /** Draws the glass and sends it up, mipmapped: whole, or (`moving`, between the seconds of what plays) only the
   * parts that move. @param {number} t seconds, for the subtle micro-bars @param {boolean} [moving] */
  function drawScreen(t, moving = false) {
    const track = now
      ? { title: now.title || (now.kind === 'music' ? 'Music' : 'Podcasts'), sub: now.by, kind: now.kind.toUpperCase() }
      : { title: '', sub: '', kind: '' };
    const media = { playing: !!now?.playing, pos: now?.pos ?? 0, dur: now?.dur ?? 0 };
    /** @type {Parameters<typeof drawOLED>} */
    const args = [screen.ctx, track, media, t, now ? cover.img : null, lit, scrubFrac];
    if (moving) {
      drawOLEDParts(screen.ctx, MOVING, ...args);
      for (const part of MOVING) putPart(gl, screen.tex, screen.c, part);
    } else {
      drawOLED(...args);
      put(gl, screen.tex, screen.c);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    chapel.changed();
  }

  /** Where a canvas CSS point falls on the unified OLED canvas, or null. @param {number} x @param {number} y */
  function uvAt(x, y) {
    const uv = meshUv(glass, chapel.toScreen, x, y);
    if (!uv) return null;
    return {
      cx: Math.max(0, Math.min(1, uv.u)) * OLED_W,
      cy: Math.max(0, Math.min(1, 1 - uv.v)) * OLED_H,
    };
  }

  /** Moves what plays to `frac` of its length. @param {number} frac */
  function seek(frac) {
    const m = island.media();
    if (!m || !now?.dur) return;
    const to = Math.min(now.dur - 0.5, Math.max(0, frac) * now.dur);
    if (m.kind === 'music') m.p.seek(Math.round(to * 1000));
    else m.a.currentTime = to;
    said = '';
    organ.update();
  }

  /** Lights the key just pressed, then draws the glass as the player now is.
   * @param {'prev' | 'toggle' | 'next' | 'music' | 'podcasts'} key */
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

  const organ = {
    /** Reads the player again and redraws what changed; animated bars only redraw while the organ is in view. */
    update(t = performance.now() / 1000, bars = false) {
      const m = island.media();
      now = nowPlaying(island);
      wantCover(m);
      const key = now
        ? `${now.kind}|${now.title}|${now.by}|${now.playing}|${Math.floor(now.pos)}|${Math.floor(now.dur)}|${lit}|${scrubFrac}`
        : `-|${lit}`;
      if (key !== said) {
        said = key;
        drawScreen(t);
      } else if (bars && now?.playing && organ.rect() !== null) {
        drawScreen(t, true);
      }
    },
    /** Whether something plays. */
    playing: () => !!now?.playing,
    /** Where the glass is on the screen, [x, y, width, height, radius] in CSS px, or null when out of sight:
     * Music and Podcasts grow out of it and go back into it (th/island's `st.at`). @returns {number[] | null} */
    rect() {
      const pts = unified.pos.map((/** @type {number[]} */ p) =>
        chapel.toScreen(/** @type {[number, number, number]} */ (p)),
      );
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
    /** Whether a point is on the console glass (a hold there works the key instead of opening an app).
     * @param {number} x @param {number} y canvas-relative CSS px */
    owns(x, y) {
      return Boolean(meshUv(glass, chapel.toScreen, x, y));
    },
    /** Pointer drag interceptor for smooth drag-to-scrub on the OLED seek rail. */
    scrub: {
      /** @param {number} x @param {number} y */
      down(x, y) {
        if (!now?.dur) return false;
        const p = uvAt(x, y);
        if (!p) return false;
        const hit = oledHit(p.cx, p.cy, true);
        if (hit.kind !== 'seek') return false;
        scrubFrac = hit.frac;
        said = '';
        organ.update();
        return true;
      },
      /** @param {number} x @param {number} y */
      move(x, y) {
        if (scrubFrac === null) return;
        const p = uvAt(x, y);
        if (!p) return;
        const hit = oledHit(p.cx, SCRUB.y, true);
        if (hit.kind === 'seek') {
          scrubFrac = hit.frac;
          said = '';
          organ.update();
        }
      },
      up() {
        if (scrubFrac === null) return;
        const frac = scrubFrac;
        scrubFrac = null;
        seek(frac);
      },
    },
    /**
     * A tap on the console's glass works the player (or opens Music / Podcasts when idle).
     * @param {number} x @param {number} y canvas-relative CSS px
     * @param {(which?: 'music' | 'podcasts') => void} openApp @returns {boolean}
     */
    tap(x, y, openApp) {
      const p = uvAt(x, y);
      if (!p) return false;
      const has = Boolean(island.media());
      const hit = oledHit(p.cx, p.cy, has);
      if (!has) {
        const which = hit.kind === 'podcasts' ? 'podcasts' : 'music';
        press(which);
        openApp(which);
        return true;
      }
      if (hit.kind === 'open') {
        openApp(now?.kind === 'podcasts' ? 'podcasts' : 'music');
        return true;
      }
      if (hit.kind === 'seek') {
        seek(hit.frac);
        return true;
      }
      if (hit.kind === 'toggle') island.control(island.playing() ? 'pause' : 'play');
      else if (hit.kind === 'next' || hit.kind === 'prev') island.control(hit.kind === 'next' ? 'next' : 'previous');
      if (hit.kind === 'prev' || hit.kind === 'toggle' || hit.kind === 'next') press(hit.kind);
      return true;
    },
  };

  return organ;
}
