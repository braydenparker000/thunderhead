// @ts-check
// The book's hands: the face and size each writes in, its ink, and how it wanders; the faces to load before drawing.
// The pages' faces: Hours Hand (Felipa: the book's hand, its replies and red notes), Hours Swash (the asker's),
// Hours Rubric and Hours Initials are renamed subsets (fonts/, each with its licence) of faces that reserve their
// names; EB Garamond writes the versicle, the pilcrows and the fleurons, Geist Mono the code.

/**
 * A hand: the face and size it writes in, its ink, and how it wanders: rot (degrees), slant and base (pu)
 * per word, drift (pu) of the line, weight (a heavier pen), lps (letters a second while writing).
 * @typedef {{ face: string, size: number, ink: string, weight?: number, rot?: number, slant?: number,
 *   base?: number, drift?: number, lps?: number }} Hand
 */
/** @type {Record<string, Hand>} */
export const HANDS = {
  body: {
    face: 'Hours Hand',
    size: 36.5,
    ink: 'iron',
    weight: 1,
    rot: 0.45,
    slant: 0.018,
    base: 0.45,
    drift: 0.9,
    lps: 22,
  },
  asker: {
    face: 'Hours Swash',
    size: 46,
    ink: 'blueblack',
    weight: 2,
    rot: 0.7,
    slant: 0.018,
    base: 0.7,
    drift: 1.2,
    lps: 26,
  },
  rubric: { face: 'Hours Rubric', size: 30, ink: 'red', rot: 0.25, slant: 0.008, base: 0.25, drift: 0.4 },
  head: { face: 'Hours Rubric', size: 32, ink: 'red', rot: 0.2, slant: 0.006, base: 0.2, drift: 0.3 },
  versicle: { face: 'EB Garamond', size: 44, ink: 'red', rot: 0.3 },
  pilcrow: { face: 'EB Garamond', size: 34, ink: 'blue', rot: 0.1 },
  pencil: { face: 'Hours Swash', size: 42, ink: 'pencil', rot: 0.4, base: 0.4 },
  red: { face: 'Hours Hand', size: 36.5, ink: 'red', weight: 1, rot: 0.45, slant: 0.018, base: 0.45, drift: 0.9 },
  italic: { face: 'Hours Hand', size: 32, ink: 'sepia', weight: 0.65, rot: 0.3, slant: 0.012, base: 0.3, drift: 0.5 },
  mono: { face: 'Geist Mono', size: 23, ink: 'sepia', rot: 0.05 },
  dot: { face: 'Hours Initials', size: 34, ink: 'iron' },
};

/** The hand of the notes that lead elsewhere: the plain page, foot tools, and the catchwords to this day. */
export const NOTE = { ...HANDS.red, size: 30, weight: 1.35 };

/** The faces the pages use: load them before drawing. */
export const FACES = ['Hours Hand', 'Hours Swash', 'Hours Rubric', 'Hours Initials', 'EB Garamond', 'Geist Mono'];

/** Resolves once every face is ready (or has failed: the pages then fall back to the browser's serif). */
export const loadFaces = () =>
  Promise.all(FACES.map((f) => document.fonts.load(`40px "${f}"`, '℣¶❧Aa').catch(() => []))).then(() => {});

/** The canvas font of a hand. @param {Hand} h */
export const fontOf = (h) => `${h.size}px "${h.face}", "EB Garamond", Georgia, serif`;
