// @ts-check
// The owner's words as the Book of Hours writes them (items/index.js).

/** @typedef {import('../../book.js').Item} Item */
/** @typedef {import('./index.js').Msg} Msg */
/** @typedef {import('./index.js').ItemsOptions} ItemsOptions */

/** The owner's words (attachments, wait reason, queued); a failed send adds "Not sent." (retry).
 * @param {Msg} msg @param {ItemsOptions} o @returns {Item[]} */
export function askItems({ m, words, attachments }, o) {
  const any = /** @type {any} */ (m);
  const why = o.why?.id === m.id ? o.why.text : undefined;
  const queued = m.local && any.state === 'queued' ? 'queued' : undefined;
  /** @type {Item[]} */
  const out = [
    {
      kind: 'ask',
      text: words,
      ...(attachments ? { attachments } : {}),
      ...(why ? { why } : {}),
      ...(queued ? { state: queued } : {}),
    },
  ];
  if (m.local && any.state === 'failed') {
    out.push({ kind: 'note', text: 'Not sent.', retryId: m.id });
  }
  return out;
}
