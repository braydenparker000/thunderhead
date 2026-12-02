// @ts-check
// `motion.route(from, to, sharedEl?)` (docs/design/EDITOR-ARCHITECTURE.md §3.5, §7.2): the one call other packages make
// about a change of screen. The router and the shell's host (ui/shell/host.js) already move every screen change through
// ui/motion/motion.js; a package calls this only to name the element a photo flies from (the Library's tile into the
// editor, §3.5), by screen names: `route('library', 'editor', tileEl)`, before or just after it asks the router to go.
// Given elements instead of names, it plays the move between them (motion.js `route`).
import { route as moveElements } from './motion.js';
import { shareFrom } from '../shell/host.js';

/** @param {string | HTMLElement | null} from @param {string | HTMLElement | null} to @param {Element | null} [sharedEl]
 * @param {Parameters<typeof moveElements>[2]} [o] the move's options, for the element form */
export function route(from, to, sharedEl = null, o = {}) {
  if (typeof from === 'string' || typeof to === 'string') {
    if (sharedEl) shareFrom(String(from || ''), String(to || ''), sharedEl);
    return Promise.resolve();
  }
  return moveElements(from, to, o);
}
export { play, fly, sheet, scrim, pop, sub, reduced, curve, D, contain, stop, moving } from './motion.js';
