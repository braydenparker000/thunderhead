// @ts-check
// Every control of the edit document, declared once (docs/design/EDITOR-ARCHITECTURE.md §2.1, §2.8, §4.2): its path in
// the Edit, the label the owner reads, the copy/paste group it belongs to (groups.js), its range, start, step, unit,
// whether a layer has it too, its Lightroom name (xmp-map.js) and today's legacy name (legacy.js, migrate.js). The UI
// builds its sliders from this table, Reset reads its starts, styles and paste read its groups: one table, so the
// sliders, the defaults, the migration and the XMP mapping can never disagree.
// Values keep today's display units (EV, K, −100..100, 0..150 %), so a migrated edit is renamed, never rescaled.
// No engine import: the document is plain data, read in Node and in the browser alike (tests/lab-doc-*.test.mjs
// prove these numbers equal app/values.js and engine/grade.js where both say them).

/** @typedef {'' | 'EV' | 'K' | '%' | '°' | 'px'} Unit */
/** A control. `type` (additive to §2.8): 'range' a number on a slider; 'toggle' a boolean; 'choice' one of `options`
 * (stored as the option itself, numbers for `geometry.quarter`, strings otherwise); 'text' an id chosen elsewhere
 * (a profile, a LUT). `tab`/`section`: where the sheet shows it (§4.2). `legacy`: today's record key (values.js ZERO).
 * `zero`: the value is its own neutral (0 for ± controls), what before/after and `edited` compare with when no start
 * is given. `fine`: the step of fine mode (§4.3).
 * @typedef {{ id: string, path: string, label: string, group: string, tab: string, section: string,
 *   type: 'range' | 'toggle' | 'choice' | 'text', min: number, max: number, step: number, def: any, fine: number,
 *   unit: Unit, local: boolean, xmp?: string, legacy?: string, options?: any[], format(v: any): string }} ControlDef */

const MINUS = '−';
const signed = (/** @type {number} */ v, /** @type {number} */ dp) => `${v > 0 ? '+' : v < 0 ? MINUS : ''}${Math.abs(v).toFixed(dp)}`;
const decimals = (/** @type {number} */ step) => (step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9)));
/** How a value reads on its row: EV signed to two places, K with a thousands comma, ± controls signed, 0-up plain. */
function formatter(/** @type {Partial<ControlDef>} */ d) {
  const dp = decimals(/** @type {number} */ (d.step)), upward = /** @type {number} */ (d.min) >= 0;
  if (d.type === 'toggle') return (/** @type {any} */ v) => (v ? 'On' : 'Off');
  if (d.type !== 'range') return (/** @type {any} */ v) => String(v);
  if (d.unit === 'EV') return (/** @type {number} */ v) => signed(v, 2);
  if (d.unit === 'K') return (/** @type {number} */ v) => Math.round(v).toLocaleString('en-US');
  if (d.unit === '%') return (/** @type {number} */ v) => `${Math.round(v)}%`;
  if (d.unit === '°') return (/** @type {number} */ v) => `${upward ? v.toFixed(dp) : signed(v, dp)}°`;
  return (/** @type {number} */ v) => (upward ? v.toFixed(dp) : signed(v, dp));
}

/** @type {ControlDef[]} */
export const CONTROLS = [];
let where = { group: '', tab: '', section: '' };
/** Declares the controls that follow: their group, tab and section. */
const under = (/** @type {string} */ group, /** @type {string} */ tab, /** @type {string} */ section) => { where = { group, tab, section }; };
/** @param {string} path @param {string} label @param {number} min @param {number} max @param {any} def @param {Partial<ControlDef>} [o] */
function num(path, label, min, max, def, o = {}) {
  const step = o.step ?? 1, d = /** @type {ControlDef} */ ({ id: path, path, label, ...where, type: 'range', min, max, step, def, fine: o.fine ?? step / 10, unit: '', local: false, ...o });
  d.format = formatter(d);
  CONTROLS.push(d);
  return d;
}
/** @param {string} path @param {string} label @param {boolean} def @param {Partial<ControlDef>} [o] */
const toggle = (path, label, def, o = {}) => num(path, label, 0, 1, def, { type: 'toggle', step: 1, fine: 1, ...o });
/** @param {string} path @param {string} label @param {any[]} options @param {any} def @param {Partial<ControlDef>} [o] */
const choice = (path, label, options, def, o = {}) => num(path, label, 0, options.length - 1, def, { type: 'choice', options, step: 1, fine: 1, ...o });

