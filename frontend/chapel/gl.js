// @ts-check
// The few WebGL2 pieces the chapel draws with: programs, textures from pictures and video, meshes.
// Pictures upload exactly as stored: no colour conversion and no premultiplying, because the chapel's
// maps are data and its pictures are already the colours to show (the render's own display transform).

/**
 * @typedef {{ p: WebGLProgram, vs: WebGLShader, fs: WebGLShader }} Built
 * @typedef {{ ext: KHR_parallel_shader_compile | null, batch: boolean, pending: Built[] }} Compiling
 */
/** Each context's programs being built in the driver's own threads (KHR_parallel_shader_compile). @type {WeakMap<WebGL2RenderingContext, Compiling>} */
const compiling = new WeakMap();
/** @param {WebGL2RenderingContext} gl */
const compilingOf = (gl) => {
  let c = compiling.get(gl);
  if (!c) {
    c = { ext: gl.getExtension('KHR_parallel_shader_compile'), batch: false, pending: [] };
    compiling.set(gl, c);
  }
  return c;
};

/** Throws with the driver's log if a program did not build; lets its shaders go. @param {WebGL2RenderingContext} gl
 * @param {Built} b */
function check(gl, { p, vs, fs }) {
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    for (const s of [vs, fs]) {
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`chapel shader: ${gl.getShaderInfoLog(s)}`);
    }
    throw new Error(`chapel program: ${gl.getProgramInfoLog(p)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
}

/**
 * Compiles and links a program; throws with the driver's log when either stage fails. Made within `building`, where
 * the GPU can build programs in its own threads, it is checked only once built (`building` throws instead).
 * @param {WebGL2RenderingContext} gl @param {string} vert @param {string} frag
 */
export function program(gl, vert, frag) {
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
  const c = compilingOf(gl);
  if (c.ext && c.batch) c.pending.push({ p, vs, fs });
  else check(gl, { p, vs, fs });
  /** @type {Map<string, WebGLUniformLocation | null>} */
  const at = new Map();
  /** A uniform's location, looked up once. @param {string} name */
  const u = (name) => {
    if (!at.has(name)) at.set(name, gl.getUniformLocation(p, name));
    return /** @type {WebGLUniformLocation | null} */ (at.get(name));
  };
  return { p, u };
}

/**
 * Makes what `make` makes, its programs built in the GPU's own threads where it can (KHR_parallel_shader_compile:
 * nothing waits on the compiler meanwhile; without it, each is built and checked as it is made). Gives what `make`
 * returned, and `built`: a promise settled once every one of those programs is built, rejected with the driver's
 * log if one is not (as program() would throw). Use none of them before.
 * @template T @param {WebGL2RenderingContext} gl @param {() => T} make @returns {{ made: T, built: Promise<void> }}
 */
export function building(gl, make) {
  const c = compilingOf(gl);
  c.batch = true;
  /** @type {T} */
  let made;
  try {
    made = make();
  } finally {
    c.batch = false;
  }
  const mine = c.pending.splice(0);
  const built = (async () => {
    let left = mine;
    while (left.length) {
      const ext = /** @type {KHR_parallel_shader_compile} */ (c.ext);
      const done = left.filter((b) => gl.isContextLost() || gl.getProgramParameter(b.p, ext.COMPLETION_STATUS_KHR));
      left = left.filter((b) => !done.includes(b));
      for (const b of done) check(gl, b);
      if (left.length) await new Promise((go) => setTimeout(go, 16));
    }
  })();
  return { made, built };
}

/** @typedef {ReturnType<typeof program>} Program */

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

/**
 * A texture of a fixed size, allocated once (immutable) and filled with `put`: RGBA8 unless `format` is given, with
 * `levels` mip levels (1: none), clamped at its edges.
 * @param {WebGL2RenderingContext} gl @param {number} w @param {number} h @param {number} [levels] @param {number} [format]
 */
export function storage(gl, w, h, levels = 1, format = gl.RGBA8) {
  const t = texture(gl);
  if (levels > 1) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
  return t;
}

/** The mip levels of a picture `w` x `h`, down to one texel. @param {number} w @param {number} h */
export const levelsOf = (w, h) => Math.floor(Math.log2(Math.max(1, w, h))) + 1;

/** Sets the unpack state every upload here relies on. @param {WebGL2RenderingContext} gl */
export function plainUnpack(gl) {
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
}

/**
 * A picture into a texture, row 0 at t = 0 (the picture's top). RGBA8, as a decoded picture holds it: as RGB the
 * browser repacked every pixel on the way (and the GPU keeps RGB in four bytes all the same).
 * @param {WebGL2RenderingContext} gl @param {WebGLTexture} t @param {TexImageSource} src
 */
export function upload(gl, t, src) {
  gl.bindTexture(gl.TEXTURE_2D, t);
  plainUnpack(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
}

/**
 * A picture into a texture made by `storage`, at (x, y) (row 0 at the top), RGBA as an ImageBitmap or a canvas holds
 * it (nothing to repack on the way).
 * @param {WebGL2RenderingContext} gl @param {WebGLTexture} t @param {TexImageSource} src @param {number} [x] @param {number} [y]
 */
export function put(gl, t, src, x = 0, y = 0) {
  gl.bindTexture(gl.TEXTURE_2D, t);
  plainUnpack(gl);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, src);
}

/**
 * A part of a picture ([x, y, w, h] of it, row 0 at the top) into the same place of a texture made by `storage`: what
 * changed of a canvas drawn again, sent up alone.
 * @param {WebGL2RenderingContext} gl @param {WebGLTexture} t @param {TexImageSource} src @param {number[]} r
 */
export function putPart(gl, t, src, [x, y, w, h]) {
  gl.bindTexture(gl.TEXTURE_2D, t);
  plainUnpack(gl);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
}

/** Anisotropic filtering (up to `n`, as the GPU allows) for the bound texture: a band seen at a slant stays clean.
 * @param {WebGL2RenderingContext} gl @param {number} [n] */
export function anisotropic(gl, n = 4) {
  const a = gl.getExtension('EXT_texture_filter_anisotropic');
  if (a)
    gl.texParameterf(
      gl.TEXTURE_2D,
      a.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(n, gl.getParameter(a.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
    );
}

/** How every picture here is decoded: without colour management or premultiplying (the maps are data). */
export const PLAIN = /** @type {ImageBitmapOptions} */ ({
  premultiplyAlpha: 'none',
  colorSpaceConversion: 'none',
  imageOrientation: 'none',
});

/**
 * Decodes a picture without any colour management, ready to upload; at `size` (w, h) if given, resampled well.
 * @param {Blob} blob @param {[number, number]} [size] @returns {Promise<ImageBitmap>}
 */
export const decode = (blob, size) =>
  createImageBitmap(
    blob,
    size ? { ...PLAIN, resizeWidth: size[0], resizeHeight: size[1], resizeQuality: 'high' } : PLAIN,
  );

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

/** The full-screen triangle every screen-space pass draws (attribute 0, clip-space xy). @param {WebGL2RenderingContext} gl */
export const screenTriangle = (gl) => mesh(gl, new Float32Array([-1, -1, 3, -1, -1, 3]), [{ loc: 0, size: 2 }]);
