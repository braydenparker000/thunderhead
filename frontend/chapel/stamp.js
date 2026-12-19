// @ts-check
// The wax-seal stamp by the Book of Hours (the owner, 2026-12-15: "the send button should be a detailed stamp that
// you click on and wax stamps the page sending off your message"): a turned rosewood handle, a brass collar and a
// brass die cut with an eight-pointed star, lying at the foot of the open page. It is not in the reading still: it
// was rendered from the still's own camera as a clip of cut-outs with their shadows (scene.press: one sheet, 36
// frames, 1.2 s) and lies over the still as one of the live surfaces, lit as the desk's candle flickers. A tap
// plays the press: it rises, turns die-down, presses the end of the writing line and lies back. On the frame the
// die meets the page the seal is made: the book lays the wax into the page, lit with the paper, and the words go
// (hours.js).

import { GROUPS } from './flicker.js';
import { decode, texture, upload } from './gl.js';
import { basis } from './math.js';

/**
 * The press as the release has it (scene.press). `rect` is the part of the reading still the clip covers and
 * `rest` where the stamp lies at rest (each [x0, y0, x1, y1] in the still's pixels, from its top left); `frames`
 * gives each frame's cell, and a cell is [x, y, w, h] on the sheet and then [x, y, w, h] on the still. The seal
 * is made on frame `decal`; `seal` is its picture, the wax seen from above (white where it leaves the paper as it
 * is).
 * @typedef {{ src: string, size: [number, number], fps: number, decal: number, rect: number[], rest: number[],
 *   frames: number[], cells: number[][], seal: string }} Press
 */

/** How much of the light on the stamp is the desk's (its candle and the lamp), the rest the room's steady glow. */
const DESK_SHARE = 0.8;
/** The stamp comes into sight over this long once the reading still is up (ms); it goes at once. */
const FADE_IN = 360;
/** A tap this near the stamp at rest takes it (CSS pixels). */
const SLACK = 10;
/** Shrinks the 3D stamp clip cleanly in screen space so it stays compact beside the writing line and clear of text. */
export const STAMP_SCALE = 0.58;

/**
 * Scales a rectangle `[x0, y0, x1, y1]` around an anchor point `(ax, ay)` by `k`.
 * @param {number[]} r @param {number} ax @param {number} ay @param {number} k
 */
export function scaleRect(r, ax, ay, k) {
  return [ax + (r[0] - ax) * k, ay + (r[1] - ay) * k, ax + (r[2] - ax) * k, ay + (r[3] - ay) * k];
}

/**
 * Part of a still, as a surface in the room: each corner on its ray from the still's camera, all at one distance
 * in front of it, so the part lies square to the camera and its pixels fall on the screen where the still's do.
 * @param {number[]} cam the still's camera: [x, y, z, qx, qy, qz, qw, vfov]
 * @param {number[]} size the still's pixels [w, h]
 * @param {number[]} r [x0, y0, x1, y1] in the still's pixels, from its top left
 * @param {number} [d] metres in front of the camera
 * @returns {import('./surfaces.js').MeshDef} uv (0, 0) at the part's foot on the left, as a surface's
 */
export function stillQuad(cam, size, r, d = 0.3) {
  const { right, up, back } = basis([cam[3], cam[4], cam[5], cam[6]]);
  const tv = Math.tan((cam[7] * Math.PI) / 360);
  const th = (tv * size[0]) / size[1];
  /** @param {number} x @param {number} y */
  const at = (x, y) => {
    const cx = ((x / size[0]) * 2 - 1) * th;
    const cy = (1 - (y / size[1]) * 2) * tv;
    return [0, 1, 2].map((i) => cam[i] + d * (cx * right[i] + cy * up[i] - back[i]));
  };
  return {
    pos: [at(r[0], r[3]), at(r[2], r[3]), at(r[2], r[1]), at(r[0], r[1])],
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    idx: [0, 1, 2, 0, 2, 3],
  };
}

/**
 * Each frame of the press as a surface shows it: its part of the sheet, and where on the clip's rectangle it lies
 * (offset and size, from the top left, as shares).
 * @param {Press} p @returns {{ cell: number[], crop: number[] }[]}
 */
