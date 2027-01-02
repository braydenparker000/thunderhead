// @ts-check
// The editor's own sheets over the photo (the ⋯ menu's pages: history, copy with its group picker, styles, variants,
// info): a panel rising from the foot of the editor (docked right in landscape), a dim behind it, a title and a close
// key. Escape, the close key or a tap on the dim closes it; focus goes in and comes back. Flat glass, no blur over a
// changing photo (DESIGN-SYSTEM rule 9). With the shell (WP6) these are its `sheet:<id>` layers on the back
// ladder.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import * as deps from './deps.js';

let root = /** @type {HTMLElement | null} */ (null);
/** Where sheets open (the editor screen's root). @param {HTMLElement | null} el */
export const popRoot = (el) => { root = el; };
const open = /** @type {Set<() => void>} */ (new Set());
/** Whether a sheet is open (keys go to it, not to the editor). */
export const popOpen = () => open.size > 0;
/** Closes every sheet. */
export const closeAll = () => { for (const c of [...open]) c(); };

let savedInert = /** @type {HTMLElement[] | null} */ (null);
/** Opens a sheet. @param {{ title: string, body: (el: HTMLElement, close: () => void) => void, onClose?: () => void, wide?: boolean, cls?: string }} o @returns {() => void} */
export function pop(o) {
  const was = /** @type {HTMLElement | null} */ (document.activeElement);
  const body = h('div', { class: 't2-pop-body' });
  const x = h('button', { type: 'button', class: 't2-pop-x', 'aria-label': 'Close' }, icon('x', 22));
  const box = h('section', { class: `t2-pop${o.wide ? ' wide' : ''}${o.cls ? ` ${o.cls}` : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title, tabindex: '-1' },
    h('header', { class: 't2-pop-head' }, h('h2', { class: 't2-pop-title' }, o.title), x), body);
  const dim = h('div', { class: 't2-pop-dim' });
  const layer = h('div', { class: 't2-pop-layer' }, dim, box);
  const host = root || document.body;
  if (!savedInert) {
    savedInert = /** @type {HTMLElement[]} */ ([...host.children].filter((c) => !(/** @type {HTMLElement} */ (c)).inert && !c.classList.contains('t2-pop-layer')));
    for (const c of savedInert) c.inert = true;   // (what is under a sheet is out of reach: aria-modal is true)
  }
  host.append(layer);
  let gone = false, dropRoute = /** @type {null | (() => void)} */ (null);
  const close = () => {
    if (gone) return; gone = true; open.delete(close);
    const d = dropRoute; dropRoute = null; try { d?.(); } catch { /* router already popped */ }
    layer.remove(); document.removeEventListener('keydown', esc, true);
    if (!open.size && savedInert) { const q = savedInert; savedInert = null; for (const c of q) c.inert = false; }
    o.onClose?.();
    if (was?.isConnected) was.focus({ preventScroll: true });
  };
  dropRoute = deps.overlay('sheet', `ed-${o.title}`, () => { dropRoute = null; close(); });
  const esc = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape' && [...open].pop() === close) { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc, true);
  x.addEventListener('click', close); dim.addEventListener('click', close);
  open.add(close);
  o.body(body, close);
  box.focus({ preventScroll: true });
  return close;
}

/** A list row in a sheet: an icon, a label, a few words at its right (`line`); `on` marks the current one. @param {{ label: string, line?: string, icon?: string, on?: boolean, danger?: boolean, run: () => void }} o */
export function row(o) {
  const b = h('button', { type: 'button', class: `t2-prow${o.on ? ' on' : ''}${o.danger ? ' danger' : ''}`, 'aria-current': o.on ? 'true' : null },
    o.icon ? icon(o.icon, 22) : null, h('span', { class: 't2-prow-l' }, o.label, o.line ? h('small', {}, o.line) : null));
  b.addEventListener('click', o.run);
  return b;
}

/** The group picker (copy, paste selected, style partial apply: §2.7): a checkbox per group, All/None, the action. Resolves
 * with the ticked ids, or null. @param {{ title: string, groups: { id: string, label: string }[], chosen: string[], action: string, disabled?: string[] }} o
 * @returns {Promise<string[] | null>} */
export function pickGroups(o) {
  return new Promise((res) => {
    let done = false;
    pop({
      title: o.title,
      onClose: () => { if (!done) res(null); },
      body: (el, close) => {
        const want = new Set(o.chosen);
        const boxes = o.groups.map((g) => {
          const cb = h('input', { type: 'checkbox', class: 't2-check', checked: want.has(g.id), disabled: o.disabled?.includes(g.id) });
          cb.addEventListener('change', () => { if (cb.checked) want.add(g.id); else want.delete(g.id); go.disabled = !want.size; });
          return h('label', { class: 't2-checkrow' }, cb, h('span', {}, g.label));
        });
        const all = h('button', { type: 'button', class: 't2-key' }, 'All'), none = h('button', { type: 'button', class: 't2-key' }, 'None');
        const set = (/** @type {boolean} */ v) => { o.groups.forEach((g, i) => { const cb = /** @type {HTMLInputElement} */ (boxes[i].firstChild); if (cb.disabled) return; cb.checked = v; if (v) want.add(g.id); else want.delete(g.id); }); go.disabled = !want.size; };
        all.addEventListener('click', () => set(true)); none.addEventListener('click', () => set(false));
        const go = h('button', { type: 'button', class: 't2-key t2-primary', disabled: !want.size }, o.action);
        go.addEventListener('click', () => { done = true; close(); res(o.groups.map((g) => g.id).filter((id) => want.has(id))); });
        el.append(h('div', { class: 't2-row' }, all, none), h('div', { class: 't2-checks' }, ...boxes), h('div', { class: 't2-row t2-row-end' }, go));
      },
    });
  });
}
