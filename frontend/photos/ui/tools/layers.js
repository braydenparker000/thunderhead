// @ts-check
// The Layers tab (EDITOR-ARCHITECTURE.md §4.2 row 7; Capture One's layers): the layer list with the Background, the
// chosen layer's mask, and its adjustments (Light, Color, Effects), registered with the sheet (deps.js `registerTool`).
// On the photo, while the tab is up, the chosen layer's mask shows and its handles work (ui/layers/onphoto.js).
import * as deps from '../layers/deps.js';
import * as store from '../layers/store.js';
import { renderList } from '../layers/list.js';
import { maskSection } from '../layers/mask.js';
import { sections as adjustSections } from '../layers/adjust.js';
import { mount as onPhoto, unmount as offPhoto } from '../layers/onphoto.js';
import { toast } from '../layers/dom.js';

/** @type {import('../layers/deps.js').Section} */
const list = {
  id: 'layers', title: 'Layers',
  render: renderList,
  edited: () => store.layers().length,
  /** Every layer taken off, as one step (Undo in the line that follows). */
  reset() {
    const ls = store.layers(); if (!ls.length) return;
    const d = deps.doc();
    if (d) d.open.batch((/** @type {any} */ e) => ({ ...e, layers: [] }), 'All layers deleted');
    else store.commit([], 'All layers deleted');
    store.choose('bg');
    toast(`${ls.length} layer${ls.length > 1 ? 's' : ''} deleted`, { label: 'Undo', run: () => store.undo() });
  },
  /** The photo without any layer while held. */
  beforeAfter: (on) => deps.engine.previewLayers(on ? [] : null),
};
const mask = maskSection();   // always there: with no layer chosen it says so (mask.js); the sheet adds a section only when its tab is drawn, so one hidden at first never came

export const TOOL = {
  title: 'Layers', icon: 'stack', sections: [list, mask, ...adjustSections()],
  mount() { store.onRefusal((why) => toast(why)); void deps.docReady(); onPhoto(); },
  unmount() { offPhoto(); },
};
void deps.registerTool('layers', TOOL);
