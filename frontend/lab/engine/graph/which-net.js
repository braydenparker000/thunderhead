// @ts-check
// Which network this phone runs. A block's key names it (`netTag`), and the hand-over to the standard demosaic
// depends on it (scene.js `makeBlock`), so it must be the one that RAN, not the one that was shipped: until 2026-12-10
// the shipped manifest alone decided, and on a phone where Anvil did not compile, V3's blocks were kept under Anvil's
// name and read back with no hand-over. Known for sure once a network has compiled on this page (`noteModel`); before
// that, what compiled on this release before, else the shipped manifests (neural.js `probeModelName`).
import { APEX_V4_DEPLOYED } from '../net-v4-bridge.js';
import { SUPERCELL } from '../net-super-pin.js';
import { superId } from '../net-super-store.js';
import { compile, compiledModelName, compiledSecond, probeModelName } from '../neural.js';

/** Anvil, or Supercell in its place. */ export let v4Active = APEX_V4_DEPLOYED;
/** Supercell. */ export let superActive = false;
/** Supercell with its second end, the one that draws likely fine texture (Photos' Enhance): a layer of its own over the faithful
 * picture (nodes/scene.js `DRAWN`, mixed in by nodes/detail.js). By the file named until the network has compiled here. */
export let secondEnd = false;
export let v3Active = !APEX_V4_DEPLOYED;
let modelChecked = false;
const isSuper = (/** @type {string | undefined} */ name) => /^Supercell/.test(name || '');

/** To be waited for before a key is made: until then the name is only the one shipped. */
export async function probeModel() {
  if (modelChecked) return;
  const name = compiledModelName() || (await probeModelName().catch(() => ''));
  if (modelChecked) return;   // (a network compiled meanwhile: `noteModel` has said)
  modelChecked = true;
  if (name) { superActive = isSuper(name); v4Active = superActive || /^Anvil/.test(name); v3Active = name === 'V3'; secondEnd = superActive && !!SUPERCELL.enhance; }
}
/** A network compiled on this page: it is the one that runs here. @param {{ isV4?: boolean, isV3?: boolean, modelName?: string, second?: boolean }} n */
export function noteModel(n) { v4Active = !!n.isV4; superActive = v4Active && isSuper(n.modelName); secondEnd = superActive && !!n.second; v3Active = !!n.isV3; modelChecked = true; }
/** Before an export: the network that will make it, known for sure. The name looked up can turn out another's (a file that fails
 * its proof here, or that came after this page looked), and one picture is never made by two. Only where a release of the owner's own
 * is named, and nothing once a network has compiled. @param {GPUDevice} device */
export async function settleModel(device) {
  if (superId() && !compiledModelName()) { const net = await compile(device).catch(() => null); if (net) return noteModel({ isV4: net.isV4, isV3: net.isV3, modelName: net.modelName, second: !!compiledSecond() }); }
  await probeModel();
}
/** Tests: forget which network runs (another build's page, as it were). */
export function forgetModel() { v4Active = APEX_V4_DEPLOYED; superActive = false; secondEnd = false; v3Active = !APEX_V4_DEPLOYED; modelChecked = false; }
/** The network in a block's key: Supercell by its release and its file, so no other's blocks are ever taken for its own. */
export const netTag = () => (superActive ? { v5: superId() } : v4Active ? { v4: 2 } : v3Active ? { v3: 2 } : {});