// The mixer's colours and grading's zones, as the record names them (engine/grade.js COLOURS, ZONES).
export const COLOURS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
export const ZONES = ['Shadows', 'Midtones', 'Highlights', 'Global'];
/** White balance modes, and the record's names for them (values.js WB). */
export const WB_MODES = ['shot', 'auto', 'custom', 'daylight', 'cloudy', 'shade', 'tungsten', 'fluorescent', 'flash'];
export const WB_NAMES = /** @type {Record<string, string>} */ ({ shot: 'As shot', auto: 'Auto', custom: 'Custom', daylight: 'Daylight', cloudy: 'Cloudy', shade: 'Shade', tungsten: 'Tungsten', fluorescent: 'Fluorescent', flash: 'Flash' });
/** The crop's aspect presets (§4.2 Crop tab); a custom ratio is stored as its text, e.g. '11:7'. */
export const ASPECTS = ['Original', 'Free', '1:1', '4:5', '5:4', '3:2', '2:3', '16:9', '65:24', '7:5'];

under('wb', 'color', 'White balance');
choice('wb.mode', 'White balance', WB_MODES, 'shot');
// Temp's range is what the white is made from (engine/dcp.js `neutralFor` holds kelvin to 2,000..15,000): a stored value
// outside it is held to it on load, which is how it has always rendered.
num('wb.temp', 'Temp', 2000, 15000, 5500, { unit: 'K', step: 50, fine: 10, legacy: 'Temp', xmp: 'Temperature', local: true });
num('wb.tint', 'Tint', -200, 200, 0, { legacy: 'Tint', xmp: 'Tint', local: true });

under('light', 'light', 'Exposure');
num('light.exposure', 'Exposure', -5, 5, 0, { unit: 'EV', step: 0.01, fine: 0.01, legacy: 'Exposure', xmp: 'Exposure2012', local: true });
for (const [k, L, x] of [['contrast', 'Contrast', 'Contrast2012'], ['highlights', 'Highlights', 'Highlights2012'], ['shadows', 'Shadows', 'Shadows2012'], ['whites', 'Whites', 'Whites2012'], ['blacks', 'Blacks', 'Blacks2012']]) num(`light.${k}`, L, -100, 100, 0, { legacy: L, xmp: x, local: true });
// Brightness (2026-12-02): the midtones lifted or lowered, white and black kept (engine graph/wgsl/extras.js `brighten`).
// Lightroom's own Brightness left with its 2010 process, so there is no crs: name to give it.
num('light.brightness', 'Brightness', -100, 100, 0);
choice('light.tonemap', 'Tone mapping', ['standard', 'agx'], 'standard');
num('light.agxPreserve', 'Highlight purity', 0, 100, 50, { unit: '%' });

under('presence', 'light', 'Presence');
for (const [k, L, x] of [['texture', 'Texture', 'Texture'], ['clarity', 'Clarity', 'Clarity2012'], ['dehaze', 'Dehaze', 'Dehaze']]) num(`presence.${k}`, L, -100, 100, 0, { legacy: L, xmp: x, local: true });
under('presence', 'color', 'Vibrance & Saturation');
num('presence.vibrance', 'Vibrance', -100, 100, 0, { legacy: 'Vibrance', xmp: 'Vibrance', local: true });
num('presence.saturation', 'Saturation', -100, 100, 0, { legacy: 'Saturation', xmp: 'Saturation', local: true });

