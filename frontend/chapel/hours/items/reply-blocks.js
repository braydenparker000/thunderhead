// @ts-check
// A reply's blocks as the Book of Hours draws them (items/reply.js); a choice is apparatus (reply-apparatus.js).

/** The first four blocks. @param {any} mt the message's meta @returns {{ blocks?: any[] }} */
export function replyBlocks(mt) {
  const allBlocks = Array.isArray(mt.blocks) ? mt.blocks : [];
  const blocks = allBlocks.filter((/** @type {any} */ b) => b?.type && b.type !== 'choice').slice(0, 4);
  return blocks.length ? { blocks } : {};
}
