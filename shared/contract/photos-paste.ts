// The recipe's panels (from the old Photos app's Copy and paste, retired 2026-11-30, with its Worker route):
// kept for the editor's XMP preset import (lab/editor/app/xmp.js, through frontend/apps/photos/). Each panel owns
// its keys, so a key the copy leaves out is that panel's default on the photo it lands on (pasting
// Light from a photo with no exposure change sets exposure back to as shot). Plain data with erasable
// types only.
import { canonicalRecipe, type PhotoRecipe, RECIPE_CURVES } from './photos-recipe.ts';

export const PASTE_PANELS = ['light', 'color', 'effects', 'detail', 'optics', 'crop'] as const;
export type PastePanel = (typeof PASTE_PANELS)[number];

export const PASTE_LIMITS = {
  /** Photos one paste (and one export from the shelf) takes. */
  photos: 20,
} as const;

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

/** The panel a key belongs to (undefined: not a recipe key). */
export const panelOf = (key: string): PastePanel | undefined => PASTE_PANELS.find((p) => PANEL_KEYS[p].includes(key));

/** `target` with the chosen panels' keys replaced by `copied`'s, canonical. */
export function pasteOnto(target: PhotoRecipe, panels: readonly PastePanel[], copied: PhotoRecipe): PhotoRecipe {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(target)) if (!panels.includes(panelOf(k) as PastePanel)) out[k] = v;
  for (const [k, v] of Object.entries(copied)) if (panels.includes(panelOf(k) as PastePanel)) out[k] = v;
  return canonicalRecipe(out as PhotoRecipe);
}