// Levels (rgb only): input black/white points and output range in 0..255 codes, gamma as C1's midtone. `levels` is null until moved.
under('light', 'light', 'Levels');
num('levels.black', 'Black point', 0, 254, 0);
num('levels.gamma', 'Midtone', 0.1, 9.99, 1, { step: 0.01, fine: 0.01 });
num('levels.white', 'White point', 1, 255, 255);
num('levels.outBlack', 'Output black', 0, 254, 0);
num('levels.outWhite', 'Output white', 1, 255, 255);

under('color', 'color', 'Vibrance & Saturation');
num('color.chrome', 'Color Chrome', 0, 100, 0, { legacy: 'Chrome' });
num('color.chromeBlue', 'Chrome blue', 0, 100, 0, { legacy: 'Chrome Blue' });
under('color', 'color', 'Color editor');
for (const c of COLOURS) for (const [a, A, X] of [['h', 'Hue', 'Hue'], ['s', 'Sat', 'Saturation'], ['l', 'Lum', 'Luminance']]) num(`color.mixer.${c.toLowerCase()}.${a}`, `${c} ${X.toLowerCase()}`, -100, 100, 0, { legacy: `Mix ${c} ${A}`, xmp: `${X}Adjustment${c}` });
under('color', 'color', 'Black & white');   // (2026-12-02) Lightroom's B&W treatment and gray mixer: each colour's brightness in the grey
toggle('color.bw.on', 'Black & white', false, { xmp: 'ConvertToGrayscale' });
for (const c of COLOURS) num(`color.bw.mix.${c.toLowerCase()}`, c, -100, 100, 0, { xmp: `GrayMixer${c}` });
under('color', 'color', 'Skin tone');   // C1 Skin Tone: a picked skin colour moved and made even; `skin` is null until one is picked
num('color.skin.hue', 'Skin hue', -100, 100, 0);
num('color.skin.sat', 'Skin saturation', -100, 100, 0);
num('color.skin.lum', 'Skin lightness', -100, 100, 0);
num('color.skin.uniformity.hue', 'Hue uniformity', 0, 100, 0);
num('color.skin.uniformity.sat', 'Saturation uniformity', 0, 100, 0);
num('color.skin.uniformity.lum', 'Lightness uniformity', 0, 100, 0);
under('color', 'color', 'Color grading');
// Lightroom's names: shadows' and highlights' hue and saturation kept their split-toning names (xmp-read.js NUMBERS).
const ZX = /** @type {Record<string, string[]>} */ ({ Shadows: ['SplitToningShadowHue', 'SplitToningShadowSaturation', 'ColorGradeShadowLum'], Midtones: ['ColorGradeMidtoneHue', 'ColorGradeMidtoneSat', 'ColorGradeMidtoneLum'],
  Highlights: ['SplitToningHighlightHue', 'SplitToningHighlightSaturation', 'ColorGradeHighlightLum'], Global: ['ColorGradeGlobalHue', 'ColorGradeGlobalSat', 'ColorGradeGlobalLum'] });
