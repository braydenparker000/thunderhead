// @ts-check
// A reply as the Book of Hours writes it (items/index.js): words, pace, code, picks, attachments; then its blocks
// (reply-blocks.js) and apparatus (reply-apparatus.js), in that order.
import { replyApparatus } from './reply-apparatus.js';
import { replyBlocks } from './reply-blocks.js';

/** @typedef {import('../../book.js').Item} Item */
/** @typedef {import('./index.js').Msg} Msg */
/** @typedef {import('./index.js').ItemsOptions} ItemsOptions */

const LPS = 22;

/** @param {Msg} msg @param {ItemsOptions} o @param {boolean} newest the newest reply (only progress after it)
 * @returns {Extract<Item, { kind: 'reply' }>} */
export function replyItem({ m, mt, words, parts, attachments }, o, newest) {
  const start = o.starts?.get(m.id);
  const rawBody = m.body ?? '';
  return {
    kind: 'reply',
    text: words || (parts?.codeBlocks.length ? 'Code:' : ' '),
    ...(m.id ? { id: m.id } : {}),
    ...(rawBody && rawBody !== words ? { rawBody } : {}),
    ...(start != null ? { start, lps: Math.max(LPS, words.length / 10) } : {}),
    ...(attachments ? { attachments } : {}),
    ...(parts?.codeBlocks.length ? { codeBlocks: parts.codeBlocks } : {}),
    ...(parts?.picks.length ? { picks: parts.picks } : {}),
    ...replyBlocks({ m, mt, words, parts, attachments }, o, newest),
    ...replyApparatus({ m, mt, words, parts, attachments }, o, newest),
  };
}
