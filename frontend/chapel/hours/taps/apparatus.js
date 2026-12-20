// @ts-check
// Taps on a reply's apparatus and the notes in red (hours/taps/index.js): chip, choice or follow-up, sources, Undo,
// Retry, "How I talk", and a reply's text (its actions; asked late, see LATE in index.js).

/** @typedef {import('../types.js').Taps} Taps */

/** @type {Taps} */
export const apparatus = {
  chip: (hit, h) => void h.current.ops?.chip(hit.chip),
  followup: (hit, h) => void h.current.ops?.send(hit.text, hit.replyId),
  using: (hit, h) => void h.sheets.openUsingSheet(hit.using),
  undo: (hit, h) => void h.current.ops?.undo(hit.id),
  retry: (hit, h) => void h.current.ops?.retry(hit.id),
  'mind-settings': () => {
    document.dispatchEvent(new CustomEvent('th:open', { detail: { name: 'mind' } }));
  },
  reply: (hit, h) => h.sheets.openReplySheet(hit),
};
