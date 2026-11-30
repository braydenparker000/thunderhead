// Painted masks at 2048 pixels a side (frontend/lab/engine/brush.js `LONG`, 1024 until 2026-11-30). A stroke is kept in mask
// units, so the same saved stroke lays the same mask at either size: brought back to 1024 (2 x 2 means) the 2048 layer is the
// 1024 one to within a few levels away from its edge, the same amount of mask in all, and its edge is crisper (narrower).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lay, LONG } from '../frontend/lab/engine/brush.js';

test('a saved stroke lays the same mask at 2048 as at 1024, its edge crisper', () => {
  assert.equal(LONG, 2048);
  const stroke = { id: 1, r: 0.03, feather: 0, flow: 1, erase: false, pts: [0.2, 0.2, 0.35, 0.3, 0.5, 0.25, 0.7, 0.4] };
  const soft = { ...stroke, id: 2, r: 0.05, feather: 0.6, flow: 0.7, pts: [0.3, 0.5, 0.6, 0.55] };
  const at = (W, H, list) => { const d = new Uint16Array(W * H); for (const t of list) lay(d, W, H, t); return d; };
  const W = 1024, H = 683, cmp = (list) => {
    const a = at(W, H, list), b = at(2 * W, 2 * H, list);
    let sumA = 0, sumB = 0, far = 0, edgeA = 0, edgeB = 0, inside = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = a[y * W + x] / 65535, m = (b[2 * y * 2 * W + 2 * x] + b[2 * y * 2 * W + 2 * x + 1] + b[(2 * y + 1) * 2 * W + 2 * x] + b[(2 * y + 1) * 2 * W + 2 * x + 1]) / 4 / 65535;
      sumA += v; sumB += m;
      if (v > 0.02 && v < 0.98) edgeA++;
      // well inside or well outside the 1024 layer's edge (its 3 x 3 all painted alike), the 2048 layer must say the same
      let alike = true; for (let j = -1; j <= 1 && alike; j++) for (let i = -1; i <= 1 && alike; i++) { const q = a[Math.min(H - 1, Math.max(0, y + j)) * W + Math.min(W - 1, Math.max(0, x + i))] / 65535; alike = Math.abs(q - v) < 0.02; }
      if (alike) { inside++; if (Math.abs(v - m) > 0.02) far++; }
    }
    for (const q of b) { const v = q / 65535; if (v > 0.02 && v < 0.98) edgeB += 0.25; }   // (counted in 1024's pixels)
    return { sumA, sumB, far, inside, edgeA, edgeB };
  };
  const both = cmp([stroke, soft]);
  // a hard brush's edge as the frame pass reads it (between the layer's four nearest values): how much of a line across it is part-way
  const across = (/** @type {number} */ L) => {
    const w = L, h = Math.round((L * 2) / 3), d = at(w, h, [stroke]); let part = 0;
    for (let k = 0; k < 4000; k++) {
      const u = (0.1 + (0.2 * k) / 4000) * w - 0.5, v = 0.2 * w - 0.5, x = Math.floor(u), y = Math.floor(v), fx = u - x, fy = v - y, q = (i, j) => d[j * w + i] / 65535;
      const val = (q(x, y) * (1 - fx) + q(x + 1, y) * fx) * (1 - fy) + (q(x, y + 1) * (1 - fx) + q(x + 1, y + 1) * fx) * fy;
      if (val > 0.02 && val < 0.98) part++;
    }
    return part;
  };
  const hard = { edgeA: across(1024), edgeB: across(2048) };
  console.log(`# mask in all: ${both.sumA.toFixed(0)} at 1024, ${both.sumB.toFixed(0)} at 2048; a hard stroke's edge read across ${hard.edgeA} -> ${hard.edgeB} of 4000 steps; ${both.far} of ${both.inside} pixels away from an edge off by more than 2 %`);
  assert.ok(Math.abs(both.sumA - both.sumB) < 0.01 * both.sumA, 'the same amount of mask');
  assert.ok(hard.edgeB < 0.8 * hard.edgeA, 'a hard brush\'s edge crisper');
  assert.ok(both.far < 0.001 * both.inside, 'away from the edges, the same mask');
});