for (const z of ZONES) {
  const p = `color.grading.${z.toLowerCase()}`;
  num(`${p}.h`, `${z} hue`, 0, 360, 0, { unit: '°', legacy: `Grade ${z} Hue`, xmp: ZX[z][0] });
  num(`${p}.s`, `${z} saturation`, 0, 100, 0, { legacy: `Grade ${z} Sat`, xmp: ZX[z][1] });
  num(`${p}.l`, `${z} luminance`, -100, 100, 0, { legacy: `Grade ${z} Lum`, xmp: ZX[z][2] });
}
num('color.grading.blending', 'Blending', 0, 100, 50, { legacy: 'Blending', xmp: 'ColorGradeBlending' });
num('color.grading.balance', 'Balance', -100, 100, 0, { legacy: 'Balance', xmp: 'SplitToningBalance' });
under('color', 'color', 'Calibration');   // Lightroom / darktable 5.0 RGB primaries & shadow tint (primaries.js, baked into 3D LUT)
num('color.calibration.shadowTint', 'Shadow tint', -100, 100, 0, { xmp: 'ShadowTint' });
num('color.calibration.redHue', 'Red primary hue', -100, 100, 0, { xmp: 'RedHue' });
num('color.calibration.redSat', 'Red primary sat', -100, 100, 0, { xmp: 'RedSaturation' });
num('color.calibration.greenHue', 'Green primary hue', -100, 100, 0, { xmp: 'GreenHue' });
num('color.calibration.greenSat', 'Green primary sat', -100, 100, 0, { xmp: 'GreenSaturation' });
num('color.calibration.blueHue', 'Blue primary hue', -100, 100, 0, { xmp: 'BlueHue' });
num('color.calibration.blueSat', 'Blue primary sat', -100, 100, 0, { xmp: 'BlueSaturation' });

under('sharpen', 'detail', 'Sharpening');
// Amount ran to 300 from 2026-12-02 to Process 5 (2026-12-11, the owner: "if 20 and 200 look about the same I don't know
// what the reason is to use it"): 0 to 100 now, the halo clamp that made them alike widening past 35 (deconv.js `wide`)
num('detail.sharpen.amount', 'Amount', 0, 100, 35, { legacy: 'Sharpening', xmp: 'Sharpness' });   // (Process 5: 0 none, 35 where a photo starts, 100 unmistakably sharp; engine sensor-photo.js `sharpOf`)
num('detail.sharpen.radius', 'Radius', 0.5, 3, 1, { step: 0.1, fine: 0.1, unit: 'px', legacy: 'Radius', xmp: 'SharpenRadius' });
num('detail.sharpen.detail', 'Detail', 0, 100, 25, { legacy: 'Detail', xmp: 'SharpenDetail' });
num('detail.sharpen.masking', 'Masking', 0, 100, 0, { xmp: 'SharpenEdgeMasking' });
under('noise', 'detail', 'Noise');
num('detail.noise.luma', 'Luminance', 0, 100, 25, { legacy: 'Noise', xmp: 'LuminanceSmoothing' });   // (nothing draws it since the wavelet denoiser went: it follows Noise, doc/legacy.js)
// Lightroom's Luminance Detail and Contrast (process 3: engine/denoise-wave.js): how hard the fine blur is, how much of the
// coarse levels' detail is kept
num('detail.noise.detail', 'Detail', 0, 100, 50, { xmp: 'LuminanceNoiseReductionDetail' });
num('detail.noise.contrast', 'Contrast', 0, 100, 0, { xmp: 'LuminanceNoiseReductionContrast' });
num('detail.noise.color', 'Color', 0, 100, 25, { legacy: 'Color noise', xmp: 'ColorNoiseReduction' });
// Method (2026-12-02): 'auto' lets Starfish draw where the device and Settings › Rendering run it, 'classic' keeps it off
// this photo (graph/nodes/sensor-photo.js `sceneProducer`); a stored 'starfish' reads as 'auto'. Starfish strength (process
// 3): what the network is told, apart from Luminance, which from process 3 drives the classic blur and wavelets only.
choice('detail.noise.method', 'Method', ['auto', 'classic', 'starfish'], 'auto');
// Hot pixels (2026-12-02): single sites far past their own colour's neighbours, held to them on the mosaic before either
// demosaic (engine/impulse.js, graph/nodes/raw.js); Auto by ISO, Strong at one noise spread
choice('detail.noise.hot', 'Hot pixels', ['off', 'auto', 'strong'], 'auto');
num('detail.noise.starfish', 'Noise', 0, 100, 25);   // (Process 5: 0 all the photo's grain, 100 Anvil alone; a photo starts by its ISO, 25 to 63: engine sensor-photo.js `grainOf`, `noiseStartAt`)
num('detail.noise.xd', 'XD Detail', 0, 100, 0);   // (Anvil's alone)
num('detail.noise.enhance', 'Enhance', 0, 100, 0);   // (Supercell's alone: the drawn layer's share, engine sensor-photo.js `drawnOf`)

