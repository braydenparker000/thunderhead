// The engine's word for a page being touched (frontend/lab/engine/busy.js): what a page says there is what net-pace.js
// reads when its caller gives no `busy` of its own, so the network lets a frame through after every submission while a
// finger is down or the tone dial runs on (the editor says so from app/pace.js) without the engine importing the editor.
// On a made-up GPU with its own clock: nothing said, few frames; the page busy, a frame after every submission; a
// caller's own `busy` still wins; a sayer that throws counts as not busy; one let go is not asked again.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { busy, sayBusy } from '../frontend/lab/engine/busy.js';
import { paced } from '../frontend/lab/engine/net-pace.js';

let now = 0, pumping = false;
const events = /** @type {{ t: number, fn: () => void }[]} */ ([]);
const at = (t, fn) => { events.push({ t, fn }); events.sort((a, b) => a.t - b.t); if (!pumping) { pumping = true; setImmediate(pump); } };
function pump() { const e = events.shift(); if (!e) { pumping = false; return; } now = Math.max(now, e.t); e.fn(); setImmediate(pump); }
Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true, writable: true });
let frames = 0;
globalThis.requestAnimationFrame = (cb) => { at(Math.ceil((now + 0.001) / 16.667) * 16.667, () => { frames++; cb(now); }); return 0; };
beforeEach(() => { frames = 0; });

/** A GPU whose every workgroup takes 0.01 ms, and the submissions it was given. */
function gpu() {
  let free = 0;
  const subs = /** @type {number[]} */ ([]);
  const device = {
    queue: {
      writeBuffer() {},
      submit([list]) { const ms = list.reduce((s, n) => s + n * 0.01, 0); free = Math.max(free, now) + ms; subs.push(ms); },
      onSubmittedWorkDone() { const end = free; return new Promise((r) => at(end, r)); },
    },
    createCommandEncoder() { const list = []; return { beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups(a, b, c) { list.push(a * b * c); }, end() {} }), finish: () => list }; },
  };
  return { device, subs };
}
const pipe = { name: 'layer' };
/** 200 passes of 100 workgroups (1 ms each), none sliced. */
const passes = () => Array.from({ length: 200 }, (_, i) => [pipe, `p${i}`, 10, 10, 1, false, 0]);

test('nothing said: not busy; the page busy: a frame after every submission, without the caller passing busy', async () => {
  assert.equal(busy(), false, 'nothing said, nothing busy');
  const quiet = gpu();
  assert.equal(await paced(/** @type {any} */ (quiet.device), /** @type {any} */ (passes()), /** @type {any} */ ({}), {}), true);
  const calm = frames;
  frames = 0;
  let down = true;
  const stop = sayBusy(() => down);
  try {
    assert.equal(busy(), true);
    const held = gpu();
    assert.equal(await paced(/** @type {any} */ (held.device), /** @type {any} */ (passes()), /** @type {any} */ ({}), {}), true);
    console.log(`# frames let through: ${calm} for ${quiet.subs.length} submissions with nothing said, ${frames} for ${held.subs.length} with a finger down`);
    assert.ok(frames >= held.subs.length - 1, `a frame after every submission but the last (${frames} for ${held.subs.length})`);
    assert.ok(frames > calm * 2, `far more often than with nothing said (${frames}, ${calm})`);
    // a caller that says for itself is heard instead
    frames = 0;
    const own = gpu();
    await paced(/** @type {any} */ (own.device), /** @type {any} */ (passes()), /** @type {any} */ ({}), { busy: () => false });
    assert.ok(frames < own.subs.length - 1, `the caller's own busy wins (${frames} for ${own.subs.length})`);
    down = false;
    assert.equal(busy(), false, 'the finger lifted');
  } finally { stop(); }
  const boom = sayBusy(() => { throw new Error('gone'); });
  assert.equal(busy(), false, 'one that throws says no');
  boom();
  const again = sayBusy(() => true); again();
  assert.equal(busy(), false, 'one let go is not asked again');
});

test('the editor says it: its fingers and the dial running on (pace.js, told by session.js), and the engine imports nothing of it', () => {
  const src = (f) => readFileSync(new URL(`../frontend/lab/${f}`, import.meta.url), 'utf8');
  assert.match(src('../photos/app/pace.js'), /sayBusy\(\(\) => down\.size > 0 \|\| runOn\)/);
  assert.match(src('../photos/app/session.js'), /setDraft\(on\)\s*\{[^}]*runningOn\(on\)/);
  for (const f of ['engine/busy.js', 'engine/net-pace.js']) assert.doesNotMatch(src(f), /from '[^']*editor\//, `${f} imports nothing of the editor`);
});
