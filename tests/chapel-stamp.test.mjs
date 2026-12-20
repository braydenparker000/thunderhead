// The wax-seal stamp's place on the book's reading still (frontend/chapel/stamp.js), without a browser. The stamp was
// rendered from the still's own camera as cut-outs over a part of the picture (the owner, 2026-12-15: "the send button
// should be a detailed stamp that you click on and wax stamps the page"), and lies over the still as a surface in the
// room: so each corner of that part, put in the room, must fall where the picture's own corner is, and the part must
// lie square to the camera (its pixels spread evenly over the screen, as the picture's do). With that, what the eye
// leaning to the page's foot does to the picture it does to the stamp too (tests/chapel-lean.test.mjs). A frame of the
// press shows its cell of the sheet on its own part of the clip; put up smaller, the frames lie apart on one sheet,
// so that neither their resampling nor their mipmaps mix two of them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basis, mat4, multiply, perspective, project, view } from '../frontend/chapel/math.js';
import { packSheet, pressCells, scaleRect, STAMP_SCALE, stillQuad } from '../frontend/chapel/stamp.js';

const DEG = Math.PI / 180;
/** An invented still's camera, a little down and to the side as the book's is: [x, y, z, qx, qy, qz, qw, vfov] (its
 * turn of unit length, as a render's cameras are). */
const TURN = [-0.3766, 0.5985, 0.3766, 0.5985];
const CAM = [-2.6, 1.29, -0.04, ...TURN.map((v) => v / Math.hypot(...TURN)), 39];
const SIZE = [1080, 2340];

/** Where a point of the room is on the picture as filmed, in its pixels from the top left. @param {number[]} p */
function filmed(p) {
  const V = mat4();
  const P = mat4();
  const VP = mat4();
  view(V, [CAM[0], CAM[1], CAM[2]], [CAM[3], CAM[4], CAM[5], CAM[6]]);
  perspective(P, Math.tan((CAM[7] * DEG) / 2), SIZE[0] / SIZE[1], 0.02, 60);
  multiply(VP, P, V);
  const q = project(VP, p);
  return [(q.x * 0.5 + 0.5) * SIZE[0], (-q.y * 0.5 + 0.5) * SIZE[1]];
}

