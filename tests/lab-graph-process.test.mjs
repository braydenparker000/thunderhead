// Process versions in the graph (frontend/lab/engine/graph/process.js, §2.3): one process renders today (3, §9.2: the
// owner chose one rendering on 2 Dec 2026). The mechanism stays for a later one, and is tested here on a manifest of the
// test's own: a node carries an implementation of every variant its stage names (refused at registration otherwise);
// the variant is part of the key, so a stage whose variant differs between two processes makes different tiles, and
// a stage whose variant is the same shares them; a process newer than the build is refused, never rendered the latest way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROCESSES, LATEST, variantOf, variantsOf, checkVariants, processOf } from '../frontend/lab/engine/graph/process.js';
import { registerNode, unregisterNode } from '../frontend/lab/engine/graph/node.js';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';
import { cpuRun } from '../frontend/lab/engine/graph/nodes/_test-kit.js';

/** A later build's manifest, as a test makes one: process 4 changes the masks' white balance only. */
const LATER = { 3: { label: 'a', localWb: 'camera-v2', develop: 'd3' }, 4: { label: 'b', localWb: 'camera-v3', develop: 'd3' } };

test('the manifest: one process, 5 (11 Dec 2026); whatever an edit names, it renders as it', () => {
  assert.equal(LATEST, 5); assert.deepEqual(Object.keys(PROCESSES), ['5']);
  assert.deepEqual(['localWb', 'develop', 'demosaic', 'denoise', 'sharpen', 'proxy', 'grain'].map((s) => variantOf(s, 5)), ['camera-v2', 'd5', 'm2', 'n2', 'rl2', 'hq1', 'g1']);
  assert.equal(variantOf(undefined, 5), 'v0', 'an unversioned node'); assert.equal(variantOf('label', 5), 'v0');
  assert.throws(() => variantOf('develop', 4), RangeError, 'process 4 is gone'); assert.throws(() => variantOf('develop', 99), RangeError);
  assert.deepEqual(variantsOf('denoise'), ['n2']); assert.deepEqual(variantsOf('localWb'), ['camera-v2']);
  assert.ok(Object.isFrozen(PROCESSES) && Object.isFrozen(PROCESSES[5]), 'a shipped row never changes');
  for (const e of [{}, { process: { v: 1 } }, { process: { v: 2 } }, { process: { v: 3 } }, { process: { v: 4 } }, { process: { v: 5 } }, null]) assert.equal(processOf(e), 5, JSON.stringify(e));
  assert.equal(processOf({ process: { v: 6 } }), 6, 'a newer build\'s edit is passed on, for variantOf to refuse');
  assert.equal(processOf({ process: { v: 4 } }, LATER), 4); assert.equal(processOf({ process: { v: 2 } }, LATER), 4, 'under a later manifest an older edit is its latest');
  assert.deepEqual(variantsOf('localWb', LATER), ['camera-v2', 'camera-v3']);
});

test('a node must carry every variant its stage names: refused at registration, not on an old photo', () => {
  assert.throws(() => checkVariants({ id: 'x', stage: 'localWb', variants: { 'camera-v2': true } }, LATER), /camera-v3/);
  assert.doesNotThrow(() => checkVariants({ id: 'x', stage: 'localWb', variants: { 'camera-v2': true, 'camera-v3': true } }, LATER));
  assert.doesNotThrow(() => checkVariants({ id: 'x', stage: 'localWb', variants: { '*': true } }, LATER));
  assert.throws(() => checkVariants({ id: 'x', stage: 'denoise', variants: { n1: true } }), /n2/);
  assert.throws(() => registerNode({ id: 't.bad', domain: 'picture', cost: 'A', words: 1, stage: 'denoise', variants: { n1: true }, keyFields: () => ({}) }), /n2/);
});

test('the variant a process names is what runs, and is part of the key: tiles shared where variants agree, apart where they differ', async () => {
  registerTestNodes();
  // a develop-like node of the masks' white balance: each variant a different (frozen) behaviour
  const variant = (add) => ({ cpu: (job) => cpuRun(job, { inputs: ['t.warp'], js: ({ x, y, read }) => read('t.warp', x, y) + add }) });
  registerNode({ id: 't.localwb', domain: 'picture', cache: 'picture', cost: 'A', words: 1, precision: 'u32', stage: 'localWb', inputs: () => ['t.warp'],
    variants: { 'camera-v2': variant(1), 'camera-v3': variant(2) }, keyFields: () => ({}) });
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 << 20 }) });
  const photo = await openPhoto({ id: 'pv', kind: 'raf', w: 300, h: 200 }, { engine, sink: 't.localwb', manifest: LATER });
  const at = (v, node) => photo.render({ node, edit: { process: { v } }, region: { x: 0, y: 0, w: 64, h: 64 }, level: 0, tier: 'full', purpose: 'view' });
  const [p3, p4] = [await at(3), await at(4)];
  assert.notEqual(p3.key, p4.key);
  assert.ok(p3.words.every((w, i) => w + 1 === p4.words[i]), 'each process its own variant');
  const [w3, w4] = [await at(3, 't.warp'), await at(4, 't.warp')];
  assert.equal(w3.key, w4.key, 'a stage both processes run the same way shares its key (and its tiles)');
  assert.equal((await at(2)).key, p4.key, 'an older edit renders as the latest');
  await assert.rejects(at(7), RangeError);
  unregisterNode('t.localwb');
});
