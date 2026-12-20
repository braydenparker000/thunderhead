// @ts-check
// Taps on what is tipped in and on the mind at work (hours/taps/index.js): photo, file, memo, Stop.

/** @typedef {import('../types.js').Taps} Taps */

/** @type {Taps} */
export const media = {
  photo: (hit, h) => {
    h.q.blur();
    void h.loadShow().then((m) => m?.openPhoto(hit.att));
  },
  file: (hit, h) => {
    h.q.blur();
    void h.loadShow().then((m) => m?.save(hit.id, hit.name));
  },
  memo: (hit, h) => {
    h.q.blur();
    void h.media.toggleMemo(hit.att);
  },
  stop: (_, h) => void h.current.ops?.stop(),
};
