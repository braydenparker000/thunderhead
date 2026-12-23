// @ts-check
// The live surfaces: pictures the phone draws itself and lays on things in the room (the open book's pages, the
// banner in the hall, the sheet on the organ, the painting), each a mesh exactly where the thing stands, with the
// light that falls on every point of it. Ink darkens what it lies on ('multiply'); thread and paint lie over it in
// the room's own light ('over'); a glow is added ('glow'). In a still picture, which has no depth of its own, what
// stands before a surface is found from the place's distance map.

import { bindTextures, mesh, plainUnpack, texture } from './gl.js';

/** @typedef {{ pos: number[][], uv: number[][], idx: number[], lit?: number[][], low?: number }} MeshDef v runs up: 1 at
 * the head; `low`: how much of its light is left when the candles burn low */
/** @typedef {'multiply' | 'over' | 'glow' | 'ink' | 'thread'} Mode */
/** The writing on a page (pu): how far it has moved up, from where to where it does, and the pen: where it is, and how wet
 * what it wrote. @typedef {{ body: number[], pen: number[] }} Written */
/** @typedef {{ tex: WebGLTexture, mode: Mode, opacity: number, show: boolean, order: number, gain: number,
 *   at: string[] | null, cell: number[], low: number, written: Written, page: number[], mesh: import('./gl.js').Mesh }} Surface */
/** @typedef {{ viewProj: Float32Array, flick: number, film: WebGLTexture, place: string, still: boolean, fade: number,
 * late: number,
 *   far: { tex: WebGLTexture, from: number[], turn: Float32Array } | null }} Moment */

const MODES = { multiply: 0, over: 1, glow: 2, ink: 3, thread: 4 };
/** The book's page, in its units. */
const PAGE = [1120, 2080];
const LEAF = { u: 20, v: 6 };

