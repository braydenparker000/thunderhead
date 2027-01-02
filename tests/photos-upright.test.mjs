// One tap for buildings (engine/level.js `uprights`, ui/layers/cropmath.js `guided`): the walls of a drawn street are found
// however it leans, the picture made from them stands upright, and a picture with no walls says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const FRONTEND = new URL('../frontend/', import.meta.url);
registerHooks({ resolve(spec, ctx, next) { return /^\/(lab|th)\//.test(spec) ? next(pathToFileURL(new URL(`.${spec}`, FRONTEND).pathname).href, ctx) : next(spec, ctx); } });
const { uprights } = await import('../frontend/lab/engine/level.js');
const { guided, none } = await import('../frontend/photos/ui/layers/cropmath.js');
const W = 720, H = 480;
/** A picture from a brightness at each pixel. @param {(x: number, y: number) => number} f */
function picture(f) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = (f(x - 0.33, y - 0.25) + f(x, y + 0.25) + f(x + 0.33, y)) / 3, i = (y * W + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; }
  return /** @type {any} */ ({ width: W, height: H, data });
}
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const tone = Array.from({ length: 40 }, () => 40 + rnd() * 180), grit = Array.from({ length: W * H }, () => rnd() * 14);
/** House fronts whose sides lean a + b (x − 0.5), under a plain sky, the street in front of them uneven. @param {number} a @param {number} b */
const street = (a, b) => picture((x, y) => {
  if (y > 420) return 90 + 40 * Math.sin(x / 9 + y / 5) + (grit[Math.round(y) * W + Math.round(x)] || 0);
  // the wall's own place across, at the middle of the picture's height
  const u = (x / W - 0.5 - (a * (y - H / 2)) / W) / (1 + (b * (y - H / 2)) / W), k = Math.floor((u + 0.5) * 16 + 8);
  if (y < 60 + (k % 5) * 14) return 215 + (grit[Math.round(y) * W + Math.round(x)] || 0);
  return tone[((k % 40) + 40) % 40] + (grit[Math.round(y) * W + Math.round(x)] || 0);
});

for (const [a, b] of [[0, 0], [0.03, 0], [0, 0.1], [-0.04, 0.12], [0.02, -0.11], [0.02, 0.26]]) {
  test(`the walls are found where they lean ${a} and close in by ${b}`, () => {
    const t = uprights(street(a, b));
    assert.ok(t, 'walls found');
    assert.ok(Math.abs(t.a - a) < 0.006, `the lean in the middle: ${t.a}`);
    assert.ok(Math.abs(t.b - b) < 0.03, `how it changes across: ${t.b}`);
    const lines = [0.15, 0.85].map((x) => [0.1, 0.9].map((v) => [x * W + (t.a + t.b * (x - 0.5)) * (v - 0.5) * H, v * H]));
    const r = guided(lines, none(), W, H);
    if (Math.abs(b) < 0.13) assert.ok(r.off < 0.35, `both stand upright: ${r.off}°`); else assert.equal(Math.abs(r.crop.vertical), 100, 'as far as Vertical goes');
    if (!a && !b) assert.ok(Math.abs(r.crop.vertical) < 3 && Math.abs(r.crop.angle) < 0.4, 'a street that stands already is left so');
  });
}
test('a picture with no walls has none', () => {
  assert.equal(uprights(picture((x, y) => 128 + 60 * Math.sin(x / 31 + y / 23) + 50 * Math.sin(x / 17 - y / 29))), null, 'soft hills');
  assert.equal(uprights(picture((x, y) => grit[Math.round(y) * W + Math.round(x)] * 16)), null, 'leaves');
  assert.equal(uprights(picture(() => 120)), null, 'nothing at all');
});
