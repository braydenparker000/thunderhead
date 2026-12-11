// The network over the whole photo in the background (frontend/lab/engine/graph/fill.js): begun a moment after a view
// settles, one block at a time from the list the scene gives; held off for whoever needs the network now, and that
// resolves once the block being made has let go; begun again only when what the blocks depend on changed; three faults
// of its own and it stops; closed with the photo.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerNode } from '../frontend/lab/engine/graph/node.js';
import { filler, holdFill, restFill } from '../frontend/lab/engine/graph/fill.js';

mock.timers.enable({ apis: ['setTimeout'] });
const tick = async (ms = 0) => { if (ms) mock.timers.tick(ms); for (let i = 0; i < 20; i++) await Promise.resolve(); };

let todo = /** @type {any[]} */ ([]), asked = 0;
const blocks = Object.assign(async (/** @type {any} */ ctx) => { asked++; return { node: 'fake.scene', key: blocks.key(ctx), blocks: todo.slice() }; }, { key: (/** @type {any} */ ctx) => `k${ctx.edit.net}` });
registerNode({ id: 'fake.scene', domain: 'sensor', cost: 'D', words: 2, keyFields: () => ({}), run: () => {}, services: { blocks } });
// the small picture's blocks (nodes/small.js): none unless a test sets some
let smallTodo = /** @type {any[]} */ ([]), smallCtx = /** @type {any} */ (null);
registerNode({ id: 'fake.small', domain: 'sensor', cost: 'D', words: 2, keyFields: () => ({}), run: () => {}, services: { small: async (/** @type {any} */ ctx) => { smallCtx = ctx; return { node: 'fake.small', key: 'p1', blocks: smallTodo.splice(0) }; } } });

function rig() {
  const computed = /** @type {any[]} */ ([]), waits = /** @type {{ b: any, go: () => void, fail: (e: any) => void }[]} */ ([]), cancelled = /** @type {number[]} */ ([]);
  let manual = false, fail = /** @type {any} */ (null), failSmall = /** @type {any} */ (null);
  const ev = {
    planOf: (/** @type {string} */ node) => ({ node, words: 2 }),
    compute: (/** @type {any} */ plan, /** @type {any} */ b, /** @type {any} */ out, /** @type {any} */ st) => {
      assert.equal(out.rect, b); assert.equal(st.ticket.purpose, 'prefetch');
      if (failSmall && plan.node === 'fake.small') return Promise.reject(failSmall);
      if (fail) return Promise.reject(fail);
      computed.push(b);
      if (!manual) return Promise.resolve();
      return new Promise((go, no) => { waits.push({ b, go: () => go(undefined), fail: no }); });
    },
  };
  const eng = { arena: { get: (/** @type {number} */ bytes) => ({ bytes }) } };
  let landed = 0;
  const host = {
    id: 'p1', current: async () => ({ eng, ev }), ctxOf: (/** @type {any} */ req) => ({ ...req, photo: { id: 'p1' } }), ticketOf: (/** @type {any} */ req) => ({ ...req }),
    landed: () => { landed++; },
    cancel: (/** @type {string} */ _o, /** @type {number} */ g) => { cancelled.push(g); for (const w of waits.splice(0)) w.fail(Object.assign(new Error('cancelled'), { name: 'AbortError' })); },
  };
  return { f: filler(host), computed, waits, cancelled, get landed() { return landed; }, set manual(v) { manual = v; }, set fail(e) { fail = e; }, set failSmall(e) { failSmall = e; } };
}
const B = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ x: i * 960, y: 0, w: 960, h: 960 }));

test('a settled view begins the pass a moment later; each block is made once, in the order given', async () => {
  const r = rig(); todo = B(3);
  r.f.start({ net: 1 }, { x: 0, y: 0, w: 100, h: 100 });
  await tick(); assert.equal(r.computed.length, 0, 'not at once');
  await tick(1200);
  assert.deepEqual(r.computed, todo); assert.deepEqual([r.f.state.made, r.f.state.left, r.f.state.running], [3, 0, false]);
  r.f.close();
});

test('held off: resolves once the block being made has let go; carries on after the hold is let go', async () => {
  const r = rig(); todo = B(3); r.manual = true;
  r.f.start({ net: 1 }); await tick(1200);
  assert.equal(r.waits.length, 1); assert.ok(r.f.state.running);
  let free = /** @type {any} */ (null); const h = holdFill().then((fr) => { free = fr; });
  await tick(); await h;
  assert.equal(typeof free, 'function'); assert.equal(r.cancelled.length, 1, 'the block being made was cancelled');
  assert.deepEqual([r.f.state.running, r.f.state.holds], [false, 1]);
  await tick(5000); assert.equal(r.computed.length, 1, 'nothing begins while held');
  r.f.start({ net: 1 }); await tick(5000); assert.equal(r.computed.length, 1, 'nor by a settled view');
  free(); free(); assert.equal(r.f.state.holds, 0);
  await tick(1200); assert.equal(r.computed.length, 2, 'begun again');
  r.f.close();
});

