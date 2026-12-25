// @ts-check
// A set place's finished pictures: six, all the way round the eye, path-traced from exactly there, each with a small
// map of how much of its light comes from the desk's candles, the altar's and the great crown's, so the picture
// lives as they flicker; one of what is left when they burn low; and, where the night can be seen, one of the open sky
// and the cloud (shaders.js moves them, night.js says how). While gliding, the same six are laid into a `Slot` and painted onto the live room wherever
// the place could see it (its distance map says), so the film-quality picture gives way to the walk and back
// without a cut.

import { bindTextures, decode, press, pressed, texture, under, unpack } from './gl.js';
import { mat4, multiply } from './math.js';
import { tell } from './night.js';
import { SIZES, TILE } from './shaders.js';

/** @typedef {{ eye: number[], yaw: number, tilt?: number, door?: number, seen: number[], clock: number,
 *   letter?: Record<string, { x: number, y: number, w: number, h: number }> }} PlaceSpec `letter`: where the sealed
 *   letter lies on each picture that sees it (its dots, from the foot) */
/** @typedef {{ pic: WebGLTexture, share: WebGLTexture, dim: WebGLTexture | null, mask: WebGLTexture | null,
 *   letter: { x: number, y: number, with_: ImageBitmap | Uint8Array, without: ImageBitmap | Uint8Array,
 *   shape?: import('./gl.js').Shape } | null, size: number, rows: number, shape?: import('./gl.js').Shape,
 *   src: ImageBitmap | Uint8Array | null }} Face `src`: what is still to be sent up, a decoded picture or the graphics
 *   card's own blocks (`shape`) */