test("the stamp's part of the picture, put in the room, falls on the picture's own pixels", () => {
  const rect = [77, 1346, 989, 2212];
  for (const d of [0.3, 0.7]) {
    const q = stillQuad(CAM, SIZE, rect, d);
    // uv (0, 0) at the foot on the left, (1, 1) at the top on the right, as every live surface's
    const want = [
      [rect[0], rect[3]],
      [rect[2], rect[3]],
      [rect[2], rect[1]],
      [rect[0], rect[1]],
    ];
    q.pos.forEach((p, i) => {
      const [x, y] = filmed(p);
      assert.ok(Math.abs(x - want[i][0]) < 0.01 && Math.abs(y - want[i][1]) < 0.01, `corner ${i} at ${x}, ${y}`);
    });
    assert.deepEqual(q.uv, [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);
    // square to the camera: every corner the same distance along its look
    const { back } = basis([CAM[3], CAM[4], CAM[5], CAM[6]]);
    for (const p of q.pos) {
      const along = -[0, 1, 2].reduce((s, i) => s + (p[i] - CAM[i]) * back[i], 0);
      assert.ok(Math.abs(along - d) < 1e-9, `${along} m ahead`);
    }
  }
});

test("a frame of the press shows its cell of the sheet on its own part of the clip", () => {
  const press = {
    src: 'sprites/press.webp',
    size: /** @type {[number, number]} */ ([2000, 1000]),
    fps: 30,
    decal: 19,
    rect: [100, 1400, 1100, 2400],
    rest: [500, 2000, 900, 2200],
    frames: [0, 1],
    // the whole clip at full size, then a smaller part of it at half size
    cells: [
      [0, 0, 1000, 1000, 100, 1400, 1000, 1000],
      [1000, 0, 250, 150, 600, 1500, 500, 300],
    ],
    seal: 'sprites/seal.webp',
  };
  assert.deepEqual(pressCells(press), [
    { cell: [0, 0, 0.5, 1], crop: [0, 0, 1, 1] },
    { cell: [0.5, 0, 0.125, 0.15], crop: [0.5, 0.1, 0.5, 0.3] },
  ]);
});

test('STAMP_SCALE shrinks the 3D stamp clip cleanly toward the bottom-right corner', () => {
  assert.ok(STAMP_SCALE > 0.45 && STAMP_SCALE < 0.65);
  const rest = [600, 1900, 1000, 2100];
  const rect = [77, 1346, 989, 2212];
  const ax = rest[0] + (rest[2] - rest[0]) * 0.65;
  const ay = rest[1] + (rest[3] - rest[1]) * 0.65;
  const sRect = scaleRect(rect, ax, ay, STAMP_SCALE);
  const sRest = scaleRect(rest, ax, ay, STAMP_SCALE);
  assert.ok(sRect[0] > 350, `left edge pulled clear of foot tools: ${sRect[0]}`);
  assert.ok(sRect[2] - sRect[0] < (rect[2] - rect[0]) * 0.6);
  // center of original rest stays cleanly inside scaled rest
  assert.ok(800 > sRest[0] && 800 < sRest[2] && 2000 > sRest[1] && 2000 < sRest[3]);
});

/** Checks a packed sheet: each frame at its size, on the mip grid, a gutter clear after it, apart from every other.
 * @param {number[][]} sizes @param {{ size: number[], at: number[][] }} sheet @param {number} gutter */
function apart(sizes, { size, at }, gutter) {
  at.forEach(([x, y, w, h], i) => {
    assert.deepEqual([w, h], sizes[i]);
    assert.ok(x % gutter === 0 && y % gutter === 0, `frame ${i} at ${x}, ${y}: on the mip grid`);
    assert.ok(x + w + gutter <= size[0] && y + h + gutter <= size[1], `frame ${i}: a gutter after it, on the sheet`);
    at.forEach(([u, v, a, b], j) => {
      if (j === i) return;
      const gap = Math.max(u - (x + w), x - (u + a), v - (y + h), y - (v + b));
      assert.ok(gap >= gutter, `frames ${i} and ${j} ${gap} texels apart`);
    });
  });
}

test("the press's frames, put up smaller, lie apart on one small sheet", () => {
  // invented frames: one larger (the stamp at rest), the rest smaller and of many sizes (the stamp moving)
  const sizes = [[440, 394], ...Array.from({ length: 18 }, (_, i) => [221 + ((i * 37) % 100), 190 + ((i * 53) % 86)])];
  const sheet = packSheet(sizes);
  apart(sizes, sheet, 8);
  assert.ok(Math.max(...sheet.size) <= 2048, `within what every WebGL 2 holds: ${sheet.size}`);
  const used = sizes.reduce((n, [w, h]) => n + w * h, 0);
  assert.ok(used / (sheet.size[0] * sheet.size[1]) > 0.7, `the sheet ${sheet.size} mostly frames`);
  // one frame: its own size and a gutter
  assert.deepEqual(packSheet([[100, 60]]), { size: [112, 72], at: [[0, 0, 100, 60]] });
  // a gutter of 4 keeps them 4 apart
  apart(sizes, packSheet(sizes, 4), 4);
});

test('a sheet that cannot be kept within the limit has the shortest long side it can', () => {
  const sizes = [
    [3000, 20],
    [40, 40],
    [40, 40],
  ];
  const sheet = packSheet(sizes, 8, 2048);
  apart(sizes, sheet, 8);
  // the wide frame's own width and a gutter; the two small ones side by side above it
  assert.deepEqual(sheet.size, [3000 + 8, 48 + 32]);
});
