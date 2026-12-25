// @ts-check
// The still one looks at, kept. Once the eye has come to rest, what the place's pictures give is drawn once, made crisper than a
// single look at them can be, and from then on only laid on the screen again, with the candles' flicker over it; the night
// outside, which lives but slowly, is drawn anew every other time, there and nowhere else. The pictures' own shader (shaders.js) does all of the
// drawing here, whatever it makes of a colour; this only remembers it. When anything changes, the pictures are drawn as
// ever until all is still again.

const HEAD = '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\n';
const FLAT = `${HEAD}
layout(location = 0) in vec2 aCorner;
void main() { gl_Position = vec4(aCorner, 0., 1.); }`;
/** How far a colour may answer a flicker, at the most: what `uHow` holds is over this. */
const MOST = 2.5;
/** A flicker to try it with. */
const TRY = 1.12;
const FACE_VERT = `${HEAD}
layout(location = 0) in vec2 aCorner;
uniform mat4 uViewProj;
uniform vec3 uAt, uX, uY, uEye;
out vec2 vUv;
void main() { vUv = aCorner * .5 + .5; gl_Position = uViewProj * vec4(uEye + uAt + uX * aCorner.x + uY * aCorner.y, 1.); }`;

/** [vertex, fragment] of each program `createKeep` is given, in turn. @type {[string, string][]} */
export const KEEP = [
  // how each spot answers a flicker: which candles light it, times how much of a flicker the film lets through there
  [
    FACE_VERT,
    `${HEAD}
in vec2 vUv;
uniform sampler2D uShare, uOne, uTwo;
uniform vec2 uInner;
out vec4 color;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float a = dot(texelFetch(uOne, at, 0).rgb, vec3(1.)), b = dot(texelFetch(uTwo, at, 0).rgb, vec3(1.));
  float how = a < .03 ? 1. : clamp((b / a - 1.) / ${(TRY - 1).toFixed(3)}, 0., ${MOST.toFixed(1)});
  color = vec4(texture(uShare, vUv * uInner.x + uInner.y).rgb, 1.) * how / ${MOST.toFixed(1)};
}`,
  ],
  // where the night is seen, as the pictures' own shader has it (uMask.r over .12)
  [
    FACE_VERT,
    `${HEAD}
in vec2 vUv;
uniform sampler2D uMask;
uniform vec2 uInner;
out vec4 color;
void main() { if (texture(uMask, vUv * uInner.x + uInner.y).r < .115) discard; color = vec4(0.); }`,
  ],
  // crisper: what lying between two dots of the picture took from it is given back, never past what stands beside it
  [
    FLAT,
    `${HEAD}
uniform sampler2D uRaw;
uniform float uMuch, uWide;
out vec4 color;
void main() {
  vec2 px = 1. / vec2(textureSize(uRaw, 0)), st = gl_FragCoord.xy * px, w = px * uWide;
  vec3 c = texture(uRaw, st).rgb, l = texture(uRaw, st - vec2(w.x, 0.)).rgb, r = texture(uRaw, st + vec2(w.x, 0.)).rgb;
  vec3 d = texture(uRaw, st - vec2(0., w.y)).rgb, u = texture(uRaw, st + vec2(0., w.y)).rgb;
  vec3 lo = min(c, min(min(l, r), min(d, u))), hi = max(c, max(max(l, r), max(d, u)));
  color = vec4(clamp(c + uMuch * (4. * c - l - r - d - u), lo - .02, hi + .02), 1.);
}`,
  ],
  // and laid on the screen
  [
    FLAT,
    `${HEAD}
uniform sampler2D uKept, uHow;
uniform vec4 uStir; // the flicker of the desk's candles, the altar's and the crown's, over the rest's; and the rest's
out vec4 color;
void main() {
  vec4 k = texelFetch(uKept, ivec2(gl_FragCoord.xy), 0), h = texture(uHow, gl_FragCoord.xy / vec2(textureSize(uKept, 0)));
  color = vec4(k.rgb * (1. + dot(h, uStir) * ${MOST.toFixed(1)}), 1.);
}`,
  ],
];
const MUCH = 0.22;
/** The print's grain (grade.js) in what is made crisper, which makes nearly twice as much of it. */
const GRAIN = 0.003;
/** Pictures it takes for a still to come to its full sharpness: at once it would be seen to jump. */
const STEPS = 6;

/** @param {WebGL2RenderingContext} gl @param {import('./gl.js').Program[]} progs of `KEEP`
 * @param {import('./gl.js').Mesh} quad */
