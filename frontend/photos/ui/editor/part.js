// @ts-check
// What a part of the photo answers to (drag on the photo: target.js): the tone control its brightness belongs to, and the
// mixer's bands its colour lies between. Pure arithmetic, no page (tests/photos-target.test.mjs).

/** The colour each mixer band stands for (hue in degrees): its rows' tracks are drawn in it. */
export const BAND_HUE = /** @type {Record<string, number>} */ ({ red: 0, orange: 30, yellow: 55, green: 120, aqua: 180, blue: 220, purple: 275, magenta: 320 });
/** The tone control a brightness belongs to (0 black .. 1 white, as shown). @param {number} l */
export const toneAt = (l) => (l < 0.1 ? 'light.blacks' : l < 0.36 ? 'light.shadows' : l < 0.62 ? 'light.brightness' : l < 0.88 ? 'light.highlights' : 'light.whites');
/** The colour bands a colour is made of, and how much of each (1 in all): the two its hue stands between. None for a grey.
 * @param {number[]} rgb 0..1 @returns {[string, number][]} */
export function bandsAt([r, g, b]) {
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), c = hi - lo;
  if (c < 0.03) return [];
  const hue = ((hi === r ? ((g - b) / c) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4) * 60 + 360) % 360;
  const at = Object.entries(BAND_HUE).sort((x, y) => x[1] - y[1]);
  for (let i = 0; i < at.length; i++) {
    const [name, from] = at[i], [next, to0] = at[(i + 1) % at.length], to = to0 <= from ? to0 + 360 : to0, q = hue < from ? hue + 360 : hue;
    if (q < from || q >= to) continue;
    const k = (q - from) / (to - from);
    return /** @type {[string, number][]} */ ([[name, 1 - k], [next, k]]).filter(([, w]) => w > 0.12).sort((x, y) => y[1] - x[1]);
  }
  return [];
}
