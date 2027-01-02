// @ts-check
// The editor's top bar (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.4): back · the photo's name and shot line · undo ·
// redo (there once there is something to put on again) · before/after · histogram · ⋯ · Export, all one thin line. Undo
// and redo say what they took back or put on (the line over the photo); a long press on either opens the history.
// Before/after: a tap opens the comparison (viewer/compare.js), holding shows the photo as it was for as long. Under 420 px
// wide the scopes key is not here (the photo wears its own histogram, and ⋯ View has the scopes).
// Slots (`slots.start`, `slots.end`) take other packages' keys, before ⋯.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';

/** @typedef {{ back: () => void, undo: () => void, redo: () => void, history: () => void, compare: () => void, peek: (on: boolean) => void, histogram: (on: boolean) => void, menu: () => void, exportIt: () => void }} BarActions */

/** @param {BarActions} a */
export function topbar(a) {
  const k = (/** @type {string} */ label, /** @type {string} */ ic, /** @type {string} */ cls = '') => h('button', { type: 'button', class: `t2-bar-k${cls ? ` ${cls}` : ''}`, 'aria-label': label }, icon(ic, 23));
  const back = k('Back to Photos', 'caret-left', 't2-bar-back');
  const name = h('div', { class: 't2-bar-name' }), line = h('div', { class: 't2-bar-line' });
  const undo = k('Undo the last change (hold for the history)', 'undo'), redo = k('Redo (hold for the history)', 'redo');
  const ba = k('Before and after (hold to see the photo as it was)', 'compare', 't2-bar-ba'), hist = k('Histogram', 'chart-bar', 't2-bar-hist'), more = k('More', 'dots-three');
  const exp = k('Export', 'export', 't2-bar-export');
  const start = h('div', { class: 't2-bar-slot' }), end = h('div', { class: 't2-bar-slot' });
  hist.setAttribute('aria-pressed', 'false');
  const el = h('header', { class: 't2-bar' }, back, h('div', { class: 't2-bar-title' }, name, line), h('div', { class: 't2-bar-acts' }, start, undo, redo, ba, hist, end, more, exp));
  back.addEventListener('click', a.back);
  exp.addEventListener('click', a.exportIt);
  more.addEventListener('click', a.menu);
  hist.addEventListener('click', () => { const on = hist.getAttribute('aria-pressed') !== 'true'; hist.setAttribute('aria-pressed', String(on)); a.histogram(on); });
  /** A key that taps and holds: `tap` on a quick press, `hold` after 450 ms. @param {HTMLElement} b @param {() => void} tap @param {() => void} hold */
  const press = (b, tap, hold) => {
    let t = 0, held = false;
    b.addEventListener('pointerdown', () => { held = false; t = window.setTimeout(() => { held = true; hold(); }, 450); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => clearTimeout(t));
    b.addEventListener('click', () => { if (!held) tap(); held = false; });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  };
  press(undo, a.undo, a.history); press(redo, a.redo, a.history);
  // before/after: a tap opens the comparison, a finger that stays shows the photo as it was for as long as it does
  let peek = 0, peeking = false;
  const lift = () => { clearTimeout(peek); if (!peeking) return false; peeking = false; ba.classList.remove('on'); a.peek(false); return true; };
  let ate = false;
  ba.addEventListener('pointerdown', (e) => { if (e.button) return; ate = false; try { ba.setPointerCapture(e.pointerId); } catch { /* fine */ } peek = window.setTimeout(() => { peeking = true; ate = true; ba.classList.add('on'); a.peek(true); }, 240); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) ba.addEventListener(t, () => lift());
  ba.addEventListener('click', () => { if (ate) { ate = false; return; } a.compare(); });
  ba.addEventListener('contextmenu', (e) => e.preventDefault());
  return {
    el, slots: { start, end },
    /** @param {string} title @param {string} sub */
    title(title, sub) { if (name.textContent !== title) name.textContent = title; if (line.dataset.t !== sub) { line.dataset.t = sub; line.replaceChildren(...sub.split(/ · | (?=f\/|1\/|\d+(?:\.\d+)? ?s\b|ISO)/).map((x) => h('i', {}, x))); } },
    /** @param {boolean} u @param {boolean} r */
    can(u, r) { undo.disabled = !u; redo.hidden = !r; },
    /** The histogram key's state from elsewhere (H, or ⋯ on a narrow screen). @param {boolean} on */
    histogram(on) { hist.setAttribute('aria-pressed', String(on)); },
    comparing: () => peeking,
  };
}