under('optics', 'optics', 'Lens profile');
toggle('optics.profile', 'Lens profile', true, { xmp: 'LensProfileEnable' });
num('optics.distortion', 'Distortion', -100, 100, 0, { legacy: 'Distortion', xmp: 'LensManualDistortionAmount' });
num('optics.vignetting', 'Lens vignetting', -100, 100, 0, { legacy: 'Vignetting', xmp: 'VignetteAmount' });
toggle('optics.ca', 'Chromatic aberration', true, { xmp: 'AutoLateralCA' });
under('optics', 'optics', 'Defringe');
num('optics.defringe.amount', 'Purple amount', 0, 100, 0, { legacy: 'Defringe', xmp: 'DefringePurpleAmount' });
num('optics.defringe.purpleHue.0', 'Purple hue from', 0, 100, 30, { xmp: 'DefringePurpleHueLo' });
num('optics.defringe.purpleHue.1', 'Purple hue to', 0, 100, 70, { xmp: 'DefringePurpleHueHi' });
num('optics.defringe.greenAmount', 'Green amount', 0, 100, 0, { xmp: 'DefringeGreenAmount' });
num('optics.defringe.greenHue.0', 'Green hue from', 0, 100, 40, { xmp: 'DefringeGreenHueLo' });
num('optics.defringe.greenHue.1', 'Green hue to', 0, 100, 60, { xmp: 'DefringeGreenHueHi' });

under('geometry', 'crop', 'Crop');
choice('geometry.aspect', 'Aspect', ASPECTS, 'Original');
toggle('geometry.portrait', 'Portrait', false);
under('geometry', 'crop', 'Straighten');
num('geometry.angle', 'Straighten', -45, 45, 0, { unit: '°', step: 0.05, fine: 0.01, xmp: 'CropAngle' });
under('geometry', 'crop', 'Rotate & flip');
choice('geometry.quarter', 'Rotate', [0, 1, 2, 3], 0);
toggle('geometry.flipH', 'Flip horizontal', false);
toggle('geometry.flipV', 'Flip vertical', false);
under('geometry', 'crop', 'Keystone');
num('geometry.vertical', 'Vertical', -100, 100, 0, { xmp: 'PerspectiveVertical' });
num('geometry.horizontal', 'Horizontal', -100, 100, 0, { xmp: 'PerspectiveHorizontal' });
num('geometry.scale', 'Scale', -100, 100, 0, { xmp: 'PerspectiveScale' });
num('geometry.keystoneAspect', 'Aspect', -100, 100, 0, { xmp: 'PerspectiveAspect' });   // new (WP3, crop.js): absent in older Crops reads as 0

under('effects', 'effects', 'Vignette');
num('effects.vignette.amount', 'Amount', -100, 100, 0, { legacy: 'Vignette', xmp: 'PostCropVignetteAmount' });
num('effects.vignette.midpoint', 'Midpoint', 0, 100, 50, { xmp: 'PostCropVignetteMidpoint' });
num('effects.vignette.roundness', 'Roundness', -100, 100, 0, { xmp: 'PostCropVignetteRoundness' });
num('effects.vignette.feather', 'Feather', 0, 100, 50, { xmp: 'PostCropVignetteFeather' });
num('effects.vignette.highlights', 'Highlights', 0, 100, 0, { xmp: 'PostCropVignetteHighlightContrast' });
under('effects', 'effects', 'Grain');
num('effects.grain.amount', 'Amount', 0, 100, 0, { legacy: 'Grain', xmp: 'GrainAmount' });
num('effects.grain.size', 'Size', 0, 100, 25, { legacy: 'Grain size', xmp: 'GrainSize' });
num('effects.grain.roughness', 'Roughness', 0, 100, 50, { xmp: 'GrainFrequency' });
under('effects', 'effects', 'Halation');
num('effects.halation.amount', 'Amount', 0, 100, 0);
num('effects.halation.threshold', 'Threshold', 0, 100, 70);
num('effects.halation.radius', 'Radius', 0, 100, 40);
under('effects', 'effects', 'Bloom');
num('effects.bloom.amount', 'Amount', 0, 100, 0);
num('effects.bloom.threshold', 'Threshold', 0, 100, 75);
num('effects.bloom.radius', 'Radius', 0, 100, 45);

