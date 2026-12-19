// @ts-check
// The astronomical clock over the south doors, set to the phone's own time: its sun and moon hands turn on the
// rendered dial (sprites from the render, each with a soft shadow on the dial), its moon ball shows tonight's
// phase, and the gilt band under it says tonight's sky (sky.js: from the date alone).
import { meshUv } from './bookview.js';
import { decode } from './gl.js';
import { canvasOf, centerText, fitFont, glowText } from './organ.js';
import { clockAngles, moonSpriteIndex, tonight } from './sky.js';
import { frameModel, square } from './surfaces.js';

const GOLD = 'rgb(255,196,110)';
const GOLD_DIM = 'rgb(200,150,84)';
const GLOW = 'rgba(255,170,80,0.9)';
/** Where a hand's shadow falls on the dial, in the dial's frame. */
const SHADOW = /** @type {[number, number, number]} */ ([0.01, -0.024, 0]);

/** A sprite's soft contact shadow: its shape, blurred and black. @param {ImageBitmap} img @param {number} blurPx */
function shadowOf(img, blurPx) {
  const n = 256;
  const { c, ctx } = canvasOf(n, n);
  ctx.filter = `blur(${blurPx}px)`;
  ctx.drawImage(img, 0, 0, n, n);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, n, n);
  return c;
}

/**
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any, blob: (path: string) => Promise<Blob> }} o
 */
export async function createClock({ chapel, scene, blob }) {
  const S = chapel.surfaces;
  const SP = scene.sprites;
  const dial = scene.dial;
  const band = { ...canvasOf(1040, 130), tex: S.canvasTexture() };
  S.add(scene.live.clockBand, band.tex, 'add', { order: 1 });
  let said = '';

  function drawBand() {
    const tn = tonight();
    if (`${tn.eyebrow}|${tn.line}` === said) return;
    said = `${tn.eyebrow}|${tn.line}`;
    const { ctx, c } = band;
    ctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 2080, 260);
    ctx.textBaseline = 'top';
    ctx.fillStyle = GOLD_DIM;
    const fe = fitFont(ctx, tn.eyebrow, 30, 520, 1080, 8);
    glowText(ctx, () => centerText(ctx, 2080, 30 + (30 - fe.size) / 2, tn.eyebrow, fe.track), GLOW, 9);
    ctx.fillStyle = GOLD;
    const fl = fitFont(ctx, tn.line, 100, 430, 1080);
    glowText(ctx, () => centerText(ctx, 2080, 66 + (100 - fl.size) * 0.55, tn.line), GLOW, 20);
    S.fill(band.tex, c);
    chapel.changed();
  }

  /** @param {string} p */
  const sprite = async (p) => {
    const img = await decode(await blob(p));
    const t = S.canvasTexture();
    S.fill(t, img);
    return { t, img };
  };
  /** @param {{ cx: number, cy: number, size: number, z: number }} s @param {number} [z] */
  const quad = (s, z = s.z) => square(s.cx, s.cy, s.size, z);
  const [sun, moon, boss] = await Promise.all(
    ['sprites/hand_sun.webp', 'sprites/hand_moon.webp', 'sprites/boss.webp'].map(sprite),
  );
  /** @param {ImageBitmap} img */
  const shade = (img) => {
    const t = S.canvasTexture();
    S.fill(t, shadowOf(img, 5));
    return t;
  };
  const free = () => ({ model: new Float32Array(16) });
  const hands = {
    sunShadow: S.add(quad(SP.hand_sun, 0.021), shade(sun.img), 'over', { order: 10, opacity: 0.42, ...free() }),
    moonShadow: S.add(quad(SP.hand_moon, 0.021), shade(moon.img), 'over', { order: 10, opacity: 0.42, ...free() }),
    sun: S.add(quad(SP.hand_sun), sun.t, 'over', { order: 11, ...free() }),
    moon: S.add(quad(SP.hand_moon), moon.t, 'over', { order: 12, ...free() }),
    ball: S.add(quad(SP.moon), S.canvasTexture(), 'over', { order: 14, ...free() }),
  };
  S.add(quad(SP.boss), boss.t, 'over', { order: 13, model: frameModel(dial, 0) });
  for (const s of [sun, moon, boss]) s.img.close();
  let phase = -1;

  /** Sets the hands to the time and the ball to tonight's moon. */
  async function set(date = new Date()) {
    const a = clockAngles(date);
    frameModel(dial, a.sun, [0, 0, 0], hands.sun.model);
    frameModel(dial, a.moon, [0, 0, 0], hands.moon.model);
    frameModel(dial, a.sun, SHADOW, hands.sunShadow.model);
    frameModel(dial, a.moon, SHADOW, hands.moonShadow.model);
    frameModel(dial, a.moon, [0, 0, 0], hands.ball.model);
    const k = moonSpriteIndex(a.age, SP.moon.count, SP.moon.step_deg, SP.moon.new_deg);
    if (k !== phase) {
      phase = k;
      const img = await decode(await blob(`sprites/moon_${String(k).padStart(2, '0')}.webp`));
      S.fill(hands.ball.tex, img);
      img.close();
    }
    drawBand();
    chapel.changed();
  }
  /** Whether screen coordinates (CSS px) land on the astronomical clock's sky band. @param {number} x @param {number} y */
  const hitBand = (x, y) => Boolean(scene.live?.clockBand && meshUv(scene.live.clockBand, chapel.toScreen, x, y, 0.06));
  /** Tonight's sky summary for the clock peek card. @param {Date} [date] */
  const info = (date = new Date()) => tonight(date);
  await set();
  return { set, hitBand, info };
}
