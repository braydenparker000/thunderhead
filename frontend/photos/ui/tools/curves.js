// @ts-check
// Light › Curves (docs/design/EDITOR-ARCHITECTURE.md §4.2; from boards/CurveOverlay.js): the tone curve of the open
// photo, RGB, Luma and the red, green and blue channels, in a real curve editor (ui/controls/curve.js) over the photo's
// histogram: add, move and delete points, type a point's input and output, presets (Linear, Medium contrast, Strong
// contrast, Film), an eyedropper that puts a point at the tone tapped in the photo, and a reset per channel. Each channel is
// the document's `curves.<ch>`; a drag is drawn as drafts and kept as one step when it lets go.
import { h } from '../controls/h.js';
import { curveEditor, PRESETS, LINEAR, isLinear } from '../controls/curve.js';
import { segmented, select } from '../controls/basic.js';
import * as deps from '../editor/deps.js';
import { pickFromPhoto } from '../editor/pick.js';
import { key, onRefresh } from './kit.js';

export const CHANNELS = /** @type {const} */ (['rgb', 'luma', 'r', 'g', 'b']);
const NAMES = /** @type {Record<string, string>} */ ({ rgb: 'RGB', luma: 'Luma', r: 'Red', g: 'Green', b: 'Blue' });
const PATHS = CHANNELS.map((c) => `curves.${c}`);
let channel = 'rgb';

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
        points: deps.doc().get(path()), channel, label: `${NAMES[channel]} curve`,
        onInput: (p) => { gest ||= `cv:${channel}:${Date.now()}`; deps.doc().input(path(), isLinear(p) ? null : p, gest); },
        onCommit: (p) => { deps.doc().commit(path(), isLinear(p) ? null : p, gest || `cv:${channel}:${Date.now()}`); gest = ''; },
      });
      const chans = segmented({ label: 'Channel', options: CHANNELS.map((c) => [c, NAMES[c]]), value: channel, small: true, onChange: (c) => { channel = c; ed.set(deps.doc().get(path()), c); hist(); } });
      chans.el.classList.add('t2-chans');
      const presets = select({ label: 'Preset', options: Object.keys(PRESETS).map((k) => [k, k]), value: presetOf(deps.doc().get(path())),
        onChange: (k) => { const p = PRESETS[k]; deps.doc().commit(path(), isLinear(p) ? null : p, '', `Curve · ${k}`); ed.set(p, channel); } });
      const dropper = key('Put a point at a tone picked in the photo', async () => {
        const got = await pickFromPhoto('Tap a tone in the photo');
        if (got) ed.addAt(channel === 'r' ? got.rgb[0] : channel === 'g' ? got.rgb[1] : channel === 'b' ? got.rgb[2] : lumaOf(got.rgb));
      }, { icon: 'eyedropper' });
      const reset = key(`Reset the ${NAMES[channel]} curve`, () => { deps.doc().commit(path(), null, '', `Curve · ${NAMES[channel]} reset`); ed.set(LINEAR, channel); }, { text: 'Reset channel' });
      el.append(chans.el, ed.el, h('div', { class: 't2-row' }, presets.el, dropper, reset));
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
        ed.set(deps.doc().get(path()), channel); presets.set(presetOf(deps.doc().get(path())));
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
