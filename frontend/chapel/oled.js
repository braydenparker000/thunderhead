// @ts-check
// The organ console's screen, three gilt-framed panes side by side, each a key (owner, 2026-12-15: "the screen needs
// to be bigger to be able to hit pause or skip on the organ"): the one before; the cover, with play or pause on a
// gilt roundel at its corner, what plays and its level bars; the next. Under the side keys, how far it has come and
// how long it is. For a podcast the side keys go back 15 seconds and on 30, and say so. The canvas is 1440×448, a
// third of it (480×448) to each pane; the render's own frames and mullions are its gilt (the spaces repository,
// chapel/blender/v5_scene.py).
export const OLED_W = 1440;
export const OLED_H = 448;
/** One pane's width on the canvas. */
const P = OLED_W / 3;

const INK = '#f6efe3';
const SOFT = 'rgba(234, 226, 211, 0.72)';
const GILT = 'rgba(201, 166, 107, 1)';
const SERIF = "'EB Garamond', Georgia, serif";

/** @param {number} sec */
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A text cut short to a width, as a scribe abbreviates. @param {CanvasRenderingContext2D} ctx @param {string} s
 * @param {number} w */
function fit(ctx, s, w) {
  let t = s;
  while (ctx.measureText(t).width > w && t.length > 4) t = `${t.slice(0, -2).trimEnd()}…`;
  return t;
}

/** Centred text at x. @param {CanvasRenderingContext2D} ctx @param {string} s @param {number} x @param {number} y */
function centred(ctx, s, x, y) {
  ctx.fillText(s, x - ctx.measureText(s).width / 2, y);
}

/** Small capitals, spaced, centred at x. @param {CanvasRenderingContext2D} ctx @param {string} s @param {number} x
 * @param {number} y @param {number} px @param {string} fill */
function caps(ctx, s, x, y, px, fill) {
  const sp = Math.round(px * 0.18);
  ctx.save();
  ctx.font = `600 ${px}px ${SERIF}`;
  ctx.letterSpacing = `${sp}px`;
  ctx.fillStyle = fill;
  const t = s.toUpperCase();
  // letterSpacing adds after the last letter too: it is taken back so the word sits in the middle
  ctx.fillText(t, x - (ctx.measureText(t).width - sp) / 2, y);
  ctx.restore();
}

/** A drawn key glyph (the font-dependent ⏮ ⏭ render as boxes on some Android fonts), centred at cx, cy.
 * @param {CanvasRenderingContext2D} ctx @param {'prev' | 'next' | 'play' | 'pause'} kind @param {number} cx
 * @param {number} cy @param {number} s scale (1: 64 px tall) */
function glyph(ctx, kind, cx, cy, s) {
  ctx.beginPath();
  if (kind === 'pause') {
    ctx.rect(cx - 30 * s, cy - 34 * s, 20 * s, 68 * s);
    ctx.rect(cx + 10 * s, cy - 34 * s, 20 * s, 68 * s);
  } else if (kind === 'play') {
    ctx.moveTo(cx - 24 * s, cy - 36 * s);
    ctx.lineTo(cx + 34 * s, cy);
    ctx.lineTo(cx - 24 * s, cy + 36 * s);
    ctx.closePath();
  } else {
    const g = kind === 'next' ? 1 : -1;
    for (const off of [-30, 2]) {
      ctx.moveTo(cx + g * off * s, cy - 32 * s);
      ctx.lineTo(cx + g * (off + 36) * s, cy);
      ctx.lineTo(cx + g * off * s, cy + 32 * s);
      ctx.closePath();
    }
    const bx = cx + g * 40 * s;
    ctx.rect(Math.min(bx, bx + g * 10 * s), cy - 32 * s, 10 * s, 64 * s);
  }
  ctx.fill();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ title: string, sub: string, kind: string }} track `kind` '' with nothing to play
 * @param {{ playing: boolean, pos: number, dur: number }} media  `dur` 0 when unknown
 * @param {number} t seconds, drives the level bars
 * @param {CanvasImageSource | null} art
 * @param {'' | 'prev' | 'toggle' | 'next'} [pressed] the key a finger has just pressed, lit
 */
