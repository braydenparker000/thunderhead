// Every shader of the editor's networks (Anvil, X-Trans V3, Starfish: their half-float and full-float variants, with and
// without subgroups) compiled by Chrome's own compiler, and every pass and bind group of a block validated, with no GPU:
// tests/helpers/dawn-null.mjs. The engine's real paths run (neural.js `compile`, `demosaicer`, a block made the view's
// way, the export's, Ultra's two and four views, the lens-fringe passes); the null backend computes nothing, so nothing
// here says a picture is right (the browser tests and the phone's self-test do that). It says the phone will not be
// handed a shader it cannot compile or a pass it must refuse, which is how the shipped network came to never run on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDawn, nullDevice } from './helpers/dawn-null.mjs';

const dawn = await loadDawn();
const opts = { skip: !dawn && (process.env.CI ? false : 'dawn.node did not load on this machine'), timeout: 180_000 };
if (!dawn && process.env.CI) test('dawn.node loads in CI', () => assert.fail('the webgpu package (dawn.node) did not load: the shader checks did not run'));

const N = await import('../frontend/lab/engine/neural.js');
const SIDE = 1200;
/** A block made every way the editor makes one. @param {GPUDevice} device @param {'f16' | 'f32'} kind @param {boolean} fringe */
async function block(device, kind, fringe) {
  const mosaic = { buffer: device.createBuffer({ size: SIDE * SIDE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), width: SIDE, height: SIDE };
  const table = new Float32Array(64).fill(0.002);
  const info = { phase: [0, 0], black: 1022, white: 16383, wb: [1.9, 1, 1.6], iso: 800, smooth: 1, xd: 0.5, noise: null,
    fringe: fringe ? { centre: [SIDE / 2, SIDE / 2], reach: SIDE, table } : null };
  const dm = await N.demosaicer(device, mosaic, info, 960, 960, { kind });
  const enc = device.createCommandEncoder();
  dm.run(enc, 0, 0, 960, 960, null, 1);
  device.queue.submit([enc.finish()]);
  await dm.pace(0, 0, 960, 960, null, 1, 0, 0, {});
  await dm.runExport(0, 0, 960, 960, null, 1, 0, 0, 1, {});
  await dm.runExport(0, 0, 960, 960, null, 1, 0, 0, 2, { all: true });
  await dm.runExport(0, 0, 960, 960, null, 1, 0, 0, 4, { all: true });
  await dm.runExport(0, 0, 960, 960, null, 1, 0, 0, 4, {});
  await device.queue.onSubmittedWorkDone();
  dm.destroy(); mosaic.buffer.destroy();
  return dm;
}

// which network a phone ends on: the proofs that pass, in the order neural.js tries them (Anvil, V3, Starfish's Winograd path, Starfish as exported)
const LADDER = /** @type {[string, boolean[], string][]} */ ([
  ['Anvil', [true], 'Anvil'],
  ['X-Trans V3 (Anvil does not prove)', [false, true], 'V3'],
  ['Starfish, Winograd (neither proves)', [false, false, true], 'Starfish'],
  ['Starfish as exported (its Winograd path does not prove either)', [false, false, false, true], 'Starfish'],
]);
for (const f16 of [true, false]) for (const subgroups of [true, false]) {
  for (const [label, proofs, model] of LADDER) {
    test(`${label}: ${f16 ? 'half floats' : 'full floats'}${subgroups ? ', subgroups' : ''}: its shaders compile and a block's passes are valid`, opts, async () => {
      const g = /** @type {NonNullable<Awaited<ReturnType<typeof nullDevice>>>} */ (await nullDevice({ f16, subgroups, proofs }));
      const kind = f16 ? 'f16' : 'f32', warn = console.warn;
      console.warn = () => {};   // (the fall-backs this test asks for say so)
      try {
        const net = await N.compile(g.device, kind);
        assert.equal(net.modelName, model, 'the network the proofs leave');
        assert.equal(net.g.kind, kind);
        for (const fringe of [false, true]) await block(g.device, kind, fringe);
      } finally { console.warn = warn; }
      const said = await g.diagnostics();
      assert.deepEqual(said.filter((d) => d.type === 'error'), [], 'no shader fails to compile');
      assert.deepEqual(g.errors, [], 'nothing the GPU would refuse');
      assert.ok(g.modules.length > 10, `shaders were made (${g.modules.length})`);
      g.device.destroy();
    });
  }
}

test('the shipped network passed over is said, with why (never a silent fall-back)', opts, async () => {
  const g = /** @type {NonNullable<Awaited<ReturnType<typeof nullDevice>>>} */ (await nullDevice({ proofs: [false, true] }));
  const faults = /** @type {any[]} */ ([]), warn = console.warn, was = globalThis.dispatchEvent;
  console.warn = () => {};
  globalThis.dispatchEvent = (/** @type {any} */ e) => { if (e.type === 'th-fault') faults.push(e.detail); return true; };
  try {
    const net = await N.compile(g.device, 'f16');
    assert.equal(net.modelName, 'V3');
    const st = await N.modelStatus();
    assert.equal(st.shipped, 'Anvil'); assert.equal(st.ran, 'V3'); assert.equal(st.fell, true);
    assert.match(st.why, /proof failed/);
    assert.equal(faults.length, 1);
    assert.equal(faults[0].more.step, 'net-fallback'); assert.match(faults[0].err.message, /fell back to V3/);
  } finally { console.warn = warn; globalThis.dispatchEvent = was; g.device.destroy(); }
});