export const FACES = ['N', 'E', 'S', 'W', 'U', 'D'];
/** Each picture's right, up and forward in the place's own axes (north is -z). @type {Record<string, number[][]>} */
const AXES = {
  N: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, -1],
  ],
  E: [
    [0, 0, 1],
    [0, 1, 0],
    [1, 0, 0],
  ],
  S: [
    [-1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  W: [
    [0, 0, -1],
    [0, 1, 0],
    [-1, 0, 0],
  ],
  U: [
    [1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
  D: [
    [1, 0, 0],
    [0, 0, -1],
    [0, -1, 0],
  ],
};
const PAD = 8; // dots of margin round each picture in its file
const FAR = 1024; // and of its distances: as fine, or a thin candle goes unseen and is painted on the wall behind it
/** A picture goes to the graphics card this many rows a frame, so no frame waits long. */
const STRIP = 640;

/** The place's own axes in the room's, as three rows: right, up, back. @param {PlaceSpec} p */
export function axesOf(p) {
  const y = (p.yaw * Math.PI) / 180;
  const t = ((p.tilt ?? 0) * Math.PI) / 180;
  const [cy, sy, ct, st] = [Math.cos(y), Math.sin(y), Math.cos(t), Math.sin(t)];
  return {
    right: [cy, 0, sy],
    up: [-sy * st, ct, cy * st],
    back: [-sy * ct, -st, cy * ct],
  };
}
/** A direction in the place's axes, in the room's. @param {ReturnType<typeof axesOf>} a @param {number[]} v */
const out = (a, v) => [0, 1, 2].map((i) => a.right[i] * v[0] + a.up[i] * v[1] + a.back[i] * v[2]);
/** The room's directions into the place's axes, as WebGL takes a 3 x 3 (column by column).
 * @param {ReturnType<typeof axesOf>} a */
export const turnOf = (a) =>
  new Float32Array([a.right[0], a.up[0], a.back[0], a.right[1], a.up[1], a.back[1], a.right[2], a.up[2], a.back[2]]);

/** One place's pictures, on their way to the graphics card or there. */
export class Around {
  /** @param {WebGL2RenderingContext} gl @param {string} id @param {PlaceSpec} spec @param {Promise<Blob>} pack
   * @param {{ yaw: number, pitch: number }} [toward] the way one will face there: what lies that way comes first
   * @param {() => void} [told] another picture may be sent up */
  constructor(gl, id, spec, pack, toward = { yaw: spec.yaw, pitch: spec.tilt ?? 0 }, told = () => {}) {
    this.gl = gl;
    this.id = id;
    this.spec = spec;
    this.axes = axesOf(spec);
    this.told = told;
    /** goes up whenever a picture changes */
    this.told_ = 0;
    const { back } = axesOf({ ...spec, yaw: toward.yaw, tilt: toward.pitch });
    const off = Object.fromEntries(FACES.map((k) => [k, out(this.axes, AXES[k][2]).reduce((n, v, i) => n + v * back[i], 0)]));
    this.order = [...FACES].sort((a, b) => off[a] - off[b]);
    /** @type {() => void} */
    this.next = () => {};
    /** @type {Record<string, Face>} */
    this.faces = {};
    this.gone = false;
    this.ready = false;
    this.sealed = false;
    /** @type {string[]} what is still to go up */
    this.left = [];
    this.opened = this.open(pack);
    this.opened.catch(() => {});
  }
  /** @param {Promise<Blob>} pack */
  async open(pack) {
    const files = await unpack(await pack);
    for (const k of this.order) {
      // (a large one takes 45 MB until it is sent up)
      while (this.left.length > 1 && !this.gone) await new Promise((r) => (this.next = () => r(undefined)));
      if (this.gone) return;
      const put = files.get(`${k}.astc`);
      const patch = files.get(`${k}l.astc`);
      const got = await Promise.all(
        [k, `${k}f`, `${k}n`, `${k}m`, `${k}l`].map((n) => {
          const f = files.get(`${n}.webp`);
          return f ? decode(f) : null;
        }),
      );
      const blocks = put && new Uint8Array(await put.arrayBuffer());
      const [a, b, dim, mask, with_] = /** @type {(ImageBitmap | null)[]} */ (got);
      const at = with_ && this.spec.letter?.[k];
      const without = at && a ? await createImageBitmap(a, at.x, at.y, at.w, at.h) : null;
      /** @type {Face['letter']} */
      let letter = with_ && at && without ? { x: at.x, y: at.y, with_, without } : null;
      if (blocks && put.shape && patch?.shape) {
        const [, , , , x, y] = patch.shape;
        const [with_, without] = [new Uint8Array(await patch.arrayBuffer()), under(blocks, put.shape, patch.shape)];
        letter = { x, y, with_, without, shape: patch.shape };
      }
      if (this.gone) {
        for (const g of [...got, without]) g?.close();
        return;
      }
      const { gl } = this;
      const small = (/** @type {ImageBitmap | null | undefined} */ src) => {
        if (!src) return null;
        const t = texture(gl);
        plain(gl);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
        src.close();
        return t;
      };
      const src = blocks ?? /** @type {ImageBitmap} */ (a);
      const size = put?.shape?.[0] ?? /** @type {ImageBitmap} */ (a).width;
      const pic = put?.shape ? pressed(gl, put.shape) : texture(gl);
      if (!put) gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
      this.faces[k] = {
        pic,
        share: /** @type {WebGLTexture} */ (small(b)),
        dim: small(dim),
        mask: small(mask),
        letter,
        size,
        rows: 0,
        shape: put?.shape,
        src,
      };
      this.left.push(k);
      this.told();
    }
  }
  /** Sends the next few rows up. Returns the picture that has just been finished, if one has.
   * @param {number} [all] how many rows (blocks, which are far fewer bytes, twice as many) */
  feed(all = STRIP) {
    const k = this.left[0];
    if (!k) return '';
    const { gl } = this;
    const f = this.faces[k];
    if (!f.src) return '';
    if (f.shape && f.src instanceof Uint8Array) {
      const h = 2 * all - ((2 * all) % f.shape[2]);
      press(gl, f.pic, f.shape, f.src, f.rows, h);
      f.rows += h;
    } else {
      const h = Math.min(all, f.size - f.rows);
      gl.bindTexture(gl.TEXTURE_2D, f.pic);
      plain(gl);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, f.rows);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, f.rows, f.size, h, gl.RGBA, gl.UNSIGNED_BYTE, /** @type {ImageBitmap} */ (f.src));
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      f.rows += h;
    }
    if (f.rows < f.size) return '';
    this.told_++;
    close(f.src);
    f.src = null;
    this.left.shift();
    this.next();
    this.ready = FACES.every((n) => this.faces[n] && !this.faces[n].src);
    if (this.sealed) this.write(k);
    return k;
  }
  /** Lays the sealed letter on the desk in these pictures, or takes it up. Returns the pictures it changed.
   * @param {boolean} on */
  letter(on) {
    if (on === this.sealed) return [];
    this.sealed = on;
    return FACES.filter((k) => this.faces[k]?.letter && !this.faces[k].src).map((k) => this.write(k));
  }
  /** @param {string} k */
  write(k) {
    const { gl } = this;
    const { pic, letter } = this.faces[k];
    if (letter) {
      this.told_++;
      gl.bindTexture(gl.TEXTURE_2D, pic);
      plain(gl);
      const src = this.sealed ? letter.with_ : letter.without;
      if (letter.shape && src instanceof Uint8Array)
        press(gl, pic, letter.shape, src, 0, letter.shape[1], 0, [letter.x, letter.y]);
      else gl.texSubImage2D(gl.TEXTURE_2D, 0, letter.x, letter.y, gl.RGBA, gl.UNSIGNED_BYTE, /** @type {ImageBitmap} */ (src));
    }
    return k;
  }
  /** Whether every picture is there that one sees any of. @param {Float32Array} viewProj */
  sees(viewProj) {
    return (
      this.ready ||
      (!this.gone &&
        FACES.every((k) => (this.faces[k] && !this.faces[k].src) || !inSight(viewProj, this.spec.eye, ...this.lies(k))))
    );
  }
  /** Where a picture hangs: half its width, half its height and its middle, from the eye. @param {string} k
   * @returns {[number[], number[], number[]]} */
  lies(k) {
    const [x, y, z] = AXES[k].map((v) => out(this.axes, v).map((n) => n * 40));
    return [x, y, z];
  }
  /** The pictures there are and one sees any of, those that see none of the night first. @param {Float32Array} viewProj
   * @returns {[Face, [number[], number[], number[]]][]} */
  seen(viewProj) {
    return FACES.filter((k) => this.faces[k] && !this.faces[k].src)
      .sort((a, b) => Number(Boolean(this.faces[a].mask)) - Number(Boolean(this.faces[b].mask)))
      .map((k) => /** @type {[Face, [number[], number[], number[]]]} */ ([this.faces[k], this.lies(k)]))
      .filter(([, l]) => inSight(viewProj, this.spec.eye, ...l));
  }
  /** Draws a square where each of them hangs, with a program of one's own; `ask` false leaves one out. Returns how many.
   * @param {Float32Array} viewProj @param {import('./gl.js').Program} prog @param {import('./gl.js').Mesh} quad
   * @param {(f: Face) => unknown} ask */
  each(viewProj, prog, quad, ask) {
    const { gl } = this;
    let n = 0;
    gl.disable(gl.CULL_FACE);
    gl.uniform3fv(prog.u('uEye'), this.spec.eye);
    for (const [f, [x, y, z]] of this.seen(viewProj)) {
      if (ask(f) === false) continue;
      n++;
      gl.uniform3fv(prog.u('uX'), x);
      gl.uniform3fv(prog.u('uY'), y);
      gl.uniform3fv(prog.u('uAt'), z);
      gl.uniform2f(prog.u('uInner'), (f.size - 2 * PAD) / f.size, PAD / f.size);
      quad.draw(gl.TRIANGLE_STRIP);
    }
    return n;
  }
  /** The six round the eye. @param {import('./gl.js').Program[]} progs for a picture that sees none of the night, and
   * for one that does @param {import('./gl.js').Mesh} quad
   * @param {{ viewProj: Float32Array, fade: number, flick: number, live: number[], none: WebGLTexture,
   *   night: import('./night.js').Night, only?: boolean }} o `none`: a white dot, for a picture with nothing to say of the
   *   small hours; `only`: just the pictures that see the night, against the depth there is (keep.js) */
  draw(progs, quad, o) {
    const { gl } = this;
    if (!o.only) gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    if (o.fade < 1) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else gl.disable(gl.BLEND);
    /** @type {import('./gl.js').Program | null} */
    let was = null;
    for (const [f, [x, y, z]] of this.seen(o.viewProj)) {
      if (o.only && !f.mask) continue;
      const prog = progs[f.mask ? 1 : 0];
      if (prog !== was) {
        was = prog;
        gl.useProgram(prog.p);
        gl.uniformMatrix4fv(prog.u('uViewProj'), false, o.viewProj);
        gl.uniform3fv(prog.u('uEye'), this.spec.eye);
        gl.uniform4fv(prog.u('uLive'), o.live);
        gl.uniform1f(prog.u('uFade'), o.fade);
        gl.uniform1f(prog.u('uFlick'), o.flick);
        gl.uniform1f(prog.u('uLate'), o.night.late);
        if (f.mask) tell(gl, prog, o.night);
      }
      gl.uniform3fv(prog.u('uX'), x);
      gl.uniform3fv(prog.u('uY'), y);
      gl.uniform3fv(prog.u('uAt'), z);
      gl.uniform2f(prog.u('uInner'), (f.size - 2 * PAD) / f.size, PAD / f.size);
      bindTextures(gl, prog, [
        ['uPic', f.pic],
        ['uShare', f.share],
        ['uDim', f.dim ?? o.none],
        ...(f.mask ? /** @type {[string, WebGLTexture][]} */ ([['uMask', f.mask], ['uMoon', o.night.disc]]) : []),
      ]);
      quad.draw(gl.TRIANGLE_STRIP);
    }
    gl.depthMask(true);
  }
  drop() {
    this.gone = true;
    this.next();
    for (const f of Object.values(this.faces)) {
      for (const t of [f.pic, f.share, f.dim, f.mask]) this.gl.deleteTexture(t);
      for (const b of [f.src, f.letter?.with_, f.letter?.without]) close(b);
    }
    this.faces = {};
    this.left = [];
    this.ready = false;
  }
}
/** Whether any of a picture is on screen. @param {Float32Array} m @param {number[]} eye @param {number[]} x
 * @param {number[]} y @param {number[]} z */
function inSight(m, eye, x, y, z) {
  const c = [-1, 1].flatMap((a) =>
    [-1, 1].map((b) => {
      const p = eye.map((e, i) => e + z[i] + x[i] * a + y[i] * b);
      return [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15],
      ];
    }),
  );
  return !(
    c.every((q) => q[0] < -q[2]) ||
    c.every((q) => q[0] > q[2]) ||
    c.every((q) => q[1] < -q[2]) ||
    c.every((q) => q[1] > q[2])
  );
}
const close = (/** @type {ImageBitmap | Uint8Array | null | undefined} */ b) => {
  if (b instanceof ImageBitmap) b.close();
};
const plain = (/** @type {WebGL2RenderingContext} */ gl) => {
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
};

