// @ts-check
// The organ console's unified obsidian-glass OLED display (1440×448): one seamless high-contrast screen
// recessed into the walnut console, designed to be genuinely legible from across the chapel while looking
// physically integrated into the organ's candlelight. Large cover art on the left, bold track title and
// integrated tap/drag scrub bar across the upper right, and three generous tactile glass keys below.
export const OLED_W = 1440;
export const OLED_H = 448;

/** Scrub rail geometry on the 1440×448 canvas. */
export const SCRUB = { x0: 536, x1: 1308, y: 224, y0: 184, y1: 268 };
/** The parts of the glass that move while something plays, between its seconds (nothing else changes until the next
 * second): the rail's fill and knob, and the Play/Pause key with its micro-bars (the whole key, so that no shape
 * crosses a part's edge, where a clipped shape is smoothed a little differently). Each [x, y, w, h] on the canvas. */
export const MOVING = [
  [SCRUB.x0 - 16, SCRUB.y - 16, SCRUB.x1 - SCRUB.x0 + 32, 32],
  [756, 278, 334, 140],
];

const INK = '#fbf5e8';
const SOFT = 'rgba(232, 220, 200, 0.76)';
const GILT = '#d6b06e';
const GILT_SOFT = 'rgba(214, 176, 110, 0.55)';
const SERIF = "'EB Garamond', Georgia, serif";

/** @param {number} sec */
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
}

/** Cuts a string to fit `w` pixels with an ellipsis. @param {CanvasRenderingContext2D} ctx @param {string} s
 * @param {number} w */
function fit(ctx, s, w) {
  let t = s;
  while (ctx.measureText(t).width > w && t.length > 4) t = `${t.slice(0, -2).trimEnd()}…`;
  return t;
}

/** Sets the largest size between `minPx` and `maxPx` at which `s` fits `maxW`. @param {CanvasRenderingContext2D} ctx
 * @param {string} s @param {number} maxPx @param {number} minPx @param {number} weight @param {number} maxW */
function fitSize(ctx, s, maxPx, minPx, weight, maxW) {
  let px = maxPx;
  while (px > minPx) {
    ctx.font = `${weight} ${px}px ${SERIF}`;
    if (ctx.measureText(s).width <= maxW) break;
    px -= 2;
  }
  ctx.font = `${weight} ${px}px ${SERIF}`;
  return px;
}

/** Draws a vector media glyph centred at (cx, cy).
 * @param {CanvasRenderingContext2D} ctx @param {'prev' | 'next' | 'play' | 'pause' | 'music' | 'podcasts'} kind
 * @param {number} cx @param {number} cy @param {number} s */
