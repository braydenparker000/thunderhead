// @ts-check
// The conversation on the recto. Lays the day's items out one under another (each by its kind, kinds/index.js),
// scrolls them so the newest rests on the end line, paints those in view with the page's fades, gathers their taps
// (item-local hits offset to the page, kept by today's rules), then draws the head over them.
import { END_Y, LEAD, PAGE, RECTO, SCROLL_TOP } from '../geometry.js';
import { blank } from '../text.js';
import { paintFind } from './find.js';
import { paintHead, STATUS } from './head.js';
import { kindOf } from './kinds/index.js';
import { paintNewest } from './newest.js';

/** @typedef {import('../types.js').Item} Item */
/** @typedef {import('../types.js').ChatEnv} ChatEnv */
/** @typedef {import('../types.js').ItemLayout} ItemLayout */
/** @typedef {import('../types.js').LocalHit} LocalHit */
/** @typedef {import('../types.js').PageHit} PageHit */
/** An item laid out: its top in the day (pu from the first item's top), its height, and its kind's layout.
 * @typedef {{ item: Item, index: number, y: number, height: number, lay: any }} ChatEntry */
/**
 * The page the conversation is drawn on.
 * @typedef {{ date: Date, items: Item[], scroll?: number, now?: number, endY?: number,
 *   otr?: boolean, status?: { kind: string, text: string } | null, find?: string, findIndex?: number,
 *   findN?: number, playingPick?: string, state?: Record<string, any>, prefs?: Record<string, any>,
 *   motion?: boolean }} ChatPage
 */
/** Hit kinds the page's own pipeline adds (none yet). @typedef {never} PageHitMore */

/** Lines rising into the running head fade, each by its own baseline (over some three lines); lines sinking past
 * the newest fade too. @param {number} y @param {number} [endY] @param {number} [topY] */
export function chatFade(y, endY = END_Y, topY = SCROLL_TOP) {
  const top = Math.min(1, Math.max(0, (y - topY - 8) / 150)) ** 1.35;
  const bottom = Math.min(1, Math.max(0, (endY + 50 - y) / 40));
  return top * bottom;
}

/** What the painters know of a page (see ChatEnv in types.js).
 * @param {CanvasRenderingContext2D} ctx @param {Partial<ChatPage>} [page]
 * @param {CanvasRenderingContext2D | null} [photoCtx] @returns {ChatEnv} */
export function chatEnv(ctx, page = {}, photoCtx = null) {
  const now = page.now ?? 0;
  const endY = page.endY ?? END_Y;
  // with a status line the conversation starts under it
  const topY = page.status ? Math.max(SCROLL_TOP, STATUS.y + STATUS.h + 14) : SCROLL_TOP;
  const q = (page.find ?? '').trim().toLowerCase();
  return {
    x0: RECTO.x0,
    x1: RECTO.x1,
    now,
    scale: ctx.canvas ? ctx.canvas.width / PAGE.W : 1,
    topY,
    endY,
    clip: [topY - 30, endY + 50],
    fade: (yy) => chatFade(yy, endY, topY),
    photoCtx,
    playingPick: page.playingPick,
    find: q ? { q, item: page.findIndex, n: page.findN ?? 0 } : null,
    state: page.state ?? {},
    prefs: page.prefs ?? {},
    motion: Boolean(page.motion),
  };
}

/**
 * Lays the conversation out from the first item's top: each item's top and height, and the baseline the newest item
 * rests by (`height`, from the first item's top).
 * @param {CanvasRenderingContext2D} ctx @param {Item[]} items @param {number} [now] @param {ChatEnv} [env]
 * @returns {{ at: ChatEntry[], height: number }}
 */
