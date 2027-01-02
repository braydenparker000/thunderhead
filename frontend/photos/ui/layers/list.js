// @ts-check
// The Mask tab's first part. With no mask on the photo: the tiles that start one (add.js). Once there is one: the masks,
// top first, and "New mask", which brings the tiles back. A row: its drag handle (hold and move to reorder), its kind,
// its name (a double tap renames it), its eye (on/off), and ⋯ (rename, duplicate, copy to other photos, delete; Undo in
// the line that follows). A mask the engine cannot draw as it is (pasted from a newer editor) says so on its row
// instead of being drawn wrong. (The document calls a mask with its adjustments a layer; the owner reads "mask".)
import * as deps from './deps.js';
import * as store from './store.js';
import * as M from './model.js';
import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { scene } from './scene.js';
import { tiles } from './add.js';
import { tiles as adjusts } from './adjust.js';
import { setView, view } from './view.js';
import { boardFor, own } from '../tools/board.js';
import { toolEvents } from '../editor/sheet.js';

/** The icon of a kind. @param {string} kind */
export const kindIcon = (kind) => ({ brush: 'paint-brush', linear: 'gradient', radial: 'circle-dashed', luma: 'sun-dim', color: 'drop', all: 'square', subject: 'selection-foreground', sky: 'cloud-sun' })[kind] || 'stack';

