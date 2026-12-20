// @ts-check
// The kinds of item the conversation knows, by `item.kind`. A new kind is a new file here and one line below.

import { ask } from './ask.js';
import { note } from './note.js';
import { reply } from './reply.js';
import { rubric } from './rubric.js';
import { thinking } from './thinking.js';

/** @typedef {import('../../types.js').Item} Item */
/** @typedef {import('../../types.js').Kind<any>} AnyKind */

/** @type {Record<string, AnyKind>} */
export const KINDS = { rubric, ask, reply, note, thinking };

/** Any other kind: laid out as a working line, and drawn as nothing (only the find wash can mark it).
 * @type {AnyKind} */
export const unknown = {
  layout(ctx, item, env, at) {
    const lay = thinking.layout(ctx, item, env, at);
    lay.hits = [];
    lay.live = false;
    lay.until = undefined;
    return lay;
  },
  paint: () => undefined,
};

/** The kind that lays out and paints an item. @param {Item} item @returns {AnyKind} */
export const kindOf = (item) => (Object.hasOwn(KINDS, item.kind) ? KINDS[item.kind] : unknown);
