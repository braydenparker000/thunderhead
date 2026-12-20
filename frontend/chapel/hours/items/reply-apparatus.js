// @ts-check
// What the Book of Hours writes after a reply's words (items/reply.js): cites, chip, choices or follow-ups, sources.

/** @typedef {import('../../book.js').BookCite} BookCite */
/** @typedef {import('../../book.js').BookChip} BookChip */
/** @typedef {import('../../book.js').BookFollow} BookFollow */

/** @typedef {import('./index.js').Msg} Msg */
/** @typedef {import('./index.js').ItemsOptions} ItemsOptions */

/** Cites (first 5), chip, on the newest reply choices (2-4) or else follow-ups (first 2), using (first 6).
 * @param {Msg} msg the message (its meta is `msg.mt`) @param {ItemsOptions} _o @param {boolean} newest
 * @returns {{ cites?: BookCite[], chip?: BookChip, followups?: BookFollow[], using?: any[] }} */
export function replyApparatus({ mt }, _o, newest) {
  const rawCites = Array.isArray(mt.cite?.citations) ? mt.cite.citations : [];
  const cites = rawCites
    .filter((/** @type {any} */ c) => c?.ref && c?.label)
    .slice(0, 5)
    .map((/** @type {any} */ c) => ({ ref: String(c.ref), label: String(c.label) }));
  const chip =
    mt.chip && typeof mt.chip.app === 'string' && typeof mt.chip.label === 'string'
      ? { app: mt.chip.app, path: String(mt.chip.path || ''), label: mt.chip.label }
      : undefined;

  /** @type {BookFollow[]} */
  let followups = [];
  if (newest) {
    const allBlocks = Array.isArray(mt.blocks) ? mt.blocks : [];
    const choiceOpts = allBlocks.find((/** @type {any} */ b) => b?.type === 'choice')?.options;
    const choices = Array.isArray(choiceOpts)
      ? choiceOpts
          .filter((/** @type {any} */ x) => typeof x === 'string' && x.trim())
          .slice(0, 4)
          .map((/** @type {string} */ x) => ({ label: x.trim().slice(0, 40), choice: true }))
      : [];
    const rawFollow = Array.isArray(mt.followups) ? mt.followups : [];
    followups =
      choices.length >= 2
        ? choices
        : rawFollow
            .filter((/** @type {any} */ f) => typeof f === 'string' && f.trim())
            .slice(0, 2)
            .map((/** @type {string} */ f) => ({ label: f.trim().slice(0, 60) }));
  }
  const using = Array.isArray(mt.using) && mt.using.length ? mt.using.slice(0, 6) : undefined;
  return {
    ...(cites.length ? { cites } : {}),
    ...(chip ? { chip } : {}),
    ...(followups.length ? { followups } : {}),
    ...(using ? { using } : {}),
  };
}
