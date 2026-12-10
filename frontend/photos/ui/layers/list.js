// @ts-check
// The Layers section: the photo's layers top first (as Capture One lists them), the Background row at the foot (the
// photo's own adjustments), and under them the chosen layer's opacity. A row: its drag handle (hold and move to
// reorder), its kind, its name (a double tap renames it), its eye (on/off), and ⋯ (rename, duplicate, copy to other
// photos, delete — Undo in the line that follows). "Add" opens the menu of kinds. A layer the engine cannot draw as it
// is (pasted from a newer editor) says so on its row instead of being drawn wrong.
import * as deps from './deps.js';
import * as store from './store.js';
import * as M from './model.js';
import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { openAdd } from './add.js';

/** The icon of a kind. @param {string} kind */
export const kindIcon = (kind) => ({ brush: 'paint-brush', linear: 'gradient', radial: 'circle-dashed', luma: 'sun', color: 'drop', all: 'square', subject: 'person', sky: 'mountains' })[kind] || 'stack';

/** @param {HTMLElement} el */
export function renderList(el) {
  let slider = /** @type {any} */ (null), sliderFor = '', gesture = '', drag = /** @type {any} */ (null), lastListKey = '', lastHeadKey = '';
  const rows = h('div', { class: 'ly-list', role: 'listbox', 'aria-label': 'Layers' });
  const head = h('div', { class: 'ly-list-head' });
  const foot = h('div', { class: 'ly-list-foot' });
  el.replaceChildren(head, rows, foot);

  const subTextOf = (/** @type {M.Layer} */ l) => {
    const kind = l.mask.items[0]?.kind || 'linear', why = M.renders(l, deps.caps(), store.segmentation());
    if (why.length) return 'Shows after the engine update';
    const done = Object.entries(l.adjust).filter(([, v]) => typeof v === 'number' && v !== 0).sort((a, b) => Math.abs(Number(b[1])) / (b[0] === 'exposure' ? 1 : 100) - Math.abs(Number(a[1])) / (a[0] === 'exposure' ? 1 : 100))
      .slice(0, 2).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} ${Number(v) > 0 ? '+' : '−'}${k === 'exposure' ? Math.abs(Number(v)).toFixed(2) : Math.abs(Math.round(Number(v)))}`);
    return [`${M.NAMES[kind]}${l.mask.items.length > 1 ? ` + ${l.mask.items.length - 1}` : ''}`, ...(done.length ? done : ['no adjustments yet']), ...(l.opacity < 100 ? [`${l.opacity}%`] : [])].join(' · ');
  };

  const draw = async () => {
    if (drag || rows.querySelector('.ly-rename')) return;   // a row is being moved or renamed: the list stays as it is until it lands
    const ls = store.layers(), sel = store.chosenId(), c = deps.caps(), full = ls.length >= c.layers;
    const headKey = `${ls.length}|${c.layers}|${full}`;
    if (headKey !== lastHeadKey) {
      lastHeadKey = headKey;
      const add = h('button', { type: 'button', class: 'ly-add', 'aria-haspopup': 'menu', onclick: (/** @type {MouseEvent} */ e) => openAdd(/** @type {HTMLElement} */ (e.currentTarget)) }, icon('plus', 18), 'Add');
      head.replaceChildren(...[h('span', { class: 'ly-count' }, `${ls.length} of ${c.layers}`), full ? h('span', { class: 'ly-note' }, `${c.layers} layers is the most for now`) : null, add].filter((x) => !!x).map((x) => /** @type {Node} */ (x)));
    }
    const listKey = `${sel}|${ls.map((l) => `${l.id}:${l.name}:${l.on}:${l.mask.items[0]?.kind || ''}:${l.mask.items.length}:${M.renders(l, c, store.segmentation()).length}`).join('|')}`;
    if (listKey !== lastListKey) {
      lastListKey = listKey;
      rows.replaceChildren(...[...ls].reverse().map((l, k) => row(l, ls.length - 1 - k, l.id === sel)), bgRow(sel === 'bg'));
    } else {
      for (const l of ls) {
        const sub = rows.querySelector(`.ly-row[data-id="${l.id}"] .ly-row-sub`);
        if (sub) { const next = subTextOf(l); if (sub.textContent !== next) sub.textContent = next; }
      }
    }
    // the chosen layer's opacity, under the list
    const l = store.chosen();
    if (!l) { foot.replaceChildren(); slider = null; sliderFor = ''; return; }
    if (sliderFor !== l.id) {
      const make = await deps.sliderFn();
      sliderFor = l.id;
      slider = make({ control: { id: 'layer.opacity', label: 'Opacity', min: 0, max: 100, step: 1, def: 100, fine: 0.1, unit: '%', format: (/** @type {number} */ v) => `${Math.round(v)}%` },
        value: l.opacity, start: 100,
        onInput: (/** @type {number} */ v) => { gesture ||= `opacity:${l.id}:${Date.now()}`; store.opacity(l.id, v, gesture); },
        onCommit: (/** @type {number} */ v) => { store.opacity(l.id, v, gesture || `opacity:${l.id}:${Date.now()}`); gesture = ''; } });
      foot.replaceChildren(slider.el || slider);
    } else slider?.set?.(l.opacity);
  };

  /** A layer's row. @param {M.Layer} l @param {number} at its place, bottom 0 @param {boolean} on chosen */
  const row = (l, at, on) => {
    const kind = l.mask.items[0]?.kind || 'linear', why = M.renders(l, deps.caps(), store.segmentation());
    const name = h('span', { class: 'ly-row-name' }, l.name);
    const sub = h('span', { class: 'ly-row-sub' }, subTextOf(l));
    const grip = h('span', { class: 'ly-grip', role: 'button', 'aria-label': `Move ${l.name}: hold and drag`, tabindex: '-1' }, icon('dots-six-vertical', 18));
    const eye = h('button', { type: 'button', class: `ly-eye${l.on ? '' : ' off'}`, 'aria-pressed': String(l.on), 'aria-label': `${l.name} ${l.on ? 'shown' : 'hidden'}`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); store.toggle(l.id); } }, icon(l.on ? 'eye' : 'eye-slash', 20));
    const more = h('button', { type: 'button', class: 'ly-more', 'aria-label': `${l.name} actions`, 'aria-haspopup': 'menu', onclick: (/** @type {MouseEvent} */ e) => { e.stopPropagation(); menu(l, /** @type {HTMLElement} */ (e.currentTarget)); } }, icon('dots-three', 20));
    const r = h('div', { class: `ly-row${on ? ' chosen' : ''}${l.on ? '' : ' hidden'}${why.length ? ' waiting' : ''}`, role: 'option', 'aria-selected': String(on), tabindex: '0', dataset: { id: l.id },
      onclick: () => store.choose(l.id), onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); store.choose(l.id); } else if (e.key === 'F2') rename(l, name); } },
    grip, h('span', { class: `ly-kind k-${kind}`, 'aria-hidden': 'true' }, icon(kindIcon(kind), 18)), h('span', { class: 'ly-row-text' }, name, sub), eye, more);
    let tapAt = 0;
    name.addEventListener('click', () => { const t = performance.now(); if (t - tapAt < 320 && on) rename(l, name); tapAt = t; });
    grip.addEventListener('pointerdown', (e) => startDrag(e, l, at, r));
    return r;
  };
  const bgRow = (/** @type {boolean} */ on) => h('div', { class: `ly-row bg${on ? ' chosen' : ''}`, role: 'option', 'aria-selected': String(on), tabindex: '0', dataset: { id: 'bg' },
    onclick: () => store.choose('bg'), onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); store.choose('bg'); } } },
  h('span', { class: 'ly-grip none', 'aria-hidden': 'true' }), h('span', { class: 'ly-kind k-bg', 'aria-hidden': 'true' }, icon('image-square', 18)),
  h('span', { class: 'ly-row-text' }, h('span', { class: 'ly-row-name' }, 'Background'), h('span', { class: 'ly-row-sub' }, 'The whole photo’s own adjustments')));

  /** Reorders by the handle: the row follows the finger, the others make room, and it lands where it was let go. */
  const startDrag = (/** @type {PointerEvent} */ e, /** @type {M.Layer} */ l, /** @type {number} */ at, /** @type {HTMLElement} */ r) => {
    e.stopPropagation(); e.preventDefault();
    const all = /** @type {HTMLElement[]} */ ([...rows.querySelectorAll('.ly-row:not(.bg)')]), hgt = r.getBoundingClientRect().height, i0 = all.indexOf(r), n = all.length;
    drag = { id: e.pointerId, y: e.clientY, i: i0 };
    r.classList.add('lifted'); /** @type {Element} */ (e.currentTarget).setPointerCapture?.(e.pointerId);
    const grip = /** @type {HTMLElement} */ (e.currentTarget);
    const mv = (/** @type {PointerEvent} */ ev) => {
      if (ev.pointerId !== drag?.id) return;
      const dy = ev.clientY - drag.y, to = Math.max(0, Math.min(n - 1, i0 + Math.round(dy / hgt)));
      drag.i = to; r.style.transform = `translateY(${dy}px)`;
      all.forEach((x, k) => { if (x === r) return; const shift = k > i0 && k <= to ? -hgt : k < i0 && k >= to ? hgt : 0; x.style.transform = shift ? `translateY(${shift}px)` : ''; });
    };
    const up = (/** @type {PointerEvent} */ ev) => {
      if (ev.pointerId !== drag?.id) return;
      grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
      const to = drag.i; drag = null;
      for (const x of all) x.style.transform = ''; r.classList.remove('lifted');
      if (ev.type === 'pointerup' && to !== i0) store.moveLayer(l.id, n - 1 - to); else void draw();   // shown top first: the list's place k is the stack's n − 1 − k
    };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    void at;
  };
  draw();
  const off = store.listen(() => { if (el.isConnected) void draw(); else off(); });
}

/** Renames in place: the name becomes a field; Enter or leaving it keeps the new name, Escape the old. @param {M.Layer} l @param {HTMLElement} name */
function rename(l, name) {
  const f = h('input', { class: 'ly-rename', type: 'text', value: l.name, maxlength: '40', 'aria-label': 'Layer name' });
  name.replaceWith(f); f.focus(); f.select();
  let gone = false;
  const done = (/** @type {boolean} */ keep) => { if (gone) return; gone = true; f.replaceWith(name); if (keep) store.rename(l.id, f.value); store.tell(); };
  f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
  f.addEventListener('click', (e) => e.stopPropagation());
  f.addEventListener('blur', () => done(true));
}

/** A layer's actions. @param {M.Layer} l @param {HTMLElement} from */
function menu(l, from) {
  const close = popover(from, 'Layer actions', [
    ['pencil-simple', 'Rename', () => { const n = /** @type {HTMLElement | null} */ (document.querySelector(`.ly-row[data-id="${l.id}"] .ly-row-name`)); store.choose(l.id); if (n) rename(l, n); }],
    ['copy', 'Duplicate', () => store.duplicate(l.id)],
    ['clipboard-text', 'Copy to other photos', () => copyLayer(l)],
    ['trash', 'Delete', () => { store.removeLayer(l.id); toast(`${l.name} deleted`, { label: 'Undo', run: () => deps.engine.undo() }); }],
  ]);
  void close;
}
/** Copies a layer for another photo: the clipboard where the phone allows it, and this phone's own note of it. @param {M.Layer} l */
export async function copyLayer(l) {
  const text = M.toClip(l);
  try { localStorage.setItem('th.layers.clip', text); } catch { /* private window */ }
  try { await navigator.clipboard?.writeText(text); } catch { /* not allowed: the phone's own note is enough here */ }
  toast(`${l.name} copied · paste it on another photo`);
}

let closeActivePop = /** @type {(() => void) | null} */ (null);
/** A small menu under a key: rows of icon and words, a string among them an engraved caption over the rows after it,
 * null a thin rule; a tap outside or Escape closes it. Returns its close.
 * @param {HTMLElement} from @param {string} label @param {([string, string, () => void, boolean?] | string | null)[]} items */
export function popover(from, label, items) {
  closeActivePop?.();
  document.querySelector('.ly-pop')?.remove();
  const r = from.getBoundingClientRect();
  const box = h('div', { class: 'ly-pop', role: 'menu', 'aria-label': label });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (closeActivePop === close) closeActivePop = null;
    box.remove(); removeEventListener('pointerdown', outside, true); removeEventListener('keydown', key, true); from.focus?.({ preventScroll: true });
  };
  closeActivePop = close;
  for (const it of items) {
    if (it === null) { box.append(h('div', { class: 'ly-pop-rule', role: 'separator' })); continue; }
    if (typeof it === 'string') { box.append(h('div', { class: 'ly-pop-cap', role: 'presentation' }, it)); continue; }
    const [ic, words, run, off] = it;
    box.append(h('button', { type: 'button', role: 'menuitem', class: 'ly-pop-item', disabled: !!off, onclick: () => { close(); run(); } }, icon(ic, 20), h('span', {}, words)));
  }
  document.body.append(box);
  const b = box.getBoundingClientRect(), below = r.bottom + 6 + b.height < innerHeight - 8;
  box.style.left = `${Math.max(8, Math.min(innerWidth - b.width - 8, r.right - b.width))}px`;
  box.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - 6 - b.height)}px`;
  const outside = (/** @type {Event} */ e) => { if (!box.contains(/** @type {Node} */ (e.target))) close(); };
  const key = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  addEventListener('keydown', key, true);
  setTimeout(() => { if (!closed && box.isConnected) addEventListener('pointerdown', outside, true); });
  /** @type {HTMLElement | null} */ (box.querySelector('button:not([disabled])'))?.focus({ preventScroll: true });
  return close;
}
