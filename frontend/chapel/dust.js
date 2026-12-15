// @ts-check
// Dust in the candlelight: a few hundred motes drifting in small clouds around the flames, lit by the flame
// they hang near (brightest with the light behind them), hidden behind the room. Each mote is one point
// whose whole motion the shader works out from its seed and the time, so nothing here runs per frame but
// the clouds' light.

import { program } from './gl.js';
import { DUST_FRAG, DUST_VERT } from './shaders.js';

/** A random generator that is the same on every load (mulberry32). @param {number} seed */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @typedef {{ centre: [number, number, number], radius: number, light: [number, number, number], group: number,
 *   count: number }} Cloud a cloud of motes around a light; `group` the light group whose gain it follows
 */

/**
 * @param {WebGL2RenderingContext} gl @param {Cloud[]} clouds
 */
export function createDust(gl, clouds) {
  const prog = program(gl, DUST_VERT, DUST_FRAG);
  const total = clouds.reduce((n, c) => n + c.count, 0);
  const seeds = new Float32Array(total * 4);
  const per = new Float32Array(total * 8);
  const random = rng(20261215);
  let k = 0;
  for (const c of clouds) {
    for (let i = 0; i < c.count; i++, k++) {
      // a point in the unit ball
      let x;
      let y;
      let z;
      do {
        x = random() * 2 - 1;
        y = random() * 2 - 1;
        z = random() * 2 - 1;
      } while (x * x + y * y + z * z > 1);
      seeds.set([x, y, z, random()], k * 4);
      per.set([...c.centre, c.radius, ...c.light, 1], k * 8);
    }
  }
  const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());
  gl.bindVertexArray(vao);
  const sb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, sb);
  gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  const pb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, pb);
  gl.bufferData(gl.ARRAY_BUFFER, per, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
  gl.bindVertexArray(null);
  let gains = '';

  return {
    count: total,
    /**
     * @param {Float32Array} viewM @param {Float32Array} projM @param {[number, number, number]} eye
     * @param {number} t @param {number} pxPerTan pixels per unit of tan at the screen
     * @param {Float32Array} groupGains each light group's gain now @param {number} level 0..1
     */
    draw(viewM, projM, eye, t, pxPerTan, groupGains, level) {
      if (level <= 0.001 || !total) return;
      // the clouds' light follows their group's flicker
      const g = clouds.map((c) => groupGains[c.group].toFixed(3)).join();
      if (g !== gains) {
        gains = g;
        let j = 0;
        for (const c of clouds) {
          const v = groupGains[c.group];
          for (let i = 0; i < c.count; i++, j++) per[j * 8 + 7] = v;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, pb);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, per);
      }
      gl.useProgram(prog.p);
      gl.uniformMatrix4fv(prog.u('uView'), false, viewM);
      gl.uniformMatrix4fv(prog.u('uProj'), false, projM);
      gl.uniform1f(prog.u('uTime'), t % 100000);
      gl.uniform1f(prog.u('uPx'), pxPerTan);
      gl.uniform3fv(prog.u('uEye'), eye);
      gl.uniform1f(prog.u('uLevel'), level);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.POINTS, 0, total);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },
  };
}

/**
 * The chapel's dust clouds, from its flames: one around each lit place the home view sees.
 * @param {import('./flames.js').FlameSpec[]} flames @param {string[]} groups the light groups, in map order
 * @returns {Cloud[]}
 */
export function chapelClouds(flames, groups) {
  /** @type {Record<string, import('./flames.js').FlameSpec[]>} */
  const by = {};
  for (const f of flames) {
    if (!f.home) continue;
    by[f.group] = by[f.group] || [];
    by[f.group].push(f);
  }
  /** @type {Cloud[]} */
  const out = [];
  for (const [group, list] of Object.entries(by)) {
    const g = groups.indexOf(group);
    if (g < 0) continue;
    // each flame its own cloud: centred a little above and in front of the wick
    for (const f of list) {
      const light = /** @type {[number, number, number]} */ ([f.base[0], f.base[1] + f.h * 0.4, f.base[2]]);
      const centre = /** @type {[number, number, number]} */ ([light[0], light[1] + 0.05, light[2]]);
      out.push({
        centre,
        radius: group === 'horos' ? 0.35 : 0.55,
        light,
        group: g,
        count: group === 'horos' ? 14 : 70,
      });
    }
  }
  return out;
}
