// Hot pixels are looked for once a photo (graph/nodes/raw.js, 2026-12-27): an export opens the photo as its own
// (`export:<id>`), and the search over its 40 million sites (2.7 s on the phone from ISO 1600) is not made again for the
// same mosaic. What goes up to the GPU is the same to the bit; another photo, another setting of Hot pixels, or another
// mosaic under the same name is looked through as before. Made-up frames, with a queue that keeps what it is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RAW } from '../frontend/lab/engine/graph/nodes/raw.js';
import { remember, sideOf } from '../frontend/lab/engine/graph/nodes/sensor-photo.js';
import { impulses, patch } from '../frontend/lab/engine/impulse.js';
import { CFA, W, H, BLACK, WHITE, frame } from './helpers/impulse-frame.mjs';

const META = { iso: 6400, dr: 100, cfa: CFA, black: BLACK, white: WHITE, width: W, height: H, fullWidth: W, fullHeight: H };
const steps = /** @type {string[]} */ ([]);
globalThis.dispatchEvent = /** @type {any} */ ((/** @type {any} */ e) => { if (e.type === 'th-job' && e.detail.on) steps.push(e.detail.job); return true; });

/** The mosaic as the GPU gets it, and the steps the reports would name. @param {string} id @param {Uint16Array} mosaic @param {string} [hot] */
async function up(id, mosaic, hot) {
  const got = new Uint8Array(W * H * 2 + 2);
  const queue = { writeBuffer: (/** @type {any} */ _b, /** @type {number} */ at, /** @type {ArrayBuffer} */ d, /** @type {number} */ from, /** @type {number} */ n) => got.set(new Uint8Array(d, from, n), at), onSubmittedWorkDone: async () => {} };
  remember(id, { decoded: { meta: META, mosaic, proxy: null, width: W / 3, height: H / 3 } });
  steps.length = 0;
  await RAW.run(/** @type {any} */ ({ ctx: { photo: { id } }, meta: META, edit: { detail: { noise: hot ? { hot } : {} } }, device: { queue }, out: { store: { buffer: {} }, offset: 0 }, submit: async (/** @type {() => void} */ f) => f() }));
  assert.equal(sideOf(id).mosaic, null, 'the page\'s copy is let go');
  return { sites: new Uint16Array(got.buffer, 0, W * H), steps: steps.join() };
}

test('an export of a photo just opened gets the same mosaic without the search', async () => {
  const { m } = frame(3), a = await up('p1', m.slice());
  assert.equal(a.steps, 'raw-hot');
  assert.ok(a.sites.some((v, i) => v !== m[i]), 'the frame has hot pixels, and they went');
  const b = await up('export:p1', m.slice());
  assert.equal(b.steps, 'raw', 'no search this time');
  assert.deepEqual(b.sites, a.sites);
});

test('the reused answer is the search\'s own: the mosaic is what `impulses` over the whole frame makes of it', async () => {
  const { m } = frame(4); await up('p2', m.slice());
  const { photoNoise } = await import('../frontend/lab/engine/noise-fit.js'), { impulseK } = await import('../frontend/lab/engine/impulse.js'), n = photoNoise(META), want = m.slice();
  patch(want, 0, want.length, impulses(m, W, H, CFA, BLACK, WHITE, { a: n.a[1], b: n.b[1] }, impulseK('auto', 6400)));
  const again = await up('export:p2', m.slice());
  assert.equal(again.steps, 'raw');
  assert.deepEqual(again.sites, want);
});

test('another photo, another setting, or another mosaic under the same name is looked through', async () => {
  const { m } = frame(3), other = frame(5).m;
  await up('p3', m.slice());
  assert.equal((await up('p4', m.slice())).steps, 'raw-hot', 'another photo');
  assert.equal((await up('p4', m.slice(), 'strong')).steps, 'raw-hot', 'Hot pixels at Strong');
  assert.equal((await up('export:p4', other.slice(), 'strong')).steps, 'raw-hot', 'another mosaic');
  const off = await up('p4', other.slice(), 'off');
  assert.equal(off.steps, 'raw');
  assert.deepEqual(off.sites, other, 'Off changes nothing');
  assert.equal((await up('export:p4', other.slice(), 'strong')).steps, 'raw', 'Off left the last search\'s answer');
});
