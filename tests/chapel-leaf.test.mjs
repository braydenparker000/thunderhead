// The chapel look's turning leaf (frontend/chapel/leaf.js) is the leaf the page-turn clip was rendered
// with: these points come from the render's own rig (chapel/blender/clips.py, leaf_grid), in the
// viewer's coordinates, at four moments of the turn. The phone inks the moving paper from leafGrid, so a
// drift of a millimetre would show as writing sliding on the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEAF_NS, LEAF_NV, leafGrid, leafMesh, turnProgress } from '../frontend/chapel/leaf.js';

const PICK = [0, LEAF_NS, LEAF_NV * (LEAF_NS + 1), LEAF_NV * (LEAF_NS + 1) + LEAF_NS, 6 * (LEAF_NS + 1) + 24];
const REF = {
  0: [[-2.7334791, 0.7665083, 0.04], [-2.7344468, 0.7626271, -0.19], [-3.0439738, 0.8439233, 0.04], [-3.0449414, 0.8400421, -0.19], [-2.885269, 0.8190829, -0.075]],
  0.2: [[-2.7334791, 0.7665083, 0.04], [-2.7020117, 0.8927173, -0.152546], [-3.0439738, 0.8439233, 0.04], [-3.0221138, 0.9315987, -0.1752608], [-2.8762006, 0.8554542, -0.0653337]],
  0.55: [[-2.7334791, 0.7665083, 0.04], [-2.677343, 0.9916581, 0.0670128], [-3.0439738, 0.8439233, 0.04], [-2.9884424, 1.0666474, 0.0862394], [-2.8608217, 0.9171355, 0.0633707]],
  1: [[-2.7334791, 0.7665083, 0.04], [-2.7344468, 0.7626271, 0.27], [-3.0439738, 0.8439233, 0.04], [-3.0449414, 0.8400421, 0.27], [-2.885269, 0.8190829, 0.155]],
};

test('the leaf is the rendered leaf, at rest, mid-turn and turned over', () => {
  for (const [t, pts] of Object.entries(REF)) {
    const g = leafGrid(Number(t));
    PICK.forEach((i, n) => {
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(g[i * 3 + k] - pts[n][k]) < 2e-6, `t=${t} point ${i} axis ${k}: ${g[i * 3 + k]} vs ${pts[n][k]}`);
    });
  }
});

test('the paper does not stretch while it turns', () => {
  const rowLength = (g, j) => {
    let n = 0;
    for (let i = 0; i < LEAF_NS; i++) {
      const a = (j * (LEAF_NS + 1) + i) * 3;
      n += Math.hypot(g[a + 3] - g[a], g[a + 4] - g[a + 1], g[a + 5] - g[a + 2]);
    }
    return n;
  };
  const rest = rowLength(leafGrid(0), 6);
  for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) assert.ok(Math.abs(rowLength(leafGrid(t), 6) - rest) < 1e-5);
});

test('the leaf mesh: page coordinates, every triangle facing up at rest', () => {
  const { uv, index } = leafMesh();
  assert.equal(index.length, LEAF_NS * LEAF_NV * 6);
  assert.deepEqual([uv[0], uv[1]], [0, 0]);
  assert.deepEqual([uv[2 * LEAF_NS], uv[2 * LEAF_NS + 1]], [1, 0]);
  const top = LEAF_NV * (LEAF_NS + 1) * 2;
  assert.deepEqual([uv[top], uv[top + 1]], [0, 1]);
  const g = leafGrid(0);
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [index[k] * 3, index[k + 1] * 3, index[k + 2] * 3];
    const u = [g[b] - g[a], g[b + 1] - g[a + 1], g[b + 2] - g[a + 2]];
    const v = [g[c] - g[a], g[c + 1] - g[a + 1], g[c + 2] - g[a + 2]];
    const ny = u[2] * v[0] - u[0] * v[2];
    assert.ok(ny > 0, `triangle ${k / 3} faces down`);
  }
  assert.equal(turnProgress(0, 24), 0);
  assert.ok(Math.abs(turnProgress(23, 24) - 0.55) < 1e-12);
});
