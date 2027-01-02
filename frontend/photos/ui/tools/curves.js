// @ts-check
// Light › Curves (docs/design/EDITOR-ARCHITECTURE.md §4.2; from boards/CurveOverlay.js): the tone curve of the open
// photo, RGB, Luma and the red, green and blue channels, in a real curve editor (ui/controls/curve.js) over the photo's
// histogram: add, move and delete points, type a point's input and output, presets (Linear, Medium contrast, Strong
// contrast, Film; Linear puts the channel back), an eyedropper that puts a point at the tone tapped in the photo. Each channel is
// the document's `curves.<ch>`; a drag is drawn as drafts and kept as one step when it lets go.
import { h } from '../controls/h.js';
import { curveEditor, PRESETS, isLinear, tangents, through } from '../controls/curve.js';
import { segmented } from '../controls/basic.js';
import { icon } from '../controls/icons.js';
import { ink, sheetOf } from '../controls/pen.js';
import * as deps from '../editor/deps.js';
import { pickFromPhoto } from '../editor/pick.js';
import { onRefresh } from './kit.js';

export const CHANNELS = /** @type {const} */ (['rgb', 'luma', 'r', 'g', 'b']);
const NAMES = /** @type {Record<string, string>} */ ({ rgb: 'RGB', luma: 'Luma', r: 'Red', g: 'Green', b: 'Blue' });
const PATHS = CHANNELS.map((c) => `curves.${c}`);
const SHORT = /** @type {Record<string, string>} */ ({ 'Medium contrast': 'Medium', 'Strong contrast': 'Strong' });
let channel = 'rgb';
/** The channel the curve shows now (a drag on the photo bends that one: editor/target.js). */
export const curveChannel = () => channel;

/** A ready curve as an icon. @param {import('../controls/curve.js').Pts} p */
function shapeOf(p) {
  const s = sheetOf(24, 't2-i'), m = tangents(p);
  let d = ''; for (let i = 0; i <= 12; i++) { const x = i / 12; d += `${i ? 'L' : 'M'}${(3.5 + x * 17).toFixed(2)} ${(20.5 - through(p, x, m) * 17).toFixed(2)}`; }
  ink(s, [['s', d]]);
  return s;
}

/** The luma of a picked colour (Rec. 709 on the display values, as the histogram is read). @param {number[]} rgb */
export const lumaOf = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

/** The Curves section. @returns {import('../editor/sheet.js').Section} */
export function curvesSection() {
  return {
    id: 'curves', title: 'Curves', open: false,
    hidden: () => !deps.renders('curves.rgb'),
    render(el) {
      const path = () => `curves.${channel}`;
      let gest = '';
      const ed = curveEditor({
        points: deps.doc().get(path()), channel, label: `${NAMES[channel]} curve`, wide: 1.75,
        onInput: (p) => { gest ||= `cv:${channel}:${Date.now()}`; deps.doc().input(path(), isLinear(p) ? null : p, gest); },
        onCommit: (p) => { deps.doc().commit(path(), isLinear(p) ? null : p, gest || `cv:${channel}:${Date.now()}`); gest = ''; },
      });
      const chans = segmented({ label: 'Channel', options: CHANNELS.map((c) => [c, NAMES[c]]), value: channel, small: true, onChange: (c) => { channel = c; ed.set(deps.doc().get(path()), c); wear(); void hist(); } });
      chans.el.classList.add('t2-chans');
      const dropper = async () => {
        const got = await pickFromPhoto('Tap a tone in the photo');
        if (got) ed.addAt(channel === 'r' ? got.rgb[0] : channel === 'g' ? got.rgb[1] : channel === 'b' ? got.rgb[2] : lumaOf(got.rgb));
      };
      // the curve's ready shapes, each drawn as what it is, and the eyedropper
      const tiles = Object.entries(PRESETS).map(([k, p]) => {
        const b = h('button', { type: 'button', class: 't2-act', 'aria-pressed': 'false', 'aria-label': k === 'Linear' ? `Reset the curve: ${k}` : k }, shapeOf(p), h('span', {}, SHORT[k] || k));
        b.addEventListener('click', () => { deps.doc().commit(path(), isLinear(p) ? null : p, '', isLinear(p) ? `Curve · ${NAMES[channel]} reset` : `Curve · ${k}`); ed.set(p, channel); });
        return /** @type {[string, HTMLButtonElement]} */ ([k, b]);
      });
      const pick = h('button', { type: 'button', class: 't2-act', 'aria-label': 'Put a point at a tone picked in the photo' }, icon('eyedropper', 24), h('span', {}, 'Pick'));
      pick.addEventListener('click', () => void dropper());
      const wear = () => { const at = presetOf(deps.doc().get(path())); for (const [k, b] of tiles) b.setAttribute('aria-pressed', String(k === at)); };
      el.append(chans.el, ed.el, h('div', { class: 't2-acts' }, ...tiles.map(([, b]) => b), pick));
      wear();
      const visible = () => el.isConnected && !el.closest('[hidden]') && el.getClientRects().length > 0;
      const hist = async () => {
        if (!visible()) return;
        const hgm = await deps.engine.histogram();
        if (!hgm) return;
        const bins = new Float64Array(256);
        for (let i = 0; i < 256; i++) bins[i] = channel === 'r' ? hgm.r[i] : channel === 'g' ? hgm.g[i] : channel === 'b' ? hgm.b[i] : (hgm.r[i] + hgm.g[i] + hgm.b[i]) / 3;
        ed.histogram(bins);
      };
      void hist();
      let stamp = deps.engine.stamp();
      onRefresh(() => {
        if (!el.isConnected) return;
        ed.set(deps.doc().get(path()), channel); wear();
        if (visible() && !deps.drafting() && deps.engine.stamp() !== stamp) { stamp = deps.engine.stamp(); void hist(); }
      });
    },
    edited: () => PATHS.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(['curves', ...PATHS], 'Curves reset'),
    beforeAfter: (on) => deps.doc().compare(['curves'], on),
  };
}
/** The preset a curve is, or 'Custom'. @param {any} p */
function presetOf(p) {
  if (isLinear(p)) return 'Linear';
  return Object.keys(PRESETS).find((k) => JSON.stringify(PRESETS[k]) === JSON.stringify(p)) || 'Custom';
}