function glyph(ctx, kind, cx, cy, s) {
  ctx.save();
  ctx.beginPath();
  if (kind === 'pause') {
    ctx.roundRect(cx - 26 * s, cy - 30 * s, 18 * s, 60 * s, 4 * s);
    ctx.roundRect(cx + 8 * s, cy - 30 * s, 18 * s, 60 * s, 4 * s);
    ctx.fill();
  } else if (kind === 'play') {
    ctx.moveTo(cx - 20 * s, cy - 32 * s);
    ctx.lineTo(cx + 30 * s, cy);
    ctx.lineTo(cx - 20 * s, cy + 32 * s);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'prev' || kind === 'next') {
    const g = kind === 'next' ? 1 : -1;
    for (const off of [-28, 2]) {
      ctx.moveTo(cx + g * off * s, cy - 26 * s);
      ctx.lineTo(cx + g * (off + 31) * s, cy);
      ctx.lineTo(cx + g * off * s, cy + 26 * s);
      ctx.closePath();
    }
    const bx = cx + g * 35 * s;
    ctx.rect(Math.min(bx, bx + g * 9 * s), cy - 26 * s, 9 * s, 52 * s);
    ctx.fill();
  } else if (kind === 'music') {
    ctx.ellipse(cx - 14 * s, cy + 16 * s, 10 * s, 7.5 * s, -0.3, 0, Math.PI * 2);
    ctx.ellipse(cx + 16 * s, cy + 10 * s, 10 * s, 7.5 * s, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 4.5 * s;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath();
    ctx.moveTo(cx - 5 * s, cy + 14 * s);
    ctx.lineTo(cx - 5 * s, cy - 22 * s);
    ctx.lineTo(cx + 25 * s, cy - 28 * s);
    ctx.lineTo(cx + 25 * s, cy + 8 * s);
    ctx.stroke();
  } else {
    // podcasts: clean broadcast dome & arcs
    ctx.arc(cx, cy + 4 * s, 7 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 4.2 * s;
    ctx.lineCap = 'round';
    for (const r of [16, 27]) {
      ctx.beginPath();
      ctx.arc(cx, cy + 4 * s, r * s, Math.PI * 0.82, Math.PI * 2.18);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy + 12 * s);
    ctx.lineTo(cx, cy + 29 * s);
    ctx.stroke();
  }
  ctx.restore();
}

/** Engraved antique-brass organ & star medallion shown when no cover art is loaded or the organ is idle.
 * @param {CanvasRenderingContext2D} ctx @param {number} ax @param {number} ay @param {number} size */
function drawEmblem(ctx, ax, ay, size) {
  const cx = ax + size / 2;
  const cy = ay + size / 2;
  const g = ctx.createRadialGradient(cx, cy - 24, 14, cx, cy, size * 0.65);
  g.addColorStop(0, '#1e160e');
  g.addColorStop(0.7, '#0f0b08');
  g.addColorStop(1, '#070504');
  ctx.fillStyle = g;
  ctx.fillRect(ax, ay, size, size);

  ctx.save();
  ctx.strokeStyle = 'rgba(214, 176, 110, 0.32)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.37, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(214, 176, 110, 0.16)';
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.31, 0, Math.PI * 2);
  ctx.stroke();

  // Five symmetrical miniature organ pipes rendered in brushed gold gradients
  const heights = [92, 128, 162, 128, 92];
  const widths = [16, 18, 22, 18, 16];
  const gap = 11;
  const total = widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1);
  let px = cx - total / 2;
  const baseY = cy + 80;
  heights.forEach((h, i) => {
    const w = widths[i];
    const pg = ctx.createLinearGradient(px, 0, px + w, 0);
    pg.addColorStop(0, 'rgba(138, 102, 52, 0.8)');
    pg.addColorStop(0.45, 'rgba(238, 204, 138, 0.92)');
    pg.addColorStop(1, 'rgba(116, 82, 38, 0.8)');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.roundRect(px, baseY - h, w, h - 18, [w / 2, w / 2, 2, 2]);
    ctx.fill();
    // conical pipe foot
    ctx.beginPath();
    ctx.moveTo(px + 2, baseY - 18);
    ctx.lineTo(px + w - 2, baseY - 18);
    ctx.lineTo(px + w / 2, baseY + 6);
    ctx.closePath();
    ctx.fill();
    px += w + gap;
  });

  // Eight-pointed celestial star crowning the centre pipe
  const sy = cy - 96;
  ctx.fillStyle = GILT;
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const ang = (i * Math.PI) / 8 - Math.PI / 2;
    const rad = i % 2 === 0 ? 18 : 6;
    const x = cx + Math.cos(ang) * rad;
    const y = sy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Draws cover art centre-cropped into a square so 16:9 thumbnails never stretch.
 * @param {CanvasRenderingContext2D} ctx @param {CanvasImageSource} art @param {number} x @param {number} y @param {number} size */
function drawCoverCrop(ctx, art, x, y, size) {
  const any = /** @type {any} */ (art);
  const sw = any.naturalWidth || any.width || size;
  const sh = any.naturalHeight || any.height || size;
  const side = Math.min(sw, sh);
  const sx = (sw - side) / 2;
  const sy = (sh - side) / 2;
  ctx.drawImage(art, sx, sy, side, side, x, y, size, size);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ title: string, sub: string, kind: string }} track `kind` '' with nothing to play
 * @param {{ playing: boolean, pos: number, dur: number }} media `dur` 0 when unknown
 * @param {number} t seconds, drives subtle level micro-bars
 * @param {CanvasImageSource | null} art
 * @param {'' | 'prev' | 'toggle' | 'next' | 'music' | 'podcasts'} [pressed]
 * @param {number | null} [scrubFrac] 0..1 while finger drags the scrub rail
 */
