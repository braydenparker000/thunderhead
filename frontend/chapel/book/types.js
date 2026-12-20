// @ts-check
// The Book of Hours' shared types (JSDoc only): the conversation's items and hits, and the contract between the
// conversation's orchestrator (chat/index.js), its kinds (chat/kinds/*.js) and the reply's parts (chat/parts/*.js).
// Item-local coordinates: y in pu from the item's top (its first baseline for text items), x in page pu.

// Each kind's further fields are declared beside the code that writes and draws them (the `...Fields` typedefs
// imported below) and joined here, so a part adds what it needs without editing this file; new hit kinds likewise
// (the `...Hit` typedefs joined into PageHit).

/**
 * An attachment shown directly on the Book of Hours page (photo plate, file docket slip, or voice memo waveform).
 * @typedef {{ id: string, name: string, type: string, bytes: number, seconds?: number, text?: string,
 *   thumb?: string, img?: CanvasImageSource | null, progress?: number, peaks?: number[],
 *   playing?: boolean, playFrac?: number } & import('./chat/parts/attachments.js').AttachmentFields} BookAttachment
 */
/** @typedef {{ lang?: string, text: string }} BookCode */
/** @typedef {{ ref: string, label: string }} BookCite */
/** @typedef {{ app: string, path: string, label: string }} BookChip */
/** @typedef {{ label: string, choice?: boolean }} BookFollow */
/** @typedef {{ kind: 'rubric', text: string } & import('./chat/kinds/rubric.js').RubricFields} RubricItem */
/** @typedef {{ kind: 'ask', id?: string, text: string, attachments?: BookAttachment[], why?: string, state?: string }
 *   & import('./chat/kinds/ask.js').AskFields} AskItem */
/**
 * A reply; `start` (ms, the page's clock) and `lps` (letters a second) make the pen write it as it arrives.
 * @typedef {{ kind: 'reply', id?: string, text: string, rawBody?: string, start?: number, lps?: number,
 *   attachments?: BookAttachment[], codeBlocks?: BookCode[], picks?: string[], blocks?: any[],
 *   cites?: BookCite[], chip?: BookChip, followups?: BookFollow[], using?: any[] }
 *   & import('./chat/parts/body.js').ReplyTextFields & import('./chat/parts/blocks.js').ReplyBlockFields
 *   & import('./chat/parts/apparatus.js').ReplyApparatusFields
 *   & import('./chat/parts/attachments.js').ReplyMediaFields} ReplyItem
 */
/**
 * @typedef {{ kind: 'thinking', start?: number, title?: string, note?: string,
 *   stop?: 'none' | 'button' | 'stopping', using?: { kind: string, label: string }[] }
 *   & import('./chat/kinds/thinking.js').ThinkingFields} ThinkingItem
 */
/**
 * @typedef {{ kind: 'note', id?: string, text: string, retryId?: string, reminder?: boolean,
 *   night?: boolean, undoId?: string, settings?: string } & import('./chat/kinds/note.js').NoteFields} NoteItem
 */
/** One turn of the page's conversation. @typedef {RubricItem | AskItem | ReplyItem | ThinkingItem | NoteItem} Item */
/**
 * An interactive hit region laid onto the recto page (page units).
 * @typedef {{ kind: 'photo', id: string, att: BookAttachment, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'file', id: string, name: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'memo', id: string, att: BookAttachment, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'pending-remove', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'about-clear', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'attach', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'voice', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'find', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'draft', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'otr-end', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'status', kindName: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'newest', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'stop', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'retry', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'undo', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'mind-settings', x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'chip', chip: BookChip, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'followup', text: string, replyId: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'cite', ref: string, label: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'code-copy', text: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'pick', id: string, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'block-open', block: any, x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'using', using: any[], x0: number, y0: number, x1: number, y1: number }
 *   | { kind: 'reply', id: string, rawBody: string, using?: any[], x0: number, y0: number, x1: number, y1: number }
 *   | import('./chat/parts/body.js').TextHit | import('./chat/parts/blocks.js').BlockHit
 *   | import('./chat/parts/apparatus.js').ApparatusHit | import('./chat/parts/attachments.js').MediaHit
 *   | import('./chat/kinds/note.js').NoteHit | import('./chat/kinds/thinking.js').WorkingHit
 *   | import('./writing.js').FootHit | import('./chat/index.js').PageHitMore} PageHit
 */

/**
 * What the conversation's painters know of the page they draw on: one object, passed to every kind and part.
 * - x0, x1: the text block (pu); now: the page's clock (ms); scale: canvas px per pu.
 * - topY, endY: the band the conversation shows in (page y: under the running head or the status line, and the
 *   line the newest words rest on); clip: the baselines drawn (page y).
 * - fade(y): the ink's opacity at page y. Painters take every opacity from it (today a fade per baseline at the
 *   band's two edges; a raster cache passes () => 1 and fades at composite time).
 * - photoCtx: the colour layer for photographs (null: they go on the ink layer).
 * - playingPick: the pick being previewed; find: the query (trimmed, lower case), the found item's index and which
 *   occurrence of the query within that item is the current one (n, from 0).
 * - state: the page's UI state (bookview's setPageState), one object namespaced by area (actions*, code*, chart*,
 *   memo*, find*, ...); {} until something sets it. A painter that reads a key puts it in its item's key.
 * - prefs: the owner's phone settings the page honours ('chat.reveal', 'chat.followups', 'chat.time_markers',
 *   'chat.placeholder', 'chat.mic', 'chat.enter_sends', 'chat.density', 'appearance.status', 'appearance.clock'), as
 *   th/pref.js stores them (strings; absent at the default); {} when none is given.
 * - motion: the phone asks for reduced motion (no pen, no breathing, no glide).
 * @typedef {{ x0: number, x1: number, now: number, scale: number, topY: number, endY: number,
 *   clip: [number, number], fade: (y: number) => number, photoCtx: CanvasRenderingContext2D | null,
 *   playingPick?: string, find: { q: string, item?: number, n?: number } | null, state: Record<string, any>,
 *   prefs: Record<string, any>, motion: boolean }} ChatEnv
 */