/** @param {HTMLElement} el */
export function renderList(el) {
  let drag = /** @type {any} */ (null), lastListKey = '', lastHeadKey = '', lastTilesKey = '', adding = false;
  const rows = h('div', { class: 'ly-list', role: 'listbox', 'aria-label': 'Masks' });
  const head = h('div', { class: 'ly-list-head' });
  const start = h('div', {});
  el.replaceChildren(head, start, rows);
  const setAdding = (/** @type {boolean} */ on) => { if (adding === on) return; adding = on; draw(); };

  const subTextOf = (/** @type {M.Layer} */ l) => {
    const kind = l.mask.items[0]?.kind || 'linear', why = M.renders(l, deps.caps(), store.segmentation());
    if (why.length) return 'Shows after the engine update';
    const done = Object.entries(l.adjust).filter(([, v]) => typeof v === 'number' && v !== 0).sort((a, b) => Math.abs(Number(b[1])) / (b[0] === 'exposure' ? 1 : 100) - Math.abs(Number(a[1])) / (a[0] === 'exposure' ? 1 : 100))
      .slice(0, 2).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} ${Number(v) > 0 ? '+' : '−'}${k === 'exposure' ? Math.abs(Number(v)).toFixed(2) : Math.abs(Math.round(Number(v)))}`);
    const more = l.mask.items.length - 1, own = l.name.startsWith(M.NAMES[kind]);   // (a mask still called by its kind does not say it twice)
    return [...(own && !more ? [] : [`${own ? '' : M.NAMES[kind]}${more ? `${own ? '' : ' '}+ ${more} part${more > 1 ? 's' : ''}` : ''}`]), ...(done.length ? done : ['No adjustments yet']), ...(l.opacity < 100 ? [`${l.opacity}%`] : [])].join(' · ');
  };

  const draw = () => {
    if (drag || rows.querySelector('.ly-rename')) return;   // a row is being moved or renamed: the list stays as it is until it lands
    const ls = store.layers(), sel = store.chosenId(), c = deps.caps(), fresh = adding || !ls.length;
    if (!ls.length) adding = false;
    head.hidden = !ls.length; rows.hidden = fresh; start.hidden = !fresh;
    const headKey = `${ls.length}|${adding}`;
    if (headKey !== lastHeadKey) {
      lastHeadKey = headKey;
      head.replaceChildren(h('span', { class: 'ly-count' }, adding ? 'New mask' : `${ls.length} mask${ls.length > 1 ? 's' : ''}`),
        h('button', { type: 'button', class: 'ly-add', 'aria-expanded': String(adding), onclick: () => setAdding(!adding) }, adding ? null : icon('plus', 18), adding ? 'Cancel' : 'New mask'));
    }
    const tilesKey = fresh ? `${store.segmentation()}|${c.kinds.join()}|${ls.length >= c.layers}|${ls.length}` : '';
    if (tilesKey !== lastTilesKey && !start.querySelector('[aria-busy]')) {
      lastTilesKey = tilesKey;
      start.replaceChildren(...(fresh ? [tiles(() => { adding = false; lastTilesKey = ''; draw(); })] : []));
    }
    const listKey = `${sel}|${ls.map((l) => `${l.id}:${l.name}:${l.on}:${l.mask.items[0]?.kind || ''}:${l.mask.items.length}:${M.renders(l, c, store.segmentation()).length}`).join('|')}`;
    if (listKey !== lastListKey) {
      lastListKey = listKey;
      rows.replaceChildren(...[...ls].reverse().map((l, k) => row(l, ls.length - 1 - k, l.id === sel)));
    } else {
      for (const l of ls) {
        const sub = rows.querySelector(`.ly-row[data-id="${l.id}"] .ly-row-sub`);
        if (sub) { const next = subTextOf(l); if (sub.textContent !== next) sub.textContent = next; }
      }
    }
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
    grip, h('span', { class: `ly-kind k-${kind}`, 'aria-hidden': 'true' }, scene(kind)), h('span', { class: 'ly-row-text' }, name, sub), eye, more);
    let tapAt = 0;
    name.addEventListener('click', () => { const t = performance.now(); if (t - tapAt < 320 && on) rename(l, name); tapAt = t; });
    grip.addEventListener('pointerdown', (e) => startDrag(e, l, at, r));
    return r;
  };

  /** Reorders by the handle: the row follows the finger, the others make room, and it lands where it was let go. */
  const startDrag = (/** @type {PointerEvent} */ e, /** @type {M.Layer} */ l, /** @type {number} */ at, /** @type {HTMLElement} */ r) => {
    e.stopPropagation(); e.preventDefault();
    const all = /** @type {HTMLElement[]} */ ([...rows.querySelectorAll('.ly-row')]), hgt = r.getBoundingClientRect().height, i0 = all.indexOf(r), n = all.length;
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
      if (ev.type === 'pointerup' && to !== i0) store.moveLayer(l.id, n - 1 - to); else draw();   // shown top first: the list's place k is the stack's n − 1 − k
    };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    void at;
  };
  draw();
  const off = store.listen(() => { if (el.isConnected) draw(); else off(); });
}

/** The sheet at its lowest. No mask yet, or a new one wanted: the pictures of every way to start one, two rows that
 * scroll across. Once there is one: the masks in a row (the top one first, the chosen one ringed) and, under it, the
 * chosen mask's own strip, so a mask is made and adjusted without the sheet ever covering more of the photo.
 * @param {HTMLElement} el */
export function peekMasks(el) {
  const box = h('div', { class: 'ly-strip' }), strip = h('div', { class: 'ly-under' });
  let was = '', adding = false, end = /** @type {(() => void) | null} */ (null);
  const erase = { id: 'erase', title: 'Erase', icon: 'eraser', on: () => !!view.brush.erase, run: () => setView({ brush: { ...view.brush, erase: !view.brush.erase } }) };
  const size = own('brush.size', 'Brush size', { min: 4, max: 300, def: 60, unit: ' px', get: () => view.brush.size, put: (v) => setView({ brush: { ...view.brush, size: Math.round(v) } }) });
  const all = { id: 'all', title: 'More', icon: 'sliders-horizontal', run: () => toolEvents.dispatchEvent(new CustomEvent('rise')) };
  const board = boardFor('layer', () => [store.chosenItem()?.kind === 'brush' ? [erase, size, ...adjusts(['exposure', 'highlights', 'shadows', 'temp']), all] : [...adjusts(['exposure', 'contrast', 'highlights', 'shadows', 'temp', 'saturation']), all]], {}, store.listen);
  const draw = () => {
    if (box.querySelector('[aria-busy]')) return;
    const ls = store.layers(), sel = store.chosenId(), fresh = !ls.length || adding, key = `${adding}|${store.segmentation()}|${sel}|${ls.map((l) => `${l.id}:${l.name}:${l.on}:${l.mask.items[0]?.kind}`).join('|')}`;
    if (key === was) return;
    was = key;
    box.classList.toggle('two', fresh);
    const one = !fresh && !!store.chosen();
    if (one && !end) end = board(strip); else if (!one && end) { end(); end = null; strip.replaceChildren(); }
    const tile = (/** @type {HTMLElement} */ pic, /** @type {string} */ words, /** @type {string} */ cls, /** @type {() => void} */ run) => h('button', { type: 'button', class: `ly-tile${cls}`, onclick: run }, h('span', { class: 'ly-tile-pic' }, pic), h('span', { class: 'ly-tile-name' }, words));
    if (fresh) {
      const t = tiles(() => { adding = false; was = ''; draw(); });
      if (ls.length) t.prepend(tile(h('span', { class: 'ly-tile-new' }, icon('caret-left', 24)), 'Back', ' key', () => { adding = false; draw(); }));
      box.replaceChildren(t); return;
    }
    box.replaceChildren(h('div', { class: 'ly-tiles' }, h('div', { class: 'ly-tiles-row' },
      tile(h('span', { class: 'ly-tile-new' }, icon('plus', 24)), 'New', ' key', () => { adding = true; draw(); }),
      ...[...ls].reverse().map((l) => { const t = tile(scene(l.mask.items[0]?.kind || 'linear'), l.name, `${l.id === sel ? ' on' : ''}${l.on ? '' : ' off'}`, () => store.choose(l.id)); t.setAttribute('aria-pressed', String(l.id === sel)); return t; }))));
  };
  draw(); el.append(box, strip);
  const off = store.listen(draw);
  return () => { off(); end?.(); box.remove(); strip.remove(); };
}

/** Renames in place: the name becomes a field; Enter or leaving it keeps the new name, Escape the old. @param {M.Layer} l @param {HTMLElement} name */
function rename(l, name) {
  const f = h('input', { class: 'ly-rename', type: 'text', value: l.name, maxlength: '40', 'aria-label': 'Mask name' });
  name.replaceWith(f); f.focus(); f.select();
  let gone = false;
  const done = (/** @type {boolean} */ keep) => { if (gone) return; gone = true; f.replaceWith(name); if (keep) store.rename(l.id, f.value); store.tell(); };
  f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
  f.addEventListener('click', (e) => e.stopPropagation());
  f.addEventListener('blur', () => done(true));
}

/** A layer's actions. @param {M.Layer} l @param {HTMLElement} from */
function menu(l, from) {
  const close = popover(from, 'Mask actions', [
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
