// @ts-check
// The tab row (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.2): the nine tools in a fixed row, an icon over a 10 px label,
// the active one in Fuji red with a dot when anything in it is changed. A tap changes the tab (a tap on the active one
// toggles the sheet between peek and half); nothing changes tab by swiping. Keyboard: the arrow keys move along the
// row (a tablist), 1–9 from anywhere in the editor (screen.js).
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { TABS, TAB_INFO } from './sheet.js';

/** @param {{ onPick: (id: string) => void, onAgain: (id: string) => void }} o */
export function tabRow(o) {
  const el = h('div', { class: 't2-tabs', role: 'tablist', 'aria-label': 'Tools' });
  let on = '';
  const keys = TABS.map((id) => {
    const b = h('button', { type: 'button', role: 'tab', class: 't2-tab', id: `t2-tab-${id}`, 'aria-selected': 'false', 'aria-controls': `t2-pane-${id}`, tabindex: '-1', dataset: { tab: id } },
      h('span', { class: 't2-tab-i' }, icon(TAB_INFO[id].icon, 22), h('span', { class: 't2-tab-dot', 'aria-hidden': 'true' })), h('span', { class: 't2-tab-l' }, TAB_INFO[id].title));
    b.addEventListener('click', () => { if (id === on) o.onAgain(id); else o.onPick(id); });
    return b;
  });
  el.append(...keys);
  el.addEventListener('keydown', (e) => {
    const i = TABS.indexOf(/** @type {any} */ (on)), j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (j < 0 || j >= TABS.length) return;
    e.preventDefault(); o.onPick(TABS[j]); keys[j].focus();
  });
  return {
    el,
    /** @param {string} id */
    select(id) { on = id; keys.forEach((b, i) => { const yes = TABS[i] === id; b.setAttribute('aria-selected', String(yes)); b.tabIndex = yes ? 0 : -1; b.classList.toggle('on', yes); }); },
    /** Marks the tabs with anything changed. @param {(id: string) => boolean} edited */
    marks(edited) { keys.forEach((b, i) => b.classList.toggle('edited', edited(TABS[i]))); },
  };
}
