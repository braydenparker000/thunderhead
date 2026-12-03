// @ts-check
// The zoom's badge: its per cent, with the red dot beating while the GPU makes something the screen is waiting for, and
// under it, small, what that is (the owner, 2026-11-16: "a small note of what's being loaded while the red dot's
// flashing, underneath it"). What is being made is the engine's own word for it (engine/work.js `doing`): "Loading full
// detail", "Loading Starfish", "Preparing Starfish", "Building a sharper copy". Fitted, the badge shows only while one is.
import { making, onMaking } from '../../lab/engine/work.js';

/** Fills `badge` with its two lines; `shown` is called when what is made changes, to show or hide the badge.
 * @param {HTMLElement} badge @param {() => void} shown @returns {HTMLElement} the per cent's own element */
export function badgeLines(badge, shown) {
  const pct = document.createElement('span'), note = document.createElement('span');
  note.style.cssText = 'display: none; margin-top: 2px; font-size: 10px; font-weight: 500; opacity: 0.85; white-space: nowrap';
  badge.append(pct, note);
  onMaking(() => { const m = making(); pct.classList.toggle('busy', !!m); note.textContent = m; note.style.display = m ? 'block' : 'none'; shown(); });
  return pct;
}

/* The zoomed view's stage, for a badge (the owner, 2026-11-30): what the screen rests on, 'preview' (the editing copy, stretched),
 * 'full' (the full-size detail) or 'starfish' (the network's), each shown only once the whole view is made at that stage; and how
 * far the next one has come (0..1; 1: nothing more is coming). `stageEvents` hears 'stage' whenever either changes. */
export const stageEvents = new EventTarget();
let now = /** @type {'preview' | 'full' | 'starfish'} */ ('preview'), part = 1, reason = '';
/** What the zoomed view shows now. */
export const stage = () => now;
/** How far the next stage has come, 0..1. */
export const progress = () => part;
/** Why the view rests below the best stage, in the owner's words ('' when nothing is held back): "Starfish: not enough
 * memory now", "Starfish off in Settings" (the viewer's badge says it, ui/viewer/badge.js). */
export const why = () => reason;
/** Says the stage and progress (zoom.js, zoom-fine.js), and why it stops there (kept until another reason is said or the
 * next stage is reached). @param {'preview' | 'full' | 'starfish'} s @param {number} [p] @param {string} [w] */
export function setStage(s, p = 1, w) {
  p = Math.max(0, Math.min(1, p));
  const r = w !== undefined ? w : s === 'starfish' || p < 1 ? '' : reason;
  if (s === now && Math.abs(p - part) < 0.005 && r === reason) return;
  now = s; part = p; reason = r;
  stageEvents.dispatchEvent(new CustomEvent('stage', { detail: { stage: s, progress: p, why: r } }));
}
