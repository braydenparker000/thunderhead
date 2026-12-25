// @ts-check
// What a walk is drawn on: its edges, looked at four times over, come out smooth, and the picture then goes to the canvas.
// Only the live room needs that, for the finished pictures are smooth already; so the canvas itself keeps no such copies
// (at full sharpness they would take some 80 MB), and these are let go of when nobody has walked for a while.

const HEAD = '#version 300 es\nprecision mediump float;\n';
export const SHOW_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
void main() { gl_Position = vec4(aCorner, 0., 1.); }`;
export const SHOW_FRAG = `${HEAD}
uniform sampler2D uPic;
out vec4 color;
void main() { color = vec4(texelFetch(uPic, ivec2(gl_FragCoord.xy), 0).rgb, 1.); }`;

/** @param {WebGL2RenderingContext} gl @param {import('./gl.js').Program} show @param {import('./gl.js').Mesh} quad */
export function createSmooth(gl, show, quad) {
  const many = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
  /** @type {{ w: number, h: number, fbo: WebGLFramebuffer, color: WebGLRenderbuffer, depth: WebGLRenderbuffer,
   *   out: WebGLFramebuffer, tex: WebGLTexture } | null} */
  let on = null;
  function free() {
    if (!on) return;
    for (const f of [on.fbo, on.out]) gl.deleteFramebuffer(f);
    for (const b of [on.color, on.depth]) gl.deleteRenderbuffer(b);
    gl.deleteTexture(on.tex);
    on = null;
  }
  return {
    free,
    /** Whether it holds any memory. */
    get held() {
      return Boolean(on);
    },
    /** What is drawn from now on lands here. @param {number} w @param {number} h */
    begin(w, h) {
      if (on?.w !== w || on.h !== h) {
        free();
        const made = () => /** @type {WebGLRenderbuffer} */ (gl.createRenderbuffer());
        on = {
          w,
          h,
          fbo: /** @type {WebGLFramebuffer} */ (gl.createFramebuffer()),
          color: made(),
          depth: made(),
          out: /** @type {WebGLFramebuffer} */ (gl.createFramebuffer()),
          tex: /** @type {WebGLTexture} */ (gl.createTexture()),
        };
        gl.bindFramebuffer(gl.FRAMEBUFFER, on.fbo);
        for (const [at, b, format] of /** @type {[number, WebGLRenderbuffer, number][]} */ ([
          [gl.COLOR_ATTACHMENT0, on.color, gl.RGBA8],
          [gl.DEPTH_ATTACHMENT, on.depth, gl.DEPTH_COMPONENT24],
        ])) {
          gl.bindRenderbuffer(gl.RENDERBUFFER, b);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER, many, format, w, h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b);
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, on.tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
        for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, on.out);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, on.tex, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, on.fbo);
    },
    /** Shows it on the canvas, which is as large. */
    end() {
      if (!on) return;
      const { w, h } = on;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, on.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, on.out);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      // (so that a phone's graphics card need not write out what nobody reads again)
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(show.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, on.tex);
      gl.uniform1i(show.u('uPic'), 0);
      quad.draw(gl.TRIANGLE_STRIP);
    },
  };
}
