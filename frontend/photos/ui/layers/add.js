// @ts-check
// The add-layer menu: the kinds a layer's mask can start as (Brush, Linear and Radial gradients, Luminance and Color
// ranges, Fill; Subject, Background and Sky only where the segmentation package is on the site: AI masks, engine/seg/
// layer.js, Background being the subject's mask inverted), and Paste, for a layer copied
// from this or another photo. The menu groups them: "Found for you" (the AI's), "Drawn by hand", then Fill and Paste. A
// gradient is drawn on the photo with one drag once it is picked (onphoto.js `drawNew`: a linear one from full effect to
// none, a radial one from its centre out); `startOf` is where one lies when it is placed without a drag (Enter while
// drawing, and an item added to a mask), in mask units, so it lies the same whatever the zoom or crop.
import * as deps from './deps.js';
import * as store from './store.js';
import * as M from './model.js';
import { popover, kindIcon } from './list.js';
import { drawNew } from './onphoto.js';
import { toast } from './dom.js';

/** The AI kinds the menu offers (engine/seg/layer.js: a Background is a Subject item inverted, People and their parts
 * Subject items whose raster records which; the document knows subject and sky). */
const AI = ['object', 'subject', 'background', 'sky', 'people', 'hair', 'skin', 'face', 'body', 'clothes', 'brows', 'eyes', 'iris', 'sclera', 'lips', 'teeth'];
/** People's parts: offered once the high quality is chosen (the face's own parts download their parser in place). */
const PARTS = ['hair', 'skin', 'face', 'body', 'clothes', 'brows', 'eyes', 'iris', 'sclera', 'lips', 'teeth'];
const AI_NAMES = /** @type {Record<string, string>} */ ({ object: 'Object (tap to select)', background: 'Background', people: 'People', hair: 'Hair', skin: 'Skin', face: 'Face skin', body: 'Body skin', clothes: 'Clothes',
  brows: 'Eyebrows', eyes: 'Eyes', iris: 'Irises', sclera: 'Eye whites', lips: 'Lips', teeth: 'Teeth' });
const AI_ICONS = /** @type {Record<string, string>} */ ({ object: 'crosshair', background: 'selection-inverse', people: 'person', hair: 'person', skin: 'drop', face: 'person', body: 'person', clothes: 'square',
  brows: 'eye', eyes: 'eye', iris: 'eye', sclera: 'eye', lips: 'drop', teeth: 'square' });
/** Where a new item of `kind` lies on the picture as shown now. @param {string} kind */
export function startOf(kind) {
  const P = deps.engine.toMask, c = P(0.5, 0.5), e = P(0.75, 0.5), r = Math.hypot(e[0] - c[0], e[1] - c[1]);
  if (kind === 'linear') return { a: [...P(0.5, 0.2), ...P(0.5, 0.55)] };
  if (kind === 'radial') return { a: [c[0], c[1], r, r * 0.8] };
  return {};
}
/** Adds a layer of `kind`, chosen (store.js says why not at a limit). @param {string} kind */
export function addKind(kind) {
  if (kind === 'object') { void import('./pick.js').then((p) => p.start()); return; }   // taps first (pick.js), then the layer
  if (AI.includes(kind)) {
    const pid = deps.engine.id();
    void deps.addAi(/** @type {any} */ (kind), (/** @type {any} */ o) => (deps.engine.id() === pid ? store.addLayer(kind === 'sky' ? 'sky' : 'subject', o) : ''), toast, (id, name) => { if (deps.engine.id() === pid) store.rename(id, name); });
    return;
  }   // WP11: made by the networks, then frozen
  if (kind === 'linear' || kind === 'radial') { drawNew(kind); return; }   // drawn on the photo with one drag
  store.addLayer(kind, startOf(kind));
}
/** The text of a layer copied for pasting, from the clipboard or this phone's own note of it. */
async function copied() {
  let text = '';
  try { text = (await navigator.clipboard?.readText?.()) || ''; } catch { /* not allowed */ }
  if (!M.fromClip(text, [])) { try { text = localStorage.getItem('th.layers.clip') || ''; } catch { text = ''; } }
  return text;
}
/** Pastes a layer copied from this or another photo. */
export async function paste() {
  const l = M.fromClip(await copied(), store.layers());
  if (!l) { toast('No layer copied yet'); return; }
  store.addCopied(l);
}
/** Opens the menu under `from`. @param {HTMLElement} from */
export function openAdd(from) {
  const c = deps.caps(), ls = store.layers(), full = ls.length >= c.layers, brushes = ls.filter((l) => l.mask.items[0]?.kind === 'brush').length;
  let high = false; try { high = localStorage.getItem('th.seg.tier') === 'high'; } catch { /* none */ }   // (engine/seg/files.js `chosen`: the parts once the high quality is chosen)
  const kinds = [...M.KINDS.filter((k) => c.kinds.includes(k) && !AI.includes(k)), ...(store.segmentation() ? AI.filter((k) => high || !PARTS.includes(k)) : [])];
  const name = (/** @type {string} */ k) => AI_NAMES[k] || M.NAMES[k], ic = (/** @type {string} */ k) => AI_ICONS[k] || kindIcon(k);
  const item = (/** @type {string} */ k) => /** @type {[string, string, () => void, boolean]} */ ([ic(k), name(k), () => addKind(k), full || (k === 'brush' && brushes >= c.brushes)]);
  popover(from, 'Add a layer', [
    ...M.addGroups(kinds, AI).flatMap((g) => [g.caption || null, ...g.kinds.map(item)]),
    ['clipboard-text', 'Paste layer', () => void paste(), full],
  ]);
}
