// The graph's own programs are compiled ahead (frontend/lab/engine/graph/index.js `warmPipelines`): all at once when the
// page's engine is made, so they compile while the photo is read and decoded (the phone's self-test of 2026-12-10: the
// geometry pass alone took 5.4 s to compile, begun only when the first picture reached it). The settled picture's
// programs first; a draft's own (a finger on a slider) once those are done. Once an engine, never on the CPU.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { warmPipelines } from '../frontend/lab/engine/graph/index.js';
import '../frontend/lab/engine/graph/nodes/warp.js';
import '../frontend/lab/engine/graph/nodes/develop.js';
import '../frontend/lab/engine/graph/nodes/finish.js';
import '../frontend/lab/engine/graph/nodes/output.js';

const rig = () => {
  const asked = [], waiting = [];
  const device = { createShaderModule: () => ({}), createComputePipelineAsync: (d) => { asked.push(d.compute.entryPoint); return new Promise((r) => waiting.push(() => r({}))); } };
  const eng = { backend: { kind: 'gpu', device }, pipes: new Map(), dead: false };
  return { eng, asked, done: () => { for (const f of waiting.splice(0)) f(); } };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

test('the settled picture\'s programs are asked at once, together; a draft\'s own only when those are done; once an engine', async () => {
  const { eng, asked, done } = rig();
  warmPipelines(eng);
  const first = [...eng.pipes.keys()];
  for (const name of ['warp', 'develop.bake', 'develop.main', 'finish.l0', 'output']) assert.ok(first.includes(name), `${name} asked at once (${first})`);
  for (const name of ['develop.main16', 'finish.l016', 'output16']) assert.ok(!first.includes(name), `${name} waits`);
  await tick();
  assert.equal(eng.pipes.size, first.length, 'nothing more while the first are compiling');
  done(); await tick(); await tick();
  for (const name of ['develop.main16', 'finish.l016', 'output16']) assert.ok(eng.pipes.has(name), `${name} asked once the first are done`);
  const n = asked.length;
  warmPipelines(eng); done(); await tick();
  assert.equal(asked.length, n, 'once an engine');
  assert.ok(await Promise.race([eng.pipes.get('warp'), tick().then(() => null)]), 'a job that asks for a program finds the one being compiled');
});

test('nothing on the CPU backend, and a draft\'s programs are not asked of an engine that died meanwhile', async () => {
  const cpu = { backend: { kind: 'cpu', device: null }, pipes: new Map(), dead: false };
  warmPipelines(cpu);
  assert.equal(cpu.pipes.size, 0);
  const { eng, done } = rig();
  warmPipelines(eng);
  const n = eng.pipes.size;
  eng.dead = true; done(); await tick(); await tick();
  assert.equal(eng.pipes.size, n);
});