export function pressCells(p) {
  const [x0, y0, x1, y1] = p.rect;
  const [sw, sh] = p.size;
  return p.cells.map(([ax, ay, aw, ah, fx, fy, fw, fh]) => ({
    cell: [ax / sw, ay / sh, aw / sw, ah / sh],
    crop: [(fx - x0) / (x1 - x0), (fy - y0) / (y1 - y0), fw / (x1 - x0), fh / (y1 - y0)],
  }));
}

/**
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any, blob: (path: string) => Promise<Blob>,
 *   here: () => boolean }} o here: the book lies open at this day, still (the stamp lies by its page)
 */
export async function createStamp({ chapel, scene, blob, here }) {
  /** @type {Press} */
  const press = scene.press;
  const cam = scene.stills.R;
  const size = scene.clipSize;
  const [sheet, seal] = await Promise.all([blob(press.src).then(decode), blob(press.seal).then(decode)]);
  const { gl, surfaces } = chapel;
  const tex = texture(gl);
  upload(gl, tex, sheet, true);
  sheet.close();
  const cells = pressCells(press);
  const ax = press.rest[0] + (press.rest[2] - press.rest[0]) * 0.68;
  const ay = press.rest[1] + (press.rest[3] - press.rest[1]) * 0.05;
  const scaledRect = scaleRect(press.rect, ax, ay, STAMP_SCALE);
  const scaledRest = scaleRect(press.rest, ax, ay, STAMP_SCALE);
  const rest = stillQuad(cam, size, scaledRest).pos;
  const play = { t0: -1, done: () => {} };
  let since = -1; // when the stamp came into sight (ms), or -1 while it is out of it

  /** The press is over (or cut short as the book is left): the stamp lies at rest. */
  const end = () => {
    play.t0 = -1;
    const done = play.done;
    play.done = () => {};
    done();
  };
  /** Before each frame: in sight only over the reading still, coming in softly; the press's frame by its clock. */
  function tick() {
    const shown = here() && chapel.mode === 'still' && chapel.still === 'R';
    if (!shown) {
      since = -1;
      s.show = false;
      s.opacity = 0;
      if (play.t0 >= 0) end();
      return;
    }
    const now = performance.now();
    if (since < 0) since = now;
    s.show = true;
    const a = Math.min(1, (now - since) / FADE_IN);
    s.opacity = a * a * (3 - 2 * a);
    let f = 0;
    if (play.t0 >= 0) {
      f = Math.floor(((now - play.t0) / 1000) * press.fps);
      if (f >= press.frames.length) {
        end();
        f = 0;
      }
    }
    const c = cells[press.frames[f]];
    s.cell = c.cell;
    s.crop = c.crop;
    if (a < 1 || play.t0 >= 0) chapel.changed();
  }
  const s = surfaces.add(stillQuad(cam, size, scaledRect), tex, 'over', {
    order: 6,
    lit: { group: GROUPS.findIndex((g) => g.name === 'desk'), share: DESK_SHARE },
    tick,
  });
  s.show = false;
  s.opacity = 0;
  chapel.changed();

  return {
    /** The seal's picture, for the page. */
    seal,
    get pressing() {
      return play.t0 >= 0;
    },
    /** Whether a tap (CSS pixels on the canvas) is on the stamp lying in sight. @param {number} x @param {number} y */
    hit(x, y) {
      if (!s.show || s.opacity < 0.5 || play.t0 >= 0) return false;
      const p = rest.map((w) => chapel.toScreen(/** @type {[number, number, number]} */ (w)));
      const xs = p.map((q) => q.x);
      const ys = p.map((q) => q.y);
      return (
        x > Math.min(...xs) - SLACK &&
        x < Math.max(...xs) + SLACK &&
        y > Math.min(...ys) - SLACK &&
        y < Math.max(...ys) + SLACK
      );
    },
    /**
     * Plays the press. `sealed` comes on the frame the die meets the page, by the clock (so the words go even if the
     * book is left meanwhile); resolves when the stamp lies back.
     * @param {() => void} sealed @returns {Promise<void>}
     */
    press(sealed) {
      if (play.t0 >= 0) return Promise.resolve();
      play.t0 = performance.now();
      setTimeout(sealed, (press.decal / press.fps) * 1000);
      chapel.changed();
      return new Promise((done) => {
        play.done = done;
      });
    },
    destroy() {
      s.show = false;
      s.tick = null;
      seal.close();
      gl.deleteTexture(tex);
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof createStamp>>} Stamp */
