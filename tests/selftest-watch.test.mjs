// The phone self-test's watch on the graphics chip (frontend/lab/selftest/stages.js `watchGpu`, `watchPrograms`): one
// object whose counts go on counting after it is handed out, the slowest program by name and size (never its code),
// and every device the page made with when and why each ended. Stand-ins for the browser's classes: no GPU here.
import { test } from 'node:test';
import assert from 'node:assert/strict';

class Dev {
  constructor() { this.lost = new Promise((r) => { this.end = r; }); }
  createShaderModule() { return { getCompilationInfo: async () => ({ messages: [{ type: 'warning' }, { type: 'error', lineNum: 3, linePos: 7, message: 'no such thing' }] }) }; }
  createComputePipelineAsync() { return new Promise((r) => setTimeout(() => r({}), 15)); }
  createRenderPipelineAsync() { return Promise.resolve({}); }
}
class Ad { requestDevice() { return Promise.resolve(new Dev()); } }
Object.assign(globalThis, { GPUDevice: Dev, GPUAdapter: Ad, ImageData: class {} });
const heard = new Map(); globalThis.addEventListener = (k, f) => { heard.set(k, f); };
const S = await import('../frontend/lab/selftest/stages.js');

test('the watch counts on after it is handed out: programs, the slowest by name, devices and their ends, resets', async () => {
  const w = S.watchGpu(), before = S.snap(w);
  assert.deepEqual([before.modules, before.pipelines, before.devices, before.slow, before.ended], [0, 0, 0, [], []]);
  const d = /** @type {any} */ (await new Ad().requestDevice());
  const m = d.createShaderModule({ code: 'x'.repeat(4096) });
  await d.createComputePipelineAsync({ compute: { module: m, entryPoint: 'warp' } });
  await d.createRenderPipelineAsync({ vertex: { module: m, entryPoint: 'show' } });
  d.end({ reason: 'destroyed', message: 'gone' });
  heard.get('th-graph-lost')?.({ detail: { message: 'the chip reset' } });
  await new Promise((r) => setTimeout(r, 5));
  const s = S.snap(w);
  assert.deepEqual([s.modules, s.pipelines, s.warnings, s.devices], [1, 2, 1, 1], 'the counts moved on the object handed out');
  assert.equal(s.errors.length, 1); assert.match(s.errors[0], /3:7 no such thing/);
  assert.equal(s.slow[0].entry, 'warp'); assert.equal(s.slow[0].kb, 4); assert.ok(s.slow[0].ms >= 10 && s.pipeWorst >= 10);
  assert.deepEqual(s.ended.map((x) => x.why), ['destroyed']);
  assert.deepEqual(w.lost, ['the chip reset']);
  assert.ok(!JSON.stringify(s).includes('xxxx'), 'the code itself is never kept');
});
