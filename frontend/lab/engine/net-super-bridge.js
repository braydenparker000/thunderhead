// @ts-check
// Supercell where neural.js asks for its network: its file read from the phone (net-super-store.js), compiled
// (net-super.js), held to the same proof as Anvil (net-v4-bridge.js `proofApexV4`), and given Anvil's own passes at both
// ends (the sensor's window laid out before it, its answer placed after). Whatever is missing or fails gives null, and
// Anvil runs.
import { V4_WIN, dressNet, proofApexV4 } from './net-v4-bridge.js';
import { createSuperRunner, readSuper } from './net-super.js';
import { keptSuper } from './net-super-store.js';

let lastFailure = /** @type {unknown} */ (null);
/** Why Supercell last failed on a device that has its file (null: it has not). */
export const superFailure = () => lastFailure;

/** Supercell as neural.js runs a network, or null. @param {GPUDevice} device @param {'f16' | 'f32'} kind */
export async function tryCompileSuper(device, kind) {
  lastFailure = null;
  const file = await keptSuper();
  if (!file) return null;
  let runner = /** @type {Awaited<ReturnType<typeof createSuperRunner>> | null} */ (null);
  try {
    const net = readSuper(file);
    runner = await createSuperRunner(device, net, { win: V4_WIN, f16: kind === 'f16' });
    const off = await proofApexV4(device, runner, 12);
    if (runner.hasDetail) {   // (its other end, XD Detail, is held to the same: should only that fail, Supercell runs without it)
      try { runner.setXd(1); await proofApexV4(device, runner, 12); runner.setXd(0); }
      catch (err) {
        console.warn('Supercell runs without XD Detail:', err);
        runner.destroy(); runner = null;
        runner = await createSuperRunner(device, { ...net, detail: null }, { win: V4_WIN, f16: kind === 'f16' });
      }
    }
    const state = await dressNet(device, runner, { modelName: 'Supercell', off, hasDelta: runner.hasDetail, anchored: !!net.shape.anchor });
    return { ...state, isSuper: true };
  } catch (err) {
    lastFailure = err;
    console.warn('Supercell did not compile or prove on this GPU; Anvil runs:', err);
    runner?.destroy();
    return null;
  }
}
