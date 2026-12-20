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

/**
 * The faces in the order an eye looking along `look` comes to see them: the one it faces first, then the others by how
 * near each comes to where it looks (the nearest point of each, over a 17 x 17 sample of it), the one behind it last;
 * two as near keep the scene's order.
 * @param {Record<string, Face>} faces @param {Vec3} look a unit direction @returns {string[]}
 */
export function inSight(faces, look) {
  /** @param {Face} f */
  const nearness = (f) => {
    let most = -1;
    for (let i = 0; i <= 16; i++) {
      for (let j = 0; j <= 16; j++) {
        const a = i / 8 - 1;
        const b = j / 8 - 1;
        const v = [0, 1, 2].map((k) => f.fwd[k] + a * f.right[k] + b * f.up[k]);
        most = Math.max(most, (v[0] * look[0] + v[1] * look[1] + v[2] * look[2]) / Math.hypot(v[0], v[1], v[2]));
      }
    }
    return most;
  };
  return Object.entries(faces)
    .map(([name, f]) => ({ name, near: nearness(f) }))
    .sort((x, y) => y.near - x.near)
    .map((x) => x.name);
}

/** How far past its 90 degrees each face's mesh reaches (a fraction of the face), so neighbours overlap and
 * no crack opens between them when the eye moves; no further than the pictures and maps hold a margin (16 texels
 * around 2,048, 4 around 512: 0.0078 of the face), so all the overlap shows is the render's own. At 0.01 it reached
 * 4.5 texels past that margin, and a band of smeared edge texels showed along the seams. (Checked offline against
 * the release's depths, from every eye the head's turn and the phone's tilt make: no crack at 0.0075, nor at twice
 * those moves.) */
export const OVERLAP = 0.0075;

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
 * The mesh of one face: positions at the cleaned measured depth and the (u, v) across the face, v down, plus its
 * world-space bounding box for frustum culling. Downsamples large grids (e.g. 65x65 -> 33x33) after smoothing since
 * per-pixel depth occlusion still samples the full-res 520x520 nearness map, cutting room triangles ~4x.
 * @param {Face} f @param {Vec3} home @param {Uint16Array} depth this face's grid, millimetres, row 0 at the top
 * @param {number} n grid size
 */
export function faceMesh(f, home, depth, n) {
  const clean = cleanDepth(depth, n);
  const step = n >= 33 && (n - 1) % 2 === 0 ? 2 : 1;
  const g = step === 2 ? (n - 1) / 2 + 1 : n;
  const sub = new Float32Array(g * g);
  for (let j = 0; j < g; j++) {
    for (let i = 0; i < g; i++) sub[j * g + i] = clean[j * step * n + i * step];
  }
  const data = new Float32Array(g * g * 5);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  // each vertex where its depth was measured; only the border reaches past the face
  const at = (/** @type {number} */ i) => (i === 0 ? -OVERLAP : i === g - 1 ? 1 + OVERLAP : i / (g - 1));
  let k = 0;
  for (let j = 0; j < g; j++) {
    for (let i = 0; i < g; i++) {
      const u = at(i);
      const v = at(j);
      const x = u * 2 - 1;
      const y = 1 - v * 2;
      const z = sub[j * g + i] / 1000;
      for (let c = 0; c < 3; c++) {
        const p = home[c] + (f.fwd[c] + x * f.right[c] + y * f.up[c]) * z;
        data[k + c] = p;
        if (p < min[c]) min[c] = p;
        if (p > max[c]) max[c] = p;
      }
      data[k + 3] = u;
      data[k + 4] = v;
      k += 5;
    }
  }
  const index = new Uint16Array((g - 1) * (g - 1) * 6);
  let m = 0;
  for (let j = 0; j < g - 1; j++) {
    for (let i = 0; i < g - 1; i++) {
      const a = j * g + i;
      // split each cell along the diagonal whose ends are nearer in depth, so an edge stays an edge
      const d0 = Math.abs(sub[a] - sub[a + g + 1]);
      const d1 = Math.abs(sub[a + 1] - sub[a + g]);
      if (d0 <= d1) index.set([a, a + g, a + g + 1, a, a + g + 1, a + 1], m);
      else index.set([a, a + g, a + 1, a + 1, a + g, a + g + 1], m);
      m += 6;
    }
  }
  /** @type {Vec3[]} */
  const corners = [
    [min[0], min[1], min[2]],
    [max[0], min[1], min[2]],
    [min[0], max[1], min[2]],
    [max[0], max[1], min[2]],
    [min[0], min[1], max[2]],
    [max[0], min[1], max[2]],
    [min[0], max[1], max[2]],
    [max[0], max[1], max[2]],
  ];
  return { data, index, corners };
}

/** Tests whether an axis-aligned box's 8 world corners intersect the clip frustum of `vp`.
 * @param {Float32Array} vp @param {Vec3[]} corners */
export function boxInFrustum(vp, corners) {
  let outL = 0;
  let outR = 0;
  let outB = 0;
  let outT = 0;
  let outN = 0;
  let outF = 0;
  for (const [x, y, z] of corners) {
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
    const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (cx < -cw) outL++;
    if (cx > cw) outR++;
    if (cy < -cw) outB++;
    if (cy > cw) outT++;
    if (cz < -cw) outN++;
    if (cz > cw) outF++;
  }
  const n = corners.length;
  return outL < n && outR < n && outB < n && outT < n && outN < n && outF < n;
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
    const { data, index, corners } = faceMesh(f, spec.home, depth.subarray(k * n * n, (k + 1) * n * n), n);
    return {
      name,
      f,
      corners,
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
     * Draws only the visible faces of the room (frustum-culled; covers the whole screen and sets its depth).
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
        if (!face.ready || !boxInFrustum(viewProj, face.corners)) continue;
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
