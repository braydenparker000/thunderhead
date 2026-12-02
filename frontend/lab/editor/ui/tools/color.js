// @ts-check
// The Color tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 2; from boards/EditPlate.js's Color, Mixer and Grading
// faces): White balance (the mode menu with each preset's kelvin, the eyedropper, Auto, Temp, Tint), Vibrance &
// Saturation (with Color Chrome and Chrome blue), the Color editor (Basic: eight hue bands × hue, saturation, lightness;
// Advanced: picked colour ranges; Skin tone) and Color grading (the 3-way wheels and Global, Blending, Balance).
import { h } from '../controls/h.js';
import { select } from '../controls/basic.js';
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { controlSection, peekFor, key, onRefresh } from './kit.js';
import { basicSection, advancedSection, skinSection } from './color-editor.js';
import { gradingSection } from './grading.js';

const WB = ['wb.temp', 'wb.tint'];
const PRESENCE = ['presence.vibrance', 'presence.saturation', 'color.chrome', 'color.chromeBlue'];
const MODES = deps.WB_MODES.filter((m) => m !== 'custom');

/** The white balance row: the mode menu (each preset with its kelvin), the eyedropper and Auto. @param {HTMLElement} el */
function wbRow(el) {
  const mode = () => String(deps.doc().get('wb.mode') || 'shot');
  const opts = () => /** @type {[string, string][]} */ ((mode() === 'custom' ? ['custom', ...MODES] : MODES).map((m) => [m, deps.WB_NAMES[m]]));
  const menu = select({ label: 'White balance', options: opts(), value: mode(), side: (m) => { const k = m === 'custom' ? 0 : deps.engine.wbKelvin(m); return k ? `${k.toLocaleString('en-US')} K` : ''; },
    onChange: (m) => { if (m === 'auto') deps.engine.autoWb(); else deps.engine.setWb(m); } });
  const drop = key('Pick white balance from the photo: tap something white or grey', () => { const on = !deps.engine.armed(); deps.engine.pickWhite(on); drop.setAttribute('aria-pressed', String(on)); }, { icon: 'eyedropper', pressed: false });
  const auto = key('Auto white balance', () => deps.engine.autoWb(), { text: 'Auto', cls: 't2-key-auto' });
  el.append(menu.el, h('div', { class: 't2-row' }, drop, auto));
  let was = mode();
  onRefresh(() => { if (!el.isConnected) return; const m = mode(); if (m !== was) { was = m; } menu.set(m); drop.setAttribute('aria-pressed', String(deps.engine.armed())); });
}

registerTool('color', {
  title: 'Color', icon: 'palette',
  sections: [
    controlSection({ id: 'wb', title: 'White balance', tab: 'color', paths: WB, also: ['wb.mode'], open: true, before: wbRow }),
    controlSection({ id: 'presence', title: 'Vibrance & Saturation', tab: 'color', paths: PRESENCE, open: true }),
    basicSection(),
    advancedSection(),
    skinSection(),
    gradingSection(),
  ],
  peek: peekFor('color', [...WB, 'presence.vibrance', 'presence.saturation', 'color.chrome']),
});
