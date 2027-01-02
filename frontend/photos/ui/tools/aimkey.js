// @ts-check
// The key that lets a finger on the photo move what a tool moves (editor/target.js does it): in the curve, the mixer and
// black & white. Its own file, so a tool can show the key without knowing the editor.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';

let on = false;
const heard = /** @type {Set<(on: boolean) => void>} */ (new Set());
/** The editor says whether it is on. @param {boolean} v */
export const aiming = (v) => { on = v; for (const f of heard) f(v); };
/** @param {{ cls: string, label: string, word?: string, size?: number }} o */
export function aimKey(o) {
  const b = h('button', { type: 'button', class: o.cls, 'aria-label': o.label, 'aria-pressed': String(on) }, icon('target', o.size || 23), o.word ? h('span', {}, o.word) : null);
  b.addEventListener('click', () => document.dispatchEvent(new CustomEvent('tools:aim')));
  const wear = (/** @type {boolean} */ v) => { if (!b.isConnected && b.dataset.was) { heard.delete(wear); return; } b.dataset.was = '1'; b.setAttribute('aria-pressed', String(v)); };
  heard.add(wear);
  return b;
}
