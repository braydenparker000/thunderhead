// @ts-check
// What a walk is drawn on: a sheet of its own, made once, of which a picture takes as large a part as the phone keeps smooth;
// so a change of sharpness moves no memory and nobody sees it. Each picture looks at every dot from a hair's breadth beside
// where the last one did, and what the ones before it saw, moved to where that lies now, is taken with it: after a few,
// every dot has been looked at many times over, for the price of once. That is what smooths the edges, and stills the
// glitter of gilding and fine mouldings, which four looks at an edge never did. Then it is laid on the canvas, crisply.

import { DITHER, SPECK } from './grade.js';

const HEAD = '#version 300 es\nprecision highp float;\nprecision mediump sampler2D;\nout vec4 color;\n';
export const SHOW_VERT = `#version 300 es
layout(location = 0) in vec2 aCorner;
void main() { gl_Position = vec4(aCorner, 0., 1.); }`;
/** A picture read between its dots by Catmull and Rom's curve, in five looks, and made so much (`more`) crisper than that, but
 * nowhere lighter or darker than what stands there. `at` in dots, `size` of the sheet, `most` the part of it that is filled. */
const CRISP = `
mediump vec3 crisp(sampler2D t, vec2 at, vec2 size, vec2 most, mediump float more) {
  vec2 m = floor(at - .5) + .5, f = at - m;
  mediump vec2 a = f * (-.5 + f * (1. - .5 * f)), b = 1. + f * f * (-2.5 + 1.5 * f), d = f * f * (-.5 + .5 * f), w = 1. - a - d;
  vec2 p = clamp(m - 1., vec2(.5), most - .5) / size, q = clamp(m + 1. - b / w, vec2(.5), most - .5) / size, r = clamp(m + 2., vec2(.5), most - .5) / size;
  mediump vec3 M = texture(t, q).rgb, L = texture(t, vec2(p.x, q.y)).rgb, R = texture(t, vec2(r.x, q.y)).rgb, D = texture(t, vec2(q.x, p.y)).rgb, U = texture(t, vec2(q.x, r.y)).rgb;
  mediump vec3 c = (M * w.x * w.y + (L * a.x + R * d.x) * w.y + (D * a.y + U * d.y) * w.x) / (w.x * w.y + (a.x + d.x) * w.y + (a.y + d.y) * w.x);
  return more > 0. ? clamp(c + more * (M - (L + R + D + U) * .25), min(M, min(min(L, R), min(D, U))) - .01, max(M, max(max(L, R), max(D, U))) + .01) : c;
}
`;
/** [vertex, fragment] of each program `createSmooth` is given, in turn. @type {[string, string][]} */
export const SMOOTH = [
  // this picture, and what the ones before it saw
  [
    SHOW_VERT,
    `${HEAD}
uniform sampler2D uLive, uPast;
uniform highp sampler2D uDepth;
uniform mat4 uBack; // from where a spot stands on this picture to where it stood on the last
uniform vec4 uPart; // how large this one is, and the last, dots
uniform float uNew; // how much of it counts, at the least
${CRISP}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), top = ivec2(uPart.xy) - 1;
  mediump vec3 c = texelFetch(uLive, p, 0).rgb, s = c, lo = c, hi = c;
  vec3 near = vec3(gl_FragCoord.xy, texelFetch(uDepth, p, 0).r);
  for (int i = 0; i < 4; i++) {
    int k = (i & 2) - 1, j = (i & 1) * 2 - 1;
    mediump vec3 n = texelFetch(uLive, clamp(p + (i < 2 ? ivec2(j, 0) : ivec2(0, j)), ivec2(0), top), 0).rgb;
    s += n;
    lo = min(lo, n);
    hi = max(hi, n);
    ivec2 q = clamp(p + ivec2(j, k), ivec2(0), top);
    float z = texelFetch(uDepth, q, 0).r;
    if (z < near.z) near = vec3(vec2(q) + .5, z);
  }
  vec4 b = uBack * vec4(near.xy / uPart.xy * 2. - 1., near.z * 2. - 1., 1.);
  vec2 was = (b.xy / b.w * .5 + .5) * uPart.zw + (gl_FragCoord.xy - near.xy) * uPart.zw / uPart.xy;
  if (uNew >= 1. || b.w <= 0. || any(lessThan(was, vec2(0.))) || any(greaterThan(was, uPart.zw))) { color = vec4(c, 1.); return; }
  // (what was seen before counts as far as it could have been seen here now, by the dot's neighbours)
  mediump vec3 past = clamp(crisp(uPast, was, vec2(textureSize(uPast, 0)), uPart.zw, 0.), mix(lo, s * .2, .15) - .004, mix(hi, s * .2, .15) + .004);
  color = vec4(mix(past, c, uNew), 1.);
}`,
  ],
  // and laid on the canvas
  [
    SHOW_VERT,
    `${HEAD}
uniform sampler2D uPic;
uniform vec4 uPart; // how large it is, and the canvas, dots
${SPECK}${CRISP}
void main() {
  mediump vec3 c = crisp(uPic, gl_FragCoord.xy * uPart.xy / uPart.zw, vec2(textureSize(uPic, 0)), uPart.xy, .4);
  color = vec4(c + speck() * ${DITHER}, 1.); // (so that no dark comes out in bands)
}`,
  ],
];
/** How far beside it each picture looks, in dots, in turn. */
const SIDES = Array.from({ length: 8 }, (_, i) => {
  const at = (/** @type {number} */ base) => {
    let [v, f] = [0, 1];
    for (let n = i + 1; n; n = Math.floor(n / base)) v += (f /= base) * (n % base);
    return v - 0.5;
  };
  return [at(2), at(3)];
});
/** How much of itself each picture gives, at the least. */
const NEW = 0.11;

