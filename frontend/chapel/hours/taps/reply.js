// @ts-check
// Taps on a reply's text (hours/taps/index.js): a citation opens Study, code copies, a music pick previews.
import { studyCitePath } from '../items/text.js';

/** @typedef {import('../types.js').Taps} Taps */

/** @type {Taps} */
export const reply = {
  cite: (hit, h) => {
    const path = studyCitePath(hit.ref);
    if (path) {
      if (h.current.ops?.chip) void h.current.ops.chip({ app: 'study', path, label: hit.label });
      else location.assign(path);
    }
  },
  'code-copy': (hit, h) => {
    void navigator.clipboard?.writeText(hit.text).then(
      () => h.notify('Copied'),
      () => h.notify("Couldn't copy code."),
    );
  },
  pick: (hit, h) => void h.media.togglePick(hit.id),
};
