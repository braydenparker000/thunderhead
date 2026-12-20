// The chapel's programs (frontend/chapel/gl.js), without a browser: a stand-in WebGL2 context whose compiler takes a
// few looks to finish (as a GPU building programs in its own threads does, KHR_parallel_shader_compile) and whose
// shaders may not compile. Made within `building`, programs are not waited on as they are made (no question that
// waits on the compiler is asked until it says it is done), and `built` settles once all are built, rejected with
// the driver's log if one is not; without the extension, or outside `building`, each is checked as it is made, as
// before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { building, program } from '../frontend/chapel/gl.js';

/** A stand-in context: its compiler done after `looks` questions about each program; a shader with "broken" in its
 * source does not compile. @param {{ parallel?: boolean, looks?: number }} o */
function stand({ parallel = true, looks = 3 } = {}) {
  const log = /** @type {string[]} */ ([]);
  let n = 0;
  /** @type {Map<number, { src: string, deleted: boolean }>} */ const shaders = new Map();
  /** @type {Map<number, { shaders: number[], asked: number }>} */ const programs = new Map();
  const broken = (/** @type {number} */ s) => /broken/.test(shaders.get(s)?.src ?? '');
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    createShader: () => (shaders.set(++n, { src: '', deleted: false }), n),
    shaderSource: (/** @type {number} */ s, /** @type {string} */ src) => void ((shaders.get(s) ?? { src: '' }).src = src),
    compileShader() {},
    createProgram: () => (programs.set(++n, { shaders: [], asked: 0 }), n),
    attachShader: (/** @type {number} */ p, /** @type {number} */ s) => void programs.get(p)?.shaders.push(s),
    linkProgram() {},
    getExtension: (/** @type {string} */ name) => (parallel && name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: 5 } : null),
    /** @param {number} p @param {number} what */
    getProgramParameter(p, what) {
      const prog = programs.get(p);
      if (!prog) return null;
      const done = ++prog.asked > looks;
      if (what === 5) return done;
      log.push(done ? 'link status' : 'link status, waiting on the compiler');
      return !prog.shaders.some(broken);
    },
    getShaderParameter: (/** @type {number} */ s) => !broken(s),
    getShaderInfoLog: () => 'ERROR: 0:1: an invented mistake',
    getProgramInfoLog: () => 'link failed',
    isContextLost: () => false,
    deleteShader: (/** @type {number} */ s) => void ((shaders.get(s) ?? { deleted: false }).deleted = true),
    getUniformLocation: () => null,
  };
  return { gl: /** @type {any} */ (gl), log, shaders };
}

test('programs made while building are not waited on; built settles once the compiler is done', async () => {
  const { gl, log, shaders } = stand();
  const { made, built } = building(gl, () => [program(gl, 'v', 'f'), program(gl, 'v2', 'f2')]);
  assert.equal(made.length, 2);
  assert.deepEqual(log, [], 'nothing asked that waits on the compiler');
  assert.ok([...shaders.values()].every((s) => !s.deleted), 'the shaders kept until each is checked');
  await built;
  assert.deepEqual(log, ['link status', 'link status'], 'checked once done');
  assert.ok([...shaders.values()].every((s) => s.deleted), 'and the shaders let go');
});

test("a program that does not build rejects built with the driver's log", async () => {
  const { gl } = stand();
  const { built } = building(gl, () => [program(gl, 'v', 'f'), program(gl, 'v', 'broken f')]);
  await assert.rejects(built, /chapel shader: ERROR: 0:1: an invented mistake/);
});

test('without the extension, or made outside building, a program is checked as it is made, as before', async () => {
  const plain = stand({ parallel: false });
  assert.throws(() => building(plain.gl, () => program(plain.gl, 'v', 'broken f')), /chapel shader/);
  const ok = building(plain.gl, () => program(plain.gl, 'v', 'f'));
  assert.deepEqual(plain.log, ['link status, waiting on the compiler', 'link status, waiting on the compiler']);
  await ok.built;
  const later = stand();
  program(later.gl, 'v', 'f');
  assert.deepEqual(later.log, ['link status, waiting on the compiler'], 'outside building: at once');
  assert.throws(() => program(later.gl, 'v', 'broken f'), /chapel shader/);
});