under('look', 'looks', 'Profiles');
num('look.profile', 'Profile', 0, 0, '', { type: 'text' });
num('look.amount', 'Amount', 0, 150, 100, { unit: '%', legacy: 'Amount' });
under('look', 'looks', 'LUTs');
num('look.lut.id', 'LUT', 0, 0, '', { type: 'text' });
num('look.lut.amount', 'LUT amount', 0, 150, 100, { unit: '%', legacy: 'Cube' });

/** The controls a layer has (`Layer.adjust`, §2.2 LocalAdjust), path relative to the layer. Ranges are the layer's
 * own: Exposure ±4 EV and Temp/Tint ±100 as engine/local.js reads them, not the photo's kelvin. */
export const LOCAL = /** @type {ControlDef[]} */ ([]);
const local = (/** @type {string} */ key, /** @type {string} */ label, /** @type {string} */ section, min = -100, max = 100, o = {}) => {
  const d = /** @type {ControlDef} */ ({ id: `layer.${key}`, path: `adjust.${key}`, label, group: 'layers', tab: 'layers', section, type: 'range', min, max, step: 1, def: 0, fine: 0.1, unit: '', local: true, ...o });
  d.format = formatter(d);
  LOCAL.push(d);
};
local('exposure', 'Exposure', 'Light', -4, 4, { unit: 'EV', step: 0.01, fine: 0.01, legacy: 'Exposure' });
for (const [k, L] of [['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'], ['blacks', 'Blacks']]) local(k, L, 'Light', -100, 100, { legacy: L });
for (const [k, L] of [['temp', 'Temp'], ['tint', 'Tint'], ['saturation', 'Saturation'], ['hue', 'Hue']]) local(k, L, 'Color', -100, 100, { legacy: L });
local('vibrance', 'Vibrance', 'Color');
local('grade.h', 'Grade hue', 'Color', 0, 360, { unit: '°' });
local('grade.s', 'Grade saturation', 'Color', 0, 100);
for (const [k, L] of [['texture', 'Texture'], ['clarity', 'Clarity'], ['dehaze', 'Dehaze'], ['sharpness', 'Sharpness']]) local(k, L, 'Effects', -100, 100, { legacy: L });
local('noise', 'Noise', 'Detail');