/**
 * A hit as a layout gives it: a PageHit in item-local coordinates, with the rules the page applies before it
 * counts (each optional; all given must hold). The orchestrator offsets it by the item's top on the page.
 * - span: left out while the item-local span [a, b] is wholly outside the band: a > clip[1] || b < clip[0];
 * - meets: kept only while the span [a, b] meets the band: a <= clip[1] && b >= clip[0];
 * - fadeAt, min: kept only while env.fade(fadeAt) > min;
 * - fadeAt, floor: left out while env.fade(fadeAt) <= floor;
 * - within: kept only while clip[0] <= within <= clip[1];
 * - clamp: y0 is raised to topY and y1 lowered to endY + 10, and the hit is kept only if then y1 > y0 + clamp;
 * - under: listed after every other hit of the page (the whole reply, under its own buttons).
 * span/meets and min/floor are each other's negation for numbers; both are kept because each is today's test for
 * its hit, and they differ for a NaN position (a hit with NaN corners catches every tap in bookview's hitTarget).
 * @typedef {PageHit & { span?: [number, number], meets?: [number, number], fadeAt?: number, min?: number,
 *   floor?: number, within?: number, clamp?: number, under?: boolean }} LocalHit
 */

/**
 * What a kind's layout gives for one item (item-local pu). Kinds add their own fields for their painter.
 * - h: the advance: the next item's top is this one's top + h (+ the next item's `before`);
 * - before: room above this item's top (rubrics: 8);
 * - height: the item's height as the page measures it (culling, the find wash, itemTops);
 * - last: the baseline the conversation rests on END_Y by when this item is the newest;
 * - padTop, padBottom: ink above y = 0 and below y = h (pu), for a raster of the item;
 * - hits: LocalHit[] in the order today's page lists them;
 * - key: changes whenever the item's pixels would (with the page's fades and find wash left out);
 * - live: its pixels change with env.now (pen, wet ink, breathing); until: env.now after which they stop changing.
 * @typedef {{ h: number, before?: number, height: number, last: number, padTop: number, padBottom: number,
 *   hits: LocalHit[], key: string, live?: boolean, until?: number }} ItemLayout
 */

/** Where an item stands: its index in the day, and its ordinal among items of its kind. @typedef {{ index: number,
 *   nth: number }} ItemAt */

/** What a painter reports: something still moves (redraw next frame), a photo went on the colour layer.
 * @typedef {{ busy?: boolean, photos?: boolean }} Painted */

/**
 * A kind of item: `layout` measures one item (no drawing; the same result for the same item, env and ordinal),
 * `paint` draws it with its top at page y `y0`.
 * @template {ItemLayout} [L=ItemLayout]
 * @typedef {{ layout(ctx: CanvasRenderingContext2D, item: Item, env: ChatEnv, at: ItemAt): L,
 *   paint(ctx: CanvasRenderingContext2D, item: Item, lay: L, env: ChatEnv, y0: number): Painted | undefined }} Kind
 */

/**
 * The reply's flow while its parts are laid out, in item-local pu: parts read it and move `y` on.
 * - y: where the next part starts; nth: the reply's ordinal among the day's replies (its initial's ground);
 * - reveal: characters the pen has written (undefined: all); done: the pen has finished (the parts below the text
 *   wait for it); textEnd: where the text ends; shownEnd: the lowest line written so far (the item's foot).
 * @typedef {{ y: number, nth: number, reveal?: number, done: boolean, textEnd: number, shownEnd: number }} ReplyFlow
 */

/**
 * What a part's layout gives (item-local pu, so the reply's painter offsets nothing). Parts add their own fields.
 * - hits: LocalHit[] in the order the page lists them; top, bottom: the item-local y of its highest and lowest ink
 *   (the reply turns them into padTop/padBottom); live, until: as an ItemLayout's.
 * @typedef {{ hits: LocalHit[], top?: number, bottom?: number, live?: boolean, until?: number }} PartLayout
 */

/**
 * A part of a reply: `layout` returns null when the reply has none of it; `paint` draws it with the item's top at
 * page y `y0`. `below`: laid out only once the pen is done, stacked under the text.
 * @template {PartLayout} [P=PartLayout]
 * @typedef {{ below?: boolean,
 *   layout(ctx: CanvasRenderingContext2D, item: ReplyItem, env: ChatEnv, flow: ReplyFlow): P | null,
 *   paint(ctx: CanvasRenderingContext2D, item: ReplyItem, part: P, env: ChatEnv, y0: number): Painted | undefined }} Part
 */

export {};
