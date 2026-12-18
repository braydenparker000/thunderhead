// @ts-check
// The candle flames: each wick the room or a still can see gets a flame drawn here (the render hid its own),
// ray-marched as a soft teardrop of light, and moved by the same numbers that flicker the light it throws
// (flicker.js), so a flame that flares brightens its wall in the same frame.

import { FLAME_SEEDS, flame } from './flicker.js';
import { program } from './gl.js';
import { FLAME_FRAG, FLAME_VERT } from './shaders.js';

/** @typedef {{ name: string, group: string, base: [number, number, number], h: number, w: number, home: boolean }} FlameSpec */

/** How much nearer than the flame a surface must be to hide it: room depth is stored in 8 bits of nearness
 * (0.5 m / depth), so far off a step is several centimetres. Kept tight so chandelier flames stay behind the ring.
 * @param {number} dist metres */
export const slack = (dist) => 0.014 + ((dist * dist) / (0.5 * 255)) * 0.45;

/**
 * @param {WebGL2RenderingContext} gl
 * @param {FlameSpec[]} specs every flame the scene has; those behind glass in a lantern (not `home`) are left
 *   to the render's own glow
 * @param {Record<string, number>} [calm] how still the air is per group (lanterns 0.6)
 */
export function createFlames(gl, specs, calm = { south: 0.6 }) {
  const prog = program(gl, FLAME_VERT, FLAME_FRAG);
  const list = specs.filter((f) => f.home && FLAME_SEEDS[f.name] !== undefined);
  const corners = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
  const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());
  gl.bindVertexArray(vao);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const inst = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, inst);
  const data = new Float32Array(list.length * 8);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
  gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
  gl.vertexAttribDivisor(2, 1);
  gl.bindVertexArray(null);

  return {
    count: list.length,
    /**
     * Draws every flame at time t, seen from `eye`.
     * @param {Float32Array} viewM @param {Float32Array} projM @param {[number, number, number]} eye
     * @param {number} t seconds @param {number} level 0..1 @param {boolean} [depthTest] hide behind the room's depth
     */
    draw(viewM, projM, eye, t, level, depthTest = true) {
      if (level <= 0.001 || !list.length) return;
      list.forEach((f, i) => {
        const fl = flame(t, FLAME_SEEDS[f.name], calm[f.group] ?? 0);
        const d = Math.hypot(f.base[0] - eye[0], f.base[1] - eye[1], f.base[2] - eye[2]);
        data.set([f.base[0], f.base[1], f.base[2], f.h * fl.height, f.w, fl.bright, fl.sway * f.w, slack(d)], i * 8);
      });
      gl.useProgram(prog.p);
      gl.uniformMatrix4fv(prog.u('uView'), false, viewM);
      gl.uniformMatrix4fv(prog.u('uProj'), false, projM);
      gl.uniform1f(prog.u('uLevel'), level);
      if (depthTest) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
      } else gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.length);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },
  };
}
