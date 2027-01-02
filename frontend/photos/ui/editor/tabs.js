// @ts-check
// The tool rows (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.2). The modes: Edit, Crop, Mask, Heal and Looks, five large
// keys at the foot of the screen. Edit's tabs: Light, Color, Detail, Effects and Lens over its controls, with Auto
// beside them whatever the sheet's height. A dot marks anything changed. A tap changes the tool (a tap on the one that
// is up toggles the sheet between peek and half); Edit comes back to the tab it was left on; nothing changes tool by
// swiping. Keyboard: the arrow keys move along a row (each is a tablist), 1–9 from anywhere in the editor (screen.js).
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { MODES, TAB_INFO, modeOf } from './sheet.js';

const EDIT = MODES[0].tabs;

/** @param {{ onPick: (id: string) => void, onAgain: (id: string) => void, auto: () => void, find: () => void }} o */
export function tabRow(o) {
  const el = h('div', { class: 't2-tabs', role: 'tablist', 'aria-label': 'Tools' });
  let on = '', lastEdit = EDIT[0];
  const go = (/** @type {string} */ id) => { if (id === on) o.onAgain(id); else o.onPick(id); };
  const dot = () => h('span', { class: 't2-tab-dot', 'aria-hidden': 'true' });
  const modes = MODES.map((m) => {
    const own = m.id === 'edit';
    const b = h('button', { type: 'button', role: 'tab', class: `t2-mode${own ? '' : ' t2-tab'}`, id: own ? 't2-mode-edit' : `t2-tab-${m.id}`, 'aria-selected': 'false', 'aria-controls': own ? null : `t2-pane-${m.id}`, tabindex: '-1', dataset: own ? { mode: m.id } : { mode: m.id, tab: m.id } },
      h('span', { class: 't2-tab-i' }, icon(m.icon, 27), dot()), h('span', { class: 't2-tab-l' }, m.title));
    b.addEventListener('click', () => go(own ? (EDIT.includes(on) ? on : lastEdit) : m.id));
    return b;
  });
  el.append(...modes);

  const subs = EDIT.map((id) => {
    const b = h('button', { type: 'button', role: 'tab', class: 't2-sub-tab t2-tab', id: `t2-tab-${id}`, 'aria-selected': 'false', 'aria-controls': `t2-pane-${id}`, tabindex: '-1', dataset: { tab: id } },
      h('span', { class: 't2-tab-l' }, TAB_INFO[id].title), dot());
    b.addEventListener('click', () => go(id));
    return b;
  });
  const auto = h('button', { type: 'button', class: 't2-sub-k t2-auto', title: 'Auto: set the light from the photo', 'aria-label': 'Auto: set the light from the photo' }, icon('magic-wand', 24));
  auto.addEventListener('click', o.auto);
  const find = h('button', { type: 'button', class: 't2-sub-k', title: 'Find a tool', 'aria-label': 'Find a tool' }, icon('search', 24));
  find.addEventListener('click', o.find);
  const line = h('i', { class: 't2-sub-line', 'aria-hidden': 'true' });
  const list = h('div', { class: 't2-subs-list', role: 'tablist', 'aria-label': 'Edit' }, ...subs, line);
  const subsEl = h('div', { class: 't2-subs', hidden: true }, list, find, auto);
  /** The red line under the tab that is up. */
  const under = () => { const b = subs[EDIT.indexOf(on)]; if (b?.offsetWidth) line.style.transform = `translateX(${b.offsetLeft + 6}px) scaleX(${((b.offsetWidth - 12) / 100).toFixed(4)})`; };
  new ResizeObserver(under).observe(list);

  /** The arrow keys along a row. @param {HTMLElement} row @param {HTMLElement[]} keys @param {() => number} at @param {(i: number) => void} pick */
  const arrows = (row, keys, at, pick) => row.addEventListener('keydown', (e) => {
    const i = at(), j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : -1;
    if (j < 0 || j >= keys.length) return;
    e.preventDefault(); pick(j); keys[j].focus();
  });
  arrows(el, modes, () => MODES.findIndex((m) => m.id === modeOf(on)), (i) => o.onPick(MODES[i].id === 'edit' ? lastEdit : MODES[i].id));
  arrows(list, subs, () => EDIT.indexOf(on), (i) => o.onPick(EDIT[i]));

  const mark = (/** @type {HTMLElement} */ b, /** @type {boolean} */ yes) => { b.setAttribute('aria-selected', String(yes)); b.tabIndex = yes ? 0 : -1; b.classList.toggle('on', yes); };
  return {
    el, subs: subsEl,
    /** @param {string} id */
    select(id) {
      on = id;
      const mode = modeOf(id);
      if (mode === 'edit') lastEdit = id;
      subsEl.hidden = mode !== 'edit';
      for (const [i, b] of modes.entries()) mark(b, MODES[i].id === mode);
      for (const [i, b] of subs.entries()) mark(b, EDIT[i] === id);
      subs[EDIT.indexOf(id)]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      under();
    },
    /** Marks the tools with anything changed. @param {(id: string) => boolean} edited */
    marks(edited) {
      const inEdit = EDIT.map(edited);
      for (const [i, b] of subs.entries()) b.classList.toggle('edited', inEdit[i]);
      for (const [i, b] of modes.entries()) b.classList.toggle('edited', MODES[i].id === 'edit' ? inEdit.some(Boolean) : edited(MODES[i].id));
    },
  };
}
