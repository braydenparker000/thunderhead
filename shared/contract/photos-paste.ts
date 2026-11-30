// The recipe's panels (from the old Photos app's Copy and paste, retired 2026-11-30 with its Worker route): kept
// only for the editor's XMP preset reader (frontend/lab/editor/app/xmp-read.js), which keeps a copy that
// tests/lab-editor-xmp-read.test.mjs checks against this. Each key belongs to one panel. Plain data with erasable
// types only.
import { RECIPE_CURVES } from './photos-recipe.ts';

export const PASTE_PANELS = ['light', 'color', 'effects', 'detail', 'optics', 'crop'] as const;
export type PastePanel = (typeof PASTE_PANELS)[number];

const HUES = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
/** Every recipe key, under the one panel that shows it. */
export const PANEL_KEYS: Record<PastePanel, readonly string[]> = {
  light: ['Exposure2012', 'Contrast2012', 'Highlights2012', 'Shadows2012', 'Whites2012', 'Blacks2012', ...RECIPE_CURVES],
  color: [
    'WhiteBalance',
    'Temperature',
    'Tint',
    'Vibrance',
    'Saturation',
    ...['Hue', 'Saturation', 'Luminance'].flatMap((p) => HUES.map((h) => `${p}Adjustment${h}`)),
    'SplitToningShadowHue',
    'SplitToningShadowSaturation',
    'ColorGradeShadowLum',
    'ColorGradeMidtoneHue',
    'ColorGradeMidtoneSat',
    'ColorGradeMidtoneLum',
    'SplitToningHighlightHue',
    'SplitToningHighlightSaturation',
    'ColorGradeHighlightLum',
    'ColorGradeBlending',
    'SplitToningBalance',
    'ConvertToGrayscale',
  ],
  effects: [
    'Texture',
    'Clarity2012',
    'Dehaze',
    'PostCropVignetteAmount',
    'PostCropVignetteMidpoint',
    'PostCropVignetteFeather',
    'PostCropVignetteRoundness',
    'GrainAmount',
    'GrainSize',
    'GrainFrequency',
  ],
  detail: [
    'Sharpness',
    'SharpenRadius',
    'SharpenDetail',
    'SharpenEdgeMasking',
    'LuminanceSmoothing',
    'LuminanceNoiseReductionDetail',
    'ColorNoiseReduction',
    'ColorNoiseReductionDetail',
  ],
  optics: ['AutoLateralCA', 'LensProfileEnable', 'LensManualDistortionAmount', 'VignetteAmount'],
  crop: [
    'CropTop',
    'CropLeft',
    'CropBottom',
    'CropRight',
    'CropAngle',
    'PerspectiveVertical',
    'PerspectiveHorizontal',
    'CropConstrainToWarp',
    'FlipHorizontal',
    'FlipVertical',
  ],
};
