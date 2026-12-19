// @ts-check
// The live surfaces: pictures the phone draws itself and lays on the room in 3D (the organ's inscription
// band and screen, the band under the clock, the clock's hands and moon, the Book of Hours' ink, the turning
// leaf, the wax-seal stamp), so they stay glued to the room through every move. A band glows (added), ink
// darkens the paper beneath it (multiplied), a hand lies over the dial (drawn over). A surface may show one frame
// of a sheet of them (a cell, on part of the surface), and may be lit by one of the room's light groups as it
// flickers (a rendered sprite: its picture was made in the group's light as rendered).

import { bindTextures, mesh, plainUnpack, program, texture } from './gl.js';
import { LEAF_NS, LEAF_NV, leafGrid, leafMesh } from './leaf.js';
import { multiply } from './math.js';
import { LEAF_FRAG, LEAF_VERT, SURFACE_FRAG, SURFACE_VERT } from './shaders.js';

/** @typedef {{ pos: number[][], uv: number[][], idx: number[] }} MeshDef */
/** @typedef {'add' | 'multiply' | 'over'} Mode */

const MODES = { add: 0, multiply: 1, over: 2 };
/** The whole of a picture, on the whole of a surface. */
const WHOLE = [0, 0, 1, 1];

/**
 * @param {WebGL2RenderingContext} gl
 * @param {(group: number) => number} [light] a light group's gain now (1 as rendered)
 */
export function createSurfaces(gl, light = () => 1) {
  const prog = program(gl, SURFACE_VERT, SURFACE_FRAG);
  const leafProg = program(gl, LEAF_VERT, LEAF_FRAG);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const tmp = new Float32Array(16);
  /**
   * cell: the part of the texture shown, crop: where on the surface it lies (each offset and size, from the top
   * left; WHOLE for all of it); lit: the group whose light it follows, and how much of its light that is.
   * tick: called before each frame is drawn (a clip playing on the surface sets its cell there).
   * @type {{ mesh: import('./gl.js').Mesh, tex: WebGLTexture, mode: Mode, opacity: number, model: Float32Array | null,
   *   show: boolean, order: number, cell: number[], crop: number[], lit: { group: number, share: number } | null,
   *   tick: (() => void) | null }[]}
   */
  const list = [];

  /** A texture for a canvas the page draws, with mipmaps so a band stays clean at a slant. */
  const canvasTexture = () => {
    const t = texture(gl);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso)
      gl.texParameterf(
        gl.TEXTURE_2D,
        aniso.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(4, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
      );
    return t;
  };

  /** @param {WebGLTexture} t @param {TexImageSource} src @param {boolean} [mips] */
  const fill = (t, src, mips = true) => {
    gl.bindTexture(gl.TEXTURE_2D, t);
    plainUnpack(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mips) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
  };

  /** Restores mipmaps on a canvas texture once live updates settle (e.g. closing the book back to the room).
   * @param {WebGLTexture} t */
  const refreshMips = (t) => {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  };

  // the turning leaf: positions change each frame, its texture coordinates never
  const lm = leafMesh();
  const leafN = (LEAF_NV + 1) * (LEAF_NS + 1);
  const leafData = new Float32Array(leafN * 5);
  const leafPos = new Float32Array(leafN * 3);
  const writeLeaf = (/** @type {number} */ t) => {
    leafGrid(t, leafPos);
    for (let i = 0; i < leafN; i++) {
      leafData.set(leafPos.subarray(i * 3, i * 3 + 3), i * 5);
      leafData.set(lm.uv.subarray(i * 2, i * 2 + 2), i * 5 + 3);
    }
  };
  writeLeaf(0);
  const leaf = {
    mesh: mesh(
      gl,
      leafData,
      [
        { loc: 0, size: 3 },
        { loc: 1, size: 2 },
      ],
      lm.index,
      gl.DYNAMIC_DRAW,
    ),
    /** @type {WebGLTexture | null} */
    tex: null,
    t: -1,
    opacity: 1,
  };

  return {
    canvasTexture,
    fill,
    refreshMips,
    /**
     * Adds a surface: a mesh (world coordinates, or the model's) showing a texture.
     * @param {MeshDef} def @param {WebGLTexture} tex @param {Mode} mode
     * @param {{ model?: Float32Array, order?: number, opacity?: number, lit?: { group: number, share: number },
     *   tick?: () => void }} [o]
     */
    add(def, tex, mode, o = {}) {
      const n = def.pos.length;
      const data = new Float32Array(n * 5);
      for (const [i, p] of def.pos.entries()) data.set([p[0], p[1], p[2], def.uv[i][0], def.uv[i][1]], i * 5);
      const s = {
        mesh: mesh(
          gl,
          data,
          [
            { loc: 0, size: 3 },
            { loc: 1, size: 2 },
          ],
          new Uint16Array(def.idx),
        ),
        tex,
        mode,
        opacity: o.opacity ?? 1,
        model: o.model ?? null,
        show: true,
        order: o.order ?? 0,
        cell: WHOLE,
        crop: WHOLE,
        lit: o.lit ?? null,
        tick: o.tick ?? null,
      };
      list.push(s);
      list.sort((a, b) => a.order - b.order);
      return s;
    },
    /** The turning leaf's ink (the recto's page texture) and its progress (-1 hides it).
     * @param {WebGLTexture | null} tex @param {number} t */
    setLeaf(tex, t) {
      leaf.tex = tex;
      if (t !== leaf.t && t >= 0) {
        writeLeaf(t);
        leaf.mesh.update(leafData);
      }
      leaf.t = t;
    },
    /** Draws every shown surface, and the leaf when it turns: the leaf first into depth alone, so the page
     * beneath it (and its ink) shows only where the leaf has lifted away. @param {Float32Array} viewProj */
    draw(viewProj) {
      for (const s of list) s.tick?.();
      const turning = !!leaf.tex && leaf.t > 0;
      gl.disable(gl.CULL_FACE);
      if (turning) {
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.colorMask(false, false, false, false);
        gl.disable(gl.BLEND);
        gl.useProgram(leafProg.p);
        gl.uniformMatrix4fv(leafProg.u('uViewProj'), false, viewProj);
        leaf.mesh.draw();
        gl.colorMask(true, true, true, true);
        gl.depthMask(false);
        gl.depthFunc(gl.LEQUAL);
      } else {
        gl.disable(gl.DEPTH_TEST);
      }
      gl.enable(gl.BLEND);
      gl.useProgram(prog.p);
      for (const s of list) {
        if (!s.show || s.opacity <= 0.001) continue;
        gl.uniformMatrix4fv(prog.u('uViewProj'), false, s.model ? multiply(tmp, viewProj, s.model) : viewProj);
        gl.uniform1f(prog.u('uOpacity'), s.opacity);
        gl.uniform1i(prog.u('uMode'), MODES[s.mode]);
        gl.uniform4fv(prog.u('uCell'), s.cell);
        gl.uniform4fv(prog.u('uCrop'), s.crop);
        const k = s.lit ? 1 + (light(s.lit.group) - 1) * s.lit.share : 1;
        gl.uniform3f(prog.u('uTint'), k, k, k);
        if (s.mode === 'add') gl.blendFunc(gl.ONE, gl.ONE);
        else if (s.mode === 'multiply') gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
        else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        bindTextures(gl, prog, [['uTex', s.tex]]);
        s.mesh.draw();
      }
      if (turning && leaf.tex) {
        gl.useProgram(leafProg.p);
        gl.uniformMatrix4fv(leafProg.u('uViewProj'), false, viewProj);
        gl.uniform1f(leafProg.u('uOpacity'), leaf.opacity);
        gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
        bindTextures(gl, leafProg, [['uTex', leaf.tex]]);
        leaf.mesh.draw();
      }
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
    },
  };
}

