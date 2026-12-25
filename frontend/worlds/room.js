// @ts-check
// The live room: what one walks through between the set places. Its stone, wood, gold and glass (1.8
// million triangles in sections, only those in view drawn), lit by light baked for every surface, reflecting itself; the
// night outside with its city and stars; the flames, the motes of dust and the great clock's hands. All of it comes
// in the background after the first picture shows (`load`), a piece at a time, so the page never stalls.

import { array, distances, FACES, Slot } from './around.js';
import { bindTextures, breath, gunzip, kept, mesh, programs, texture, unpack } from './gl.js';
import { keepsTo } from './grade.js';
import { mat4, multiply } from './math.js';
import { moonAge, tell } from './night.js';
import { choose, cut, far, none, open, run, sides } from './pieces.js';
import * as S from './shaders.js';

/** @typedef {{ mat: string, nv: number, ni: number, lo: number[], sz: number[], u0: number[], us: number[],
 *   wide: number, pos: number, nor: number, tan: number, uv: number, lm: number, idx: number }} Section */
/** @typedef {[number[], number, number, string | null, number | null, number]} Mat colour, roughness, metal, picture,
 *   how many times it repeats a metre, relief */
/**
 * @typedef {object} Look the release's table of contents (`room/look.bin`)
 * @property {Record<string, import('./around.js').PlaceSpec>} places
 * @property {Record<string, import('./surfaces.js').MeshDef>} live
 * @property {Record<string, number[]>} doors each leaf's hinge (x, y, z) and how far it swings, in degrees
 * @property {Record<string, import('./math.js').Vec3[]>} [ways] the treads of the stairs, to the places they lead to
 * @property {Record<string, [number, number, number, number]>} [hand] where each painted piece is on the book's sheet
 *   (`room/hand.webp`): x, y, width, height
 * @property {number[][]} flames x, y, z (z up, as the room was made), height
 * @property {number[]} late which of them burn on through the small hours
 * @property {Record<string, Mat>} mats
 * @property {Record<string, string>} tex which of a surface's pictures there are: colour, normals, finish
 * @property {{ half: number, cols: number, rows: number, lamps: number[][] }} lamps each x, y, z, how
 *   bright, how wide, and how much of it burns on through the small hours
 * @property {Section[]} sections
 * @property {string[]} [pressed] the packs there are also with pictures for the graphics card itself (gl.js)
 * @property {number} [parts] there is `room/parts.bin`: the room in small pieces (pieces.js)
 */
/** @typedef {{ viewProj: Float32Array, eye: number[], right: number[], up: number[], back: number[],
 *   rays: number[][], dots: number, flick: number, time: number, door: number, pixel: number,
 *   night: import('./night.js').Night }} Moment */

/** How bright the still glow of wax and red glass is; below nought, how much of its own colour a painted window
 * lets in from the night. @type {Record<string, number[]>} */
const GLOW = { wax: [0.55, 0.275, 0.0935], glassred: [0.5, 0.04, 0.01] };
for (const n of ['low', 'great', 'band', 'fan']) GLOW[`glass${n}`] = [-0.3, -0.3, -0.3];
const MOTES = 64;
/** The clear light of a window a falling star may cross, by the place it is seen from: its foot, the way across it, its
 * opening (as the shader has it), and how high the star begins. */
const GREAT = { foot: [0, 0, -13.64], right: [1, 0, 0], light: [1.02, 8.85, 2.07, 1.03], high: [8.6, 10.2] };
const SEAT = {
  foot: [10.56, 0, 10.56],
  right: [-Math.SQRT1_2, 0, Math.SQRT1_2],
  light: [0.77, 5.85, 0, 0],
  high: [4.8, 5.8],
};
/** @type {Record<string, typeof GREAT>} */
const SKIES = { desk: GREAT, window: GREAT, media: SEAT };
/** One falls about this often (seconds), and is gone in this long. */
const FALLS = 38;
const FALLING = 0.9;
/** Past this (metres south) is the hall: seen only through the open doors. */
const SILL = 13.5;

/** @param {WebGL2RenderingContext} gl @param {Look} look @param {WebGLTexture} film
 * @param {import('./gl.js').Mesh} quad */
