// @ts-check
// The Mask tab (EDITOR-ARCHITECTURE.md §4.2 row 7; its id, and the document's word, is `layers`): with no mask, the tiles
// that start one; then the masks, the brush or the range in hand, the chosen mask's own adjustments (Light, Color,
// Effects) and the mask itself. Nothing that needs a mask shows until there is one. On the photo, while the tab is up,
// the chosen mask shows and its handles work (ui/layers/onphoto.js).
import * as deps from '../layers/deps.js';
import * as store from '../layers/store.js';
import { peekMasks, renderList } from '../layers/list.js';
import { maskSection } from '../layers/mask.js';
import { sections as adjustSections } from '../layers/adjust.js';
import { mount as onPhoto, unmount as offPhoto } from '../layers/onphoto.js';
import { addKind, offered, signOfKind, wordOf } from '../layers/add.js';
import { toast } from '../layers/dom.js';

/** @type {import('../layers/deps.js').Section} */
const list = {
  id: 'layers', title: 'Masks', bare: true,
  render: renderList,
  edited: () => store.layers().length,
  /** Every layer taken off, as one step (Undo in the line that follows). */
  reset() {
    const ls = store.layers(); if (!ls.length) return;
    const d = deps.doc();
    if (d) d.open.batch((/** @type {any} */ e) => ({ ...e, layers: [] }), 'All masks deleted');
    else store.commit([], 'All masks deleted');
    store.choose('bg');
    toast(`${ls.length} mask${ls.length > 1 ? 's' : ''} deleted`, { label: 'Undo', run: () => store.undo() });
  },
  /** The photo without any layer while held. */
  beforeAfter: (on) => deps.engine.previewLayers(on ? [] : null),
};
/** What the sections under the list show follows the mask chosen, which is no change to the photo: the sheet is told. */
let off = () => {}, seen = '';
const follow = () => { const k = `${store.chosenId()}|${store.chosenItem()?.kind || ''}`; if (k !== seen) { seen = k; deps.refreshSheet(); } };

/** What people call a mask's kind, for Find a tool. */
const ALSO = /** @type {Record<string, string>} */ ({ sky: 'clouds blue select', subject: 'select cutout animal', background: 'select behind blur', people: 'person face portrait select', object: 'select thing tap', brush: 'paint draw dodge burn', linear: 'gradient graduated filter sky horizon', radial: 'gradient circle oval spotlight vignette', luma: 'luminance range tones bright dark', color: 'range select hue', all: 'everything fill layer', teeth: 'whiten', eyes: 'bright', skin: 'smooth' });
const finds = () => offered().map((k) => ({ id: `mask/${k}`, name: `${wordOf(k)} mask`, icon: signOfKind(k), words: `select layer local ${ALSO[k] || ''}`,
  run: () => { document.dispatchEvent(new CustomEvent('tools:tab', { detail: 'layers' })); void addKind(k); } }));

export const TOOL = {
  title: 'Mask', icon: 'mask', peek: peekMasks, finds, sections: [list, maskSection('tool'), ...adjustSections(), maskSection('mask')],
  mount() {
    store.onRefusal((why) => toast(why)); void deps.docReady(); onPhoto();
    const ls = store.layers(); if (ls.length && !store.chosen()) store.choose(ls[ls.length - 1].id);   // (a photo with masks opens on its top one)
    seen = ''; follow(); off = store.listen(follow);
  },
  unmount() { off(); offPhoto(); },
};
void deps.registerTool('layers', TOOL);