/** A place's pictures and distances, small, for painting onto the live room at either end of a glide. The pictures (57 MB)
 * are there only while one walks or is about to; the distances (13 MB) as long as one stands there, for what hides a
 * surface from there. */
export class Slot {
  /** @param {WebGL2RenderingContext} gl */
  constructor(gl) {
    this.gl = gl;
    /** @type {WebGLTexture | null} */
    this.pics = null;
    /** @type {WebGLTexture | null} */
    this.far = null;
    this.fbo = gl.createFramebuffer();
    this.from = gl.createFramebuffer();
    this.id = '';
    /** @type {PlaceSpec} */
    this.spec = { eye: [0, 0, 0], yaw: 0, seen: [], clock: 0 };
    this.turn = new Float32Array(9);
    this.axes = axesOf(this.spec);
    /** @type {Set<string>} */
    this.laid = new Set();
    /** @type {number[]} */
    this.left = [];
    this.up = 0;
    this.w = 0;
  }
  /** @param {string} id @param {PlaceSpec} spec */
  take(id, spec) {
    this.id = id;
    this.spec = spec;
    this.axes = axesOf(spec);
    this.turn = turnOf(this.axes);
    this.laid.clear();
    this.left = [0, 1, 2, 3, 4, 5];
    this.up = this.w = 0;
  }
  get whole() {
    return this.laid.size === 6 && !this.left.length;
  }
  /** Lets go of its pictures, and with `all` of the place itself. @param {boolean} [all] */
  shut(all = false) {
    this.gl.deleteTexture(this.pics);
    this.pics = null;
    this.laid.clear();
    this.up = this.w = 0;
    if (!all) return;
    this.gl.deleteTexture(this.far);
    this.far = null;
    this.id = '';
    this.left = [];
  }
  /** Lays one picture in. @param {Around} a @param {string} k @param {import('./gl.js').Program} prog
   * @param {import('./gl.js').Mesh} quad @param {number} late @param {WebGLTexture} none */
  lay(a, k, prog, quad, late, none) {
    const { gl } = this;
    const f = a.faces[k];
    this.pics ??= array(gl, gl.RGBA8, TILE, SIZES);
    const i = FACES.indexOf(k);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.pics, 0, i);
    gl.viewport(0, 0, TILE, TILE);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(prog.p);
    gl.uniform2f(prog.u('uInner'), (f.size - 2 * PAD) / f.size, PAD / f.size);
    gl.uniform1f(prog.u('uLate'), late);
    bindTextures(gl, prog, [
      ['uPic', f.pic],
      ['uDim', f.dim ?? none],
    ]);
    quad.draw(gl.TRIANGLE_STRIP);
    // and its smaller sizes, each from the last
    for (let n = 1; n < SIZES; n++) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.from);
      gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.pics, n - 1, i);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fbo);
      gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.pics, n, i);
      const [a, b] = [TILE >> (n - 1), TILE >> n];
      gl.blitFramebuffer(0, 0, a, a, 0, 0, b, b, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.laid.add(k);
  }
  /** Measures one direction: draws the room there as distances, and keeps the nearest round each dot.
   * @param {(viewProj: Float32Array, spec: PlaceSpec) => void} room @param {ReturnType<typeof depthFor>} on
   * @param {import('./gl.js').Program} prog @param {import('./gl.js').Mesh} quad */
  measure(room, on, prog, quad) {
    const i = this.left.pop();
    if (i === undefined) return;
    const { gl } = this;
    this.far ??= array(gl, gl.R16F, FAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, on.fbo);
    gl.viewport(0, 0, FAR, FAR);
    distances(gl, room, this.spec, AXES[FACES[i]].map((v) => out(this.axes, v)), 1);
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.far, 0, i);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(prog.p);
    bindTextures(gl, prog, [['uPic', on.tex]]);
    quad.draw(gl.TRIANGLE_STRIP);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}