export function createRoom(gl, look, film, quad) {
  /** @type {Record<string, import('./gl.js').Program>} */
  const progs = {};
  /** @type {{ s: Section, vao: WebGLVertexArrayObject, prog: import('./gl.js').Program, mat: Mat,
   *   base: string, hinge: number[] | null, letter: boolean, lo: number[], hi: number[], own: import('./pieces.js').Pieces,
   *   from: number, many: number, far: number }[]} `from`, `many`, `far`: what was chosen of it for this picture */
  const parts = [];
  /** @type {Record<string, WebGLTexture>} */
  const tex = {};
  const slots = [new Slot(gl), new Slot(gl)];
  let ready = false;
  /** what is left of the light in the small hours: fetched once the candles begin to burn low, and let go of after
   * @type {(() => Promise<WebGLTexture>) | null} */
  let dusk = null;
  let asked = false;
  /** @param {number} v how late it has grown */
  function late(v) {
    if (v <= 0) {
      gl.deleteTexture(tex['#low'] ?? null);
      delete tex['#low'];
    } else if (dusk && !tex['#low'] && !asked) {
      asked = true;
      void dusk()
        .then((t) => {
          tex['#low'] = t;
        })
        .catch(() => {})
        .finally(() => {
          asked = false;
        });
    }
  }
  let triangles = 0;
  /** how far each copy of a piece may stray from it (metres) */
  let errors = [0];
  /** in a slot's place while it has no pictures */
  const nothing = array(gl, gl.RGBA8, 1);
  /** whether a sealed letter lies on the desk */
  let sealed = false;

  // --- flames: ready from the start, for the still pictures too ------------------------------------------------
  const F = look.flames;
  const on = new Float32Array(F.length).fill(1);
  const flames = (() => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const put = (/** @type {number} */ loc, /** @type {number} */ size, /** @type {Float32Array} */ data, each = 1) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(loc, each);
      return b;
    };
    put(0, 2, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 0);
    put(1, 4, new Float32Array(F.flatMap(([x, y, z, h]) => [x, z, -y, h])));
    const lit = put(2, 1, on);
    gl.bindVertexArray(null);
    return { vao, lit };
  })();
  /** @type {number[] | null} */
  let only = null;
  let low = 0;
  /** Shows only these flames (a still picture's own, which it has a clear view of), or all; as it grows late, fewer:
   * they go out one after another. @param {number[] | null} list @param {number} late */
  const show = (list, late) => {
    const step = Math.round(late * 60) / 60;
    if (list === only && step === low) return;
    only = list;
    low = step;
    for (let i = 0; i < F.length; i++) {
      const out = !look.late?.[i] && step > 0.04 + 0.92 * ((i * 0.618034) % 1);
      on[i] = (!list || list[i]) && !out ? keepsTo(F[i][4]) : 0;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, flames.lit);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, on);
  };
  const motes = (() => {
    const r = (/** @type {number} */ i) => {
      const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    const d = new Float32Array(MOTES * 7);
    for (let i = 0; i < MOTES; i++) {
      const size = 0.0022 + 0.004 * r(i + 2500) ** 3;
      d.set([r(i), r(i + 500), r(i + 900), r(i + 1300), r(i + 1700), r(i + 2100), size], i * 7);
    }
    return mesh(gl, d, [
      { loc: 0, size: 3 },
      { loc: 1, size: 4 },
    ]);
  })();
  /** @type {import('./gl.js').Mesh | null} */
  let stars = null;

  const kindOf = (/** @type {string} */ base) => {
    const m = look.mats[base] ?? [[0.5, 0.5, 0.5], 0.6, 0, null, 1, 1];
    const has = m[3] ? (look.tex[m[3]] ?? '') : '';
    return {
      m,
      key: `${has.includes('c') ? 'c' : ''}${has.includes('n') ? 'n' : ''}${has.includes('o') ? 'o' : ''}${/slab|cosmati/.test(base) ? 'F' : ''}${base === 'pipe' ? 'P' : ''}`,
    };
  };

  /** The small programs (flames, motes, the clock), before the first picture shows. */
  async function begin() {
    const list = await programs(gl, [
      [S.FLAME_VERT, S.FLAME_FRAG],
      [S.MOTE_VERT, S.MOTE_FRAG],
      [S.HANDS_VERT, S.HANDS_FRAG],
      [S.COPY_VERT, S.COPY_FRAG],
      [S.FALL_VERT, S.FALL_FRAG],
      [S.COPY_VERT, S.WIDE_FRAG],
      [S.COPY_VERT, S.BALL_FRAG],
    ]);
    [progs.flame, progs.mote, progs.hands, progs.copy, progs.fall, progs.wide, progs.ball] = list;
  }

  /** The film's table (`film`) as a cube, which takes one look and not two. */
  const cube = () => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, 48, 48, 48);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, film, 0);
    for (let i = 0; i < 48; i++) gl.copyTexSubImage3D(gl.TEXTURE_3D, 0, 0, 0, i, i * 48, 0, 48, 48);
    gl.deleteFramebuffer(f);
    return t;
  };
  /** The room's reflection in its six blurs, from their one sheet onto a ball, each blur a size smaller.
   * @param {WebGLTexture} sheet */
  const ball = (sheet) => {
    const [size, sizes] = [256, 6];
    const t = /** @type {WebGLTexture} */ (gl.createTexture());
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, sizes, gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const { p, u } = progs.ball;
    gl.useProgram(p);
    gl.uniform2f(u('uInner'), 1, 0);
    bindTextures(gl, progs.ball, [['uSheet', sheet]]);
    for (const k of [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE]) gl.disable(k);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    // each side's right, down and out, as WebGL has them
    for (const [i, side] of [
      [0, 0, -1, 0, -1, 0, 1, 0, 0],
      [0, 0, 1, 0, -1, 0, -1, 0, 0],
      [1, 0, 0, 0, 0, 1, 0, 1, 0],
      [1, 0, 0, 0, 0, -1, 0, -1, 0],
      [1, 0, 0, 0, -1, 0, 0, 0, 1],
      [-1, 0, 0, 0, -1, 0, 0, 0, -1],
    ].entries())
      for (let k = 0; k < sizes; k++) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, t, k);
        gl.viewport(0, 0, size >> k, size >> k);
        gl.uniformMatrix3fv(u('uSide'), false, side);
        gl.uniform1f(u('uBlur'), k);
        quad.draw(gl.TRIANGLE_STRIP);
      }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(f);
    gl.deleteTexture(sheet);
    return t;
  };

  /**
   * Everything else. `get(name)` brings one of the room's packs; `go()` false stops it.
   * @param {(name: string) => Promise<Blob>} get @param {() => boolean} go @param {(share: number) => void} [told]
   */
  async function load(get, go, told = () => {}) {
    const bases = [...new Set(look.sections.map((s) => s.mat.split('@')[0]))];
    const keys = [...new Set(bases.map((b) => kindOf(b).key))];
    const lamps = look.lamps.lamps.length;
    const making = programs(gl, [
      ...keys.map(
        (k) =>
          /** @type {[string, string]} */ ([
            S.ROOM_VERT,
            S.roomFrag({
              color: k.includes('c'),
              normal: k.includes('n'),
              orm: k.includes('o'),
              floor: k.includes('F'),
              pipe: k.includes('P'),
              lamps,
            }),
          ]),
      ),
      [S.ROOM_VERT, S.FAR_FRAG],
      [S.NIGHT_VERT, S.NIGHT_FRAG],
      [S.STAR_VERT, S.STAR_FRAG],
    ]);
    making.catch(() => {});
    let done = 0;
    const step = () => told(Math.min(1, ++done / 5));
    const [light, geometry, surfaces, small] = await Promise.all(
      ['light', 'room', 'tex', ...(look.parts ? ['parts'] : [])].map((n) =>
        get(n).then((b) => {
          step();
          return b;
        }),
      ),
    );
    if (!go()) return false;

    // the light, the reflections, the lamps' shadows on the floor, the night
    const lit = await unpack(light);
    dusk = () => kept(gl, lit, 'low');
    for (const n of ['light', 'probe', 'probe0', 'lamps', 'sky', 'city', 'near']) {
      tex[`#${n}`] = await kept(gl, lit, n, { repeat: n === 'sky' || n === 'city' });
      if (n.startsWith('probe')) tex[`#${n}`] = ball(tex[`#${n}`]);
      if (!go()) return false;
      await breath();
    }
    tex['#film'] = /** @type {WebGLTexture} */ (cube());
    /** @type {number[][]} */
    const sky = JSON.parse(await /** @type {Blob} */ (lit.get('stars.json')).text());
    stars = mesh(gl, new Float32Array(sky.flatMap(([x, y, z, r, g, b, s]) => [x, z, -y, r, g, b, s])), [
      { loc: 0, size: 3 },
      { loc: 1, size: 4 },
    ]);
    step();

    // the surfaces' pictures
    const pics = await unpack(surfaces);
    /** @type {string[]} */
    const wanted = [];
    for (const b of bases) {
      const s = kindOf(b).m[3];
      for (const k of s ? (look.tex[s] ?? '') : '') if (!wanted.includes(`${s}_${k}`)) wanted.push(`${s}_${k}`);
    }
    for (let i = 0; i < wanted.length; i += 4) {
      const names = wanted.slice(i, i + 4);
      const o = (/** @type {string} */ n) => ({ repeat: true, mips: true, aniso: /(cosmati|slab).*_c/.test(n) ? 4 : 1 });
      const maps = await Promise.all(names.map((n) => kept(gl, pics, n, o(n))));
      if (!go()) return false;
      for (const [j, t] of maps.entries()) tex[names[j]] = t;
      await breath();
    }
    step();

    // the shapes: one buffer of points, one of triangles
    const all = await gunzip(geometry);
    if (!go()) return false;
    const end = look.sections.reduce((m, s) => Math.min(m, s.idx), all.byteLength);
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    const PIECE = 3 << 20;
    /** @param {number} target @param {WebGLBuffer | null} b @param {number} at @param {ArrayBufferView} some */
    const send = (target, b, at, some) => {
      gl.bindVertexArray(null);
      gl.bindBuffer(target, b);
      gl.bufferSubData(target, at, some);
    };
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, end, gl.STATIC_DRAW);
    for (let at = 0; at < end; at += PIECE) {
      send(gl.ARRAY_BUFFER, vbo, at, new Uint8Array(all, at, Math.min(PIECE, end - at)));
      await breath();
    }
    const pieces = small ? open(await gunzip(small), look.sections) : null;
    if (!go()) return false;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, pieces?.size ?? all.byteLength - end, gl.STATIC_DRAW);
    if (pieces) errors = pieces.errors;
    /** @type {import('./pieces.js').Pieces[]} */
    const cuts = pieces?.cuts ?? [];
    for (let i = 0, was = performance.now(); i < look.sections.length; i++) {
      const s = look.sections[i];
      if (pieces) {
        const { at, list } = pieces.fill(i);
        send(gl.ELEMENT_ARRAY_BUFFER, ibo, at, list);
      } else {
        const { own, list } = cut(all, s, s.idx - end);
        cuts.push(own);
        send(gl.ELEMENT_ARRAY_BUFFER, ibo, s.idx - end, list);
      }
      if (performance.now() - was < 6) continue;
      await breath();
      if (!go()) return false;
      was = performance.now();
    }
    const made = await making;
    if (!go()) return false;
    for (const [i, k] of keys.entries()) progs[`room:${k}`] = made[i];
    [progs.far, progs.night, progs.star] = made.slice(keys.length);
    for (const [i, s] of look.sections.entries()) {
      const [base, suffix] = s.mat.split('@');
      const { m, key } = kindOf(base);
      const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      /** @type {[number, number, number, number, number][]} */
      const attrs = [
        [0, 4, gl.UNSIGNED_SHORT, 8, s.pos],
        [1, 4, gl.BYTE, 4, s.nor],
        [2, 4, gl.BYTE, 4, s.tan],
        [3, 2, gl.UNSIGNED_SHORT, 4, s.uv],
        [4, 2, gl.UNSIGNED_SHORT, 4, s.lm],
      ];
      for (const [loc, size, type, stride, at] of attrs) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, type, true, stride, at);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      const letter = suffix === 'letter';
      const hinge = suffix && !letter ? (look.doors[suffix] ?? null) : null;
      const lo = [...s.lo];
      const hi = s.lo.map((v, i) => v + s.sz[i]);
      if (hinge) {
        // wherever it swings to
        const r = 1.7;
        lo[0] = hinge[0] - r;
        hi[0] = hinge[0] + r;
        lo[2] = hinge[2] - r;
        hi[2] = hinge[2] + r;
      }
      parts.push({ s, vao, prog: progs[`room:${key}`], mat: m, base, hinge, letter, lo, hi, own: cuts[i], from: 0, many: 0, far: 0 });
      triangles += s.ni / 3;
    }
    gl.bindVertexArray(null);
    step();
    ready = true;
    return true;
  }

  /** The sections in view, by their boxes. @param {Float32Array} m @param {number} eyeZ @param {number} door */
  const inView = (m, eyeZ, door) =>
    parts.filter((p) => {
      if (p.letter && !sealed) return false;
      if (door <= 0 && !p.hinge && (eyeZ < SILL ? p.lo[2] >= SILL : p.hi[2] <= SILL - 0.6)) return false;
      let [l, r, b, t, n] = [true, true, true, true, true];
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? p.hi[0] : p.lo[0];
        const y = i & 2 ? p.hi[1] : p.lo[1];
        const z = i & 4 ? p.hi[2] : p.lo[2];
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        l &&= cx < -w;
        r &&= cx > w;
        b &&= cy < -w;
        t &&= cy > w;
        n &&= w < 0;
      }
      return !(l || r || b || t || n);
    });
  /** What of the room to draw, what is near before what it hides; a surface's all together. @param {Float32Array} m
   * @param {number} eyeZ @param {number} door */
  const inTurn = (m, eyeZ, door) => {
    /** @type {Map<string, { sum: number, all: number, list: typeof parts }>} */
    const by = new Map();
    none();
    for (const p of inView(m, eyeZ, door)) {
      if (p.hinge) {
        // (a leaf of a door swings out of its pieces' boxes)
        p.many = 0;
        p.far = Math.hypot(...p.lo.map((v, i) => (v + p.hi[i]) / 2 - view.eye[i]));
      } else {
        p.many = choose(p.own, view.sides, view.eye, view.least, p.s.wide ? 4 : 2);
        if (!p.many) continue;
        p.far = far();
      }
      p.from = view.count;
      view.count += p.many;
      const g = by.get(p.base) ?? { sum: 0, all: 0, list: [] };
      by.set(p.base, g);
      const w = p.s.ni;
      g.sum += p.far * w;
      g.all += w;
      g.list.push(p);
    }
    return [...by.values()].sort((a, b) => a.sum / a.all - b.sum / b.all).flatMap((g) => g.list.sort((a, b) => a.far - b.far));
  };
  /** @param {import('./gl.js').Program} prog @param {typeof parts[number]} p @param {number} door */
  const place = (prog, p, door) => {
    const { s } = p;
    gl.uniform3fv(prog.u('uLo'), s.lo);
    gl.uniform3fv(prog.u('uSize'), s.sz);
    if (p.hinge) {
      const a = (p.hinge[3] * door * Math.PI) / 180;
      gl.uniform4f(prog.u('uHinge'), p.hinge[0], p.hinge[2], Math.cos(a), Math.sin(a));
    } else gl.uniform4f(prog.u('uHinge'), 0, 0, 1, 0);
    const type = s.wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    gl.bindVertexArray(p.vao);
    if (p.hinge) gl.drawElements(gl.TRIANGLES, s.ni, type, p.own.at[0]);
    else run(gl, p.from, p.many, type);
  };
  /** what a picture is drawn for: what it takes in, from where, and from how far on each copy of a piece may serve */
  const view = { sides: new Float32Array(20), eye: [0, 0, 0], least: [0], count: 0 };
  /** @param {Float32Array} m @param {number[]} eye @param {number} dots of the picture to a tangent of one @param {number} stray
   * how many of them a coarser copy may stray */
  const from = (m, eye, dots, stray) => {
    view.sides = sides(m);
    view.eye = eye;
    view.least = errors.map((e) => (e * dots) / stray);
    view.count = 0;
  };

  /** The lamps whose streak on the floor may be in the picture: it runs from where the floor mirrors them toward the eye. One
   * goes as it leaves the picture's edge well behind, so none is seen to. Where each is and how bright, and what the shader
   * must know of it besides. @param {Moment} o */
  const streaks = ({ viewProj: m, night: { late } }) => {
    const L = look.lamps;
    /** @type {number[][]} */
    const got = [[], []];
    for (const [i, [x, z, y, bright, wide, on_ = 1]] of L.lamps.entries()) {
      const [cx, cy, w] = [0, 1, 3].map((k) => m[k] * x - m[4 + k] * y - m[8 + k] * z + m[12 + k]);
      const off = Math.max(Math.abs(cx / w) - 1, Math.abs(cy / w) / 2 - 1);
      const k = w > 0.1 ? Math.min(1, (0.9 - off) / 0.4) * bright * (1 + (on_ - 1) * late) : 0;
      if (k <= 0) continue;
      const t = Math.floor(i / 3);
      got[0].push(x, y, -z, k);
      got[1].push(t % L.cols, Math.floor(t / L.cols), i % 3, wide / 2);
    }
    return got;
  };
  /** Draws the stone and everything fixed to it, then the night behind it. @param {Moment} o */
  function draw(o) {
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    const L = look.lamps;
    from(o.viewProj, o.eye, o.dots, 0.75);
    /** @type {import('./gl.js').Program | null} */
    let was = null;
    let base = '';
    /** those told of this picture already @type {Set<import('./gl.js').Program>} */
    const know = new Set();
    for (const p of inTurn(o.viewProj, o.eye[2], o.door)) {
      const { prog, mat: m } = p;
      const u = prog.u;
      if (prog !== was) {
        was = prog;
        base = '';
        gl.useProgram(prog.p);
        for (const [i, s] of slots.entries()) {
          gl.activeTexture(gl.TEXTURE8 + i * 2);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, s.pics ?? nothing);
          gl.activeTexture(gl.TEXTURE9 + i * 2);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, s.far ?? nothing);
        }
        gl.activeTexture(gl.TEXTURE12);
        gl.bindTexture(gl.TEXTURE_3D, tex['#film']);
      }
      if (!know.has(prog)) {
        know.add(prog);
        gl.uniformMatrix4fv(u('uViewProj'), false, o.viewProj);
        gl.uniform3fv(u('uEye'), o.eye);
        gl.uniform1f(u('uPixel'), o.pixel);
        gl.uniform1f(u('uLate'), tex['#low'] ? o.night.late : 0);
        gl.uniform2f(u('uSlot'), slots[0].w, slots[1].w);
        gl.uniform1i(u('uFilm'), 12);
        for (const [i, k] of ['A', 'B'].entries()) {
          gl.uniform3fv(u(`uFrom${k}`), slots[i].spec.eye);
          gl.uniformMatrix3fv(u(`uTurn${k}`), false, slots[i].turn);
          gl.uniform1i(u(`uPic${k}`), 8 + i * 2);
          gl.uniform1i(u(`uFar${k}`), 9 + i * 2);
        }
        if (/slab|cosmati/.test(p.base)) {
          const [at, kind] = streaks(o);
          gl.uniform1i(u('uMany'), at.length / 4);
          if (at.length) {
            gl.uniform4fv(u('uLamp'), at);
            gl.uniform4fv(u('uKind'), kind);
          }
          gl.uniform4f(u('uGrid'), L.half, L.cols, L.rows, 0);
        }
      }
      if (p.base !== base) {
        base = p.base;
        const n = m[3];
        const has = n ? (look.tex[n] ?? '') : '';
        const floor = /slab|cosmati/.test(base);
        bindTextures(gl, prog, [
          ['uLight', tex['#light']],
          ['uShade', floor ? tex['#lamps'] : null],
          ['uColorMap', has.includes('c') ? tex[`${n}_c`] : null],
          ['uNormalMap', has.includes('n') ? tex[`${n}_n`] : null],
          ['uOrmMap', has.includes('o') ? tex[`${n}_o`] : null],
          ['uLow', tex['#low'] ?? null],
        ]);
        gl.activeTexture(gl.TEXTURE6);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex[floor ? '#probe0' : '#probe']);
        gl.uniform1i(u('uEnv'), 6);
        gl.uniform3fv(u('uAlbedo'), m[0]);
        gl.uniform3f(u('uFinish'), m[1], m[2], m[5]);
        gl.uniform1f(u('uScale'), m[4] || 1);
        gl.uniform3fv(u('uGlow'), GLOW[base] ?? [0, 0, 0]);
      }
      gl.uniform4f(u('uBox'), p.s.u0[0], p.s.u0[1], p.s.us[0], p.s.us[1]);
      place(prog, p, o.door);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.CULL_FACE);
    night(o);
  }
  /** The sky, its stars and the city. @param {Moment} o */
  function night(o) {
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(progs.night.p);
    const u = progs.night.u;
    gl.uniform3fv(u('uRayX'), o.rays[0]);
    gl.uniform3fv(u('uRayY'), o.rays[1]);
    gl.uniform3fv(u('uRayZ'), o.rays[2]);
    bindTextures(gl, progs.night, [
      ['uFilm', film],
      ['uSky', tex['#sky']],
      ['uCity', tex['#city']],
      ['uNear', tex['#near']],
      ['uMoon', o.night.disc],
    ]);
    tell(gl, progs.night, o.night);
    quad.draw(gl.TRIANGLE_STRIP);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(progs.star.p);
    const v = progs.star.u;
    const eye = mat4();
    [eye[12], eye[13], eye[14]] = o.eye;
    gl.uniformMatrix4fv(v('uTurn'), false, multiply(mat4(), o.viewProj, eye));
    gl.uniform1f(v('uDots'), o.dots);
    gl.uniform1f(v('uTime'), o.time);
    bindTextures(gl, progs.star, [
      ['uCity', tex['#city']],
      ['uNear', tex['#near']],
    ]);
    stars?.draw(gl.POINTS);
    gl.depthMask(true);
  }
  /** The falling star's number, chance's own numbers for it, and how far on its way it is (0 to 1; else none falls).
   * @param {number} time */
  const star = (time) => {
    const n = Math.floor(time / FALLS);
    const r = (/** @type {number} */ k) => Math.abs(Math.sin(n * 12.9898 + k * 78.233) * 43758.5453) % 1;
    return { r, t: (time - n * FALLS - r(1) * (FALLS - FALLING)) / FALLING };
  };
  /** Now and then, a falling star. @param {Moment} o @param {typeof GREAT} w @param {number} gain */
  function fall(o, w, gain) {
    const { r, t } = star(o.time);
    if (t <= 0 || t >= 1) return;
    const side = r(2) < 0.5 ? -1 : 1;
    const [half] = w.light;
    const slope = 0.35 + r(3) * 0.7;
    const at = (/** @type {number} */ s) => [
      side * half * (1.2 - s * 2.6),
      w.high[0] + r(4) * (w.high[1] - w.high[0]) - s * half * 2.6 * slope,
    ];
    const { p, u } = progs.fall;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u('uViewProj'), false, o.viewProj);
    gl.uniform3fv(u('uFoot'), w.foot);
    gl.uniform3fv(u('uRight'), w.right);
    gl.uniform3fv(u('uEye'), o.eye);
    gl.uniform4fv(u('uWay'), [...at(t), ...at(Math.max(0, t - 0.34))]);
    gl.uniform4fv(u('uLight'), w.light);
    gl.uniform1f(u('uDots'), o.dots);
    gl.uniform1f(u('uGain'), gain * Math.min(1, (1 - t) * 3));
    quad.draw(gl.TRIANGLE_STRIP);
  }
  /** The living things, over the room or over a still picture (`still`: nothing there has a depth), at a place.
   * @param {Moment} o @param {{ still: boolean, at: string, gain?: number, clock?: boolean, dust?: boolean }} how */
  function alive(o, { still, at, gain = 1, clock = true, dust = true }) {
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    if (still) gl.disable(gl.DEPTH_TEST);
    else gl.enable(gl.DEPTH_TEST);
    if (clock) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const { p, u } = progs.hands;
      gl.useProgram(p);
      gl.uniformMatrix4fv(u('uViewProj'), false, o.viewProj);
      gl.uniform4fv(u('uHands'), hands(new Date()));
      gl.uniform1f(u('uFlick'), o.flick);
      gl.uniform1f(u('uGain'), gain);
      bindTextures(gl, progs.hands, [['uFilm', film]]);
      quad.draw(gl.TRIANGLE_STRIP);
    }
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    {
      const { p, u } = progs.flame;
      gl.useProgram(p);
      gl.uniformMatrix4fv(u('uViewProj'), false, o.viewProj);
      gl.uniform3fv(u('uRight'), o.right);
      gl.uniform3fv(u('uUp'), o.up);
      gl.uniform3fv(u('uBack'), o.back);
      gl.uniform1f(u('uTime'), o.time);
      gl.uniform1f(u('uGain'), gain);
      gl.bindVertexArray(flames.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, F.length);
      gl.bindVertexArray(null);
    }
    gl.blendFunc(gl.ONE, gl.ONE);
    if (dust && SKIES[at]) fall(o, SKIES[at], gain);
    if (dust) {
      const { p, u } = progs.mote;
      gl.useProgram(p);
      gl.uniformMatrix4fv(u('uViewProj'), false, o.viewProj);
      gl.uniform3fv(u('uEye'), o.eye);
      gl.uniform1f(u('uTime'), o.time);
      gl.uniform1f(u('uDots'), o.dots);
      gl.uniform1f(u('uGain'), gain);
      motes.draw(gl.POINTS);
    }
    gl.depthMask(true);
  }
  /** The room as distances, into the slot now bound. @param {Float32Array} viewProj
   * @param {import('./around.js').PlaceSpec} spec */
  function measure(viewProj, spec) {
    const { p, u } = progs.far;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u('uViewProj'), false, viewProj);
    gl.uniform3fv(u('uEye'), spec.eye);
    gl.uniform4f(u('uBox'), 0, 0, 0, 0);
    from(viewProj, spec.eye, 512, 0.5);
    for (const part of inTurn(viewProj, spec.eye[2], spec.door ?? 0)) place(progs.far, part, spec.door ?? 0);
    gl.bindVertexArray(null);
  }

  /** @type {WebGLFramebuffer | null} */
  let finger = null;
  const FINGER = 8;
  /** How far one sees from an eye along a ray (metres), at the farthest under a fingertip: the room drawn as distances on a
   * few dots. Endless where nothing stands, and as long as the room is not there.
   * @param {number[]} eye @param {number[]} ray any length @param {number} wide the fingertip, as a tangent @param {number} door */
  function reach(eye, ray, wide, door) {
    if (!ready) return Number.POSITIVE_INFINITY;
    if (!finger) {
      finger = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, finger);
      for (const [at, format] of [
        [gl.COLOR_ATTACHMENT0, gl.R16F],
        [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24],
      ]) {
        const b = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, b);
        gl.renderbufferStorage(gl.RENDERBUFFER, format, FINGER, FINGER);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, finger);
    gl.viewport(0, 0, FINGER, FINGER);
    const L = Math.hypot(...ray);
    const f = ray.map((v) => v / L);
    const side = Math.hypot(f[0], f[2]) > 0.01 ? [-f[2], 0, f[0]] : [1, 0, 0];
    const k = Math.hypot(...side);
    const x = side.map((v) => v / k);
    const y = [x[1] * f[2] - x[2] * f[1], x[2] * f[0] - x[0] * f[2], x[0] * f[1] - x[1] * f[0]];
    distances(gl, measure, { eye, yaw: 0, seen: [], clock: 0, door }, [x, y, f], wide);
    const got = new Float32Array(FINGER * FINGER * 4);
    gl.readPixels(0, 0, FINGER, FINGER, gl.RGBA, gl.FLOAT, got);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let least = Number.POSITIVE_INFINITY;
    for (let i = 0; i < got.length; i += 4) least = Math.min(least, got[i]);
    return least > 0 ? 1 / least : Number.POSITIVE_INFINITY;
  }

  return {
    begin,
    load,
    draw,
    alive,
    measure,
    reach,
    late,
    show,
    /** Whether a star is falling that one could see from here. @param {number} time @param {string} at */
    falling(time, at) {
      const { t } = star(time);
      return Boolean(SKIES[at]) && t > 0 && t < 1;
    },
    slots,
    /** @param {boolean} v */
    letter(v) {
      sealed = v;
    },
    /** One of the room's own pictures (the vellum of the book's leaf). @param {string} name */
    texture: (name) => tex[name] ?? null,
    get ready() {
      return ready;
    },
    get triangles() {
      return triangles;
    },
    get copy() {
      return progs.copy;
    },
    get wide() {
      return progs.wide;
    },
    faces: FACES,
  };
}
/** @typedef {ReturnType<typeof createRoom>} Room */

/** Where the clock's hands stand: the hour (once round a day, noon at the top), the minute, the moon among them, and
 * its age. @param {Date} d @returns {number[]} */
export function hands(d) {
  const day = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  const age = moonAge(d) * 2 * Math.PI;
  const hour = (day / 24 + 0.5) * 2 * Math.PI;
  const minute = ((d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000) / 3600) * 2 * Math.PI;
  return [hour, minute, hour - age, age];
}
