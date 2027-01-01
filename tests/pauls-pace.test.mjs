// How St Paul's holds its pace, without a browser (frontend/pauls/): the stepping of its dots (church/pace.js) on made-up
// phones, and how long a file that does not come is left alone (patience.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELD, pacer, weakAgain, weakNow } from '../frontend/pauls/church/pace.js';
import { patient } from '../frontend/pauls/patience.js';

/** Walks of five seconds with rests between, on a phone that draws `least` ms a picture and `each` ms more for every
 * million dots, on a screen of 60 a second. The dots of each walk's end.
 * @param {any} P @param {number} walks @param {number} least @param {number} each */
function walk(P, walks, least, each) {
  const ends = [];
  for (let w = 0; w < walks; w++) {
    for (let i = 0; i < 300; i++) {
      const ms = least + (each * P.dots * P.dots * 1.885) / 1e6;
      P.picture(Math.ceil(ms / 16.7) * 16.7, 16.7);
    }
    ends.push(P.dots);
    P.rest();
  }
  return ends;
}

test('a phone that can draws all its dots after a few walks, one that cannot stays where it is smooth', () => {
  const able = walk(pacer(1080, 540), 8, 3, 3);
  assert.equal(able.at(-1), 1080);
  // 16.7 ms hold up to 810 dots: it goes up, falls back, and tries again ever more rarely
  const P = pacer(1080, 540);
  const ends = walk(P, 40, 4, 9);
  assert.ok(ends.every((d) => d <= 810), ends.join());
  assert.ok(ends.filter((d) => d === 810).length > 25, ends.join());
});

test('the full drawing is given up under so many dots, or all the screen has', () => {
  assert.equal(pacer(1080, 900).full, HELD.full);
  assert.equal(pacer(720, 900).full, 720);
  const P = pacer(1080, 540);
  P.start(P.full);
  assert.equal(P.dots, 900);
  for (let i = 0; i < 20; i++) P.picture(50, 16.7);
  assert.ok(P.dots < P.full);
});

test('a phone found too weak is tried again after a day, then ever more rarely; the old verdict counts for nothing', () => {
  const day = 864e5;
  const now = 1_798_800_000_000;
  for (const none of [null, '', '0', '1']) assert.equal(weakNow(none, now), false);
  const once = weakAgain('1', now);
  assert.equal(once, `1:${now}`);
  assert.equal(weakNow(once, now + day - 1), true);
  assert.equal(weakNow(once, now + day), false);
  const twice = weakAgain(once, now);
  assert.equal(weakNow(twice, now + 3 * day), true);
  assert.equal(weakNow(twice, now + 4 * day), false);
  assert.equal(weakNow(`50:${now}`, now + 30 * day), false);
});

test('a file that does not come is left alone ever longer, and after a few in a row all are; the network back, or one that comes, ends it', async () => {
  let t = 0;
  let up = false;
  /** @type {string[]} */ const asked = [];
  /** @type {boolean[]} */ const told = [];
  const line = patient(
    async (p) => {
      asked.push(p);
      if (!up || p === 'never') throw new Error(`no ${p}`);
      return p;
    },
    { now: () => t, on: (reached) => told.push(reached) },
  );
  // asked for at every picture, for ten minutes
  for (; t < 600_000; t += 16) for (const p of ['a', 'b', 'c']) await assert.rejects(line.get(p), /^Error: no [abc]$/);
  assert.ok(asked.length <= 24, `${asked.length} requests`);
  assert.deepEqual(told, [false]);
  up = true;
  line.again();
  assert.equal(await line.get('b'), 'b');
  assert.deepEqual(told, [false, true]);
  assert.equal(await line.get('a'), 'a');
  // one that is missing for good holds up no other
  for (let i = 0; i < 2000; i++, t += 16) {
    await assert.rejects(line.get('never'));
    assert.equal(await line.get('b'), 'b');
  }
  assert.ok(asked.filter((p) => p === 'never').length <= 5);
  // nor when nothing else is asked for, for everything else is on the phone already
  for (let i = 0; i < 60; i++, t += 20_000) await assert.rejects(line.get('never'));
  assert.equal(await line.get('c'), 'c');
  assert.deepEqual(told, [false, true]);
});

test('files asked for together and failing together are one failure', async () => {
  let t = 0;
  let asked = 0;
  const line = patient(
    async () => {
      asked++;
      t += 5;
      throw new Error('no');
    },
    { now: () => t },
  );
  await Promise.allSettled(['a', 'b', 'c', 'd', 'e', 'f'].map((p) => line.get(p)));
  assert.equal(asked, 6);
  await assert.rejects(line.get('g'));
  assert.equal(asked, 7, 'two failures in a row stop nothing else');
});
