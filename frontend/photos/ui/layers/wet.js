// @ts-check
// A brush's wet paint: what the finger has laid and the picture does not show yet, drawn over it at once, as soft and as
// strong as the engine lays it (lab/engine/brush.js `lay`), in the red the mask is shown in. Each picture that comes up
// says how much of a stroke it holds (viewer.js `shownEdit`), and that much of the wet paint goes: none is shown twice.
import * as deps from './deps.js';
import { view } from './view.js';

/** @typedef {{ id: number, r: number, feather: number, flow: number, erase: boolean, pts: number[] }} Stroke */
const RINGS = 9;
const kept = /** @type {Map<string, number[]>} */ (new Map());
/** How strong a stroke is at each ring from its edge in, 0..1: its dabs fall a quarter of its radius apart and build up.
 * @param {number} feather @param {number} flow @param {boolean} [one] a single dab, left by a tap @returns {number[]} */
export function build(feather, flow, one = false) {
  const key = `${feather}|${flow}|${one}`, was = kept.get(key); if (was) return was;
  const out = Array.from({ length: RINGS }, (_, k) => {
    const y = 1 - (k + 0.5) / RINGS; let left = 1;
    for (let j = one ? 0 : -4; j <= (one ? 0 : 4); j++) { const t = Math.hypot(y, j / 4); if (t >= 1) continue; const e = feather > 0 ? Math.min(1, (1 - t) / feather) : 1; left *= 1 - flow * e * e * (3 - 2 * e); }
    return 1 - left;
  });
  kept.set(key, out); return out;
}
/** How many numbers of a stroke the picture on the screen holds. @param {any} edit @param {string} l @param {string} m @param {number} id */
export function held(edit, l, m, id) {
  const it = edit?.layers?.find((/** @type {any} */ x) => x.id === l)?.mask?.items?.find((/** @type {any} */ x) => x.id === m);
  return it?.strokes?.findLast?.((/** @type {any} */ x) => x.id === id)?.pts.length || 0;
}
/** Draws the wet part of a layer's strokes. @param {any} o the overlay @param {string} l @param {string} m @param {Stroke[]} strokes the item's own, the one in hand last */
export function paint(o, l, m, strokes) {
  const edit = deps.viewer.shownEdit(); if (!edit || view.display === 'off') return false;
  const last = strokes.slice(-8); let any = false;
  for (const st of last) {
    const n = held(edit, l, m, st.id); if (n >= st.pts.length) continue;
    any = true;
    const pts = []; for (let k = Math.max(0, n - 2); k + 1 < st.pts.length; k += 2) pts.push(o.at(st.pts[k], st.pts[k + 1]));
    const a = o.at(st.pts[0], st.pts[1]), b = o.at(st.pts[0] + st.r, st.pts[1]), R = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const d = pts.length > 1 ? `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}` : `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}h.01`;
    const g = o.add('g', { class: `ly-wet ${st.erase ? 'erase' : view.display}` }); let on = 0;
    build(st.feather, st.flow, st.pts.length < 4).forEach((t, k) => {
      const more = (t - on) / (1 - on || 1); on = t; if (more <= 0.004) return;
      const p = o.add('path', { d, 'stroke-width': (2 * R * (1 - k / RINGS)).toFixed(1), 'stroke-opacity': Math.min(1, more).toFixed(3) }); g.append(p);
    });
  }
  return any;
}
