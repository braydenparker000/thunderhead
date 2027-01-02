// @ts-check
// A bank of faders (docs/design/EDITOR-ARCHITECTURE.md §4.3): a few controls of one kind side by side, each a fine line in its
// own colour with a cap on it (the black & white mix). Each is a control standing up (rise.js), with all its manners; the
// value stands over each that has been moved.
import { h } from './h.js';
import { rise } from './rise.js';

/** @typedef {import('./rise.js').Rise & { color: string }} Fader */
/** @param {{ label: string, list: Fader[], onInput: (id: string, v: number, g: string) => void, onCommit: (id: string, v: number, g: string) => void,
 *   onCompare?: (id: string, on: boolean) => void }} o */
export function faders(o) {
  const parts = o.list.map((f) => rise({ ...f, onInput: (v, g) => o.onInput(f.id, v, g), onCommit: (v, g) => o.onCommit(f.id, v, g), onCompare: o.onCompare && ((on) => o.onCompare?.(f.id, on)) }));
  return { el: h('div', { class: 't2-fd', role: 'group', 'aria-label': o.label }, ...parts.map((p) => p.el)), /** The values from outside (Undo, a drag on the photo). @param {(id: string) => number} get */ sync: (/** @type {(id: string) => number} */ get) => { for (const p of parts) p.set(get(p.id)); } };
}
