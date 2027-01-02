// @ts-check
// The tool rows (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.2). The modes: Edit, Crop, Mask, Heal and Looks, five keys at
// the foot of the screen, the one in hand a white tag. Edit's words: Light, Color, Detail, Effects and Lens in one fine
// box, a red line under the one that is up, Auto beside them. The finger picks a word as it comes down and may slide on to
// another; tapped again, or held, the word opens what stands behind it (editor/more.js: the curve, the mixer, …), and a
// finger still down slides into that menu and picks there as it lets go (the owner, 2027-01-02: "pop out of the tab
// word itself"). A red point over a word says something in it is changed. Keyboard: the arrow keys move along a row (each is a
// tablist), Enter on the word that is up opens its menu, 1–9 from anywhere in the editor (screen.js).
import { h, env } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { spring } from '../controls/spring.js';
import { MODES, TAB_INFO, modeOf } from './sheet.js';

const EDIT = MODES[0].tabs, HOLD = 380, SLIDE = 7;

/** @typedef {{ over: (x: number, y: number) => void, drop: () => boolean }} Held what a finger that held the word open does next: `over` moves over the menu, `drop` lets go there */
/** @param {{ onPick: (id: string) => void, onAgain: (id: string) => void, more: (id: string, word: HTMLElement, held: boolean) => Held | null, auto: () => void }} o `onAgain`: a mode's own key tapped while it is up */
export function tabRow(o) {
  const el = h('div', { class: 't2-tabs', role: 'tablist', 'aria-label': 'Tools' });
  let on = '', lastEdit = EDIT[0];
  const dot = () => h('span', { class: 't2-tab-dot', 'aria-hidden': 'true' });
  const modes = MODES.map((m) => {
    const own = m.id === 'edit';
    const b = h('button', { type: 'button', role: 'tab', class: `t2-mode${own ? '' : ' t2-tab'}`, id: own ? 't2-mode-edit' : `t2-tab-${m.id}`, 'aria-selected': 'false', 'aria-controls': own ? null : `t2-pane-${m.id}`, tabindex: '-1', dataset: own ? { mode: m.id } : { mode: m.id, tab: m.id } },
      h('span', { class: 't2-tab-i' }, icon(m.icon, 23), dot()), h('span', { class: 't2-tab-l' }, m.title));
    b.addEventListener('click', () => { const id = own ? (EDIT.includes(on) ? on : lastEdit) : m.id; if (id === on) o.onAgain(id); else { env.tick('detent'); o.onPick(id); } });
    return b;
  });
  el.append(...modes);

  const subs = EDIT.map((id) => h('button', { type: 'button', role: 'tab', class: 't2-sub-tab t2-tab', id: `t2-tab-${id}`, 'aria-selected': 'false', 'aria-controls': `t2-pane-${id}`, 'aria-haspopup': 'menu', tabindex: '-1', dataset: { tab: id } },
    icon('caret-down', 10), dot(), h('span', { class: 't2-tab-l' }, TAB_INFO[id].title)));
  const auto = h('button', { type: 'button', class: 't2-auto', title: 'Auto', 'aria-label': 'Auto: set it from the photo' }, icon('magic-wand', 22));
  auto.addEventListener('click', o.auto);
  const line = h('i', { class: 't2-sub-line', 'aria-hidden': 'true' });
  const list = h('div', { class: 't2-subs-list', role: 'tablist', 'aria-label': 'Edit' }, ...subs, line);
  const subsEl = h('div', { class: 't2-subs', hidden: true }, auto, list);

  // the red line: its two ends are two springs, the one in front quicker, so it stretches as it goes
  const put = () => { line.style.transform = `translateX(${a.x.toFixed(2)}px) scaleX(${(Math.max(0, b.x - a.x) / 100).toFixed(4)})`; };
  const a = spring(0, put, { end: 0.05 }), b = spring(0, put, { end: 0.05 });
  /** @param {boolean} glide */
  const under = (glide) => {
    const w = subs[EDIT.indexOf(on)];
    if (!w?.offsetWidth) return;
    const l = /** @type {HTMLElement} */ (w.lastElementChild), x0 = w.offsetLeft + l.offsetLeft, x1 = x0 + l.offsetWidth;
    if (!glide || !b.x) { a.set(x0); b.set(x1); return; }
    const right = x0 > a.t;
    [a.k, a.c, b.k, b.c] = right ? [190, 24, 430, 36] : [430, 36, 190, 24];
    a.to(x0); b.to(x1);
  };
  new ResizeObserver(() => under(false)).observe(list);

  // ---- the finger on the words
  /** @type {null | { id: number, x: number, again: boolean, moved: boolean, held: Held | null, timer: number }} */
  let g = null;
  const at = (/** @type {number} */ x) => { const r = list.getBoundingClientRect(); let m = 0, d = 1e9; subs.forEach((w, i) => { const q = Math.abs(x - r.left - w.offsetLeft - w.offsetWidth / 2) - w.offsetWidth / 2; if (q < d) { d = q; m = i; } }); return EDIT[m]; };
  const pick = (/** @type {string} */ id) => { if (id !== on) { env.tick('detent'); o.onPick(id); } };
  list.addEventListener('pointerdown', (e) => {
    if (g || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const id = at(e.clientX), me = { id: e.pointerId, x: e.clientX, again: id === on, moved: false, held: /** @type {Held | null} */ (null), timer: 0 };
    g = me;
    try { list.setPointerCapture(e.pointerId); } catch { /* still followed */ }
    pick(id);
    me.timer = window.setTimeout(() => { if (g !== me || me.moved) return; env.tick('end'); me.held = o.more(on, subs[EDIT.indexOf(on)], true); if (!me.held) g = null; }, HOLD);
  });
  list.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (Math.abs(e.clientX - g.x) > SLIDE) g.moved = true;
    if (g.held) { g.held.over(e.clientX, e.clientY); return; }
    if (g.moved) { clearTimeout(g.timer); pick(at(e.clientX)); }
  });
  const up = (/** @type {PointerEvent} */ e) => {
    if (!g || e.pointerId !== g.id) return;
    const q = g; g = null; clearTimeout(q.timer);
    if (q.held) { if (e.type === 'pointerup') q.held.drop(); return; }
    if (e.type === 'pointerup' && !q.moved && q.again) { env.tick('detent'); o.more(on, subs[EDIT.indexOf(on)], false); }
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) list.addEventListener(ev, (e) => up(/** @type {PointerEvent} */ (e)));
  list.addEventListener('contextmenu', (e) => e.preventDefault());
  // (from a keyboard, or a click with no finger: a screen reader's)
  for (const w of subs) w.addEventListener('click', (e) => { if (e.detail) return; const id = String(w.dataset.tab); if (id === on) o.more(id, w, false); else o.onPick(id); });

  /** The arrow keys along a row. @param {HTMLElement} row @param {HTMLElement[]} keys @param {() => number} now @param {(i: number) => void} go */
  const arrows = (row, keys, now, go) => row.addEventListener('keydown', (e) => {
    const i = now(), j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : -1;
    if (j < 0 || j >= keys.length) return;
    e.preventDefault(); go(j); keys[j].focus();
  });
  arrows(el, modes, () => MODES.findIndex((m) => m.id === modeOf(on)), (i) => o.onPick(MODES[i].id === 'edit' ? lastEdit : MODES[i].id));
  arrows(list, subs, () => EDIT.indexOf(on), (i) => o.onPick(EDIT[i]));

  const mark = (/** @type {HTMLElement} */ x, /** @type {boolean} */ yes) => { x.setAttribute('aria-selected', String(yes)); x.tabIndex = yes ? 0 : -1; x.classList.toggle('on', yes); };
  return {
    el, subs: subsEl,
    /** @param {string} id */
    select(id) {
      const was = modeOf(on);
      on = id;
      const mode = modeOf(id);
      if (mode === 'edit') lastEdit = id;
      subsEl.hidden = mode !== 'edit';
      for (const [i, x] of modes.entries()) mark(x, MODES[i].id === mode);
      for (const [i, x] of subs.entries()) mark(x, EDIT[i] === id);
      under(was === 'edit' && mode === 'edit');
    },
    /** Marks the tools with anything changed. @param {(id: string) => boolean} edited */
    marks(edited) {
      const inEdit = EDIT.map(edited);
      for (const [i, x] of subs.entries()) x.classList.toggle('edited', inEdit[i]);
      for (const [i, x] of modes.entries()) x.classList.toggle('edited', MODES[i].id === 'edit' ? inEdit.some(Boolean) : edited(MODES[i].id));
    },
    /** Auto stands as it was left: lit while the photo still has what it set. @param {boolean} yes */
    auto(yes) { auto.classList.toggle('on', yes); auto.setAttribute('aria-pressed', String(yes)); },
  };
}
