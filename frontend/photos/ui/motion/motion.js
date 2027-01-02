// @ts-check
// The editor's one transition system (docs/design/EDITOR-ARCHITECTURE.md §3.5). Every screen change, sheet, menu and
// sub-panel moves through here, on the shell's own springs (th/motion.js: `page` 320/.86 for places, `pop` for menus)
// played as compositor animations of transform and opacity only, so a busy main thread never stutters them and nothing
// is laid out again per frame. A move that starts while another runs on the same element starts from where that one
// is now (interruptible). Nothing here waits for a move to end before input is taken: the element leaving is inert while
// it goes, the one arriving takes touches at once. Under reduced motion every move is a 150 ms cross-fade and a shared
// photo snaps (§3.5). Other packages call these rather than writing their own animations.
import { springs, restTime, linearCurve, motionReduced } from '/th/motion.js';

/** Whether moves collapse to the cross-fade: the phone's setting, or the owner's Motion on <html>. */
export const reduced = () => { try { return motionReduced(); } catch { return false; } };

/** The spring curves, sampled once: duration (its rest time, ms) and the CSS `linear()` that plays it.
 * @type {Record<string, { ms: number, easing: string }>} */
const CURVES = {};
/** @param {'page' | 'pop' | 'fade' | 'lift'} name */
export function curve(name) {
  if (!CURVES[name]) {
    const s = springs[name], ms = Math.min(700, Math.max(120, restTime(s)));
    CURVES[name] = { ms, easing: linearCurve(s, ms) };
  }
  return CURVES[name];
}
/** Durations the CSS shares (ui/tokens.css --ed-d-*), for moves that are not springs. */
export const D = { fast: 160, quick: 240, sheet: 380, page: 460, cross: 150 };

const running = /** @type {WeakMap<Element, Animation>} */ (new WeakMap());
/** Sees that a move's end is heard (`finished`, and all that waits for it). A move that ends out of sight (a sheet pulled below the
 * screen) asks for no more frames, and Chrome 141 said it was over only with the next one, seconds later: the sheet was gone and
 * what held it still lay over the screen and took every touch. Looked at once its time is up; one still on its way is let be.
 * @param {Animation} a */
function heard(a) {
  const end = Number(a.effect?.getComputedTiming().endTime) || 0;
  const look = () => {
    if (a.playState === 'finished') { try { a.finish(); } catch { /* cancelled meanwhile */ } return; }
    if (a.playState === 'running') setTimeout(look, Math.max(50, end - Number(a.currentTime || 0) + 50));
  };
  setTimeout(look, end + 50);
}
/** Plays keyframes on an element through the system. A move already running on it is stopped where it is and the new
 * one starts from there. Under reduced motion only opacity moves (150 ms) and every other property lands at once.
 * @param {Element} el @param {Keyframe[]} frames from and to @param {{ spring?: 'page' | 'pop' | 'fade' | 'lift', ms?: number, easing?: string, delay?: number, keep?: boolean }} [o]
 * @returns {Animation} */
