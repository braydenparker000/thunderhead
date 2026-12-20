// @ts-check
// Where a tap on the open Book of Hours goes (hours.js, on pointerup): the handlers by PageHit kind, each part's in
// its own file, and dispatch(), which keeps the order of precedence.
import { CATCH, inside, ROOM, tableEntryAt, WRITING } from '../../book.js';
import { apparatus } from './apparatus.js';
import { blocks } from './blocks.js';
import { core } from './core.js';
import { media } from './media.js';
import { reply } from './reply.js';

/** @typedef {import('../types.js').HoursContext} HoursContext */
/** @typedef {import('../types.js').Tap} Tap */
/** @typedef {import('../types.js').Taps} Taps */
/** @typedef {import('../types.js').TapHandler<any>} AnyHandler */

/** @type {Taps} */
export const TAPS = { ...core, ...reply, ...apparatus, ...blocks, ...media };

/** The foot's tools win on their fixed places, in this order. */
const TOOLS = /** @type {const} */ (['attach', 'voice', 'find']);
/** Asked only after the stamp, the seal and the writing line (step 2). */
const LATE = new Set(['draft', 'reply']);

/**
 * Answers a tap on the open book: (1) on this day's page, a target (the foot's tools first); (2) the stamp, the seal,
 * the writing line, the room, the plain page, a reply's actions, else blur; (3) the room, catchwords, a Table entry.
 * @param {Tap} tap @param {HoursContext} h
 */
export function dispatch(tap, h) {
  const { cx, cy, hit } = tap;
  const { view, page } = h;

  // 1. Explicit interactive targets on the open conversation page ALWAYS win before the 3D stamp bounding box
  if (hit?.page === 'recto' && page === 'R') {
    const target = view.hitTarget(hit.x, hit.y);
    const tool = TOOLS.find((k) => target?.kind === k || inside(hit, WRITING[k]));
    const kind = tool ?? target?.kind;
    const run = kind && !LATE.has(kind) ? /** @type {AnyHandler | undefined} */ (TAPS[kind]) : undefined;
    if (run) return void run(tool ? { kind: tool, ...WRITING[tool] } : target, h, tap);
  }

  // 2. Wax-seal stamp (3D surface or drawn fallback seal)
  if (page === 'R' && h.foot.stamp?.hit(cx, cy)) return void h.foot.seal();
  if (hit?.page === 'recto' && page === 'R') {
    const s = WRITING.seal;
    if (Math.hypot(hit.x - s.x, hit.y - s.y) < s.r) return void h.foot.seal();
    const target = view.hitTarget(hit.x, hit.y);
    if (target?.kind === 'draft' || (hit.y > WRITING.line.y0 && hit.x < WRITING.line.x1)) {
      return void TAPS.draft?.(target?.kind === 'draft' ? target : { kind: 'draft', ...WRITING.line }, h, tap);
    }
    if (inside(hit, ROOM.recto)) return void h.room();
    if (inside(hit, WRITING.plain)) return void h.plain();
    if (target?.kind === 'reply') return void TAPS.reply?.(target, h, tap);
    h.q.blur();
    return;
  }

  h.q.blur();
  if (!hit) return;
  const facing = (hit.page === 'table' && page === 'T') || (hit.page === 'verso' && page === 'L');
  if (facing && inside(hit, hit.page === 'verso' ? ROOM.verso : ROOM.recto)) return void h.room();
  if (hit.page === 'table' && page === 'T') {
    if (inside(hit, CATCH.table)) return h.turn('R');
    const entry = tableEntryAt(h.groups, hit.y, view.scrollOf('T'));
    if (entry?.id) h.thread(entry.id);
  } else if (hit.page === 'verso' && page === 'L' && inside(hit, CATCH.verso)) h.turn('R');
}