/** A layer's own settings and its mask's (§2.2), path relative to the layer; and a mask item's, relative to the item. */
export const LAYER = /** @type {ControlDef[]} */ ([]), ITEM = /** @type {ControlDef[]} */ ([]);
for (const [list, id, path, label, min, max, def, legacy] of /** @type {[ControlDef[], string, string, string, number, number, number, string?][]} */ ([
  [LAYER, 'layer.opacity', 'opacity', 'Opacity', 0, 100, 100], [LAYER, 'layer.feather', 'mask.feather', 'Feather', 0, 100, 0], [LAYER, 'layer.density', 'mask.density', 'Density', 0, 100, 100],
  [ITEM, 'item.amount', 'amount', 'Amount', 0, 100, 100, 'Amount'], [ITEM, 'item.feather', 'feather', 'Feather', 0, 100, 50, 'Feather'], [ITEM, 'item.range', 'range', 'Range', 0, 100, 30, 'Range'],
])) {
  const d = /** @type {ControlDef} */ ({ id, path, label, group: 'layers', tab: 'layers', section: list === LAYER ? 'Layer' : 'Mask', type: 'range', min, max, step: 1, def, fine: 0.1, unit: list === LAYER && path === 'opacity' ? '%' : '', local: true, legacy });
  d.format = formatter(d);
  list.push(d);
}
/** An advanced colour range's sliders (§2.2 ColorRange), relative to the range. */
export const RANGE = /** @type {ControlDef[]} */ ([]);
for (const [k, label, min, max, def] of /** @type {[string, string, number, number, number][]} */ ([['width', 'Hue range', 0, 100, 30], ['lWidth', 'Lightness range', 0, 100, 100], ['cWidth', 'Saturation range', 0, 100, 100], ['smooth', 'Smoothness', 0, 100, 50], ['h', 'Hue', -100, 100, 0], ['s', 'Saturation', -100, 100, 0], ['l', 'Lightness', -100, 100, 0]])) {
  const d = /** @type {ControlDef} */ ({ id: `range.${k}`, path: k, label, group: 'color', tab: 'color', section: 'Color editor', type: 'range', min, max, step: 1, def, fine: 0.1, unit: '', local: false });
  d.format = formatter(d);
  RANGE.push(d);
}

// Global controls a layer also has: marked `local` (the table above says how the layer's differ).
for (const d of CONTROLS) d.local = d.local && LOCAL.some((l) => l.path === `adjust.${d.path.split('.').pop()}`);

const byId = new Map([...CONTROLS, ...LOCAL, ...LAYER, ...ITEM, ...RANGE].map((d) => [d.id, d]));
const byLegacy = new Map(CONTROLS.filter((d) => d.legacy).map((d) => [/** @type {string} */ (d.legacy), d]));
/** A control by its id (global: its path, e.g. 'light.exposure'; layer: 'layer.exposure'; item: 'item.feather'). */
export const control = (/** @type {string} */ id) => byId.get(id) || null;
/** A global control by today's record name ('Exposure', 'Mix Red Hue', 'Grain size'). */
export const legacyControl = (/** @type {string} */ name) => byLegacy.get(name) || null;
/** The control that sets a path of an Edit, including inside a layer ('layers.L3.adjust.temp' → layer.temp),
 * an item ('layers.L3.mask.items.I1.feather' → item.feather) or a colour range. @param {string} path */
export function controlAt(path) {
  if (byId.has(path) && !path.startsWith('layer.') && !path.startsWith('item.') && !path.startsWith('range.')) return byId.get(path) || null;
  const s = path.split('.');
  if (s[0] === 'layers' && s.length >= 3) {
    if (s[2] === 'mask' && s[3] === 'items' && s.length >= 6) return ITEM.find((d) => d.path === s.slice(5).join('.')) || null;
    return [...LOCAL, ...LAYER].find((d) => d.path === s.slice(2).join('.')) || null;
  }
  if (s[0] === 'color' && s[1] === 'ranges' && s.length === 4) return RANGE.find((d) => d.path === s[3]) || null;
  return null;
}
/** A number held inside a control's range and on its step (a toggle or choice is returned as it is). @param {ControlDef} d @param {number} v */
export function clampTo(d, v) {
  if (d.type !== 'range' || typeof v !== 'number') return v;
  if (!Number.isFinite(v)) return d.def;
  return Math.min(d.max, Math.max(d.min, v));
}
/** The tabs of the sheet in order (§4.2) and each one's sections, in the order the table declares them. */
export const TABS = ['light', 'color', 'detail', 'effects', 'optics', 'crop', 'layers', 'retouch', 'looks'];
export function sections(/** @type {string} */ tab) { return [...new Set([...CONTROLS, ...LOCAL, ...LAYER, ...ITEM, ...RANGE].filter((d) => d.tab === tab).map((d) => d.section))]; }
