// @ts-check
// The conversation as this day's page of the Book of Hours writes it (hours.js): itemsFrom walks th/chat's shown
// messages, writes each hour's rubric (rubric.js) and has each line made by its kind's builder: ask.js, reply.js
// (with reply-blocks.js and reply-apparatus.js), note.js, and working.js after the last. Pure: no DOM.
import { askItems } from './ask.js';
import { normalizeAttachment } from './attachments.js';
import { cardNote, noteItem } from './note.js';
import { replyItem } from './reply.js';
import { hourRubrics } from './rubric.js';
import { extractReplyParts, plain } from './text.js';
import { workingItem } from './working.js';

export { normalizeAttachment } from './attachments.js';
export { extractReplyParts, plain, studyCitePath } from './text.js';

/** @typedef {import('/th/chat/model.js').Shown} Shown */
/** @typedef {import('../../book.js').Item} Item */
/** @typedef {import('../../book.js').BookAttachment} BookAttachment */
/**
 * The normal chat's own functions, handed in so the book writes what the normal chat writes and itemsFrom stays pure
 * (hours.js loads them; tests and the preview harness pass their own).
 * @typedef {{ parse: typeof import('/th/chat/rich.js').parse, label: typeof import('/th/chat/model.js').label,
 *   citeHref: typeof import('/th/chat/model.js').citeHref, usable: typeof import('/th/chat/using.js').usable,
 *   chip: typeof import('/th/chat/using.js').chip, tapFor: typeof import('/th/chat/using.js').tapFor,
 *   meta: typeof import('/th/chat/model.js').meta, revealMs: typeof import('/th/chat/model.js').revealMs }} Lib
 */
/**
 * What itemsFrom knows beyond the messages. Every field is optional: without `lib` a builder falls back to what it
 * can do alone (plain text), so tests can pass only what they need.
 * - starts: when each fresh reply began to be written (the page's clock, ms); waiting, since: the message waiting
 *   for a reply and since when (the page's clock); work, why: th/chat's working card and why-line (current.work, .why);
 * - slot: 'unconnected' while the mind is not connected yet (current.slot); cards: the normal chat's fallback cards
 *   (current.cards);
 * - now: the phone's wall clock (epoch ms) for th/chat/model.js meta() and the like;
 * - lib: the normal chat's own functions (Lib); prefs: the settings the book honours (hours.js PREFS: switches as
 *   booleans, the rest as stored; absent at the default); motion: the phone asks for reduced motion.
 * @typedef {{ starts?: Map<string, number>, waiting?: Shown | null, since?: number,
 *   work?: { title?: string, note?: string, stop?: 'none' | 'button' | 'stopping', using?: { kind: string, label: string }[] } | null,
 *   why?: { id: string, text: string } | null, slot?: 'none' | 'unconnected',
 *   cards?: { text: string, kind: string }[], now?: number, lib?: Lib, prefs?: Record<string, string | boolean>,
 *   motion?: boolean }} ItemsOptions
 */
/**
 * A message as the builders take it: its meta (`{}` for a local one), attachments, words and (a reply) its parts.
 * @typedef {{ m: Shown, mt: any, attachments: BookAttachment[] | undefined, words: string,
 *   parts: ReturnType<typeof extractReplyParts> | null }} Msg
 */

const REPLIES = new Set(['text', 'question', 'card', 'voice']);

/**
 * The conversation as the book writes it: an hour's rubric before the first line of each hour; the owner's words
 * (and inline attachments / wait reasons); the mind's replies with their gilded initial, code boxes, structured
 * blocks, citations, chips, choices/follow-ups, and sources; system cards & reminders; and the working status + Stop.
 * @param {Shown[]} shown
 * @param {ItemsOptions} [o]
 * @returns {Item[]}
 */
export function itemsFrom(shown, o = {}) {
  /** @type {Item[]} */
  const items = [];
  const rubric = hourRubrics();
  const latestReply = shown.findLast((m) => m.author === 'mind' && m.kind !== 'progress' && m.kind !== 'error');
  const lastMsg = shown[shown.length - 1];
  const latestIsLast =
    latestReply &&
    lastMsg &&
    (latestReply.id === lastMsg.id || (lastMsg.author === 'mind' && lastMsg.kind === 'progress'));
  /** @param {Shown} m */
  const hour = (m) => {
    const r = rubric(m.created_at);
    if (r) items.push(r);
  };

  for (const m of shown) {
    if (m.author === 'mind' && m.kind === 'progress') continue;
    const rawFiles = m.local ? (m.files ?? []) : (m.attachments ?? []);
    const attachments = rawFiles.length ? rawFiles.map(normalizeAttachment) : undefined;
    const mt = !m.local && m.meta && typeof m.meta === 'object' ? /** @type {any} */ (m.meta) : {};

    // System card (home lines / overnight / plans with Undo / voice-change card)
    if (m.author === 'system' && m.kind === /** @type {any} */ ('card')) {
      const note = cardNote(m, mt, o);
      if (!note) continue;
      hour(m);
      items.push(note);
      continue;
    }

    const isReply =
      (m.author === 'mind' || m.author === 'muse') &&
      m.kind !== 'error' &&
      (REPLIES.has(m.kind) || m.author === 'muse');
    const parts = isReply && m.author !== 'muse' ? extractReplyParts(m.body ?? '') : null;
    const words = m.author === 'owner' ? (m.body?.trim() ?? '') : parts ? parts.text : plain(m.body ?? '');
    if (
      !words &&
      !attachments?.length &&
      !parts?.codeBlocks.length &&
      !parts?.picks.length &&
      !Array.isArray(mt.blocks)
    ) {
      continue;
    }
    hour(m);

    /** @type {Msg} */
    const msg = { m, mt, attachments, words, parts };
    if (m.author === 'owner') items.push(...askItems(msg, o));
    else if (isReply) items.push(replyItem(msg, o, Boolean(latestIsLast && latestReply?.id === m.id)));
    else items.push(noteItem(msg, o));
  }
  if (o.waiting) items.push(workingItem(o));
  return items;
}