/** What undoes a 4 x 4. @param {ArrayLike<number>} m */
function undo(m) {
  const a = Array.from({ length: 4 }, (_, r) => [...Array.from({ length: 4 }, (_, c) => m[c * 4 + r]), ...[0, 1, 2, 3].map((c) => +(c === r))]);
  for (let i = 0; i < 4; i++) {
    const p = a.reduce((b, row, r) => (r >= i && Math.abs(row[i]) > Math.abs(a[b][i]) ? r : b), i);
    [a[i], a[p]] = [a[p], a[i]];
    const d = a[i][i] || 1e-30;
    a[i] = a[i].map((v) => v / d);
    for (let r = 0; r < 4; r++) if (r !== i) a[r] = a[r].map((v, c) => v - a[r][i] * a[i][c]);
  }
  return Float64Array.from({ length: 16 }, (_, k) => a[k % 4][4 + (k >> 2)]);
}

/** @param {WebGL2RenderingContext} gl @param {import('./gl.js').Program[]} progs of `SMOOTH`
 * @param {import('./gl.js').Mesh} quad */
export function createSmooth(gl, [mix, show], quad) {
  /** @type {{ w: number, h: number, live: WebGLTexture, depth: WebGLTexture, past: WebGLTexture[], fbo: WebGLFramebuffer, to: WebGLFramebuffer[] } | null} */
  let on = null;
  const part = { w: 1, h: 1 };
  /** the last picture: how large it was, and how it was seen */
  const last = { w: 0, h: 0, view: new Float64Array(16) };
  const view = new Float32Array(16);
  let n = 0;
  let turn = 0;
  let fresh = true;
  const free = () => {
    if (!on) return;
    for (const t of [on.live, on.depth, ...on.past]) gl.deleteTexture(t);
    for (const f of [on.fbo, ...on.to]) gl.deleteFramebuffer(f);
    on = null;
  };
  /** @param {number} w @param {number} h */
  function make(w, h) {
    free();
    const sheet = (/** @type {number} */ format, /** @type {number} */ filter) => {
      const t = /** @type {WebGLTexture} */ (gl.createTexture());
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      return t;
    };
    const target = (/** @type {WebGLTexture} */ t) => {
      const f = /** @type {WebGLFramebuffer} */ (gl.createFramebuffer());
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return f;
    };
    const past = [0, 1].map(() => sheet(gl.RGB10_A2, gl.LINEAR));
    const [live, depth] = [sheet(gl.RGB10_A2, gl.NEAREST), sheet(gl.DEPTH_COMPONENT24, gl.NEAREST)];
    const fbo = target(live);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    on = { w, h, live, depth, past, fbo, to: past.map(target) };
    fresh = true;
  }
  /** @param {import('./gl.js').Program} prog @param {[string, WebGLTexture][]} list */
  const use = (prog, list) => {
    gl.useProgram(prog.p);
    list.forEach(([name, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(prog.u(name), i);
    });
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
  };
  return {
    free,
    /** The sheet itself, before anybody walks. @param {number} w the largest picture there may be @param {number} h */
    ready(w, h) {
      if (on?.w !== w || on.h !== h) make(w, h);
    },
    /** Nothing of what was seen before is of use: one stood, or was elsewhere. */
    cut() {
      fresh = true;
    },
    /** What is drawn from now on lands here. Returns the view to draw it with, a hair beside the one given, and how far
     * beside, over the picture's half. @param {number} w @param {number} h @param {Float32Array} viewProj */
    begin(w, h, viewProj) {
      if (!on || w > on.w || h > on.h) make(w, h);
      part.w = w;
      part.h = h;
      const [x, y] = SIDES[(turn = (turn + 1) % SIDES.length)].map((v, i) => (2 * v) / (i ? h : w));
      for (let c = 0; c < 16; c += 4) {
        const k = viewProj[c + 3];
        view.set([viewProj[c] + x * k, viewProj[c + 1] + y * k, viewProj[c + 2], k], c);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, on?.fbo ?? null);
      gl.viewport(0, 0, w, h);
      return { view, side: [x, y] };
    },
    /** Takes what the ones before it saw with it, and shows it on the canvas. @param {Float32Array} viewProj */
    end(viewProj) {
      if (!on) return;
      const { w, h } = part;
      n = 1 - n;
      gl.bindFramebuffer(gl.FRAMEBUFFER, on.to[n]);
      use(mix, [
        ['uLive', on.live],
        ['uDepth', on.depth],
        ['uPast', on.past[1 - n]],
      ]);
      const inv = undo(viewProj);
      const back = new Float32Array(16);
      for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) back[c * 4 + r] += last.view[k * 4 + r] * inv[c * 4 + k];
      gl.uniformMatrix4fv(mix.u('uBack'), false, back);
      gl.uniform4f(mix.u('uPart'), w, h, last.w, last.h);
      gl.uniform1f(mix.u('uNew'), fresh ? 1 : NEW);
      quad.draw(gl.TRIANGLE_STRIP);
      fresh = false;
      last.view.set(viewProj);
      [last.w, last.h] = [w, h];
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const { width, height } = gl.canvas;
      gl.viewport(0, 0, width, height);
      use(show, [['uPic', on.past[n]]]);
      gl.uniform4f(show.u('uPart'), w, h, width, height);
      quad.draw(gl.TRIANGLE_STRIP);
    },
  };
}
