// @ts-check
// The room: the six path-traced faces of the cube around the eye, each laid on a 65 x 65 mesh at the depth the
// render measured, so a head-sized move of the eye shifts the near things against the far, and each pixel
// drawn living (shaders.js LIVING). The room writes its depth, so flames and dust hide behind what is in front.

import { bindTextures, mesh, program, texture, upload } from './gl.js';
import { ROOM_FRAG, ROOM_VERT } from './shaders.js';

/** @typedef {import('./math.js').Vec3} Vec3 */
/** @typedef {{ fwd: Vec3, right: Vec3, up: Vec3 }} Face */

/** Faces in the order depth.bin stores them. */
export const FACES = /** @type {const} */ (['px', 'nx', 'py', 'ny', 'pz', 'nz']);

/** How far past its 90 degrees each face's mesh reaches (a fraction of the face), so neighbours overlap and
 * no crack opens between them when the eye moves. The pictures and maps hold the margin. */
const OVERLAP = 0.01;

/**
 * Smooths single-vertex depth spikes (thin chandelier chains, window mullions) and caps extreme sky depths
 * (25 m behind a 4.3 m window) on the coarse parallax vertex mesh so head/tilt parallax never stretches or
 * tears silhouettes. Per-pixel flame/dust occlusion still reads the full-res nearness map (`uC.b`).
 * @param {Uint16Array} depth millimetres, n x n
 * @param {number} n grid size
 */
export function cleanDepth(depth, n) {
  const out = new Float32Array(n * n);
  for (let i = 0; i < out.length; i++) {
    const raw = Math.max(depth[i], 50);
    // cap sky/infinite cliffs gently above the room walls (4.4 m) so window tracery never bridges a 20 m cliff
    out[i] = raw > 5000 ? Math.min(5400, 5000 + (raw - 5000) * 0.02) : raw;
  }
  if (n < 9) return out;

  // Pass 1: 3x3 median spike rejection (two passes remove 1- and 2-cell thin chains / checkerboard rims)
  const tmp = new Float32Array(out.length);
  const win = new Float32Array(9);
  for (let pass = 0; pass < 2; pass++) {
    tmp.set(out);
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        let w = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) win[w++] = out[(j + dj) * n + (i + di)];
        }
        win.sort();
        const med = win[4];
        const cur = out[j * n + i];
        if (Math.abs(cur - med) > 260) tmp[j * n + i] = med;
      }
    }
    out.set(tmp);
  }

  // Pass 2: multi-pass cliff relaxation so no single quad bridges a sharp depth discontinuity
  for (let pass = 0; pass < 6; pass++) {
    tmp.set(out);
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const idx = j * n + i;
        const c = out[idx];
        const l = out[idx - 1];
        const r = out[idx + 1];
        const u = out[idx - n];
        const d = out[idx + n];
        const span = Math.max(c, l, r, u, d) - Math.min(c, l, r, u, d);
        if (span > 160) tmp[idx] = c * 0.36 + (l + r + u + d) * 0.16;
      }
    }
    out.set(tmp);
  }
  return out;
}

/**
 * The mesh of one face: positions at the cleaned measured depth and the (u, v) across the face, v down.
 * @param {Face} f @param {Vec3} home @param {Uint16Array} depth this face's grid, millimetres, row 0 at the top
 * @param {number} n grid size
 */
export function faceMesh(f, home, depth, n) {
  const clean = cleanDepth(depth, n);
  const data = new Float32Array(n * n * 5);
  // each vertex where its depth was measured; only the border reaches past the face
  const at = (/** @type {number} */ i) => (i === 0 ? -OVERLAP : i === n - 1 ? 1 + OVERLAP : i / (n - 1));
  let k = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = at(i);
      const v = at(j);
      const x = u * 2 - 1;
      const y = 1 - v * 2;
      const z = clean[j * n + i] / 1000;
      for (let c = 0; c < 3; c++) data[k + c] = home[c] + (f.fwd[c] + x * f.right[c] + y * f.up[c]) * z;
      data[k + 3] = u;
      data[k + 4] = v;
      k += 5;
    }
  }
  const index = new Uint16Array((n - 1) * (n - 1) * 6);
  let m = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      // split each cell along the diagonal whose ends are nearer in depth, so an edge stays an edge
      const d0 = Math.abs(clean[a] - clean[a + n + 1]);
      const d1 = Math.abs(clean[a + 1] - clean[a + n]);
      if (d0 <= d1) index.set([a, a + n, a + n + 1, a, a + n + 1, a + 1], m);
      else index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], m);
      m += 6;
    }
  }
  return { data, index };
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {{ home: Vec3, faces: Record<string, Face>, res: number, inner: number, maps: number, mapsInner: number, grid: number }} spec
 * @param {Uint16Array} depth all six grids, FACES order
 */
export function createRoom(gl, spec, depth) {
  const prog = program(gl, ROOM_VERT, ROOM_FRAG);
  const n = spec.grid;
  const faces = FACES.map((name, k) => {
    const f = spec.faces[name];
    const { data, index } = faceMesh(f, spec.home, depth.subarray(k * n * n, (k + 1) * n * n), n);
    return {
      name,
      f,
      mesh: mesh(
        gl,
        data,
        [
          { loc: 0, size: 3 },
          { loc: 1, size: 2 },
        ],
        index,
      ),
      img: texture(gl),
      maps: [texture(gl), texture(gl), texture(gl), texture(gl)],
      ready: false,
    };
  });
  const crop = [(spec.res - spec.inner) / 2 / spec.res, spec.inner / spec.res];
  const mapCrop = [(spec.maps - spec.mapsInner) / 2 / spec.maps, spec.mapsInner / spec.maps];

  return {
    faces,
    /**
     * A face's picture and its four maps (a, b, c, t), decoded.
     * @param {string} name @param {TexImageSource} img @param {TexImageSource[]} maps @param {boolean} [mips]
     */
    setFace(name, img, maps, mips = false) {
      const face = faces.find((x) => x.name === name);
      if (!face) return;
      upload(gl, face.img, img);
      if (mips) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      for (const [i, m] of maps.entries()) upload(gl, face.maps[i], m);
      face.ready = true;
    },
    get ready() {
      return faces.every((x) => x.ready);
    },
    /**
     * Draws the room (it covers the whole screen and sets its depth).
     * @param {Float32Array} viewProj @param {(p: import('./gl.js').Program) => void} living sets the LIVING uniforms
     */
    draw(viewProj, living) {
      gl.useProgram(prog.p);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.ALWAYS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(prog.u('uViewProj'), false, viewProj);
      gl.uniform2f(prog.u('uCrop'), crop[0], crop[1]);
      gl.uniform2f(prog.u('uMapCrop'), mapCrop[0], mapCrop[1]);
      gl.uniform2f(prog.u('uMapSize'), spec.maps, spec.maps);
      gl.uniform2f(prog.u('uTexel'), spec.res, spec.res);
      gl.uniform3fv(prog.u('uHome'), spec.home);
      living(prog);
      for (const face of faces) {
        if (!face.ready) continue;
        gl.uniform3fv(prog.u('uFwd'), face.f.fwd);
        gl.uniform3fv(prog.u('uRight'), face.f.right);
        gl.uniform3fv(prog.u('uUp'), face.f.up);
        bindTextures(gl, prog, [
          ['uImg', face.img],
          ['uA', face.maps[0]],
          ['uB', face.maps[1]],
          ['uC', face.maps[2]],
          ['uT', face.maps[3]],
        ]);
        face.mesh.draw();
      }
    },
  };
}

/** @typedef {ReturnType<typeof createRoom>} Room */