/** @param {WebGL2RenderingContext} gl @param {import('./gl.js').Program} prog @param {import('./gl.js').Program} leafProg */
export function createSurfaces(gl, prog, leafProg) {
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  /** @type {Surface[]} */
  const list = [];
  // chance, for the ink: four numbers to a point, one running smoothly into the next
  const dice = texture(gl);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const rolls = Uint8Array.from({ length: 65536 }, () => Math.random() * 256);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, rolls);
  const blank = () => ({ body: [0, 0, 0], pen: [0, 0, 0] });
  /** @type {{ mesh: import('./gl.js').Mesh, data: Float32Array, def: MeshDef } | null} */
  let leaf = null;
  const turn = {
    t: -1,
    tex: /** @type {WebGLTexture | null} */ (null),
    paper: /** @type {WebGLTexture[]} */ ([]),
    written: blank(),
  };
  /** @param {import('./gl.js').Program} p @param {Written} w */
  const write = (p, w) => {
    gl.uniform3fv(p.u('uBody'), w.body);
    gl.uniform3fv(p.u('uPen'), w.pen);
  };

  /** A texture for a canvas the page draws, with mipmaps so it stays clean at a slant and from afar. */
  const canvasTexture = () => {
    const t = texture(gl);
    if (aniso)
      gl.texParameterf(
        gl.TEXTURE_2D,
        aniso.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(4, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
      );
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return t;
  };
  /** @param {WebGLTexture} t @param {TexImageSource} src @param {boolean} [mips] */
  const fill = (t, src, mips = true) => {
    gl.bindTexture(gl.TEXTURE_2D, t);
    plainUnpack(gl);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (mips) refreshMips(t);
    else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  };
  /** Mipmaps again once live updates settle (the book closed, back at the desk). @param {WebGLTexture} t */
  const refreshMips = (t) => {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  };
  /** @param {MeshDef} def @param {number} [usage] */
  const meshOf = (def, usage) => {
    const data = new Float32Array(def.pos.length * 8);
    for (const [i, p] of def.pos.entries()) data.set([...p, ...def.uv[i], ...(def.lit?.[i] ?? [1, 1, 1])], i * 8);
    const attrs = [
      { loc: 0, size: 3 },
      { loc: 1, size: 2 },
      { loc: 2, size: 3 },
    ];
    return { data, mesh: mesh(gl, data, attrs, new Uint16Array(def.idx), usage) };
  };

  return {
    canvasTexture,
    fill,
    refreshMips,
    /**
     * Adds a surface showing a texture.
     * @param {MeshDef} def @param {WebGLTexture} tex @param {Mode} mode
     * @param {{ order?: number, opacity?: number, gain?: number, at?: string[], page?: number[] }} [o] `page`: how many of its
     *   units it is across and down, for ink and thread; `at`: the places whose still
     *   pictures always show it (from the others, once the room has been measured from there); `gain`: paint this much brighter than its light
     * @returns {Surface}
     */
    add(def, tex, mode, o = {}) {
      const s = {
        mesh: meshOf(def).mesh,
        tex,
        mode,
        opacity: o.opacity ?? 1,
        show: true,
        order: o.order ?? 0,
        gain: o.gain ?? 1,
        at: o.at ?? null,
        cell: [0, 0, 1, 1],
        low: def.low ?? 1,
        written: blank(),
        page: o.page ?? PAGE,
      };
      list.push(s);
      list.sort((a, b) => a.order - b.order);
      return s;
    },
    /** What the book's leaf is made of: the right-hand page it lifts from, and both sides' vellum.
     * @param {MeshDef} def @param {WebGLTexture[]} paper right, left */
    leafOf(def, paper) {
      const grid = leafGrid(def, 0);
      const m = meshOf(grid, gl.DYNAMIC_DRAW);
      leaf = { mesh: m.mesh, data: m.data, def };
      turn.paper = paper;
    },
    /** The turning leaf: its front's ink, and how far it has turned (0 lying on the right, 1 on the left; under 0,
     * no leaf). @param {WebGLTexture | null} tex @param {number} t @param {Written} [written] */
    setLeaf(tex, t, written = blank()) {
      turn.tex = tex;
      turn.written = written;
      turn.t = tex ? t : -1;
      if (!leaf || t < 0) return;
      const g = leafGrid(leaf.def, t);
      for (const [i, p] of g.pos.entries()) leaf.data.set(p, i * 8);
      leaf.mesh.update(leaf.data);
    },
    /** Draws every surface in sight. @param {Moment} o */
    draw(o) {
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      if (o.still) gl.disable(gl.DEPTH_TEST);
      else gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-2, -4);
      gl.useProgram(prog.p);
      gl.uniformMatrix4fv(prog.u('uViewProj'), false, o.viewProj);
      gl.uniform1f(prog.u('uFlick'), o.flick);
      gl.uniform1i(prog.u('uFarA'), 5);
      gl.uniform1f(prog.u('uSee'), o.still && o.far ? 1 : 0);
      if (o.still && o.far) {
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, o.far.tex);
        gl.uniform3fv(prog.u('uFromA'), o.far.from);
        gl.uniformMatrix3fv(prog.u('uTurnA'), false, o.far.turn);
      }
      for (const s of list) {
        if (!s.show || s.opacity <= 0.001) continue;
        // from elsewhere a still picture shows it only once what stands before it is known
        if (o.still && s.at && !s.at.includes(o.place) && !o.far) continue;
        gl.uniform1f(prog.u('uOpacity'), s.opacity * o.fade);
        gl.uniform1f(prog.u('uGain'), s.gain * (1 + (s.low - 1) * o.late));
        gl.uniform1i(prog.u('uMode'), MODES[s.mode]);
        gl.uniform4fv(prog.u('uCell'), s.cell);
        write(prog, s.written);
        gl.uniform2fv(prog.u('uPage'), s.page);
        if (s.mode === 'glow') gl.blendFunc(gl.ONE, gl.ONE);
        else if (s.mode === 'multiply') gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
        else if (s.mode === 'ink') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.SRC_COLOR, gl.ZERO, gl.ONE);
        else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        bindTextures(gl, prog, [
          ['uTex', s.tex],
          ['uFilm', o.film],
          ['uDice', dice],
        ]);
        s.mesh.draw();
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
      if (leaf && turn.tex && turn.t > 0 && turn.paper.length === 2 && o.place === 'book') {
        // the leaf stands over the page: its own depth sorts its two sides
        gl.disable(gl.BLEND);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(leafProg.p);
        gl.uniformMatrix4fv(leafProg.u('uViewProj'), false, o.viewProj);
        gl.uniform1f(leafProg.u('uFlick'), o.flick);
        write(leafProg, turn.written);
        gl.uniform2fv(leafProg.u('uPage'), PAGE);
        gl.uniform1f(leafProg.u('uShadeLeaf'), Math.sin(Math.PI * Math.min(1, turn.t)));
        bindTextures(gl, leafProg, [
          ['uTex', turn.tex],
          ['uFilm', o.film],
          ['uPaperR', turn.paper[0]],
          ['uPaperL', turn.paper[1]],
          ['uDice', dice],
        ]);
        leaf.mesh.draw();
      }
      gl.depthMask(true);
    },
  };
}
/** @typedef {ReturnType<typeof createSurfaces>} Surfaces */

/**
 * The right-hand page as a leaf turned by `t`: it lifts from its outer edge, bows as a sheet does, and lies down on
 * the left. Worked out in the book's own frame (across, up the page, out of it).
 * @param {MeshDef} def the right-hand page, u across from the fold @param {number} t @returns {MeshDef}
 */
