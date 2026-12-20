// @ts-check
// The inks: what each does to the paper under it (the ink canvas is multiplied over the rendered paper, so these
// are measured from round 3's pages), the grounds and gold of the illumination, colour helpers, and the small seeded
// generator that gives the same words the same hand every time they are drawn.

/** @typedef {[number, number, number]} RGB */
/** @typedef {{ dense: RGB, thin: RGB, wet: RGB }} Ink */
/** @type {Record<string, Ink>} */
export const INKS = {
  iron: { dense: [0.21, 0.17, 0.13], thin: [0.5, 0.39, 0.27], wet: [0.62, 0.68, 0.98] },
  blueblack: { dense: [0.18, 0.19, 0.26], thin: [0.44, 0.46, 0.57], wet: [0.78, 0.82, 1] },
  red: { dense: [0.55, 0.12, 0.09], thin: [0.74, 0.37, 0.28], wet: [0.86, 0.76, 0.76] },
  blue: { dense: [0.17, 0.27, 0.66], thin: [0.42, 0.52, 0.8], wet: [0.88, 0.92, 1] },
  sepia: { dense: [0.42, 0.31, 0.2], thin: [0.55, 0.43, 0.3], wet: [0.74, 0.77, 0.95] },
  pencil: { dense: [0.7, 0.69, 0.68], thin: [0.78, 0.77, 0.76], wet: [1, 1, 1] },
};

/** The grounds of the gilded initials, and the colour of the little marks in their counters. */
export const GROUNDS = {
  blue: { ground: /** @type {RGB} */ ([0.17, 0.3, 0.8]), counter: /** @type {RGB} */ ([0.78, 0.37, 0.45]) },
  rose: { ground: /** @type {RGB} */ ([0.74, 0.36, 0.5]), counter: /** @type {RGB} */ ([0.19, 0.31, 0.78]) },
};
export const GOLD_HI = [0.98, 0.9, 0.62];
export const GOLD_MID = [0.8, 0.65, 0.31];
export const GOLD_LO = [0.5, 0.38, 0.15];
export const OUTLINE = [0.22, 0.18, 0.15];

/** @param {number[]} c @param {number} [a] */
export const css = (c, a = 1) =>
  `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
/** @param {number[]} a @param {number[]} b @param {number} t @returns {RGB} */
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A small generator: the same words get the same hand every time they are drawn. @param {string} s */
export function seeded(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Roughly normal, mean 0 and deviation 1. @param {() => number} r */
export const gauss = (r) => (r() + r() + r() - 1.5) * 2;
