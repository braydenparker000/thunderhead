// @ts-check
// Whole-screen pictures, cover-fitted like the filmed frames: a move's video frame as it plays, and the still
// where each move ends, drawn living (its own light maps, so the candles keep flickering after the move stops)
// and writing its depth, so the flames and dust in front of it hide behind what the still shows nearer.

import { bindTextures, program, screenTriangle, texture, upload } from './gl.js';
import { FRAME_FRAG, SCREEN_VERT, STILL_FRAG } from './shaders.js';

/** The part of a picture of aspect `pic` (w / h) that covers a screen of aspect `scr`: the scale of each axis.
 * @param {number} pic @param {number} scr @returns {[number, number]} */
export const cover = (pic, scr) => [scr < pic ? scr / pic : 1, scr > pic ? pic / scr : 1];

/** The projection that goes with a cover-fitted picture whose part on screen is moved down from the picture's middle
 * by `shift` (a share of the picture's height; the screen shader adds it to the picture's t): what the picture shows
 * at a point is still drawn over it. @param {Float32Array | number[]} P a perspective (column-major) @param {number}
 * shift @param {number} sy the cover's vertical scale (cover()[1]) */
export function lensShift(P, shift, sy) {
  P[9] = (-2 * shift) / sy;
  return P;
}

/** @param {WebGL2RenderingContext} gl */
export function createScreen(gl) {
  const tri = screenTriangle(gl);
  const framed = program(gl, SCREEN_VERT, FRAME_FRAG);
  const still = program(gl, SCREEN_VERT, STILL_FRAG);
  const video = texture(gl);
  const stillTex = {
    img: texture(gl),
    maps: [texture(gl), texture(gl), texture(gl), texture(gl)],
    size: [1, 1],
    mapSize: [1, 1],
  };

  return {
    video,
    /** The current frame of a playing video, into its texture. @param {HTMLVideoElement} v */
    uploadFrame(v) {
      upload(gl, video, v);
    },
    /**
     * Sets the still to draw: its picture and its four maps.
     * @param {ImageBitmap} img @param {ImageBitmap[]} maps
     */
    setStill(img, maps) {
      upload(gl, stillTex.img, img);
      for (const [i, m] of maps.entries()) upload(gl, stillTex.maps[i], m);
      stillTex.size = [img.width, img.height];
      stillTex.mapSize = [maps[0].width, maps[0].height];
    },
    /** Draws the video frame over the screen. @param {[number, number]} scale @param {number} opacity
     * @param {[number, number]} [shift] the part shown, moved from the picture's middle (its share of the picture) */
    drawFrame(scale, opacity, shift = [0, 0]) {
      gl.useProgram(framed.p);
      gl.disable(gl.DEPTH_TEST);
      if (opacity < 1) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      } else gl.disable(gl.BLEND);
      gl.uniform2f(framed.u('uScale'), scale[0], scale[1]);
      gl.uniform2f(framed.u('uShift'), shift[0], shift[1]);
      gl.uniform1f(framed.u('uOpacity'), opacity);
      bindTextures(gl, framed, [['uImg', video]]);
      tri.draw();
    },
    /**
     * Draws the still, living, with its depth.
     * @param {[number, number]} scale @param {number} opacity @param {[number, number]} nearFar
     * @param {(p: import('./gl.js').Program) => void} living @param {[number, number]} [shift] as drawFrame's
     */
    drawStill(scale, opacity, nearFar, living, shift = [0, 0]) {
      gl.useProgram(still.p);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.ALWAYS);
      gl.depthMask(opacity >= 1);
      if (opacity < 1) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      } else gl.disable(gl.BLEND);
      gl.uniform2f(still.u('uScale'), scale[0], scale[1]);
      gl.uniform2f(still.u('uShift'), shift[0], shift[1]);
      gl.uniform1f(still.u('uOpacity'), opacity);
      gl.uniform2f(still.u('uMapSize'), stillTex.mapSize[0], stillTex.mapSize[1]);
      gl.uniform2f(still.u('uTexel'), stillTex.size[0], stillTex.size[1]);
      gl.uniform2f(still.u('uNearFar'), nearFar[0], nearFar[1]);
      living(still);
      bindTextures(gl, still, [
        ['uImg', stillTex.img],
        ['uA', stillTex.maps[0]],
        ['uB', stillTex.maps[1]],
        ['uC', stillTex.maps[2]],
        ['uT', stillTex.maps[3]],
      ]);
      tri.draw();
      gl.depthMask(true);
    },
  };
}

/** @typedef {ReturnType<typeof createScreen>} Screen */
