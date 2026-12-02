// @ts-check
// The switch for this package's tabs in the old app (`?layers=2`, or `th.layers.host` = '2' kept on this phone): the
// Crop, Masks and Heal boards then show the new Crop, Layers and Retouch tabs (host.js) in their place. Off, the boards
// are exactly as they were. The board is one kept element (dc.js never draws inside it) that the host fills.
import { DCLogic } from '../../dc.js';

/** Whether the new tabs replace the old boards on this visit. */
export const ON = (() => { try { const q = new URLSearchParams(location.search).get('layers'); return q === '2' || (q !== '1' && localStorage.getItem('th.layers.host') === '2'); } catch { return false; } })();
/** The board's markup: one element the host fills. @param {string} tab */
export const html = (tab) => `<div class="ly-board"><div class="ly-board-host" data-keep="layers" data-tab="${tab}"></div></div>`;
/** The board's logic: nothing of its own to draw. */
export class HostBoard extends DCLogic { renderVals() { return {}; } }
if (ON) document.addEventListener('dc:keep', (e) => {
  const el = /** @type {HTMLElement} */ (/** @type {CustomEvent} */ (e).detail);
  if (el?.dataset?.keep === 'layers') void import('./host.js').then((m) => m.mountHost(el, el.dataset.tab || 'layers'));
});
