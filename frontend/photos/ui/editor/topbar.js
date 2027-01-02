// @ts-check
// The editor's top bar (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.4): back · the photo's name and shot line · undo ·
// redo · before/after · histogram · ⋯ · Export (the primary, red). Undo and redo say what they took back or put on
// (the line over the photo); a long press on either opens the History list. Before/after: a tap shows the photo as it
// was opened until tapped again, holding shows it while held. Under 400 px wide the histogram key moves into ⋯.
// Slots (`slots.start`, `slots.end`) take other packages' keys (WP10's compare, WP8's done), before ⋯.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';

/** @typedef {{ back: () => void, undo: () => void, redo: () => void, history: () => void, compare: (on: boolean) => void, histogram: (on: boolean) => void, menu: () => void, exportIt: () => void }} BarActions */

/** @param {BarActions} a */
export function topbar(a) {
  const k = (/** @type {string} */ label, /** @type {string} */ ic, /** @type {string} */ cls = '') => h('button', { type: 'button', class: `t2-bar-k${cls ? ` ${cls}` : ''}`, 'aria-label': label }, icon(ic, 24));
  const back = k('Back to Photos', 'caret-left', 't2-bar-back');
  const name = h('div', { class: 't2-bar-name' }), line = h('div', { class: 't2-bar-line' });
  const undo = k('Undo the last change (hold for the history)', 'undo'), redo = k('Redo (hold for the history)', 'redo');
  const ba = k('Before and after: tap to compare, hold to peek', 'circle-half'), hist = k('Histogram', 'chart-bar', 't2-bar-hist'), more = k('More', 'dots-three');
  const exp = h('button', { type: 'button', class: 't2-bar-export', 'aria-label': 'Export' }, icon('export', 22), h('span', {}, 'Export'));
  const start = h('div', { class: 't2-bar-slot' }), end = h('div', { class: 't2-bar-slot' });
  ba.setAttribute('aria-pressed', 'false'); hist.setAttribute('aria-pressed', 'false');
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
  // before/after: a tap toggles, a hold shows while held
  let pinned = false, t = 0, holding = false;
  ba.addEventListener('pointerdown', (e) => { try { ba.setPointerCapture(e.pointerId); } catch { /* fine */ } t = window.setTimeout(() => { holding = true; if (!pinned) a.compare(true); }, 250); });
  const lift = () => { clearTimeout(t); if (holding) { holding = false; if (!pinned) a.compare(false); return 'held'; } return ''; };
  ba.addEventListener('pointerup', () => { if (lift() === 'held') return; pinned = !pinned; ba.setAttribute('aria-pressed', String(pinned)); a.compare(pinned); });
  ba.addEventListener('pointercancel', () => lift());
  ba.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pinned = !pinned; ba.setAttribute('aria-pressed', String(pinned)); a.compare(pinned); } });
  ba.addEventListener('contextmenu', (e) => e.preventDefault());
  return {
    el, slots: { start, end },
    /** @param {string} title @param {string} sub */
    title(title, sub) { if (name.textContent !== title) name.textContent = title; if (line.textContent !== sub) line.textContent = sub; },
    /** @param {boolean} u @param {boolean} r */
    can(u, r) { undo.disabled = !u; redo.disabled = !r; el.classList.toggle('no-redo', !r); el.classList.toggle('no-undo', !r && !u); },   // (with nothing to take back, the shot line has their room)
    /** Before/after from elsewhere (the \ key). */
    toggleCompare() { pinned = !pinned; ba.setAttribute('aria-pressed', String(pinned)); a.compare(pinned); },
    /** The histogram key's state from elsewhere (H, or ⋯ on a narrow screen). @param {boolean} on */
    histogram(on) { hist.setAttribute('aria-pressed', String(on)); },
    comparing: () => pinned || holding,
  };
}