/** @typedef {ReturnType<typeof createSurfaces>} Surfaces */

/** A square in a plane's own coordinates (x right, y up, z out), as a mesh: centre (cx, cy), side, height z.
 * @param {number} cx @param {number} cy @param {number} size @param {number} z @returns {MeshDef} */
export const square = (cx, cy, size, z) => {
  const h = size / 2;
  return {
    pos: [
      [cx - h, cy - h, z],
      [cx + h, cy - h, z],
      [cx + h, cy + h, z],
      [cx - h, cy + h, z],
    ],
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    idx: [0, 1, 2, 0, 2, 3],
  };
};

/** The model matrix of a frame (its axes and centre) moved by `offset` along its own axes, then turned by
 * `angle` about its own z there (a pivot on a dial).
 * @param {{ center: number[], x: number[], y: number[], z: number[] }} f @param {number} angle
 * @param {[number, number, number]} [offset] @param {Float32Array | null} [out] */
export function frameModel(f, angle, offset = [0, 0, 0], out = new Float32Array(16)) {
  if (!out) out = new Float32Array(16);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ax = f.x.map((v, i) => c * v + s * f.y[i]);
  const ay = f.x.map((v, i) => -s * v + c * f.y[i]);
  out.set([...ax, 0, ...ay, 0, ...f.z, 0], 0);
  for (let i = 0; i < 3; i++) out[12 + i] = f.center[i] + offset[0] * f.x[i] + offset[1] * f.y[i] + offset[2] * f.z[i];
  out[15] = 1;
  return out;
}
