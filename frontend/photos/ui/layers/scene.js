// @ts-check
// The pictures on the mask tiles and in the masks' list (docs/design/EDITOR.md "Photos' own drawings"): one black and
// white landscape, 3:2 as a frame of film is, with a hiker in it; what a mask of that kind selects is printed in red,
// as the mask itself is over the photo. The same picture each time, so the red is all that changes, and it says what
// Sky, Background or Radial does before a word is read. The parts of a person are the same thing nearer: a bust, an
// eye, a mouth.
/** The pictures in the order of the sheet, four across (ui/layers/scenes.webp, made by scripts/photos-scenes/render.py). */
export const KINDS = [
  ...['subject', 'sky', 'people', 'background'],
  ...['object', 'brush', 'linear', 'radial'],
  ...['luma', 'color', 'all', 'paste'],
  ...['hair', 'skin', 'face', 'body'],
  ...['clothes', 'brows', 'eyes', 'iris'],
  ...['sclera', 'lips', 'teeth'],
];
const ROWS = Math.ceil(KINDS.length / 4);

/** The picture of a kind of mask (model.js KINDS, the networks' kinds, or `paste`). @param {string} kind @returns {HTMLElement} */
export function scene(kind) {
  const i = Math.max(0, KINDS.indexOf(kind)),
    e = document.createElement('span');
  e.className = 'ly-scene';
  e.setAttribute('aria-hidden', 'true');
  e.style.backgroundPosition = `${((i % 4) * 100) / 3}% ${(Math.floor(i / 4) * 100) / (ROWS - 1)}%`;
  return e;
}
