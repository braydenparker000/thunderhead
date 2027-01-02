// @ts-check
// How the tabs show what they work on, remembered between visits (deps.js `setting`): the mask display (the engine's
// red overlay, the mask in greys, its edges only, or nothing), whether it shows while a slider moves, the brush's own
// settings, the Retouch tool's, and the crop's overlay. Changing any of them tells the tabs (store.js `tell`).
import * as deps from './deps.js';
import { tell } from './store.js';

/** @typedef {'red' | 'grey' | 'edges' | 'off'} Display */
export const DISPLAYS = /** @type {[Display, string][]} */ ([['red', 'Overlay'], ['grey', 'Mask'], ['edges', 'Edges'], ['off', 'Off']]);
export const view = {
  /** @type {Display} */ display: deps.setting('display', /** @type {Display} */ ('red')),
  /** the mask stays shown while a slider moves (off: it comes off, so the change itself shows) */ whileAdjusting: deps.setting('whileAdjusting', false),
  /** a slider is moving now */ adjusting: false,
  /** a brush being sized: its width in screen pixels, and its hard middle (0..1), shown in the middle of the photo */ sizing: /** @type {null | { px: number, hard: number }} */ (null),
  /** brush: size in screen pixels, hardness, flow 0..100, erasing, the Auto mask */ brush: { auto: false, ...deps.setting('brush', { size: 60, hardness: 50, flow: 60, erase: false }) },
  /** retouch: tool, size in screen pixels, feather and opacity 0..100, rings shown, dust visualized (Visualize spots) at its threshold `level` 0..100 */
  retouch: deps.setting('retouch', { tool: 'Heal', size: 40, feather: 50, opacity: 100, rings: true, dust: false, level: 30, lasso: false }),
  /** crop: the frame's overlay, and whether its shape is held */ cropGrid: deps.setting('cropGrid', 'thirds'), cropLocked: deps.setting('cropLocked', true),
};
const touched = /** @type {Set<string>} */ (new Set());
/** Sets part of the view and keeps it. @param {Partial<typeof view>} p */
export function setView(p) {
  Object.assign(view, p);
  for (const k of /** @type {(keyof typeof view)[]} */ (Object.keys(p))) if (k !== 'adjusting' && k !== 'sizing') { touched.add(k); deps.setSetting(k, view[k]); }
  tell();
}
void deps.settingsReady.then((ok) => {
  if (!ok) return;
  let changed = false;
  if (!touched.has('display')) { const v = deps.setting('display', view.display); if (v !== view.display) { view.display = v; changed = true; } }
  if (!touched.has('whileAdjusting')) { const v = deps.setting('whileAdjusting', view.whileAdjusting); if (v !== view.whileAdjusting) { view.whileAdjusting = v; changed = true; } }
  if (!touched.has('brush')) { const v = /** @type {Record<string, any> | null} */ (deps.setting('brush', null)); if (v && typeof v === 'object') { view.brush = { ...view.brush, ...v }; changed = true; } }
  if (!touched.has('retouch')) { const v = /** @type {Record<string, any> | null} */ (deps.setting('retouch', null)); if (v && typeof v === 'object') { view.retouch = { ...view.retouch, ...v }; changed = true; } }
  if (!touched.has('cropGrid')) { const v = deps.setting('cropGrid', view.cropGrid); if (v !== view.cropGrid) { view.cropGrid = v; changed = true; } }
  if (!touched.has('cropLocked')) { const v = deps.setting('cropLocked', view.cropLocked); if (v !== view.cropLocked) { view.cropLocked = v; changed = true; } }
  if (changed) tell();
});
let sizeT = 0;
/** Shows how wide a brush is while it is being sized, and a moment after. @param {number} px @param {number} hard 0..1 */
export function sizing(px, hard) { view.sizing = { px, hard }; clearTimeout(sizeT); sizeT = window.setTimeout(() => { view.sizing = null; tell(); }, 700); }
/** Whether the mask shows now. */
export const maskShown = () => view.display !== 'off' && (!view.adjusting || view.whileAdjusting);