export function play(el, frames, o = {}) {
  const was = running.get(el);
  if (was && was.playState === 'running') {
    const cs = getComputedStyle(el), now = /** @type {Keyframe} */ ({});
    for (const k of Object.keys(frames[0])) if (k === 'transform' || k === 'opacity') now[k] = k === 'transform' ? (cs.transform === 'none' ? 'none' : cs.transform) : cs.opacity;
    frames = [{ ...frames[0], ...now }, ...frames.slice(1)];
    was.cancel();
  } else if (el instanceof HTMLElement && el.style.transform && 'transform' in frames[0]) {
    // a finger left it somewhere (a drag to leave, ui/motion/edge.js): the move starts there, not at its start
    frames = [{ ...frames[0], transform: el.style.transform }, ...frames.slice(1)];
    el.style.transform = '';
  }
  let a;
  if (reduced()) {
    // only opacity moves; every other property stands at its end from the first frame (held as the fill, never
    // written to the element's own style, so a screen shown again is where its styles put it)
    const last = frames[frames.length - 1], first = frames[0], end = /** @type {Keyframe} */ ({});
    for (const [k, v] of Object.entries(last)) if (k !== 'opacity' && k !== 'offset' && k !== 'easing') end[k] = v;
    const fade = 'opacity' in last || 'opacity' in first;
    a = el.animate([{ ...end, opacity: first.opacity ?? 1 }, { ...end, opacity: last.opacity ?? 1 }], { duration: fade ? D.cross : 0, easing: 'linear', fill: 'both' });
  } else {
    const c = curve(o.spring || 'page');
    a = el.animate(frames, { duration: o.ms ?? c.ms, easing: o.easing ?? c.easing, delay: o.delay || 0, fill: 'both' });
  }
  running.set(el, a);
  heard(a);
  // the final state stays on as a fill only while it runs; after, the element's own styles hold it (no fill leaks)
  a.finished.then(() => { if (running.get(el) === a && !o.keep) { a.cancel(); running.delete(el); } }, () => {});
  return a;
}
/** Stops any move on the element, leaving it where its own styles put it. @param {Element} el */
export function stop(el) { running.get(el)?.cancel(); running.delete(el); }
/** Whether a move of the system runs on the element. @param {Element} el */
export const moving = (el) => running.get(el)?.playState === 'running';

/** How a screen change looks (§3.5): `rise` the editor's chrome over the Library (with a shared photo), `page` a
 * screen that slides from the right (Settings, Export), `fade` anything else, `none` no move.
 * @typedef {'rise' | 'page' | 'fade' | 'none'} RouteKind */

/** Moves from one screen to the next. `dir` back plays the same move in reverse. `shared`, given, flies the photo
 * from one rect to the other at the same time (`fly`). The element leaving is inert until the move ends; the promise
 * settles then (callers need not wait for it).
 * @param {HTMLElement | null} from @param {HTMLElement | null} to
 * @param {{ dir?: 'forward' | 'back', kind?: RouteKind, shared?: Parameters<typeof fly>[0] | null, left?: (el: HTMLElement) => void }} [o] */
