// The Library's rows (frontend/photos/ui/library/rows.js): every photo whole, in its own proportion, in rows that end at
// the edge; the last row of a day too, unless its photos would stand much taller for it; nothing overlaps; and the point under a finger is the
// photo drawn there. And the proportion read from a JPEG's own header (app/tile-shape.js).
//   node --test tests/photos-rows.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { shapeOf } from '../frontend/photos/app/tile-shape.js';
import { sectionsOf } from '../frontend/photos/ui/library/model.js';
import { DAY, GAP, HEAD, lay, under } from '../frontend/photos/ui/library/rows.js';

/** The same odd mix each run: mostly 3:2, some tall, some square, a panorama. */
const mix = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ ar: [1.5, 1.5, 0.667, 1.5, 1, 1.778, 1.5, 0.8, 1.5, 3.2][(i * 7 + (i >> 3)) % 10] }));
const days = (/** @type {number[]} */ ...c) => c.map((count, i) => ({ start: c.slice(0, i).reduce((a, b) => a + b, 0), count }));

for (const [width, cols] of [[384, 2], [384, 3], [412, 5], [1280, 6]]) {
  test(`rows at ${width} px, ${cols} across: whole photos, full to the edge, none over another`, () => {
    const rows = mix(97), secs = days(1, 2, 41, 53), l = lay(rows, secs, width, cols);
    assert.equal(l.lines.reduce((a, r) => a + r.count, 0), 97);
    for (const [s, sec] of secs.entries()) {
      const mine = l.lines.filter((r) => r.start >= sec.start && r.start < sec.start + sec.count);
      assert.equal(mine[0].y, l.heads[s] + HEAD);
      for (const [k, r] of mine.entries()) {
        const end = r.start + r.count - 1, right = l.x[end] + l.w[end];
        if (k < mine.length - 1) assert.equal(right, width, `row ${k} of day ${s} ends at the edge`);
        assert.ok(right <= width + 1, `row ${k} of day ${s} is ${right} wide`);
        assert.ok(r.h > l.height * 0.6 && r.h < l.height * 2, `row ${k} of day ${s}: ${r.h} px by ${l.height}`);
        if (k) assert.equal(r.y, mine[k - 1].y + mine[k - 1].h + GAP);
        for (let i = r.start; i <= end; i++) {
          if (i > r.start) assert.equal(l.x[i], l.x[i - 1] + l.w[i - 1] + GAP);
          if (rows[i].ar < 2.6) assert.ok(Math.abs(l.w[i] - l.h[i] * rows[i].ar) <= 2, `photo ${i}: ${l.w[i]} x ${l.h[i]} for ${rows[i].ar}`);
        }
      }
    }
    for (let i = 0; i < 97; i++) assert.equal(under(l, l.x[i] + l.w[i] / 2, l.y[i] + l.h[i] / 2), i);
    assert.equal(under(l, 10, 10), -1);   // (a day's header)
  });
}

test('the last row of a day fills the width when that leaves its photos near their size, and else is as tall as the rest', () => {
  const day = (/** @type {number} */ n) => lay(Array.from({ length: n }, () => ({ ar: 1.5 })), days(n), 384, 3).lines.map((r) => [r.count, r.h]);
  const [[, h]] = day(3);
  assert.deepEqual(day(5).map(([c]) => c), [3, 2]);
  const two = day(5)[1][1], one = day(4)[1][1];
  assert.ok(two > h * 1.4 && two < h * 1.65, `two to the edge: ${two} by ${h}`);
  assert.ok(Math.abs(one - h) <= h * 0.35, `one alone keeps the size: ${one} by ${h}`);
});

test('a Library of 3:2 photos is an even grid', () => {
  const l = lay(Array.from({ length: 12 }, () => ({ ar: 1.5 })), days(12), 384, 3);
  assert.deepEqual(l.lines.map((r) => r.count), [3, 3, 3, 3]);
  assert.equal(new Set(l.lines.map((r) => r.h)).size, 1);
  assert.equal(lay([], [], 384, 3).total, 0);
});

test('by day, a header has the day in parts and the room for a large number; other orders keep the plain one', () => {
  const now = new Date(2026, 5, 20, 12).getTime(), at = (/** @type {number} */ y, /** @type {number} */ m, /** @type {number} */ d) => new Date(y, m, d, 9).getTime();
  const row = (/** @type {number} */ t) => /** @type {any} */ ({ taken: t, added: t, day: new Date(t).toDateString(), batch: '', rating: 0, name: 'a', ar: 1.5 });
  const rows = [row(at(2026, 5, 20)), row(at(2026, 5, 19)), row(at(2026, 5, 3)), row(at(2024, 1, 29))], by = (/** @type {any} */ b) => sectionsOf(rows, { by: b, desc: true }, 'day', now);
  assert.deepEqual(by('taken').map((s) => s.day), [['20', 'Today', 'June'], ['19', 'Yesterday', 'June'], ['3', 'Wednesday', 'June'], ['29', 'Thursday', 'February 2024']]);
  const l = lay(rows, by('taken'), 384, 3);
  assert.equal(l.lines[0].y, DAY); assert.equal(l.lines[1].y, l.heads[1] + DAY);
  assert.ok(by('name').every((s) => !s.day)); assert.equal(lay(rows, by('name'), 384, 3).lines[0].y, HEAD);
});

test('a proportion is read from a JPEG header, and is 0 where there is none to read', async () => {
  const jpeg = (/** @type {number} */ w, /** @type {number} */ h) => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0])]);
  assert.equal(await shapeOf(jpeg(480, 320)), 1.5);
  assert.equal(await shapeOf(jpeg(320, 480)), 0.667);
  assert.equal(await shapeOf(new Blob(['not a picture'])), 0);
});
