// @ts-check
// The Color tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 2; from boards/EditPlate.js's Color, Mixer and Grading
// faces): White balance (the mode menu with each preset's kelvin, the eyedropper, Auto, Temp, Tint), Saturation (Vibrance, Saturation,
// Color Chrome and Chrome blue), the Color editor (Basic: eight hue bands × hue, saturation, lightness;
// Advanced: picked colour ranges; Skin tone), Black & white (the switch, the eight colours' mix and Auto: bw.js) and Color
// grading (the 3-way wheels and Global, Blending, Balance), which tones a black & white photo.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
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

/** White balance's header key: the eyedropper. */
function wbKeys() {
  const drop = key('Pick white balance from the photo: tap something white or grey', async () => {
    if (picking()) { stopPicking(); return; }
    deps.engine.pickWhite(true); drop.setAttribute('aria-pressed', 'true');
    const got = await pickFromPhoto('Tap something white or grey');
    drop.setAttribute('aria-pressed', 'false');
    if (got) deps.engine.whiteAt(got.u, got.v); else deps.engine.pickWhite(false);
  }, { icon: 'eyedropper', text: 'Pick', pressed: false });
  drop.classList.add('t2-key-head');
  return [drop];
}
const WB_SIGN = /** @type {Record<string, string>} */ ({ shot: 'camera', auto: 'magic-wand', daylight: 'sun', cloudy: 'cloud', shade: 'shade', tungsten: 'bulb', fluorescent: 'tube', flash: 'flash' });
/** The lights a camera knows, as its own white balance page shows them: each a tile with its sign and its kelvin. @param {HTMLElement} el */
function wbRow(el) {
  const mode = () => String(deps.doc().get('wb.mode') || 'shot');
  const tiles = MODES.map((m) => {
    const k = h('small', {}), b = h('button', { type: 'button', role: 'radio', class: 't2-act', 'aria-checked': 'false' }, icon(WB_SIGN[m] || 'sun', 24), h('span', {}, WB_SHORT[m] || deps.WB_NAMES[m]), k);
    b.setAttribute('aria-label', deps.WB_NAMES[m]);
    b.addEventListener('click', () => { if (m === 'auto') deps.engine.autoWb(); else deps.engine.setWb(m); deps.tick('detent'); });
    return { m, b, k };
  });
  const box = h('div', { class: 't2-acts four', role: 'radiogroup', 'aria-label': 'White balance' }, ...tiles.map((t) => t.b));
  el.append(box);
  const sync = () => { const at = mode(); for (const t of tiles) { t.b.setAttribute('aria-checked', String(t.m === at)); const k = deps.engine.wbKelvin(t.m); t.k.textContent = k ? `${k.toLocaleString('en-US')} K` : ''; } };
  sync();
  onRefresh(() => { if (el.isConnected) sync(); });
}
const WB_SHORT = /** @type {Record<string, string>} */ ({ fluorescent: 'Fluoresc.' });

registerTool('color', {
  title: 'Color', icon: 'palette',
  unmount: () => clearRangeView(),
  sections: [
    controlSection({ id: 'wb', title: 'White balance', tab: 'color', paths: WB, also: ['wb.mode'], open: true, before: wbRow, keys: wbKeys,
      strip: boardFor('wb', () => [WB]) }),
    controlSection({ id: 'presence', title: 'Saturation', tab: 'color', paths: PRESENCE, open: true }),
    bwSection(),
    (() => { const b = basicSection(), was = b.hidden; return { ...b, hidden: () => bwOn() || !!was?.() }; })(),   // (while B&W is on its mix stands in for the bands)
    advancedSection(),
    skinSection(),
    gradingSection(),
    controlSection({ id: 'calibration', title: 'Calibration', tab: 'color', paths: CALIBRATION, open: false,
      strip: boardFor('calibration', () => [CALIBRATION.slice(0, 3), CALIBRATION.slice(3)], { 'color.calibration.redHue': 'Red hue', 'color.calibration.redSat': 'Red sat.', 'color.calibration.greenHue': 'Green hue', 'color.calibration.greenSat': 'Green sat.', 'color.calibration.blueHue': 'Blue hue', 'color.calibration.blueSat': 'Blue sat.' }) }),
  ],
  peek: boardFor('color', () => [[...WB, ...PRESENCE]], { 'wb.temp': 'Warmth' }),
  doors: () => {
    const d = deps.doc(), many = (/** @type {string[]} */ l, /** @type {string} */ one, /** @type {string} */ more) => (l.length > 1 ? `${l.length} ${more}` : l.length ? one || l[0] : '');
    const bands = (/** @type {(b: string) => string[]} */ paths) => deps.MIX_COLOURS.filter((b) => paths(b.toLowerCase()).some((p) => d.edited(p)));
    return [
      door('wb', 'White balance', { mini: 'wb', says: () => (WB.some((p) => d.edited(p)) || d.edited('wb.mode') ? `${Math.round(Number(d.get('wb.temp'))).toLocaleString('en-US')} K` : '') }),
      door('mixer', 'Color mixer', { mini: 'mixer', says: () => many(bands((b) => ['h', 's', 'l'].map((a) => `color.mixer.${b}.${a}`)), '', 'colors') }),
      door('grading', 'Color grading', { mini: 'grading', says: () => many(['Shadows', 'Midtones', 'Highlights', 'Global'].filter((z) => ['h', 's', 'l'].some((a) => d.edited(`color.grading.${z.toLowerCase()}.${a}`))), '', 'tones') }),
      door('bw', 'Black & white', { icon: 'bw', says: () => (bwOn() ? 'On' : '') }),
      door('ranges', 'Picked colors', { icon: 'ranges', says: () => many(/** @type {any[]} */ (d.get('color.ranges') || []).map(() => '1 color'), '', 'colors') }),
      door('skin', 'Skin', { icon: 'skin' }),
      door('calibration', 'Primaries', { icon: 'calibration' }),
    ];
  },
});
