// The room's faces (frontend/chapel/room.js), without a browser: they come two at a time as the room starts, in the
// order the eye sees them, from the scene's own frames for them (not their names: a render names its faces by its
// own axes, so in one the north wall is 'py' and the floor 'nz'). The eye at the start looks north and a little up:
// the north wall first, the ceiling next (its edge just in sight), the side walls, the floor, the wall behind last.
// And each face's mesh reaches past its edge (so no crack opens between neighbours as the eye moves) no further than
// its pictures hold a margin: 16 texels around 2,048 (the maps 4 around 512); past it a picture's edge texel smears.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rotate, yawPitch } from '../frontend/chapel/math.js';
import { faceMesh, inSight, OVERLAP } from '../frontend/chapel/room.js';

/** @param {number[]} fwd @param {number[]} right @param {number[]} up */
const face = (fwd, right, up) => ({ fwd, right, up });
/** A cube's faces named by a render's axes (z up), framed in the renderer's (y up, north along -z). */
const RENDER = {
  px: face([1, 0, 0], [0, 0, 1], [0, 1, 0]),
  nx: face([-1, 0, 0], [0, 0, -1], [0, 1, 0]),
  py: face([0, 0, -1], [1, 0, 0], [0, 1, 0]),
  ny: face([0, 0, 1], [-1, 0, 0], [0, 1, 0]),
  pz: face([0, 1, 0], [1, 0, 0], [0, 0, 1]),
  nz: face([0, -1, 0], [1, 0, 0], [0, 0, -1]),
};
/** The same cube named by the renderer's own axes. */
const OWN = {
  px: face([1, 0, 0], [0, 0, 1], [0, 1, 0]),
  nx: face([-1, 0, 0], [0, 0, -1], [0, 1, 0]),
  py: face([0, 1, 0], [1, 0, 0], [0, 0, 1]),
  ny: face([0, -1, 0], [1, 0, 0], [0, 0, -1]),
  pz: face([0, 0, 1], [-1, 0, 0], [0, 1, 0]),
  nz: face([0, 0, -1], [1, 0, 0], [0, 1, 0]),
};
/** Where the eye looks at a yaw and pitch (chapel.js's camera). @param {number} yaw @param {number} pitch */
const look = (yaw, pitch) => /** @type {[number, number, number]} */ (rotate(yawPitch(yaw, pitch), [0, 0, -1]));

test('the faces come in the order the eye at the start sees them, whatever they are named', () => {
  // the start: north, 0.06 rad up
  assert.deepEqual(inSight(RENDER, look(0, 0.06)), ['py', 'pz', 'px', 'nx', 'nz', 'ny']);
  assert.deepEqual(inSight(OWN, look(0, 0.06)), ['nz', 'py', 'px', 'nx', 'ny', 'pz']);
});

test('looking down, the floor comes second; turned west, the west wall first and the east wall last', () => {
  assert.deepEqual(inSight(RENDER, look(0, -0.3)).slice(0, 2), ['py', 'nz']);
  const west = inSight(RENDER, look(Math.PI / 2, 0.06));
  assert.equal(west[0], 'nx');
  assert.equal(west.at(-1), 'px');
  // between north and east, those two first
  assert.deepEqual(inSight(RENDER, look(-Math.PI / 4 + 0.1, 0)).slice(0, 2), ['py', 'px']);
});

test("a face reaches past its edge, but no further than its pictures' margin", () => {
  const n = 5;
  const { data } = faceMesh(RENDER.py, [0, 1.5, 0], new Uint16Array(n * n).fill(2500), n);
  /** @type {number[]} */ const uv = [];
  for (let i = 0; i < data.length; i += 5) uv.push(data[i + 3], data[i + 4]);
  const past = Math.max(-Math.min(...uv), Math.max(...uv) - 1);
  assert.ok(Math.abs(past - OVERLAP) < 1e-6, `${past}: the border reaches OVERLAP past the face (as float32)`);
  assert.ok(past > 0, 'neighbours overlap');
  assert.ok(past * 2048 <= 16 && past * 512 <= 4, `${past * 2048} texels past the face, within the 16 it holds`);
});