export function layoutChat(ctx, items, now = Number.POSITIVE_INFINITY, env = chatEnv(ctx, { now })) {
  /** @type {ChatEntry[]} */
  const at = [];
  /** @type {Map<string, number>} */
  const counts = new Map();
  let y = 0;
  let last = 0;
  for (const [index, item] of items.entries()) {
    const nth = counts.get(item.kind) ?? 0;
    counts.set(item.kind, nth + 1);
    /** @type {ItemLayout} */
    const lay = kindOf(item).layout(ctx, item, env, { index, nth });
    y += lay.before ?? 0;
    at.push({ item, index, y, height: lay.height, lay });
    last = y + lay.last;
    y += lay.h;
  }
  return { at, height: last };
}

/** Offsets an item's hits to the page (its top at page y `yb`) and keeps those its rules allow, in order: the
 * whole-reply hits (`under`) go to their own list. @param {LocalHit[]} hits @param {number} yb @param {ChatEnv} env
 * @param {PageHit[]} actions @param {PageHit[]} under */
export function placeHits(hits, yb, env, actions, under) {
  const { clip } = env;
  for (const h of hits) {
    const { span, meets, fadeAt, min, floor, within, clamp, under: below, ...hit } = h;
    if (span && (yb + span[0] > clip[1] || yb + span[1] < clip[0])) continue;
    if (meets && !(yb + meets[0] <= clip[1] && yb + meets[1] >= clip[0])) continue;
    if (fadeAt !== undefined) {
      const a = env.fade(yb + fadeAt);
      if (floor !== undefined ? a <= floor : !(a > (min ?? 0))) continue;
    }
    if (within !== undefined && !(yb + within >= clip[0] && yb + within <= clip[1])) continue;
    let y0 = yb + hit.y0;
    let y1 = yb + hit.y1;
    if (clamp !== undefined) {
      y0 = Math.max(env.topY, y0);
      y1 = Math.min(env.endY + 10, y1);
      if (!(y1 > y0 + clamp)) continue;
    }
    (below ? under : actions).push(/** @type {PageHit} */ ({ ...hit, y0, y1 }));
  }
}

/** Draws ONLY the running head and scrolled conversation into `ctx` (and tipped-in photos into `photoCtx`),
 * returning layout height, busy flag, hit boxes, and item offsets. Used by bookview.js to cache the chat bitmap.
 * @param {CanvasRenderingContext2D} ctx @param {ChatPage} page
 * @param {CanvasRenderingContext2D | null} [photoCtx]
 * @returns {{ busy: boolean, height: number, hits: PageHit[], hasPhotos: boolean,
 *   itemTops: { index: number, y: number, height: number }[] }} */
export function drawChatBody(ctx, page, photoCtx = null) {
  blank(ctx);
  if (photoCtx) blank(photoCtx);
  const env = chatEnv(ctx, page, photoCtx);
  const { clip } = env;
  const lay = layoutChat(ctx, page.items, env.now, env);
  const y0 = env.endY - lay.height + (page.scroll ?? 0);
  /** @type {PageHit[]} */
  const actionHits = [];
  /** @type {PageHit[]} */
  const replyHits = [];
  let busy = false;
  let hasPhotos = false;
  const itemTops = lay.at.map((e) => ({ index: e.index, y: e.y, height: e.height }));
  for (const entry of lay.at) {
    const yb = y0 + entry.y;
    if (yb > clip[1] + LEAD || yb + entry.height + LEAD < clip[0]) continue;
    paintFind(ctx, entry, env, yb);
    const r = kindOf(entry.item).paint(ctx, entry.item, entry.lay, env, yb);
    if (r?.busy) busy = true;
    if (r?.photos) hasPhotos = true;
    placeHits(entry.lay.hits, yb, env, actionHits, replyHits);
  }
  /** @type {PageHit[]} */
  const topHits = [];
  const newest = paintNewest(ctx, env, page.scroll ?? 0);
  if (newest) topHits.push(newest);
  topHits.push(...paintHead(ctx, page, env));
  return { busy, height: lay.height, hits: [...topHits, ...actionHits, ...replyHits], hasPhotos, itemTops };
}
