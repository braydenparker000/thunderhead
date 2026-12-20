// @ts-check
// Taps on a reply's blocks (hours/taps/index.js): the inspector.

/** @typedef {import('../types.js').Taps} Taps */

/** @type {Taps} */
export const blocks = {
  'block-open': (hit, h) => void h.sheets.openBlockModal(hit.block),
};
