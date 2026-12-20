// @ts-check
// The lines the Book of Hours writes in red (items/index.js): cards, errors, home's lines, reminders.
import { plain } from './text.js';

/** @typedef {import('/th/chat/model.js').Shown} Shown */
/** @typedef {import('../../book.js').Item} Item */
/** @typedef {import('./index.js').Msg} Msg */

/** A system card (home lines / overnight / plans with Undo / voice-change card) as one note; null when empty.
 * @param {Shown} m @param {any} mt the message's meta @param {import('./index.js').ItemsOptions} _o
 * @returns {Item | null} */
export function cardNote(m, mt, _o) {
  const cardLines = Array.isArray(mt.lines) ? mt.lines : [{ text: m.body ?? '' }];
  const body = cardLines
    .map((/** @type {any} */ l) => String(l.text || '').trim())
    .filter(Boolean)
    .join('\n');
  if (!body) return null;
  const undoLine = cardLines.find((/** @type {any} */ l) => l?.undo && l?.ledger);
  return {
    kind: 'note',
    text: plain(body),
    ...(mt.night ? { night: true } : {}),
    ...(undoLine ? { undoId: String(undoLine.ledger) } : {}),
    ...(mt.settings === 'mind' ? { settings: 'mind' } : {}),
  };
}

/** Any other line (errors, home's lines, reminders).
 * @param {Msg} msg @param {import('./index.js').ItemsOptions} _o @returns {Item} */
export function noteItem({ m, mt, words }, _o) {
  return {
    kind: 'note',
    text: words,
    ...(m.author === 'system' && !m.local && mt.reminder ? { reminder: true } : {}),
  };
}
