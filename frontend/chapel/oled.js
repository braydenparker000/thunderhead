// @ts-check
// The organ console's screen: what plays, its level bars, how far it is, and its three keys. One drawing
// routine, shared with the image the render was baked with (the spaces repository, chapel/). The canvas is
// 640×340 and the whole glass is seen.
export const OLED_W = 640;
export const OLED_H = 340;

const LAYOUT = { artX: 26, artY: 52, art: 236, rx: 286, rr: 612, barBase: 198, progY: 214, btnY: 283 };

/** @param {number} sec */
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ title: string, sub: string, kind: string }} track
 * @param {{ playing: boolean, pos: number, dur: number }} media  `dur` 0 when unknown
 * @param {number} t seconds, drives the level bars
 * @param {CanvasImageSource | null} art
 * @param {'' | 'prev' | 'toggle' | 'next'} [pressed] the key a finger has just pressed, lit
 */
export function drawOLED(ctx, track, media, t, art, pressed = '') {
  const W = OLED_W;
  const H = OLED_H;
  const L = LAYOUT;
  const rw = L.rr - L.rx;

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#16120e');
  bg.addColorStop(1, '#080604');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(201, 166, 107, 0.32)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, W - 20, H - 20);

  ctx.save();
  roundRect(ctx, L.artX, L.artY, L.art, L.art, 12);
  ctx.clip();
  if (art) {
    ctx.drawImage(art, L.artX, L.artY, L.art, L.art);
  } else {
    const g = ctx.createLinearGradient(L.artX, L.artY, L.artX + L.art, L.artY + L.art);
    g.addColorStop(0, '#4a3420');
    g.addColorStop(1, '#1c130b');
    ctx.fillStyle = g;
    ctx.fillRect(L.artX, L.artY, L.art, L.art);
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(201, 166, 107, 0.45)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, L.artX, L.artY, L.art, L.art, 12);
  ctx.stroke();

  ctx.fillStyle = media.playing ? '#dfb978' : 'rgba(214, 176, 114, 0.62)';
  ctx.font = "600 13px 'Geist Mono', monospace";
  ctx.fillText(media.playing ? `●  NOW PLAYING · ${track.kind}` : '❚❚  PAUSED', L.rx, 66);

  ctx.fillStyle = '#f6efe3';
  ctx.font = "500 27px 'EB Garamond', Georgia, serif";
  let title = track.title;
  while (ctx.measureText(title).width > rw && title.length > 8) title = `${title.slice(0, -2).trimEnd()}…`;
  ctx.fillText(title, L.rx, 104);

  ctx.fillStyle = 'rgba(234, 226, 211, 0.72)';
  ctx.font = "400 15px 'Switzer', sans-serif";
  let sub = track.sub;
  while (ctx.measureText(sub).width > rw && sub.length > 8) sub = `${sub.slice(0, -2).trimEnd()}…`;
  ctx.fillText(sub, L.rx, 132);

  const bars = 22;
  const bw = 9;
  const gap = (rw - bars * bw) / (bars - 1);
  for (let i = 0; i < bars; i++) {
    const wave = media.playing
      ? 0.22 + 0.46 * Math.abs(Math.sin(t * 3.4 + i * 0.55)) + 0.3 * Math.abs(Math.cos(t * 6.1 - i * 0.82))
      : 0.12;
    const bh = Math.max(3, Math.round(wave * 38));
    ctx.fillStyle = media.playing ? 'rgba(222, 182, 112, 0.85)' : 'rgba(201, 166, 107, 0.3)';
    roundRect(ctx, L.rx + i * (bw + gap), L.barBase - bh, bw, bh, 3);
    ctx.fill();
  }

  const frac = media.dur > 0 ? Math.min(1, media.pos / media.dur) : 0;
  ctx.fillStyle = 'rgba(234, 226, 211, 0.18)';
  roundRect(ctx, L.rx, L.progY, rw, 6, 3);
  ctx.fill();
  ctx.fillStyle = '#dcb26a';
  roundRect(ctx, L.rx, L.progY, Math.max(8, rw * frac), 6, 3);
  ctx.fill();
  ctx.fillStyle = 'rgba(234, 226, 211, 0.6)';
  ctx.font = "400 12px 'Geist Mono', monospace";
  ctx.fillText(fmtTime(media.pos), L.rx, L.progY + 24);
  if (media.dur > 0) {
    const d = fmtTime(media.dur);
    ctx.fillText(d, L.rr - ctx.measureText(d).width, L.progY + 24);
  }

  // A podcast's keys go back 15 seconds and on 30 (th/island control), so they say so.
  const pod = track.kind === 'PODCASTS';
  /** @param {number} cx @param {string} kind @param {boolean} primary @param {boolean} lit */
  const btn = (cx, kind, primary, lit) => {
    ctx.fillStyle = lit
      ? 'rgba(232, 196, 128, 0.62)'
      : primary
        ? 'rgba(201, 166, 107, 0.3)'
        : 'rgba(255, 255, 255, 0.07)';
    ctx.strokeStyle = primary || lit ? 'rgba(201, 166, 107, 0.8)' : 'rgba(234, 226, 211, 0.22)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, cx - 46, L.btnY - 22, 92, 44, 11);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f6efe3';
    const y = L.btnY;
    if (pod && kind !== 'play' && kind !== 'pause') {
      ctx.font = "600 17px 'Geist Mono', monospace";
      const s = kind === 'next' ? '+30' : '−15';
      ctx.fillText(s, cx - ctx.measureText(s).width / 2, y + 6);
      return;
    }
    // Drawn glyphs: the font-dependent ⏮ ⏭ symbols render as boxes on some Android fonts.
    ctx.beginPath();
    if (kind === 'play') {
      ctx.moveTo(cx - 7, y - 11);
      ctx.lineTo(cx + 11, y);
      ctx.lineTo(cx - 7, y + 11);
    } else if (kind === 'pause') {
      ctx.rect(cx - 9, y - 10, 6, 20);
      ctx.rect(cx + 3, y - 10, 6, 20);
    } else {
      const s = kind === 'next' ? 1 : -1;
      ctx.moveTo(cx - 10 * s, y - 9);
      ctx.lineTo(cx + 2 * s, y);
      ctx.lineTo(cx - 10 * s, y + 9);
      ctx.moveTo(cx - 1 * s, y - 9);
      ctx.lineTo(cx + 11 * s, y);
      ctx.lineTo(cx - 1 * s, y + 9);
      ctx.rect(s > 0 ? cx + 11 : cx - 14, y - 9, 3, 18);
    }
    ctx.fill();
  };
  btn(L.rx + 46, 'prev', false, pressed === 'prev');
  btn(L.rx + rw / 2, media.playing ? 'pause' : 'play', true, pressed === 'toggle');
  btn(L.rr - 46, 'next', false, pressed === 'next');
}

/** The key a tap anywhere on the glass means, from its canvas x: seen from the room the glass is a few fingertips
 * wide, so every tap on it works the player (it never opens Music). The cover plays or pauses; right of it, the
 * nearest key's column, top to bottom. @param {number} cx @returns {'prev' | 'toggle' | 'next'} */
export function oledKey(cx) {
  const L = LAYOUT;
  const prev = L.rx + 46;
  const mid = (L.rx + L.rr) / 2;
  const next = L.rr - 46;
  if (cx < L.rx - 12) return 'toggle';
  if (cx < (prev + mid) / 2) return 'prev';
  if (cx < (mid + next) / 2) return 'toggle';
  return 'next';
}
