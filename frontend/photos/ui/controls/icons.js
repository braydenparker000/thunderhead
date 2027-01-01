// @ts-check
// The icons the editor's tools draw: Photos' own family (glyphs.js), each in currentColor with its second tone in
// `.gl-b`, aria-hidden: the label is on the control.
import { glyph } from './glyphs.js';

/** An icon as an inline SVG element. @param {string} name @param {number} [size] */
export const icon = (name, size = 22) => glyph(name, size, 't2-i');
