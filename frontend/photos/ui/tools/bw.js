// @ts-check
// Color › Black & white (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 2, §9.2; Lightroom's B&W treatment and mix, Capture
// One's Black & White tool): the switch, and while it is on the eight colours' brightness in the grey (graph/wgsl/extras.js
// `mono`), with Auto (bw-auto.js). Toning is Color grading's, below, which tints the grey as it would any colour. While
// B&W is on the colour editor's basic bands stand aside (the engine reads the mix in their place).
import { h } from '../controls/h.js';
import { toggle } from '../controls/basic.js';
import * as deps from '../editor/deps.js';
import { sliders, key, onRefresh } from './kit.js';
import { autoMix, BANDS } from './bw-auto.js';

const ON = 'color.bw.on';
export const MIX = BANDS.map((b) => `color.bw.mix.${b}`);
/** Whether the photo is in black & white now. */
export const bwOn = () => !!deps.doc().get(ON);

/** Sets the mix from the photo in colour, as one op (and turns B&W on). */
async function auto() {
  const S = deps.sessionModule(), e = deps.doc().edit();
  let im = /** @type {ImageData | null} */ (null);
  try { im = e && S?.render ? await S.render({ ...e, color: { ...e.color, bw: { ...(e.color?.bw || {}), on: false } } }, { fit: true }) : await deps.engine.pixels(); } catch { im = null; }
  if (!im) { deps.say('The photo is not ready yet'); return; }
  const mix = autoMix(im.data);
  deps.doc().batch([[ON, true], ...BANDS.map((b) => /** @type {[string, any]} */ ([`color.bw.mix.${b}`, mix[b]]))], 'Black & white Auto');
  deps.tick('done');
}

/** @returns {import('../editor/sheet.js').Section} */
export function bwSection() {
  const all = [ON, ...MIX];
  return {
    id: 'bw', title: 'Black & white', open: false,
    keys: () => [key('Auto: a black & white mix from the photo\'s colours', () => void auto(), { icon: 'magic-wand', text: 'Auto', cls: 't2-key-auto t2-key-head' })],
    hidden: () => !deps.renders(ON),
    render(el) {
      const sw = toggle({ label: 'Black & white', hint: 'Toning: Color grading', on: bwOn(), onChange: (on) => deps.doc().commit(ON, on, '', `Black & white ${on ? 'on' : 'off'}`) });
      const list = h('div', { class: 't2-bw-mix' });
      el.append(sw.el, list);
      sliders(list, MIX, { tab: 'color' });
      const sync = () => { sw.set(bwOn()); list.hidden = !bwOn(); };
      sync();
      onRefresh(() => { if (el.isConnected) sync(); });
    },
    edited: () => all.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(all, 'Black & white reset'),
    beforeAfter: (on) => deps.doc().compare(all, on),
  };
}