/** What they are measured on. @param {WebGL2RenderingContext} gl */
export function depthFor(gl) {
  const b = /** @type {WebGLRenderbuffer} */ (gl.createRenderbuffer());
  gl.bindRenderbuffer(gl.RENDERBUFFER, b);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, FAR, FAR);
  const tex = texture(gl, gl.NEAREST);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, FAR, FAR);
  const fbo = /** @type {WebGLFramebuffer} */ (gl.createFramebuffer());
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, b);
  const drop = () => {
    gl.deleteFramebuffer(fbo);
    gl.deleteRenderbuffer(b);
    gl.deleteTexture(tex);
  };
  return { fbo, tex, drop };
}
/** Draws the room as distances from an eye, onto what is bound. @param {WebGL2RenderingContext} gl
 * @param {(viewProj: Float32Array, spec: PlaceSpec) => void} room @param {PlaceSpec} spec
 * @param {number[][]} axes right, up and forward @param {number} tan half of what is taken in */
export function distances(gl, room, spec, [x, y, z], tan) {
  const V = mat4();
  for (let k = 0; k < 3; k++) {
    V[k * 4] = x[k];
    V[k * 4 + 1] = y[k];
    V[k * 4 + 2] = -z[k];
  }
  const e = spec.eye;
  V[12] = -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]);
  V[13] = -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]);
  V[14] = z[0] * e[0] + z[1] * e[1] + z[2] * e[2];
  const P = mat4();
  const [n, f] = [0.03, 120];
  P[0] = P[5] = 1 / tan;
  P[10] = (f + n) / (n - f);
  P[11] = -1;
  P[14] = (2 * f * n) / (n - f);
  P[15] = 0;
  gl.depthMask(true);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  room(multiply(mat4(), P, V), spec);
}
/** Six sheets in one. @param {WebGL2RenderingContext} gl @param {number} format @param {number} size @param {number} [sizes] how many,
 * each half the last */
export function array(gl, format, size, sizes = 1) {
  const t = /** @type {WebGLTexture} */ (gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, sizes, format, size, size, 6);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.LINEAR);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.CLAMP_TO_EDGE);
  if (sizes > 1) gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  return t;
}
