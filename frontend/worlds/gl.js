// @ts-check
// The few WebGL2 pieces the space is drawn with: programs, textures from pictures and canvases, meshes.
// Pictures upload exactly as stored: no colour conversion and no premultiplying, because its maps are data and
// its pictures are already the colours to show (the render's own film curve). Every picture is turned over as it
// is decoded, so t = 0 is its foot, as WebGL counts.

import { develops } from './grade.js';

/** Compiles and links programs side by side where the driver can, so the page keeps moving meanwhile; throws with
 * the driver's log when one fails.
 * @param {WebGL2RenderingContext} gl @param {[string, string][]} list vertex and fragment sources */
export async function programs(gl, list) {
  const aside = gl.getExtension('KHR_parallel_shader_compile');
  const made = list.map(([vert, frag]) => {
    const stage = (/** @type {number} */ type, /** @type {string} */ src) => {
      const s = /** @type {WebGLShader} */ (gl.createShader(type));
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = /** @type {WebGLProgram} */ (gl.createProgram());
    const vs = stage(gl.VERTEX_SHADER, vert);
    const fs = stage(gl.FRAGMENT_SHADER, frag);
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    return { p, vs, fs };
  });
  for (const m of made) {
    while (aside && !gl.isContextLost() && !gl.getProgramParameter(m.p, aside.COMPLETION_STATUS_KHR)) await breath();
    if (!gl.getProgramParameter(m.p, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(`worlds: ${gl.getProgramInfoLog(m.p)} ${gl.getShaderInfoLog(m.vs)} ${gl.getShaderInfoLog(m.fs)}`);
    gl.deleteShader(m.vs);
    gl.deleteShader(m.fs);
    develops(gl, m.p);
  }
  return made.map(({ p }) => {
    /** @type {Map<string, WebGLUniformLocation | null>} */
    const at = new Map();
    /** A uniform's place, looked up once. @param {string} name */
    const u = (name) => {
      if (!at.has(name)) at.set(name, gl.getUniformLocation(p, name));
      return /** @type {WebGLUniformLocation | null} */ (at.get(name));
    };
    return { p, u };
  });
}
/** Lets the page draw and answer between two pieces of work. */
export const breath = () => new Promise((r) => setTimeout(r, 0));

/** @typedef {{ p: WebGLProgram, u: (name: string) => WebGLUniformLocation | null }} Program */

/**
 * An empty texture, clamped at its edges. `filter` LINEAR or NEAREST.
 * @param {WebGL2RenderingContext} gl @param {number} [filter]
 */
export function texture(gl, filter = gl.LINEAR) {
  const t = /** @type {WebGLTexture} */ (gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

/** Sets the unpack state every upload here relies on. @param {WebGL2RenderingContext} gl */
export function plainUnpack(gl) {
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
}

/** Decodes a picture without any colour management, foot first, ready to upload.
 * @param {Blob} blob @returns {Promise<ImageBitmap>} */
export const decode = (blob) =>
  createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'flipY' });

/**
 * A picture as a texture.
 * @param {WebGL2RenderingContext} gl @param {ImageBitmap} src
 * @param {{ repeat?: boolean, mips?: boolean, aniso?: number }} [o]
 */
export function picture(gl, src, { repeat = false, mips = false, aniso = 1 } = {}) {
  const t = texture(gl);
  plainUnpack(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
  if (repeat) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  }
  if (mips) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const ext = aniso > 1 ? gl.getExtension('EXT_texture_filter_anisotropic') : null;
    if (ext)
      gl.texParameterf(
        gl.TEXTURE_2D,
        ext.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(aniso, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
      );
  }
  return t;
}

/** A pack of files (a length, a table of names, the files one after another), opened without copying any.
 * @param {Blob} pack @returns {Promise<Map<string, Blob>>} */
export async function unpack(pack) {
  const n = new DataView(await pack.slice(0, 4).arrayBuffer()).getUint32(0, true);
  /** @type {[string, number][]} */
  const table = JSON.parse(await pack.slice(4, 4 + n).text());
  const out = new Map();
  let at = 4 + n;
  for (const [name, size] of table) {
    out.set(name, pack.slice(at, at + size));
    at += size;
  }
  return out;
}
/** A gzipped file's bytes. @param {Blob} b @returns {Promise<ArrayBuffer>} */
export const gunzip = (b) => new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

/**
 * A mesh: one interleaved float buffer, its attributes, and optional 16- or 32-bit indices.
 * @param {WebGL2RenderingContext} gl
 * @param {Float32Array} data
 * @param {{ loc: number, size: number }[]} attrs in buffer order
 * @param {Uint16Array | Uint32Array} [index]
 * @param {number} [usage] gl.STATIC_DRAW unless given
 */
export function mesh(gl, data, attrs, index, usage = gl.STATIC_DRAW) {
  const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());
  gl.bindVertexArray(vao);
  const vbo = /** @type {WebGLBuffer} */ (gl.createBuffer());
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  const stride = attrs.reduce((n, a) => n + a.size, 0) * 4;
  let off = 0;
  for (const a of attrs) {
    gl.enableVertexAttribArray(a.loc);
    gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, stride, off);
    off += a.size * 4;
  }
  let count = data.length / (stride / 4);
  let type = 0;
  if (index) {
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    count = index.length;
    type = index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
  }
  gl.bindVertexArray(null);
  return {
    vao,
    vbo,
    count,
    /** Replaces the vertex data (same size or smaller). @param {Float32Array} d */
    update(d) {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
    },
    /** @param {number} [mode] */
    draw(mode = gl.TRIANGLES) {
      gl.bindVertexArray(vao);
      if (type) gl.drawElements(mode, count, type, 0);
      else gl.drawArrays(mode, 0, count);
    },
  };
}

/** @typedef {ReturnType<typeof mesh>} Mesh */

/** Binds textures to units 0.. in order and points the program's samplers at them.
 * @param {WebGL2RenderingContext} gl @param {Program} prog @param {[string, WebGLTexture | null][]} pairs */
export function bindTextures(gl, prog, pairs) {
  pairs.forEach(([name, t], i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(prog.u(name), i);
  });
}

/** The square every picture and screen-space pass draws (attribute 0, corners at -1 and 1). @param {WebGL2RenderingContext} gl */
export const quad = (gl) => mesh(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), [{ loc: 0, size: 2 }]);
