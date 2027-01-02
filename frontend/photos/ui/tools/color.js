// @ts-check
// The Color tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 2; from boards/EditPlate.js's Color, Mixer and Grading
// faces): White balance (the mode menu with each preset's kelvin, the eyedropper, Auto, Temp, Tint), Saturation (Vibrance, Saturation,
// Color Chrome and Chrome blue), the Color editor (Basic: eight hue bands × hue, saturation, lightness;
// Advanced: picked colour ranges; Skin tone), Black & white (the switch, the eight colours' mix and Auto: bw.js) and Color
// grading (the 3-way wheels and Global, Blending, Balance), which tones a black & white photo.
import { h } from '../controls/h.js';
import { select } from '../controls/basic.js';
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { pickFromPhoto, picking, stopPicking } from '../editor/pick.js';
import { controlSection, key, onRefresh } from './kit.js';
import { boardFor, door } from './board.js';
import { basicSection, advancedSection, skinSection, clearRangeView } from './color-editor.js';
import { gradingSection } from './grading.js';
import { bwSection, bwOn } from './bw.js';

const WB = ['wb.temp', 'wb.tint'];
const PRESENCE = ['presence.vibrance', 'presence.saturation', 'color.chrome', 'color.chromeBlue'];
const CALIBRATION = ['color.calibration.shadowTint', 'color.calibration.redHue', 'color.calibration.redSat', 'color.calibration.greenHue', 'color.calibration.greenSat', 'color.calibration.blueHue', 'color.calibration.blueSat'];
const MODES = deps.WB_MODES.filter((m) => m !== 'custom');

/** White balance's header keys: the eyedropper and Auto. */
function wbKeys() {
  const drop = key('Pick white balance from the photo: tap something white or grey', async () => {
    if (picking()) { stopPicking(); return; }
    deps.engine.pickWhite(true); drop.setAttribute('aria-pressed', 'true');
    const got = await pickFromPhoto('Tap something white or grey');
    drop.setAttribute('aria-pressed', 'false');
    if (got) deps.engine.whiteAt(got.u, got.v); else deps.engine.pickWhite(false);
  }, { icon: 'eyedropper', pressed: false });
  const auto = key('Auto white balance', () => deps.engine.autoWb(), { text: 'Auto', cls: 't2-key-auto t2-key-head' });
  drop.classList.add('t2-key-head');
  return [drop, auto];
}
/** The white balance row: the mode menu, each preset with its kelvin. @param {HTMLElement} el */
function wbRow(el) {
  const mode = () => String(deps.doc().get('wb.mode') || 'shot');
  const opts = () => /** @type {[string, string][]} */ ((mode() === 'custom' ? ['custom', ...MODES] : MODES).map((m) => [m, deps.WB_NAMES[m]]));
  const menu = select({ label: 'White balance', bare: true, options: opts(), value: mode(), side: (m) => { const k = m === 'custom' ? 0 : deps.engine.wbKelvin(m); return k ? `${k.toLocaleString('en-US')} K` : ''; },
    onChange: (m) => { if (m === 'auto') deps.engine.autoWb(); else deps.engine.setWb(m); } });
  el.append(menu.el);
  onRefresh(() => { if (el.isConnected) menu.set(mode()); });
}

registerTool('color', {
  title: 'Color', icon: 'palette',
  unmount: () => clearRangeView(),
  sections: [
    controlSection({ id: 'wb', title: 'White balance', tab: 'color', paths: WB, also: ['wb.mode'], open: true, before: wbRow, keys: wbKeys }),
    controlSection({ id: 'presence', title: 'Saturation', tab: 'color', paths: PRESENCE, open: true }),
    bwSection(),
    (() => { const b = basicSection(), was = b.hidden; return { ...b, hidden: () => bwOn() || !!was?.() }; })(),   // (while B&W is on its mix stands in for the bands)
    advancedSection(),
    skinSection(),
    gradingSection(),
    controlSection({ id: 'calibration', title: 'Calibration', tab: 'color', paths: CALIBRATION, open: false }),
  ],
  peek: boardFor('color', () => [[...WB, ...PRESENCE], [door('wb', 'White', 'eyedropper'), door('mixer', 'Mixer', 'mixer'), door('grading', 'Grading', 'wheels'), door('bw', 'B&W', 'bw'), door('ranges', 'Ranges', 'ranges'), door('skin', 'Skin', 'skin'), door('calibration', 'Primary', 'calibration')]]),
});