export function leafGrid(def, t) {
  const at = (/** @type {number} */ u, /** @type {number} */ v) => sample(def, u, v);
  const o = at(0, 0).p;
  const up = unit(minus(at(0, 1).p, o));
  const wide = minus(at(1, 0).p, o);
  const across = unit(minus(wide, times(up, dot(wide, up))));
  const out = cross(across, up);
  const W = Math.hypot(...wide);
  const H = Math.hypot(...minus(at(0, 1).p, o));
  /** @type {MeshDef} */
  const g = { pos: [], uv: [], idx: [], lit: [] };
  const a = Math.PI * t;
  for (let j = 0; j <= LEAF.v; j++)
    for (let i = 0; i <= LEAF.u; i++) {
      const u = i / LEAF.u;
      const v = j / LEAF.v;
      const flat = at(u, v);
      const lie = dot(minus(flat.p, o), out); // how far the resting page bulges there
      // the outer edge leads while it rises and trails while it falls
      const bow = Math.sin(a) * 0.55;
      const ang = a + bow * (u - 0.35) * (t < 0.5 ? 1 : -1) * (1 - 0.25 * v);
      const r = u * W * (1 - 0.1 * Math.sin(a) * u);
      const x = Math.cos(ang) * r;
      const z = Math.sin(Math.max(0, Math.min(Math.PI, ang))) * r + lie * (1 - Math.sin(a) * 0.6) + 0.0012;
      g.pos.push([0, 1, 2].map((k) => o[k] + across[k] * x + up[k] * v * H + out[k] * z));
      g.uv.push([u, v]);
      g.lit?.push(flat.l);
    }
  for (let j = 0; j < LEAF.v; j++)
    for (let i = 0; i < LEAF.u; i++) {
      const k = j * (LEAF.u + 1) + i;
      g.idx.push(k, k + 1, k + LEAF.u + 2, k, k + LEAF.u + 2, k + LEAF.u + 1);
    }
  return g;
}
/**
 * Where a screen point falls on a mesh, as its texture coordinates, or null.
 * @param {MeshDef} def
 * @param {(p: number[]) => { x: number, y: number, front: boolean }} toScreen
 * @param {number} x @param {number} y CSS pixels @param {number} [slack]
 */
export function meshUv(def, toScreen, x, y, slack = 1e-4) {
  const s = def.pos.map((p) => toScreen(p));
  for (let k = 0; k < def.idx.length; k += 3) {
    const [a, b, c] = [def.idx[k], def.idx[k + 1], def.idx[k + 2]];
    const [A, B, C] = [s[a], s[b], s[c]];
    if (!A.front || !B.front || !C.front) continue;
    const d = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y);
    if (Math.abs(d) < 1e-9) continue;
    const l1 = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / d;
    const l2 = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -slack || l2 < -slack || l3 < -slack) continue;
    return {
      u: l1 * def.uv[a][0] + l2 * def.uv[b][0] + l3 * def.uv[c][0],
      v: l1 * def.uv[a][1] + l2 * def.uv[b][1] + l3 * def.uv[c][1],
    };
  }
  return null;
}

const minus = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.map((v, i) => v - b[i]);
const times = (/** @type {number[]} */ a, /** @type {number} */ k) => a.map((v) => v * k);
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (/** @type {number[]} */ a) => times(a, 1 / Math.hypot(...a));
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
/** @type {WeakMap<MeshDef, { us: number[], vs: number[], at: Map<string, number> }>} */
const grids = new WeakMap();
/** A page mesh's point (and its light) at a place on it: the mesh is a grid of its u and v. @param {MeshDef} def
 * @param {number} u @param {number} v @returns {{ p: number[], l: number[] }} */
function sample(def, u, v) {
  let g = grids.get(def);
  if (!g) {
    const sorted = (/** @type {number} */ k) => [...new Set(def.uv.map((q) => q[k]))].sort((a, b) => a - b);
    g = { us: sorted(0), vs: sorted(1), at: new Map(def.uv.map((q, i) => [`${q[0]} ${q[1]}`, i])) };
    grids.set(def, g);
  }
  const cell = (/** @type {number[]} */ s, /** @type {number} */ w) => {
    let i = 0;
    while (i < s.length - 2 && s[i + 1] <= w) i++;
    return { a: s[i], b: s[i + 1], f: Math.min(1, Math.max(0, (w - s[i]) / (s[i + 1] - s[i]))) };
  };
  const cu = cell(g.us, u);
  const cv = cell(g.vs, v);
  /** @param {number[][]} src */
  const lerp = (src) => {
    const q = (/** @type {number} */ a, /** @type {number} */ b) => src[g.at.get(`${a} ${b}`) ?? 0];
    const [p00, p10, p01, p11] = [q(cu.a, cv.a), q(cu.b, cv.a), q(cu.a, cv.b), q(cu.b, cv.b)];
    return p00.map(
      (_, k) => (p00[k] * (1 - cu.f) + p10[k] * cu.f) * (1 - cv.f) + (p01[k] * (1 - cu.f) + p11[k] * cu.f) * cv.f,
    );
  };
  return { p: lerp(def.pos), l: def.lit ? lerp(def.lit) : [1, 1, 1] };
}
