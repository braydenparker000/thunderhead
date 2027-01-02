// @ts-check
// The editor's own sheets over the photo (the ⋯ menu's pages: history, copy with its group picker, styles, variants,
// info): a panel rising from the foot of the editor (docked right in landscape), a dim behind it, a title and a close
// key. Escape, the close key or a tap on the dim closes it; focus goes in and comes back. Flat glass, no blur over a
// changing photo (DESIGN-SYSTEM rule 9). With the shell (WP6) these are its `sheet:<id>` layers on the back
// ladder.
import { h } from '../controls/h.js';
import { pull } from '../controls/pull.js';
import { icon } from '../controls/icons.js';
import { sign } from '../controls/signs.js';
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
  pull(box, { close, dim, head: /** @type {HTMLElement} */ (box.firstElementChild) });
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

/** Things to choose by their signs, three or four across in one table of hair lines. @param {{ id: string, label: string, icon?: string, sign?: string, run: (b: HTMLButtonElement) => void, on?: boolean }[]} list @param {4 | 3} [across] */
export const table = (list, across = 3) => h('div', { class: `t2-tb${across === 4 ? ' four' : ''}` }, ...list.map((t) => {
  const b = h('button', { type: 'button', 'aria-pressed': t.on === undefined ? null : String(t.on), dataset: { id: t.id } }, (t.sign && sign(t.sign, 24).el) || icon(t.icon || 'sliders-horizontal', 24), h('span', {}, t.label), t.on === undefined ? null : h('i', {}, icon('check', 12)));
  b.addEventListener('click', () => t.run(b));
  return b;
}));
/** What each group of an edit is called here, and its sign. */
const GROUP = /** @type {Record<string, [string, string]>} */ ({ wb: ['White balance', ':temp'], light: ['Light', 'sun'], presence: ['Presence', 'sparkle'], color: ['Color', 'palette'], sharpen: ['Sharpness', 'crosshair'], noise: ['Noise', 'grain'], optics: ['Lens', 'aperture'],
  geometry: ['Crop', 'crop'], effects: ['Effects', ':vignette'], look: ['Look', 'cassette'], layers: ['Masks', 'mask'], retouch: ['Heal', 'bandaids'], global: ['Adjustments', 'sliders-horizontal'] });

/** The group picker (copy, paste selected, style partial apply: §2.7): a tile for each group, and the action with how many. Resolves
 * with the chosen ids, or null. `rows`: what else the sheet offers, under it. @param {{ title: string, groups: { id: string, label: string }[], chosen: string[], action: string, disabled?: string[], rows?: (close: () => void) => HTMLElement[] }} o
 * @returns {Promise<string[] | null>} */
export function pickGroups(o) {
  return new Promise((res) => {
    let done = false;
    pop({
      title: o.title,
      onClose: () => { if (!done) res(null); },
      body: (el, close) => {
        const want = new Set(o.chosen), go = h('button', { type: 'button', class: 't2-primary' });
        const say = () => { const n = o.groups.filter((g) => want.has(g.id)).length; go.disabled = !n; go.textContent = o.groups.length < 5 ? o.action : n ? `${o.action} ${n}` : 'Nothing chosen'; };
        const t = table(o.groups.map((g) => ({ id: g.id, label: GROUP[g.id]?.[0] || g.label, ...((k) => (k[0] === ':' ? { sign: k.slice(1) } : { icon: k }))(GROUP[g.id]?.[1] || 'sliders-horizontal'), on: want.has(g.id), run: (b) => {
          if (o.disabled?.includes(g.id)) return;
          if (want.has(g.id)) want.delete(g.id); else want.add(g.id);
          b.setAttribute('aria-pressed', String(want.has(g.id))); deps.tick('detent'); say();
        } })), 4);
        for (const b of t.children) if (o.disabled?.includes(/** @type {HTMLElement} */ (b).dataset.id || '')) b.setAttribute('aria-disabled', 'true');
        go.addEventListener('click', () => { done = true; close(); res(o.groups.map((g) => g.id).filter((id) => want.has(id))); });
        el.append(t, ...(o.rows?.(close) || []), h('div', { class: 't2-pop-foot' }, go));
        say();
      },
    });
  });
}