test('an edit that leaves the blocks as they are does not begin it again; one that changes them does', async () => {
  const r = rig(); todo = B(2); r.manual = true;
  r.f.start({ net: 1, light: 0 }); await tick(1200);
  const before = asked;
  r.f.start({ net: 1, light: 5 }); await tick(2000);
  assert.deepEqual([asked, r.cancelled.length], [before, 0], 'Light: the pass goes on');
  r.f.start({ net: 2, light: 5 }); await tick();
  assert.equal(r.cancelled.length, 1, 'the network told another thing: stopped');
  await tick(1200); assert.equal(asked, before + 1, 'and begun again for the new blocks');
  r.f.close();
});

test('no room now: asked again in a while; three faults of its own: it stops', async () => {
  const r = rig(); todo = B(1);
  r.fail = Object.assign(new Error('no room'), { name: 'NoRoom' });
  r.f.start({ net: 1 }); await tick(1200);
  const a = asked; await tick(19_000); assert.equal(asked, a); await tick(1000); assert.equal(asked, a + 1, 'after 20 s');
  r.fail = new Error('a bug');
  const err = mock.method(console, 'error', () => {});
  for (let i = 0; i < 5; i++) { r.f.start({ net: 1 }); await tick(1200); }
  assert.equal(r.f.state.fails, 3); assert.equal(err.mock.callCount(), 3);
  err.mock.restore(); r.f.close();
});

test('the page hidden: every pass rests; closed with the photo: nothing begins', async () => {
  const r = rig(); todo = B(2); r.manual = true;
  r.f.start({ net: 1 }); await tick(1200);
  const p = restFill(); await tick(); await p;
  assert.equal(r.f.state.running, false);
  r.f.wake(); await tick(1200); assert.ok(r.f.state.running, 'seen again');
  r.f.close(); await tick();
  const n = r.computed.length; r.f.start({ net: 1 }); await tick(5000);
  assert.equal(r.computed.length, n);
});

test('the small picture\'s blocks are made first, at L1, and each one landed is told; then the sensor\'s', async () => {
  const r = rig(); todo = B(2); smallTodo = [{ x: 960, y: 0, w: 960, h: 960 }, { x: 0, y: 0, w: 960, h: 960 }];
  const want = smallTodo.slice();
  r.f.start({ net: 1 }); await tick(1200); await tick();
  assert.deepEqual(r.computed, [...want, ...todo]);
  assert.equal(r.landed, 2); assert.equal(r.f.state.small, 2); assert.equal(r.f.state.made, 2);
  assert.equal(smallCtx.level, 1); assert.equal(smallCtx.purpose, 'prefetch');
  r.f.close();
});

test('held off while the small picture is being made: it stops there, and carries on with what is left', async () => {
  const r = rig(); todo = B(1); smallTodo = [{ x: 0, y: 0, w: 960, h: 960 }, { x: 960, y: 0, w: 960, h: 960 }]; r.manual = true;
  r.f.start({ net: 1 }); await tick(1200);
  assert.equal(r.waits.length, 1);
  const free = await holdFill(); await tick();
  assert.equal(r.f.state.running, false); assert.equal(r.landed, 0);
  smallTodo = [{ x: 0, y: 0, w: 960, h: 960 }];
  r.manual = false; free(); await tick(1200); await tick();
  assert.equal(r.landed, 1); assert.equal(r.f.state.made, 1);
  r.f.close();
});

test('the small picture not to be had now: the sensor\'s blocks are made all the same, and it is asked for again in a while', async () => {
  const r = rig(); todo = B(2); smallTodo = [{ x: 0, y: 0, w: 960, h: 960 }];
  r.failSmall = Object.assign(new Error('Anvil: would not start'), { name: 'Degrade' });
  r.f.start({ net: 1 }); await tick(1200); await tick();
  assert.deepEqual(r.computed, todo); assert.equal(r.landed, 0); assert.equal(r.f.state.fails, 0);
  r.failSmall = null; todo = []; smallTodo = [{ x: 0, y: 0, w: 960, h: 960 }];
  await tick(5000); assert.equal(r.landed, 0, 'not at once');
  await tick(20_000); await tick();
  assert.equal(r.landed, 1);
  r.f.close();
});