export function drawOLED(ctx, track, media, t, art, pressed = '', scrubFrac = null) {
  const idle = !track.kind;
  const pod = track.kind === 'PODCASTS';
  ctx.save();
  ctx.textBaseline = 'alphabetic';

  // 1. Recessed obsidian glass substrate (opaque for 'over' blend: true deep blacks, zero washout)
  const bg = ctx.createRadialGradient(OLED_W * 0.45, OLED_H * 0.35, 60, OLED_W * 0.5, OLED_H * 0.5, OLED_W * 0.65);
  bg.addColorStop(0, '#100c09');
  bg.addColorStop(0.65, '#090705');
  bg.addColorStop(1, '#040302');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, OLED_W, OLED_H);

  // Subtle warm grazing candlelight reflection from the two flanking organ sconce candles
  for (const [cx, r] of [
    [0, 290],
    [OLED_W, 290],
  ]) {
    const cg = ctx.createRadialGradient(cx, OLED_H * 0.38, 10, cx, OLED_H * 0.38, r);
    cg.addColorStop(0, 'rgba(255, 192, 112, 0.085)');
    cg.addColorStop(0.5, 'rgba(255, 174, 88, 0.028)');
    cg.addColorStop(1, 'rgba(255, 160, 70, 0)');
    ctx.fillStyle = cg;
    ctx.fillRect(0, 0, OLED_W, OLED_H);
  }

  // Subtle top-half anti-reflective optical glass sheen
  const sheen = ctx.createLinearGradient(0, 0, OLED_W * 0.28, OLED_H * 0.72);
  sheen.addColorStop(0, 'rgba(255, 244, 224, 0.042)');
  sheen.addColorStop(0.45, 'rgba(255, 244, 224, 0.012)');
  sheen.addColorStop(0.46, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, OLED_W, OLED_H);

  // Inner recessed dark shadow + fine antique brass hairline bezel
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.82)';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, OLED_W - 14, OLED_H - 14);
  const rim = ctx.createLinearGradient(0, 12, 0, OLED_H - 12);
  rim.addColorStop(0, 'rgba(222, 186, 122, 0.62)');
  rim.addColorStop(0.5, 'rgba(176, 140, 84, 0.34)');
  rim.addColorStop(1, 'rgba(128, 96, 52, 0.5)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(14, 14, OLED_W - 28, OLED_H - 28, 12);
  ctx.stroke();

  // 2. Left square cover art / engraved medallion (372×372, completely un-occluded)
  const artSize = 372;
  const ax = 34;
  const ay = 38;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#080605';
  ctx.beginPath();
  ctx.roundRect(ax, ay, artSize, artSize, 16);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(ax, ay, artSize, artSize, 16);
  ctx.clip();
  if (!idle && art) drawCoverCrop(ctx, art, ax, ay, artSize);
  else drawEmblem(ctx, ax, ay, artSize);
  // Subtle optical glass gloss over the art
  const gloss = ctx.createLinearGradient(ax, ay, ax + artSize * 0.6, ay + artSize * 0.6);
  gloss.addColorStop(0, 'rgba(255, 245, 226, 0.08)');
  gloss.addColorStop(0.5, 'rgba(255, 245, 226, 0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(ax, ay, artSize, artSize);
  ctx.restore();

  ctx.strokeStyle = 'rgba(214, 176, 110, 0.62)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(ax, ay, artSize, artSize, 16);
  ctx.stroke();

  // 3. Right column (x = 442..1404)
  const rx0 = 442;
  const rx1 = 1404;
  const rw = rx1 - rx0;

  if (idle) {
    ctx.save();
    ctx.font = `600 26px ${SERIF}`;
    ctx.letterSpacing = '6px';
    ctx.fillStyle = GILT;
    ctx.fillText('THE ORGAN', rx0, 88);
    ctx.restore();

    ctx.fillStyle = INK;
    ctx.font = `500 62px ${SERIF}`;
    ctx.fillText('Quiet in the chapel', rx0, 164);

    ctx.fillStyle = SOFT;
    ctx.font = `400 30px ${SERIF}`;
    ctx.fillText('Choose below to listen, or hold the pipes for Podcasts', rx0, 218);

    // Two wide, generous direct launch keys
    const gap = 28;
    const kw = (rw - gap) / 2;
    const ky = 276;
    const kh = 132;
    /** @type {['music' | 'podcasts', string, number][]} */
    const btns = [
      ['music', 'Music', rx0],
      ['podcasts', 'Podcasts', rx0 + kw + gap],
    ];
    for (const [key, label, bx] of btns) {
      const lit = pressed === key;
      ctx.fillStyle = lit ? 'rgba(214, 176, 110, 0.22)' : 'rgba(255, 238, 206, 0.05)';
      ctx.beginPath();
      ctx.roundRect(bx, ky, kw, kh, 16);
      ctx.fill();
      ctx.strokeStyle = lit ? 'rgba(242, 208, 146, 0.9)' : 'rgba(214, 176, 110, 0.42)';
      ctx.lineWidth = lit ? 3 : 2;
      ctx.stroke();
      ctx.fillStyle = GILT;
      glyph(ctx, key, bx + kw / 2 - 82, ky + kh / 2, 0.88);
      ctx.fillStyle = INK;
      ctx.font = `500 44px ${SERIF}`;
      ctx.fillText(label, bx + kw / 2 - 34, ky + kh / 2 + 15);
    }
    ctx.restore();
    return;
  }

  // Eyebrow: MUSIC · ARTIST (or PODCASTS · SHOW), plus PAUSED pill on the right
  const head = [pod ? 'PODCASTS' : 'MUSIC', track.sub].filter(Boolean).join('  ·  ').toUpperCase();
  ctx.save();
  ctx.font = `600 26px ${SERIF}`;
  ctx.letterSpacing = '4px';
  ctx.fillStyle = GILT;
  const maxHeadW = media.playing ? rw : rw - 170;
  ctx.fillText(fit(ctx, head, maxHeadW), rx0, 74);
  if (!media.playing) {
    ctx.fillStyle = GILT_SOFT;
    const pw = ctx.measureText('PAUSED').width;
    ctx.fillText('PAUSED', rx1 - pw, 74);
  }
  ctx.restore();

  // Large crisp title, legible from across the chapel
  ctx.fillStyle = INK;
  fitSize(ctx, track.title, 66, 44, 500, rw);
  ctx.fillText(fit(ctx, track.title, rw), rx0, 152);

  // Integrated interactive scrub bar with elapsed & total timestamps
  const dur = Math.max(0, media.dur || 0);
  const frac = scrubFrac !== null ? scrubFrac : dur > 0 ? Math.max(0, Math.min(1, media.pos / dur)) : 0;
  const showPos = scrubFrac !== null && dur > 0 ? scrubFrac * dur : media.pos;
  const sy = SCRUB.y;
  ctx.font = `500 30px ${SERIF}`;
  ctx.fillStyle = SOFT;
  ctx.textAlign = 'right';
  ctx.fillText(fmtTime(showPos), SCRUB.x0 - 18, sy + 10);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(214, 198, 174, 0.56)';
  ctx.fillText(dur > 0 ? fmtTime(dur) : '—:—', SCRUB.x1 + 18, sy + 10);

  const railW = SCRUB.x1 - SCRUB.x0;
  ctx.fillStyle = 'rgba(255, 234, 196, 0.16)';
  ctx.beginPath();
  ctx.roundRect(SCRUB.x0, sy - 4, railW, 8, 4);
  ctx.fill();

  const fillW = Math.max(0, railW * frac);
  if (fillW > 0.5) {
    const fg = ctx.createLinearGradient(SCRUB.x0, 0, SCRUB.x0 + fillW, 0);
    fg.addColorStop(0, '#c89b52');
    fg.addColorStop(1, '#f4d494');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.roundRect(SCRUB.x0, sy - 4, fillW, 8, 4);
    ctx.fill();
  }
  const kx = SCRUB.x0 + fillW;
  const scrubbing = scrubFrac !== null;
  if (scrubbing) {
    ctx.beginPath();
    ctx.arc(kx, sy, 22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(244, 212, 148, 0.24)';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(kx, sy, scrubbing ? 14 : 11, 0, Math.PI * 2);
  ctx.fillStyle = '#f8e0ae';
  ctx.fill();
  ctx.strokeStyle = '#5c411c';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Three generous tactile glass transport keys spanning the full 962px width
  const ky = 286;
  const kh = 124;
  const kgap = 22;
  const sideW = 300;
  const midW = rw - 2 * sideW - 2 * kgap;
  /** @type {['prev' | 'toggle' | 'next', number, number][]} */
  const row = [
    ['prev', rx0, sideW],
    ['toggle', rx0 + sideW + kgap, midW],
    ['next', rx0 + sideW + kgap + midW + kgap, sideW],
  ];
  for (const [key, bx, bw] of row) {
    const lit = pressed === key;
    const isMid = key === 'toggle';
    ctx.fillStyle = lit
      ? 'rgba(226, 188, 120, 0.26)'
      : isMid
        ? 'rgba(214, 176, 110, 0.12)'
        : 'rgba(255, 238, 206, 0.045)';
    ctx.beginPath();
    ctx.roundRect(bx, ky, bw, kh, 16);
    ctx.fill();
    ctx.strokeStyle = lit
      ? 'rgba(246, 216, 152, 0.92)'
      : isMid
        ? 'rgba(214, 176, 110, 0.65)'
        : 'rgba(214, 176, 110, 0.34)';
    ctx.lineWidth = lit ? 3 : isMid ? 2.5 : 2;
    ctx.stroke();

    const cx = bx + bw / 2;
    const cy = ky + kh / 2;
    ctx.fillStyle = isMid ? '#fbe8be' : INK;
    if (key === 'toggle') {
      glyph(ctx, media.playing ? 'pause' : 'play', cx + (media.playing ? 0 : 3), cy, 0.95);
      // Subtle warm brass micro-spectrum flanking the Play/Pause glyph while playing
      if (media.playing) {
        ctx.fillStyle = 'rgba(226, 188, 120, 0.72)';
        for (const side of [-1, 1]) {
          for (let b = 0; b < 5; b++) {
            const wave =
              0.25 + 0.45 * Math.abs(Math.sin(t * 3.8 + b * 0.9 + side)) + 0.25 * Math.abs(Math.cos(t * 6.2 - b * 0.7));
            const bh = Math.max(8, Math.round(wave * 44));
            const x = cx + side * (62 + b * 14) - 3;
            ctx.beginPath();
            ctx.roundRect(x, cy - bh / 2, 6, bh, 3);
            ctx.fill();
          }
        }
      }
    } else if (pod) {
      ctx.font = `500 50px ${SERIF}`;
      ctx.textAlign = 'center';
      ctx.fillText(key === 'next' ? '+30s' : '−15s', cx, cy + 17);
      ctx.textAlign = 'left';
    } else {
      glyph(ctx, key, cx, cy, 0.96);
    }
  }
  ctx.restore();
}

/**
 * Draws the glass again only within `parts` ([x, y, w, h] each), as drawOLED would draw it whole: the rest of the
 * canvas is left as it is.
 * @param {CanvasRenderingContext2D} ctx @param {number[][]} parts @param {Parameters<typeof drawOLED>} args
 */
export function drawOLEDParts(ctx, parts, ...args) {
  // one part at a time: clipped to one rectangle, a shape is drawn as it is drawn whole
  for (const [x, y, w, h] of parts) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    drawOLED(...args);
    ctx.restore();
  }
}

/**
 * Classifies a tap or drag on the 1440×448 unified OLED canvas.
 * @param {number} cx @param {number} cy @param {boolean} hasMedia
 * @returns {{ kind: 'prev' | 'toggle' | 'next' | 'open' | 'music' | 'podcasts' } | { kind: 'seek', frac: number }}
 */
export function oledHit(cx, cy, hasMedia) {
  if (!hasMedia) return { kind: cx >= 922 ? 'podcasts' : 'music' };
  if (cx >= 432 && cy >= SCRUB.y0 && cy <= SCRUB.y1) {
    return { kind: 'seek', frac: Math.max(0, Math.min(1, (cx - SCRUB.x0) / (SCRUB.x1 - SCRUB.x0))) };
  }
  if (cx >= 432 && cy > SCRUB.y1) {
    if (cx < 753) return { kind: 'prev' };
    if (cx < 1093) return { kind: 'toggle' };
    return { kind: 'next' };
  }
  return { kind: 'open' };
}

/** Legacy column helper kept for simple key lookups. @param {number} cx @returns {'prev' | 'toggle' | 'next'} */
export function oledKey(cx) {
  return cx < 753 ? 'prev' : cx < 1093 ? 'toggle' : 'next';
}
