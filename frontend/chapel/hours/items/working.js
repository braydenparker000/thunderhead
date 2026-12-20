// @ts-check
// The mind at work, as the Book of Hours shows it after the last line (items/index.js).

/** @typedef {import('../../book.js').Item} Item */
/** @typedef {import('./index.js').ItemsOptions} ItemsOptions */

/** While a message is awaited: from `o.since`, with the working card's title, note, Stop and using.
 * @param {ItemsOptions} o @returns {Item} */
export function workingItem(o) {
  const w = o.work;
  return {
    kind: 'thinking',
    start: o.since ?? 0,
    ...(w?.title ? { title: w.title } : {}),
    ...(w?.note ? { note: w.note } : {}),
    ...(w?.stop && w.stop !== 'none' ? { stop: w.stop } : {}),
    ...(w?.using?.length ? { using: w.using } : {}),
  };
}
