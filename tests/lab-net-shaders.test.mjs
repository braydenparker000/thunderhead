// Every shader of the editor's networks (Anvil, X-Trans V3, Starfish: their half-float and full-float variants, with and
// without subgroups) compiled by Chrome's own compiler, and every pass and bind group of a block validated, with no GPU:
// tests/helpers/dawn-null.mjs. The engine's real paths run (neural.js `compile`, `demosaicer`, a block made the view's
// way, the export's, Ultra's two and four views, the lens-fringe passes); the null backend computes nothing, so nothing
// here says a picture is right (the browser tests and the phone's self-test do that). It says the phone will not be
// handed a shader it cannot compile or a pass it must refuse, which is how the shipped network came to never run on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDawn, nullDevice } from './helpers/dawn-null.mjs';
import { madeUp, superFile } from './helpers/super-net.mjs';

const dawn = await loadDawn();
const opts = { skip: !dawn && (process.env.CI ? false : 'dawn.node did not load on this machine'), timeout: 180_000 };
if (!dawn && process.env.CI) test('dawn.node loads in CI', () => assert.fail('the webgpu package (dawn.node) did not load: the shader checks did not run'));

const N = await import('../frontend/lab/engine/neural.js'), B = await import('../frontend/lab/engine/net-v4-bridge.js'), S = await import('../frontend/lab/engine/net-super.js');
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

// Anvil is the one network (2026-12-11): where its proof passes it runs; where it does not, nothing else does (below)
const LADDER = /** @type {[string, boolean[], string][]} */ ([
  ['Anvil', [true], 'Anvil'],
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

test('Anvil that does not prove is said, with why, and no other network runs in its place', opts, async () => {
  const g = /** @type {NonNullable<Awaited<ReturnType<typeof nullDevice>>>} */ (await nullDevice({ proofs: [false, true] }));
  const faults = /** @type {any[]} */ ([]), warn = console.warn, was = globalThis.dispatchEvent;
  console.warn = () => {};
  globalThis.dispatchEvent = (/** @type {any} */ e) => { if (e.type === 'th-fault') faults.push(e.detail); return true; };
  try {
    await assert.rejects(N.compile(g.device, 'f16'), /Anvil did not start/);
    assert.equal(faults.length, 1);
    assert.equal(faults[0].more.step, 'net-failed'); assert.match(faults[0].err.message, /Anvil did not start: .*proof failed/);
  } finally { console.warn = warn; globalThis.dispatchEvent = was; g.device.destroy(); }
});

// Supercell (net-super.js): not named yet, so not reached through `compile`; its own passes are made as that would
for (const f16 of [true, false]) for (const shape of [{ c: [48, 96, 192], down: [1, 2], mid: 5, up: [1, 2], bend: 1 }, { c: [64, 128, 224], down: [1, 2], mid: 2, up: [1, 2] }, { c: [64, 96, 160], down: [3, 2], mid: 4, up: [3, 2], bend: 1, lastBend: 1, keep: 4 },
  { c: [64, 96, 160], down: [2, 1], mid: 2, up: [2, 1], bend: 1, lastBend: 1, keep: 4, detail: 1 }])
  test(`Supercell ${shape.c.join('/')}${shape.detail ? ', a second end' : ''}: ${f16 ? 'half floats' : 'full floats'}: its shaders compile and a window's passes are valid`, opts, async () => {
    const g = /** @type {NonNullable<Awaited<ReturnType<typeof nullDevice>>>} */ (await nullDevice({ f16 })), w = madeUp(shape), win = B.V4_WIN;
    const runner = await S.createSuperRunner(g.device, S.readSuper(superFile(shape, (i) => w[i % w.length])), { win, f16 }), made = await B.dressNet(g.device, runner, { modelName: 'Supercell', off: 0, anchored: false });
    const [mos, sig, out, , valid, clp] = made.g.sizes.map((size) => g.device.createBuffer({ size, usage: GPUBufferUsage.STORAGE }));
    assert.equal(runner.hasDetail, !!shape.detail);
    for (const [vw, vh] of [[win, win], [win / 2, win], [96, 60]]) {
      if (shape.detail) runner.setXd(vw === 96 ? 0 : vw / win);   // (the weights between its two ends, mixed on the GPU)
      const { passes, destroy } = runner.buildPasses({ mos, sig, clp, out, valid }, vw, vh), enc = g.device.createCommandEncoder(), p = enc.beginComputePass();
      for (const [pipe, bind, x, y, z] of passes) { p.setPipeline(pipe); p.setBindGroup(0, bind); p.dispatchWorkgroups(x, y, z); }
      p.end(); g.device.queue.submit([enc.finish()]); await g.device.queue.onSubmittedWorkDone(); destroy();
    }
    assert.deepEqual((await g.diagnostics()).filter((d) => d.type === 'error'), []); assert.deepEqual(g.errors, []);
    runner.destroy(); g.device.destroy();
  });

test('Anvil is handed the same numbers whether or not the photo\'s noise names Supercell\'s floor', opts, async () => {
  const handed = async (/** @type {any} */ noise) => {
    const g = /** @type {NonNullable<Awaited<ReturnType<typeof nullDevice>>>} */ (await nullDevice({ proofs: [true] })), said = /** @type {string[]} */ ([]);
    const mosaic = { buffer: g.device.createBuffer({ size: 960 * 960 * 4, usage: GPUBufferUsage.STORAGE }), width: 960, height: 960 };
    const n = await N.demosaicer(g.device, mosaic, { phase: [0, 0], black: 1022, white: 16383, wb: [1.9, 1, 1.6], iso: 6400, smooth: 1, xd: 0, noise, fringe: null }, 480, 480, {}), write = g.device.queue.writeBuffer.bind(g.device.queue);
    g.device.queue.writeBuffer = (/** @type {any[]} */ ...a) => { said.push(Buffer.from(ArrayBuffer.isView(a[2]) ? a[2].buffer : a[2]).toString('hex')); return write(.../** @type {[any, any, any]} */ (a)); };
    await n.pace(0, 0, 480, 480, null, 1, 0, 0, {});
    n.destroy(); g.device.destroy(); return said;
  };
  const told = { a: [1e-3, 1e-3, 1e-3], b: [0, 0, 0] }, plain = await handed(told);
  assert.ok(plain.some((t) => t.length > 256), 'the numbers a window is told are among them');
  assert.deepEqual(await handed({ ...told, floor: [4e-4, 4e-4, 4e-4] }), plain);
});
