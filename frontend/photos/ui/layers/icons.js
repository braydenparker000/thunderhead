// @ts-check
// The icons the Mask, Heal and Crop tabs draw: Photos' own family (ui/controls/glyphs.js), in currentColor, aria-hidden:
// the label is on the control.
import { glyph } from '../controls/glyphs.js';

/** An icon element. @param {string} name @param {number} [size] */
export const icon = (name, size = 20) => glyph(name, size, 'ly-i');
