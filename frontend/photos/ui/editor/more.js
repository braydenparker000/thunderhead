// @ts-check
// What stands behind a tab's word (the owner, 2027-01-02: "pop out of the tab word itself", "show what is set"): a menu that
// rises from the word, a line for each of the tab's larger tools with its sign or a small live picture of it
// (editor/minis.js) and how it is set, then all the tab's controls. A tap picks; a finger that held the word open slides
// along the lines and picks as it lets go. Escape, Back or a tap beside it puts it away.
import { h, env } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { sign } from '../controls/signs.js';
import { drawMini } from './minis.js';
import * as deps from './deps.js';

/** The click that ends the touch which opened the menu is not a pick. */
const GUARD = 260;
let close = /** @type {null | (() => void)} */ (null);
export const moreOpen = () => !!close;
export const closeMore = () => close?.();

/** @param {{ root: HTMLElement, word: HTMLElement, name: string, doors: import('./sheet.js').Door[], open: (section: string) => void, held: boolean }} o @returns {import('./tabs.js').Held | null} */
export function openMore(o) {
  close?.();
  const was = /** @type {HTMLElement | null} */ (document.activeElement);
  const minis = /** @type {[HTMLCanvasElement, string][]} */ ([]);
  let gone = false, hover = -1, guard = o.held ? Infinity : performance.now() + GUARD;
  const rows = o.doors.map((d) => {
    const c = d.mini ? h('canvas', { class: 't2-more-mini' }) : null;
    if (c && d.mini) minis.push([c, d.mini]);
    const b = h('button', { type: 'button', role: d.on ? 'menuitemcheckbox' : 'menuitem', class: 't2-more-row', dataset: { door: d.id } },
      h('i', {}, c || (d.sign && sign(d.sign, 22).el) || icon(d.icon || 'sliders-horizontal', 22)), h('span', {}, d.title),
      d.on ? h('em', { class: 't2-switch' }, h('em', { class: 't2-switch-knob' })) : h('b', {}, d.says?.() || ''));
    if (d.on) b.setAttribute('aria-checked', String(d.on()));
    b.addEventListener('click', () => { if (performance.now() > guard) go(o.doors.indexOf(d)); });
    return b;
  });
  const menu = h('div', { class: 't2-more', role: 'menu', 'aria-label': `${o.name} tools` }, ...rows);
  const layer = h('div', { class: 't2-more-layer' }, menu);
  const end = () => {
    if (gone) return; gone = true; close = null;
    const d = drop; drop = null; d?.();
    layer.remove(); document.removeEventListener('keydown', key, true);
    if (was?.isConnected && layer.dataset.keys) was.focus({ preventScroll: true });
  };
  let drop = deps.overlay('sheet', 'ed-more', () => { drop = null; end(); });
  const go = (/** @type {number} */ i) => {
    const d = o.doors[i];
    if (!d) return;
    env.tick('detent');
    if (d.on) { d.run?.(); rows[i].setAttribute('aria-checked', String(d.on())); return; }   // (a switch stays, to be seen turning)
    end();
    if (d.open) o.open(d.open); else d.run?.();
  };
  const key = (/** @type {KeyboardEvent} */ e) => {
    const n = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    layer.dataset.keys = '1';
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } else if (n) { e.preventDefault(); e.stopPropagation(); rows[(rows.indexOf(/** @type {any} */ (document.activeElement)) + n + rows.length) % rows.length]?.focus(); } else if (e.key === 'Tab') { e.preventDefault(); }
  };
  document.addEventListener('keydown', key, true);
  layer.addEventListener('pointerdown', (e) => { if (e.target === layer) layer.dataset.out = '1'; });
  layer.addEventListener('click', (e) => { if (e.target === layer && performance.now() > guard) end(); });
  layer.addEventListener('contextmenu', (e) => e.preventDefault());
  o.root.append(layer);
  // where: over the words' box, its left edge at the word
  const R = o.root.getBoundingClientRect(), w = o.word.getBoundingClientRect(), box = (o.word.parentElement || o.word).getBoundingClientRect(), W = Math.min(276, R.width - 32), left = Math.max(16, Math.min(R.width - W - 16, w.left - R.left - 14));
  menu.style.width = `${W}px`; menu.style.left = `${left}px`;
  if (box.top - R.top > R.height / 2) { menu.style.bottom = `${R.bottom - box.top + 8}px`; menu.style.maxHeight = `${box.top - R.top - 20}px`; menu.style.transformOrigin = `${w.left - R.left + w.width / 2 - left}px calc(100% + 30px)`; }
  else { menu.style.top = `${box.bottom - R.top + 8}px`; menu.style.maxHeight = `${R.bottom - box.bottom - 20}px`; menu.style.transformOrigin = `${w.left - R.left + w.width / 2 - left}px -30px`; }
  if (!env.reduced()) {
    const spring = getComputedStyle(o.root).getPropertyValue('--ed-spring') || 'ease-out';
    menu.animate([{ opacity: 0, transform: 'translateY(16px) scale(.72)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: spring });
    rows.forEach((r, i) => r.animate([{ opacity: 0, transform: `translateY(${10 + (rows.length - i) * 3}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, delay: (rows.length - 1 - i) * 16, easing: spring, fill: 'backwards' }));
  }
  for (const [c, kind] of minis) void drawMini(c, kind);
  if (!o.held) rows[0]?.focus({ preventScroll: true });
  close = end;
  const over = (/** @type {number} */ x, /** @type {number} */ y) => {
    const i = rows.findIndex((r) => { const q = r.getBoundingClientRect(); return x > q.left && x < q.right && y >= q.top && y < q.bottom; });
    if (i === hover) return;
    rows[hover]?.classList.remove('hov'); hover = i; rows[i]?.classList.add('hov');
    if (i >= 0) env.tick('detent');
  };
  return {
    over,
    drop: () => { guard = performance.now() + GUARD; const i = hover; rows[i]?.classList.remove('hov'); hover = -1; if (i >= 0) go(i); return i >= 0; },
  };
}
