// @ts-check
// A short line over the photo for a moment, on whatever screen is up (docs/design/EDITOR.md): the header's Undo says
// which step it took back ("Undid Exposure +0.80"), so a tap that changed something out of sight is not a mystery.
// Redo (three fingers tapped on the photo: taps.js) says which step it put back on. Each ticks under the finger.
import { goto, history, undo as back } from './session.js';
import { tick } from './haptic.js';

const line = document.createElement('div');
line.setAttribute('role', 'status');
line.id = 'told';
line.style.cssText = 'position: absolute; left: 50%; top: calc(var(--ed-bar-h, 50px) + 10px + env(safe-area-inset-top)); transform: translateX(-50%); max-width: calc(100% - 32px); box-sizing: border-box; padding: 0 16px 0 31px; border-radius: 10px; background: radial-gradient(circle at 18px 50%, var(--ed-red) 2.5px, transparent 3px), rgba(17,17,18,.94); box-shadow: inset 0 0 0 1px var(--ed-line-strong), 0 10px 30px rgba(0,0,0,.5); font: 500 14px/44px var(--ed-font); color: var(--ed-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; z-index: 8; pointer-events: none; display: none';
let timer = 0;

/** Says `text` over the photo for a couple of seconds. @param {string} text */
export function tell(text) {
  if (!line.isConnected) (document.getElementById('ed-layers') || document.body).append(line);   // the shell's layer over every screen
  const was = line.style.display === 'none';
  line.textContent = text; line.style.display = 'block';
  if (was && !matchMedia('(prefers-reduced-motion: reduce)').matches) line.animate([{ opacity: 0, transform: 'translate(-50%, -14px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], { duration: 300, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
  clearTimeout(timer); timer = window.setTimeout(() => { line.style.display = 'none'; }, 2400);
}
/** What is said now ('' when nothing is). */
export const said = () => (line.style.display === 'none' ? '' : line.textContent || '');

/** The header's Undo: back one step of the history, saying which. */
export function undo() {
  const h = history(), step = h.steps[h.at];
  if (!step || h.at <= 0) { tell('Nothing to undo'); return; }
  back(); tick('end');
  tell(`Undid ${step.name}${step.val ? ` ${step.val}` : ''}`);
}
/** Forward one step of the history again, after an Undo, saying which. */
export function redo() {
  const h = history(), step = h.steps[h.at + 1];
  if (!step) { tell('Nothing to redo'); return; }
  goto(h.at + 1); tick('end');
  tell(`Redid ${step.name}${step.val ? ` ${step.val}` : ''}`);
}
