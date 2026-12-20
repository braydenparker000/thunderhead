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
import { decode, PLAIN, put, storage, texture } from './gl.js';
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
/** The press's frames are put up at this share of their size, with mipmaps: drawn at STAMP_SCALE of the still, the
 * stamp at rest was minified about 2.9x on a phone, with no mipmaps (and the sheet held 22 MB; now under 10). Each
 * frame is resampled on its own (SHEET_GUTTER apart on the sheet put up), so none takes in a neighbour's edge, at any
 * of the SHEET_LEVELS. (The frames in motion, half-size in the release, come out a little magnified at 2x.) */
export const SHEET_SCALE = 0.6;
const SHEET_GUTTER = 8;
const SHEET_LEVELS = 3;
/** The sheet is let go once the book has been away from the stamp's page this long (ms), and put up again when the
 * book is next open there. */
export const KEEP_MS = 20000;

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
 * Each frame of the press: its part of the release's sheet, and where on the clip's rectangle it lies (offset and
 * size, from the top left, as shares).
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
 * Lays frames of the given sizes on one sheet: in rows, the tallest first, each at a multiple of `gutter` with at
 * least `gutter` clear texels after it (so the first log2(gutter) mip levels never mix two frames); of the widths
 * that fit the widest frame, the one that leaves the smallest sheet with no side over `limit` (WebGL 2 promises
 * 2048), or failing that the one with the shortest long side.
 * @param {number[][]} sizes each frame's [w, h] @param {number} [gutter] @param {number} [limit]
 * @returns {{ size: [number, number], at: number[][] }} the sheet's size, and each frame's [x, y, w, h] on it
 */
export function packSheet(sizes, gutter = SHEET_GUTTER, limit = 2048) {
  const up = (/** @type {number} */ v) => Math.ceil(v / gutter) * gutter;
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b][1] - sizes[a][1] || a - b);
  /** @param {number} width */
  const lay = (width) => {
    const at = sizes.map(() => [0, 0, 0, 0]);
    let x = 0;
    let y = 0;
    let row = 0;
    for (const i of order) {
      const [w, h] = sizes[i];
      if (x && x + up(w) + gutter > width) {
        x = 0;
        y += row;
        row = 0;
      }
      at[i] = [x, y, w, h];
      x += up(w) + gutter;
      row = Math.max(row, up(h) + gutter);
    }
    return { size: /** @type {[number, number]} */ ([width, y + row]), at };
  };
  const cell = sizes.map(([w, h]) => [up(w) + gutter, up(h) + gutter]);
  const least = Math.max(gutter, ...cell.map(([w]) => w));
  const all = cell.reduce((n, [w]) => n + w, 0);
  const most = Math.max(least, all);
  /** Smaller is better, compared in order. @param {[number, number]} size */
  const score = ([w, h]) => (Math.max(w, h) > limit ? [1, Math.max(w, h), w * h] : [0, w * h, Math.max(w, h)]);
  /** @param {number[]} a @param {number[]} b */
  const below = (a, b) => {
    const i = a.findIndex((v, k) => v !== b[k]);
    return i >= 0 && a[i] < b[i];
  };
  let best = lay(least);
  for (let width = least + gutter; width <= most; width += gutter) {
    const next = lay(width);
    if (below(score(next.size), score(best.size))) best = next;
  }
  return best;
}

/**
 * The press's frames, each resampled on its own to SHEET_SCALE (none takes in its neighbour's edge). Chromium
 * resamples a bitmap on the calling thread (all at once, one task of about 135 ms with the CPU slowed 4x as for a
 * phone), so one frame at a time, with frames drawn between; `live` false stops it.
 * @param {Blob} file @param {Press} press @param {() => boolean} live @returns {Promise<ImageBitmap[]>}
 */
async function framesOf(file, press, live) {
  const whole = await decode(file);
  /** @type {ImageBitmap[]} */
  const parts = [];
  try {
    for (const [x, y, w, h] of press.cells) {
      if (!live()) throw new Error('let go');
      const k = SHEET_SCALE;
      parts.push(
        await createImageBitmap(whole, x, y, w, h, {
          ...PLAIN,
          resizeWidth: Math.max(1, Math.round(w * k)),
          resizeHeight: Math.max(1, Math.round(h * k)),
          resizeQuality: 'high',
        }),
      );
      await new Promise((go) => setTimeout(go));
    }
    return parts;
  } catch (e) {
    for (const b of parts) b.close();
    throw e;
  } finally {
    whole.close();
  }
}

/**
 * The frames on one mipmapped sheet (packSheet's), as a texture; with each frame's part of it (offset and size, from
 * its top left, as shares).
 * @param {WebGL2RenderingContext} gl @param {ImageBitmap[]} parts
 */
function sheetOf(gl, parts) {
  const { size, at } = packSheet(parts.map((b) => [b.width, b.height]));
  const tex = storage(gl, size[0], size[1], SHEET_LEVELS);
  for (const [i, b] of parts.entries()) put(gl, tex, b, at[i][0], at[i][1]);
  gl.generateMipmap(gl.TEXTURE_2D);
  return { tex, cells: at.map(([x, y, w, h]) => [x / size[0], y / size[1], w / size[0], h / size[1]]) };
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
  // the sheet's file is kept (about half a megabyte); it is put up only while the book is open at the stamp's page,
  // or lately was
  const [file, seal] = await Promise.all([blob(press.src), blob(press.seal).then(decode)]);
  const { gl, surfaces } = chapel;
  const none = texture(gl); // nothing to show until the sheet is up
  /** @type {{ tex: WebGLTexture, cells: number[][] } | null} */
  let sheet = null;
  let putting = false;
  let gone = false;
  let away = 0; // the timer that lets the sheet go once the book has been away a while
  /** Puts the sheet up (once at a time); the stamp comes into sight on the frame after. */
  const putUp = () => {
    if (sheet || putting) return;
    putting = true;
    framesOf(file, press, () => !gone)
      .then((parts) => {
        try {
          if (gone) return;
          sheet = sheetOf(gl, parts);
          s.tex = sheet.tex;
          chapel.changed();
        } finally {
          for (const b of parts) b.close();
        }
      })
      .catch(() => {})
      .finally(() => {
        putting = false;
      });
  };
  const letGo = () => {
    away = 0;
    if (!sheet) return;
    gl.deleteTexture(sheet.tex);
    sheet = null;
    s.tex = none;
  };
  const crops = pressCells(press).map((c) => c.crop);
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
  /** Before each frame: the sheet up once the book is open at the stamp's page (as the eye arrives there), and let go
   * once it has been away a while; the stamp in sight only over the reading still, coming in softly once its sheet
   * is up; the press's frame by its clock. */
  function tick() {
    const near = here();
    if (near) {
      putUp();
      clearTimeout(away);
      away = 0;
    } else if (sheet && !away) away = window.setTimeout(letGo, KEEP_MS);
    if (!near || !sheet || chapel.mode !== 'still' || chapel.still !== 'R') {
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
    const i = press.frames[f];
    s.cell = sheet.cells[i];
    s.crop = crops[i];
    if (a < 1 || play.t0 >= 0) chapel.changed();
  }
  const s = surfaces.add(stillQuad(cam, size, scaledRect), none, 'over', {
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
      gone = true;
      clearTimeout(away);
      letGo();
      s.show = false;
      s.tick = null;
      seal.close();
      gl.deleteTexture(none);
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof createStamp>>} Stamp */