export function drawOLED(ctx, track, media, t, art, pressed = '') {
  const idle = !track.kind;
  const pod = track.kind === 'PODCASTS';
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  /** @type {('prev' | 'toggle' | 'next')[]} */
  const keys = ['prev', 'toggle', 'next'];
  keys.forEach((key, k) => {
    const x0 = k * P;
    const bg = ctx.createLinearGradient(0, 0, 0, OLED_H);
    bg.addColorStop(0, '#17130f');
    bg.addColorStop(1, '#070504');
    ctx.fillStyle = bg;
    ctx.fillRect(x0, 0, P, OLED_H);
    const lit = pressed === key;
    if (lit) {
      ctx.fillStyle = 'rgba(232, 196, 128, 0.12)';
      ctx.fillRect(x0, 0, P, OLED_H);
    }
    ctx.strokeStyle = lit ? 'rgba(232, 196, 128, 0.8)' : 'rgba(201, 166, 107, 0.3)';
    ctx.lineWidth = lit ? 3 : 2;
    ctx.strokeRect(x0 + 11, 11, P - 22, OLED_H - 22);
  });

  // the side keys: the one before and the next (a podcast's: back 15 seconds, on 30), and the time under each
  const side = (/** @type {'prev' | 'next'} */ kind, /** @type {number} */ cx) => {
    ctx.fillStyle = idle ? 'rgba(246, 239, 227, 0.3)' : INK;
    if (pod) {
      ctx.font = `500 96px ${SERIF}`;
      centred(ctx, kind === 'next' ? '+30' : '−15', cx, 208);
    } else {
      glyph(ctx, kind, cx, 176, 1.25);
    }
    const name = pod
      ? kind === 'next'
        ? 'thirty on'
        : 'fifteen back'
      : kind === 'next'
        ? 'the next'
        : 'the one before';
    caps(ctx, name, cx, 300, 30, idle ? 'rgba(201, 166, 107, 0.45)' : GILT);
    if (idle) return;
    ctx.font = `400 40px ${SERIF}`;
    ctx.fillStyle = 'rgba(234, 226, 211, 0.92)';
    const time = kind === 'prev' ? fmtTime(media.pos) : media.dur > 0 ? fmtTime(media.dur) : '';
    if (time) centred(ctx, time, cx, 372);
  };
  side('prev', P / 2);
  side('next', 2 * P + P / 2);

  // the middle: the cover, play or pause on its roundel, what plays, the level bars
  const size = 236;
  const ax = P + (P - size) / 2;
  const ay = 30;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(ax, ay, size, size, 14);
  ctx.clip();
  if (art) {
    ctx.drawImage(art, ax, ay, size, size);
  } else {
    const g = ctx.createLinearGradient(ax, ay, ax + size, ay + size);
    g.addColorStop(0, '#4a3420');
    g.addColorStop(1, '#1c130b');
    ctx.fillStyle = g;
    ctx.fillRect(ax, ay, size, size);
  }
  ctx.restore();
  ctx.strokeStyle = GILT;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(ax, ay, size, size, 14);
  ctx.stroke();
  if (!idle) {
    const rx = ax + size - 6;
    const ry = ay + size - 18;
    ctx.beginPath();
    ctx.arc(rx, ry, 40, 0, Math.PI * 2);
    ctx.fillStyle = pressed === 'toggle' ? 'rgba(120, 90, 50, 1)' : 'rgba(46, 34, 20, 1)';
    ctx.fill();
    ctx.strokeStyle = GILT;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = 'rgba(246, 224, 170, 1)';
    glyph(ctx, media.playing ? 'pause' : 'play', rx + (media.playing ? 0 : 2), ry, 0.46);
  }
  const mid = P + P / 2;
  ctx.fillStyle = INK;
  ctx.font = `500 31px ${SERIF}`;
  centred(ctx, fit(ctx, track.title, P - 56), mid, 318);
  ctx.fillStyle = SOFT;
  ctx.font = `400 23px ${SERIF}`;
  centred(ctx, fit(ctx, track.sub, P - 56), mid, 356);
  const bars = 22;
  const bw = 10;
  const left = P + 46;
  const gap = (P - 92 - bars * bw) / (bars - 1);
  for (let i = 0; i < bars; i++) {
    const wave = media.playing
      ? 0.22 + 0.46 * Math.abs(Math.sin(t * 3.4 + i * 0.55)) + 0.3 * Math.abs(Math.cos(t * 6.1 - i * 0.82))
      : 0.12;
    const bh = Math.max(4, Math.round(wave * 38));
    ctx.fillStyle = media.playing ? 'rgba(222, 182, 112, 0.88)' : 'rgba(201, 166, 107, 0.3)';
    ctx.beginPath();
    ctx.roundRect(left + i * (bw + gap), 418 - bh, bw, bh, 3);
    ctx.fill();
  }
  ctx.restore();
}

/** The key a tap means, from its canvas x: each pane is one key, the one before, play or pause, the next.
 * @param {number} cx @returns {'prev' | 'toggle' | 'next'} */
export function oledKey(cx) {
  return cx < P ? 'prev' : cx < 2 * P ? 'toggle' : 'next';
}