export function createKeep(gl, [how, sky, crisp, lay], quad) {
  /** @typedef {{ tex: WebGLTexture, w: number, h: number }} Sheet */
  const fbo = gl.createFramebuffer();
  /** @type {Sheet | null} */
  let kept = null;
  /** @type {Sheet | null} */
  let raw = null;
  /** @type {Sheet | null} */
  let stir = null;
  let was = '';
  const seen = new Float32Array(16);
  let n = 0;
  /** @type {WebGLRenderbuffer | null} nearest of all where the night is, so that nothing but the night is drawn anew */
  let glass = null;

  /** @param {Sheet | null} s @param {number} format @param {number} w @param {number} h */
  const sheet = (s, format, w, h) => {
    if (s?.w === w && s.h === h) return s;
    if (s) gl.deleteTexture(s.tex);
    const tex = /** @type {WebGLTexture} */ (gl.createTexture());
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    return { tex, w, h };
  };
  /** @param {Sheet} s */
  const onto = (s) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.tex, 0);
    gl.viewport(0, 0, s.w, s.h);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  };
  /** @param {import('./gl.js').Program} prog @param {[string, WebGLTexture][]} list */
  const use = (prog, list) => {
    gl.useProgram(prog.p);
    list.forEach(([name, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(prog.u(name), i);
    });
  };
  const drop = (/** @type {Sheet | null} */ s) => {
    if (s) gl.deleteTexture(s.tex);
    return null;
  };

  /** @param {import('./around.js').Around} a @param {Float32Array} viewProj
   * @param {(flick: number, size: { width: number, height: number }) => void} draw
   * @param {number} w @param {number} h */
  function take(a, viewProj, draw, w, h) {
    raw = sheet(raw, gl.RGB10_A2, w, h);
    kept = sheet(kept, gl.RGB10_A2, w, h);
    onto(raw);
    draw(1, { width: w, height: h });
    const [sw, sh] = [Math.ceil(w / 4), Math.ceil(h / 4)];
    const pair = [1, TRY].map((flick) => {
      const s = sheet(null, gl.RGB10_A2, sw, sh);
      onto(s);
      draw(flick, { width: sw, height: sh });
      return s;
    });
    stir = sheet(stir, gl.RGBA8, sw, sh);
    onto(stir);
    use(how, []);
    gl.uniformMatrix4fv(how.u('uViewProj'), false, viewProj);
    a.each(viewProj, how, quad, (f) =>
      use(how, [
        ['uShare', f.share],
        ['uOne', pair[0].tex],
        ['uTwo', pair[1].tex],
      ]),
    );
    for (const s of pair) drop(s);
    // where the night is seen
    gl.deleteRenderbuffer(glass);
    glass = null;
    if (!a.seen(viewProj).some(([f]) => f.mask)) return;
    glass = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, glass);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    onto(kept);
    behind(true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    gl.depthRange(0, 0);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.useProgram(sky.p);
    gl.uniformMatrix4fv(sky.u('uViewProj'), false, viewProj);
    a.each(viewProj, sky, quad, (f) => (f.mask ? use(sky, [['uMask', f.mask]]) : false));
    gl.colorMask(true, true, true, true);
    gl.depthRange(0, 1);
    gl.depthFunc(gl.LEQUAL);
    behind(false);
  }
  const behind = (/** @type {boolean} */ on) =>
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, on ? glass : null);

  return {
    /** Draws the place's pictures from what is kept, if nothing has changed since the last time but the flames and the night.
     * Returns whether it has, and whether it would like another go soon.
     * @param {import('./around.js').Around} a
     * @param {{ viewProj: Float32Array, flick: number, live: number[] }} o @param {string} mark whatever else changes them
     * @param {number} dot a dot of the pictures on the screen, in the screen's own
     * @param {(o: { viewProj: Float32Array, flick: number, live: number[], fade: number, only?: boolean,
     *   size?: { width: number, height: number }, grain?: number }) => void} draw the pictures themselves, printed (grade.js) for
     *   a sheet of that size and with that grain, if they are given
     * @returns {{ done: boolean, more: boolean }} */
    show(a, o, mark, dot, draw) {
      const { viewProj } = o;
      const { width, height } = gl.canvas;
      const now = `${a.id} ${a.told_} ${width} ${height} ${mark}`;
      if (now !== was || viewProj.some((v, i) => v !== seen[i])) {
        was = now;
        seen.set(viewProj);
        n = 0;
        return { done: false, more: false };
      }
      n++;
      if (n < 2) return { done: false, more: true };
      const first = n === 2;
      const at = { viewProj, live: [0, 0, 0, 0], fade: 1 };
      if (first) take(a, viewProj, (flick, size) => draw({ ...at, flick, size, grain: GRAIN }), width, height);
      if (!kept || !stir) return { done: false, more: false };
      const fresh = Boolean(raw);
      if (raw) {
        onto(kept);
        use(crisp, [['uRaw', raw.tex]]);
        gl.uniform1f(crisp.u('uMuch'), (MUCH * Math.min(n - 1, STEPS)) / STEPS);
        gl.uniform1f(crisp.u('uWide'), Math.max(1, dot * 0.8));
        quad.draw(gl.TRIANGLE_STRIP);
        if (n > STEPS) raw = drop(raw);
      }
      if (glass && (fresh || n % 2)) {
        onto(kept);
        behind(true);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.GREATER);
        draw({ ...at, flick: 1, only: true });
        gl.depthFunc(gl.LEQUAL);
        gl.disable(gl.DEPTH_TEST);
        behind(false);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      use(lay, [
        ['uKept', kept.tex],
        ['uHow', stir.tex],
      ]);
      const [x, y, z, w] = o.live;
      // flick * (1 + share . live + rest * w), over what it was drawn with
      gl.uniform4f(lay.u('uStir'), o.flick * (x - w), o.flick * (y - w), o.flick * (z - w), o.flick * (1 + w) - 1);
      quad.draw(gl.TRIANGLE_STRIP);
      return { done: true, more: Boolean(raw) };
    },
    /** Lets go of it all: one is on the way somewhere. */
    free() {
      if (!kept && !raw) return;
      kept = drop(kept);
      raw = drop(raw);
      stir = drop(stir);
      gl.deleteRenderbuffer(glass);
      glass = null;
      was = '';
    },
  };
}
