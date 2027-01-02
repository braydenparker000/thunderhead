// @ts-check
// The Color tab (docs/design/EDITOR-ARCHITECTURE.md §4.2 row 2; from boards/EditPlate.js's Color, Mixer and Grading
// faces): White balance (the lights, the eyedropper, Warmth, Tint and the shift grid: wb.js), Saturation (Vibrance, Saturation,
// Color Chrome and Chrome blue), the Color editor (Basic: eight hue bands × hue, saturation, lightness;
// Advanced: picked colour ranges; Skin tone), Black & white (the switch, the eight colours' mix and Auto: bw.js) and Color
// grading (the 3-way wheels and Global, Blending, Balance), which tones a black & white photo.
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { controlSection } from './kit.js';
import { wbSection } from './wb.js';
import { boardFor, door } from './board.js';
import { basicSection, advancedSection, skinSection, clearRangeView } from './color-editor.js';
import { gradingSection } from './grading.js';
import { bwSection, bwOn } from './bw.js';

const WB = ['wb.temp', 'wb.tint'];
const PRESENCE = ['presence.vibrance', 'presence.saturation', 'color.chrome', 'color.chromeBlue'];
const CALIBRATION = ['color.calibration.shadowTint', 'color.calibration.redHue', 'color.calibration.redSat', 'color.calibration.greenHue', 'color.calibration.greenSat', 'color.calibration.blueHue', 'color.calibration.blueSat'];

registerTool('color', {
  title: 'Color', icon: 'palette',
  unmount: () => clearRangeView(),
  sections: [
    wbSection(),
    controlSection({ id: 'presence', title: 'Saturation', tab: 'color', paths: PRESENCE, open: true }),
    bwSection(),
    (() => { const b = basicSection(), was = b.hidden; return { ...b, hidden: () => bwOn() || !!was?.() }; })(),   // (while B&W is on its mix stands in for the bands)
    advancedSection(),
    skinSection(),
    gradingSection(),
    controlSection({ id: 'calibration', title: 'Primaries', tab: 'color', paths: CALIBRATION, open: false,
      labels: { 'color.calibration.shadowTint': 'Shadow tint', 'color.calibration.redHue': 'Red hue', 'color.calibration.redSat': 'Red sat.', 'color.calibration.greenHue': 'Green hue', 'color.calibration.greenSat': 'Green sat.', 'color.calibration.blueHue': 'Blue hue', 'color.calibration.blueSat': 'Blue sat.' } }),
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
