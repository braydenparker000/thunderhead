// @ts-check
// Whole-screen pictures, cover-fitted like the filmed frames: a move's video frame as it plays, and the still
// where each move ends, drawn living (its own light maps, so the candles keep flickering after the move stops)
// and writing its depth, so the flames and dust in front of it hide behind what the still shows nearer.

import { bindTextures, program, put, screenTriangle, storage, texture, upload } from './gl.js';
import { BLIT_FRAG, BLIT_VERT, FRAME_FRAG, SCREEN_VERT, STILL_FRAG } from './shaders.js';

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

/**
 * The relit still kept between two relights: the still and its flames drawn into an RGBA8 picture the size of the
 * canvas (with a 16-bit depth for the flames' test, invalidated after each relight so a tiled GPU never stores it),
 * then copied to the screen at one fetch a pixel while only the surfaces over it change. When anything fails (the
 * framebuffer is not complete, the context is lost) it is not used, and the still is drawn directly as before.
 * @param {WebGL2RenderingContext} gl
 */
function createLayer(gl) {
  /** @type {import('./gl.js').Program | null} */
  let copy = program(gl, BLIT_VERT, BLIT_FRAG);
  /** @type {import('./gl.js').Mesh | null} */
  let tri = screenTriangle(gl);
  /** @type {WebGLFramebuffer | null} */
  let fbo = null;
  /** @type {WebGLTexture | null} */
  let tex = null;
  /** @type {WebGLRenderbuffer | null} */
  let depth = null;
  let w = 0;
  let h = 0;
  let failed = false;
  let gen = 0;
  const free = () => {
    if (fbo) gl.deleteFramebuffer(fbo);
    if (tex) gl.deleteTexture(tex);
    if (depth) gl.deleteRenderbuffer(depth);
    fbo = tex = depth = null;
    w = h = 0;
  };
  return {
    /** Nothing has failed on this context: it may be used. */
    get usable() {
      return !failed;
    },
    /** Counts its allocations: a new one holds nothing yet and is to be relit. */
    get gen() {
      return gen;
    },
    /** Holds a picture `W` x `H` (allocated now if it did not); false when it cannot, the still then drawn directly.
     * @param {number} W @param {number} H */
    fits(W, H) {
      if (failed || gl.isContextLost()) return false;
      if (fbo && w === W && h === H) return true;
      free();
      try {
        copy ||= program(gl, BLIT_VERT, BLIT_FRAG);
        tri ||= screenTriangle(gl);
        tex = texture(gl, gl.NEAREST);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
        gl.bindTexture(gl.TEXTURE_2D, null);
        depth = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, W, H);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (!complete) throw new Error('chapel: the still layer is not a complete framebuffer');
      } catch {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        free();
        if (!gl.isContextLost()) failed = true;
        return false;
      }
      w = W;
      h = H;
      gen++;
      return true;
    },
    /** A relight starts: what is drawn next goes into it (the viewport is the canvas's, the same size). */
    begin() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    },
    /** A relight ends: its depth is let go unstored, and the screen is drawn on again. */
    end() {
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    /** Copies it onto the screen, pixel for pixel. */
    blit() {
      if (!copy || !tri) return;
      gl.useProgram(copy.p);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      bindTextures(gl, copy, [['uImg', tex]]);
      tri.draw();
      gl.bindTexture(gl.TEXTURE_2D, null); // never bound while it is drawn into
    },
    free,
    /** The context is lost, and all it held with it. */
    lost() {
      fbo = tex = depth = null;
      copy = null;
      tri = null;
      w = h = 0;
    },
    /** The context is back: it may be tried again (allocated anew when next used). */
    restored() {
      failed = false;
    },
  };
}

/** @param {WebGL2RenderingContext} gl */
export function createScreen(gl) {
  const tri = screenTriangle(gl);
  const framed = program(gl, SCREEN_VERT, FRAME_FRAG);
  const still = program(gl, SCREEN_VERT, STILL_FRAG);
  const video = texture(gl);
  /** The still's picture and its four maps (a, b, c, t): put up one at a time while the move into it plays, let go
   * back in the room. `of` is the still they are, `up` how many of its five are up.
   * @type {{ tex: (WebGLTexture | null)[], of: { img: ImageBitmap, maps: ImageBitmap[] } | null, up: number,
   *   size: number[], mapSize: number[] }} */
  const stillTex = { tex: [null, null, null, null, null], of: null, up: 0, size: [1, 1], mapSize: [1, 1] };
  let generation = 0;
  const dropStill = () => {
    for (const t of stillTex.tex) if (t) gl.deleteTexture(t);
    stillTex.tex = [null, null, null, null, null];
    stillTex.of = null;
    stillTex.up = 0;
  };
  /** One pixel for the video's texture: its last frame let go. */
  const dropVideo = () => {
    gl.bindTexture(gl.TEXTURE_2D, video);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  };

  return {
    video,
    /** The relit still kept between relights (see createLayer). */
    layer: createLayer(gl),
    /** Counts the stills set: a picture kept from an earlier one is out of date. */
    get generation() {
      return generation;
    },
    /** The current frame of a playing video, into its texture. @param {HTMLVideoElement} v */
    uploadFrame(v) {
      upload(gl, video, v);
    },
    /**
     * Puts up the next of a still's five pictures (one a call, so the frames of the move into it share the work),
     * over whatever still was up: only while no still is drawn (a filmed frame on screen). True once all five are up.
     * @param {{ img: ImageBitmap, maps: ImageBitmap[] }} s
     */
    stage(s) {
      if (stillTex.of !== s) {
        dropStill();
        stillTex.of = s;
        generation++;
      }
      if (stillTex.up === 5) return true;
      const pic = [s.img, ...s.maps][stillTex.up];
      if (!pic.width) {
        dropStill(); // let go meanwhile (closed): read again from the phone when next asked for
        return false;
      }
      const t = storage(gl, pic.width, pic.height);
      put(gl, t, pic);
      stillTex.tex[stillTex.up++] = t;
      return stillTex.up === 5;
    },
    /**
     * Sets the still to draw: its picture and its four maps (what the move into it has not put up yet goes up now).
     * False if it cannot be (its pictures were let go meanwhile).
     * @param {{ img: ImageBitmap, maps: ImageBitmap[] }} s
     */
    setStill(s) {
      for (let i = 0; i < 5 && !this.stage(s); i++);
      if (stillTex.up < 5) return false;
      stillTex.size = [s.img.width, s.img.height];
      stillTex.mapSize = [s.maps[0].width, s.maps[0].height];
      generation++;
      return true;
    },
    /** Lets go of the video's last frame (the still is up). */
    dropVideo,
    /** Back in the room, which shows neither: lets go of the still's pictures and the video's last frame. */
    release() {
      dropStill();
      dropVideo();
      generation++;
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
      const [img, a, b, c, t] = stillTex.tex;
      if (stillTex.up < 5) return; // none up (it is never drawn then)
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
        ['uImg', img],
        ['uA', a],
        ['uB', b],
        ['uC', c],
        ['uT', t],
      ]);
      tri.draw();
      gl.depthMask(true);
    },
  };
}

/** @typedef {ReturnType<typeof createScreen>} Screen */
