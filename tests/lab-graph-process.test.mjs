// Process versions in the graph (frontend/lab/engine/graph/process.js, §2.3): the manifest maps a process to a variant
// per stage; a node carries an implementation of every variant its stage names (refused at registration otherwise);
// the variant is part of the key, so a stage whose variant differs between two processes makes different tiles, and
// a stage whose variant is the same shares them; an unknown process is refused, never rendered the latest way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROCESSES, LATEST, variantOf, variantsOf, checkVariants, processOf } from '../frontend/lab/engine/graph/process.js';
import { registerNode, unregisterNode } from '../frontend/lab/engine/graph/node.js';
import { openPhoto, createEngine } from '../frontend/lab/engine/graph/index.js';
import { createBudget } from '../frontend/lab/engine/graph/budget.js';
import { registerTestNodes } from '../frontend/lab/engine/graph/nodes/_test-nodes.js';
import { cpuRun } from '../frontend/lab/engine/graph/nodes/_test-kit.js';

test('the manifest of §2.3: processes 1 and 2 differ only in the masks\' white balance; 3 (§9.2) is the latest', () => {
  assert.equal(LATEST, 3);
  assert.deepEqual(['develop', 'denoise', 'sharpen'].map((s) => variantOf(s, 3)), ['d3', 'n2', 'rl2']);
  for (const stage of ['localWb', 'demosaic', 'proxy', 'grain']) assert.equal(variantOf(stage, 3), variantOf(stage, 2));
  assert.equal(variantOf('localWb', 1), 'stops-v1'); assert.equal(variantOf('localWb', 2), 'camera-v2');
  for (const stage of ['develop', 'demosaic', 'denoise', 'sharpen', 'proxy', 'grain']) assert.equal(variantOf(stage, 1), variantOf(stage, 2));
  assert.equal(variantOf(undefined, 2), 'v0', 'an unversioned node'); assert.equal(variantOf('label', 2), 'v0');
  assert.throws(() => variantOf('develop', 99), RangeError);
  assert.deepEqual(variantsOf('localWb'), ['stops-v1', 'camera-v2']);
  assert.ok(Object.isFrozen(PROCESSES) && Object.isFrozen(PROCESSES[1]), 'a shipped row never changes');
  assert.equal(processOf({ process: { v: 1 } }), 1); assert.equal(processOf({}), 2, 'a legacy edit renders as process 2');
});

test('a node must carry every variant its stage names: refused at registration, not on an old photo', () => {
  assert.throws(() => checkVariants({ id: 'x', stage: 'localWb', variants: { 'camera-v2': true } }), /stops-v1/);
  assert.doesNotThrow(() => checkVariants({ id: 'x', stage: 'localWb', variants: { 'camera-v2': true, 'stops-v1': true } }));
  assert.doesNotThrow(() => checkVariants({ id: 'x', stage: 'localWb', variants: { '*': true } }));
  assert.throws(() => registerNode({ id: 't.bad', domain: 'picture', cost: 'A', words: 1, stage: 'localWb', variants: { 'camera-v2': true }, keyFields: () => ({}) }), /stops-v1/);
});

test('the variant a process names is what runs, and is part of the key: tiles shared where variants agree, apart where they differ', async () => {
  registerTestNodes();
  // a develop-like node of the masks' white balance: each variant a different (frozen) behaviour
  const variant = (add) => ({ cpu: (job) => cpuRun(job, { inputs: ['t.warp'], js: ({ x, y, read }) => read('t.warp', x, y) + add }) });
  registerNode({ id: 't.localwb', domain: 'picture', cache: 'picture', cost: 'A', words: 1, precision: 'u32', stage: 'localWb', inputs: () => ['t.warp'],
    variants: { 'stops-v1': variant(1), 'camera-v2': variant(2) }, keyFields: () => ({}) });
  const engine = createEngine({ backend: 'cpu', budget: createBudget({ limit: 480 << 20 }) });
  const photo = await openPhoto({ id: 'pv', kind: 'raf', w: 300, h: 200 }, { engine, sink: 't.localwb' });
  const at = (v, node) => photo.render({ node, edit: { process: { v } }, region: { x: 0, y: 0, w: 64, h: 64 }, level: 0, tier: 'full', purpose: 'view' });
  const [p1, p2] = [await at(1), await at(2)];
  assert.notEqual(p1.key, p2.key);
  assert.ok(p1.words.every((w, i) => w + 1 === p2.words[i]), 'each process its own variant');
  const [w1, w2] = [await at(1, 't.warp'), await at(2, 't.warp')];
  assert.equal(w1.key, w2.key, 'a stage both processes run the same way shares its key (and its tiles)');
  await assert.rejects(at(7), RangeError);
  unregisterNode('t.localwb');
});