export async function route(from, to, o = {}) {
  const back = o.dir === 'back', kind = o.kind || 'fade';
  if (from === to) from = null;
  if (from) from.inert = true;
  const moves = /** @type {Promise<any>[]} */ ([]);
  if (o.shared) moves.push(fly(o.shared));
  if (kind !== 'none') {
    if (kind === 'page') {
      // forward: the new page slides over from the right edge; back: the page on top slides away to the right
      if (!back && to) moves.push(play(to, [{ transform: 'translateX(100%)' }, { transform: 'none' }]).finished);
      if (back && from) { from.style.zIndex = '2'; moves.push(play(from, [{ transform: 'none' }, { transform: 'translateX(100%)' }], { keep: true }).finished); }
      if (back && to) moves.push(play(to, [{ transform: 'translateX(-12%)', opacity: 0.6 }, { transform: 'none', opacity: 1 }]).finished);
      if (!back && from) moves.push(play(from, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-12%)', opacity: 0.6 }], { keep: true }).finished);
    } else if (kind === 'rise') {
      // the chrome rises 24 px and fades in over the Library; back, it sinks away and the Library comes up under it
      if (to) moves.push(play(to, back ? [{ opacity: 0, transform: 'scale(0.985)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }]).finished);
      if (from) moves.push(play(from, back ? [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(24px)' }] : [{ opacity: 1 }, { opacity: 0 }], { keep: true, ms: D.quick }).finished);
    } else {
      if (to) moves.push(play(to, [{ opacity: 0 }, { opacity: 1 }], { ms: D.quick, easing: 'ease-out' }).finished);
      if (from) moves.push(play(from, [{ opacity: 1 }, { opacity: 0 }], { ms: D.quick, easing: 'ease-out', keep: true }).finished);
    }
  }
  const mine = from ? running.get(from) : undefined;
  await Promise.allSettled(moves);
  if (!from) return;
  from.inert = false;
  // a newer move took this element over (Back pressed mid-way): it is that move's now, left as it is
  if (mine && running.get(from) !== mine) return;
  // the caller hides the screen that left (or not) before its last frame is let go, so it never flashes back
  o.left?.(from); from.style.zIndex = ''; stop(from);
}

/** Where a picture of the given shape sits when fitted inside a box (object-fit: contain).
 * @param {DOMRect | { left: number, top: number, width: number, height: number }} box @param {number} aspect width / height */
export function contain(box, aspect) {
  const w = Math.min(box.width, box.height * aspect), h = w / aspect;
  return { left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2, width: w, height: h };
}

/** @typedef {{ left: number, top: number, width: number, height: number }} Box */
/** The shared-element move (§3.5 Library ⇄ Editor): a copy of the picture flies from one rect to the other, by
 * transform only, over everything; it stays until `until` settles (the editor's own picture is there under it), then
 * fades. Reduced motion: no flight, the copy is not drawn.
 * @param {{ src: string, from: Box | Promise<Box | null>, to: Box | Promise<Box | null>,
 *   aspect?: number, until?: Promise<any>, host?: HTMLElement }} o */
export async function fly(o) {
  if (reduced() || !o.src) return;
  const [from, to] = await Promise.all([o.from, o.to]);   // either may be known only once the screen has drawn
  if (!from?.width || !to?.width) return;
  const img = document.createElement('img');
  img.src = o.src; img.alt = ''; img.className = 'ed-ghost'; img.setAttribute('aria-hidden', 'true');
  const t = o.aspect ? contain(to, o.aspect) : to, f = o.aspect ? contain(from, o.aspect) : from;
  Object.assign(img.style, { left: `${t.left}px`, top: `${t.top}px`, width: `${t.width}px`, height: `${t.height}px` });
  (o.host || document.body).append(img);
  const s = f.width / t.width, x = f.left - t.left, y = f.top - t.top;
  try { await play(img, [{ transform: `translate(${x}px, ${y}px) scale(${s})`, opacity: 0.85 }, { transform: 'none', opacity: 1 }], { keep: true }).finished; } catch { /* cancelled: the copy goes */ }
  await Promise.race([o.until || Promise.resolve(), new Promise((r) => setTimeout(r, 1400))]);
  try { await play(img, [{ opacity: 1 }, { opacity: 0 }], { ms: D.fast, easing: 'ease-out', keep: true }).finished; } catch {}
  img.remove();
}

/** A bottom sheet coming up from below (`--d-sheet` on the settle curve), or going down. @param {HTMLElement} el @param {boolean} [out] */
export const sheet = (el, out = false) => play(el, out ? [{ transform: 'none' }, { transform: 'translateY(100%)' }] : [{ transform: 'translateY(100%)' }, { transform: 'none' }], { keep: out });
/** A scrim fading in or out. @param {HTMLElement} el @param {boolean} [out] */
export const scrim = (el, out = false) => play(el, out ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }], { ms: D.quick, easing: 'ease-out', keep: out });
/** A menu growing from its anchor on the `pop` spring. @param {HTMLElement} el @param {boolean} [out] */
export const pop = (el, out = false) => play(el, out ? [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.94)' }] : [{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'none' }], out ? { ms: D.fast, easing: 'ease-in', keep: true } : { spring: 'pop' });
/** A sub-panel sliding in sideways inside a sheet (back: the way it came). @param {HTMLElement} el @param {'in' | 'out'} way */
export const sub = (el, way) => play(el, way === 'in' ? [{ transform: 'translateX(100%)' }, { transform: 'none' }] : [{ transform: 'none' }, { transform: 'translateX(100%)' }], { keep: way === 'out' });
