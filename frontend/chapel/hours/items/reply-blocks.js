// @ts-check
// A reply's blocks as the Book of Hours draws them (items/reply.js); a choice is apparatus (reply-apparatus.js).

/** @typedef {import('./index.js').Msg} Msg */
/** @typedef {import('./index.js').ItemsOptions} ItemsOptions */

/** The first four blocks.
 * @param {Msg} msg the message (its meta is `msg.mt`) @param {ItemsOptions} _o @param {boolean} _newest
 * @returns {{ blocks?: any[] }} */
export function replyBlocks({ mt }, _o, _newest) {
  const allBlocks = Array.isArray(mt.blocks) ? mt.blocks : [];
  const blocks = allBlocks.filter((/** @type {any} */ b) => b?.type && b.type !== 'choice').slice(0, 4);
  return blocks.length ? { blocks } : {};
}
