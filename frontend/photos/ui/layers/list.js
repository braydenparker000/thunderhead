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
import { signOfKind, starts } from './add.js';
import { tiles as adjusts } from './adjust.js';
import { maskShown, setView, sizing, view } from './view.js';
import { env } from '../controls/h.js';
import { openMore } from '../editor/more.js';
import { pop } from '../editor/pop.js';
import { boardFor, own } from '../tools/board.js';
import { toolEvents } from '../editor/sheet.js';

/** The sign of a kind. */
export const kindIcon = signOfKind;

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
    rows.hidden = fresh; start.hidden = !fresh;
    const headKey = `${ls.length}|${adding}`;
    if (headKey !== lastHeadKey) {
      lastHeadKey = headKey;
      head.hidden = adding || !ls.length;
      head.replaceChildren(h('button', { type: 'button', class: 'ly-add', onclick: () => setAdding(true) }, icon('plus', 20), 'New mask'));
    }
    const tilesKey = fresh ? `${store.segmentation()}|${c.kinds.join()}|${ls.length >= c.layers}|${ls.length}` : '';
    if (tilesKey !== lastTilesKey && !start.querySelector('[aria-busy]')) {
      lastTilesKey = tilesKey;
      start.replaceChildren(...(fresh ? [starts(() => { adding = false; lastTilesKey = ''; draw(); }, { title: ls.length ? 'New mask' : '', cancel: ls.length ? () => setAdding(false) : undefined })] : []));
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

  const paint = (/** @type {HTMLElement} */ pic, /** @type {M.Layer} */ l) => { const url = deps.maskPicture(l); if (url) { pic.style.backgroundImage = `url("${url}")`; pic.classList.add('made'); } };
  /** A layer's row. @param {M.Layer} l @param {number} at its place, bottom 0 @param {boolean} on chosen */
  const row = (l, at, on) => {
    const kind = l.mask.items[0]?.kind || 'linear', why = M.renders(l, deps.caps(), store.segmentation());
    const pic = h('span', { class: 'ly-pic', 'aria-hidden': 'true' }, icon(kindIcon(kind), 20));
    paint(pic, l);
    const name = h('span', { class: 'ly-row-name' }, l.name);
    const sub = h('span', { class: 'ly-row-sub' }, subTextOf(l));
    const grip = h('span', { class: 'ly-grip', role: 'button', 'aria-label': `Move ${l.name}: hold and drag`, tabindex: '-1' }, icon('dots-six-vertical', 18));
    const eye = h('button', { type: 'button', class: `ly-eye${l.on ? '' : ' off'}`, 'aria-pressed': String(l.on), 'aria-label': `${l.name} ${l.on ? 'shown' : 'hidden'}`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); store.toggle(l.id); } }, icon(l.on ? 'eye' : 'eye-slash', 20));
    const more = h('button', { type: 'button', class: 'ly-more', 'aria-label': `${l.name} actions`, 'aria-haspopup': 'menu', onclick: (/** @type {MouseEvent} */ e) => { e.stopPropagation(); menu(l, /** @type {HTMLElement} */ (e.currentTarget)); } }, icon('dots-three', 20));
    const r = h('div', { class: `ly-row${on ? ' chosen' : ''}${l.on ? '' : ' hidden'}${why.length ? ' waiting' : ''}`, role: 'option', 'aria-selected': String(on), tabindex: '0', dataset: { id: l.id },
      onclick: () => store.choose(l.id), onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); store.choose(l.id); } else if (e.key === 'F2') rename(l, name); } },
    grip, pic, h('span', { class: 'ly-row-text' }, name, sub), eye, more);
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
  // (a picture that comes goes in its own place: the rows stay, and with them a tap half made)
  const offPic = deps.onPicture((key) => { if (key.startsWith('mask:') && rows.isConnected) for (const l of store.layers()) { const pic = /** @type {HTMLElement | null} */ (rows.querySelector(`.ly-row[data-id="${l.id}"] .ly-pic`)); if (pic) paint(pic, l); } });
  const off = store.listen(() => { if (el.isConnected) draw(); else { off(); offPic(); } });
}

const HAND = ['brush', 'luma', 'color'];
/** Whether the mask shows on the photo now, and the eye that says so. */
const shows = () => maskShown();
/** @param {boolean} on */
const show = (on) => setView(on ? { adjusting: false, ...(view.display === 'off' ? { display: 'red' } : {}) } : view.whileAdjusting ? { display: 'off' } : { adjusting: true });
/** The Mask tool under the photo. No mask yet, or a new one wanted: a sign for every way to start one. Once there is one: the masks as
 * small pictures of this photo (the top one first, the chosen one ringed; tapped again it opens what else a mask has), the eye that lays
 * it over the photo, the bin, and under them the chosen mask's own strip: its adjustments, or for a brush or a range what it is made with.
 * @param {HTMLElement} el */
export function peekMasks(el) {
  const box = h('div', { class: 'ly-masks' }), strip = h('div', { class: 'ly-under' });
  const rail = h('div', { class: 'ly-rail', role: 'listbox', 'aria-label': 'Masks', 'aria-orientation': 'horizontal' });
  const plus = h('button', { type: 'button', class: 'ly-plus', 'aria-label': 'New mask', onclick: () => { adding = true; draw(); } }, icon('plus', 22));
  const eye = h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': 'Show the mask on the photo', onclick: () => { env.tick('detent'); show(!shows()); } });
  const bin = h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': 'Delete this mask', onclick: () => { const l = store.chosen(); if (l) drop(l); } }, icon('trash', 22));
  const row = h('div', { class: 'ly-ml' }, plus, rail, eye, bin);
  let was = '', eyed = '', adding = false, last = '', end = /** @type {(() => void) | null} */ (null);
  const hand = /** @type {Map<string, boolean>} */ (new Map());   // (by mask: whether its strip shows what it is made with)
  /** Whether the strip shows what the chosen mask is made with: a brush with nothing painted, a range with nothing picked, or asked for. */
  const making = () => {
    const l = store.chosen(), m = store.chosenItem();
    if (!l || !m || !HAND.includes(m.kind)) return false;
    if (!hand.has(l.id) && !(m.kind === 'brush' ? m.strokes?.length : m.pick)) hand.set(l.id, true);   // (and it stays so while it is made, until Adjust)
    return !!hand.get(l.id);
  };
  const turnTo = (/** @type {boolean} */ on) => () => { const l = store.chosen(); if (!l) return; hand.set(l.id, on); if (on) show(true); else store.tell(); };
  const set = (/** @type {any} */ p) => setView({ brush: { ...view.brush, ...p } });
  const num = (/** @type {'size' | 'hardness' | 'flow'} */ k, /** @type {string} */ label, /** @type {any} */ o) => own(`brush.${k}`, label, { ...o, get: () => view.brush[k], put: (v) => { const b = { ...view.brush, [k]: Math.round(v) }; if (k !== 'flow') sizing(b.size, b.hardness / 100); set(b); } });
  const item = (/** @type {'feather' | 'range'} */ k, /** @type {string} */ label, /** @type {number} */ def) => own(`item.${k}`, label, { def, sign: k === 'range' ? 'over' : 'feather', get: () => store.chosenItem()?.[k] ?? def, put: (v, g) => { const l = store.chosen(), m = store.chosenItem(); if (l && m) store.setItem(l.id, m.id, { [k]: Math.round(v) }, `· ${label}`, `item:${k}:${g}`, `${Math.round(v)}`); } });
  const size = num('size', 'Size', { min: 4, max: 300, def: 60, unit: ' px', sign: 'size' }), hard = num('hardness', 'Hardness', { def: 50, sign: 'feather' }), flow = num('flow', 'Flow', { min: 1, def: 60, sign: 'opacity' });
  const K = { erase: { id: 'erase', title: 'Erase', icon: 'eraser', on: () => !!view.brush.erase, run: () => set({ erase: !view.brush.erase }) },
    auto: { id: 'auto', title: 'Edges', icon: 'magic-wand', on: () => !!view.brush.auto, run: () => set({ auto: !view.brush.auto }), hidden: () => !deps.caps().autoMask },   // (engine/brush-auto.js: a stroke keeps to the colour and tone where it began)
    adjust: { id: 'adjust', title: 'Adjust', icon: 'sliders-horizontal', run: turnTo(false) }, brush: { id: 'brush', title: 'Brush', icon: 'paint-brush', run: turnTo(true) }, pick: { id: 'pick', title: 'Range', icon: 'eyedropper', run: turnTo(true) } };
  const R = { range: item('range', 'Range', 30), soft: item('feather', 'Smooth', 50) };
  const board = boardFor('layer', () => {
    const k = store.chosenItem()?.kind || '';
    if (making()) return [k === 'brush' ? [size, hard, flow, K.erase, K.auto, K.adjust] : [R.range, R.soft, K.adjust]];
    return [[...(HAND.includes(k) ? [k === 'brush' ? K.brush : K.pick] : []), ...adjusts(HAND.includes(k) ? ['exposure', 'highlights', 'shadows', 'temp', 'saturation'] : ['exposure', 'contrast', 'highlights', 'shadows', 'temp', 'saturation'])]];
  }, {}, store.listen);
  const tile = (/** @type {M.Layer} */ l, /** @type {boolean} */ on) => {
    const first = l.mask.items[0]?.kind || 'linear', pic = h('span', { class: 'ly-pic' }, icon(signOfKind(first), 20));
    const b = h('button', { type: 'button', class: `ly-m${l.on ? '' : ' off'}`, role: 'option', 'aria-selected': String(on), tabindex: on ? '0' : '-1', dataset: { id: l.id } }, pic, h('span', { class: 'ly-m-n' }, h('span', {}, l.name.replace(/ (gradient|range)\b/, '')), on ? icon('caret-down', 10) : null));
    b.addEventListener('click', () => { if (store.chosenId() !== l.id) { env.tick('detent'); store.choose(l.id); } else if (performance.now() > quiet) more(l, b, null); });
    return b;
  };
  let quiet = 0;
  /** What else a mask has, from its picture. @param {M.Layer} l @param {HTMLElement} from @param {any} held */
  const more = (l, from, held) => {
    const open = (/** @type {string} */ section) => toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab: 'layers', section } })), now = () => store.layers().find((x) => x.id === l.id) || l, n = Object.values(l.adjust).filter((v) => typeof v === 'number' && v).length;
    openMore({ root: /** @type {HTMLElement} */ (el.closest('.t2-ed')), word: from, name: l.name, held: !!held, open, doors: [
      { id: 'all', title: 'All controls', icon: 'sliders-horizontal', open: '*', says: () => (n ? `${n} changed` : '') },
      { id: 'mask', title: 'Edges and parts', icon: 'circle-dashed', open: 'mask', says: () => (l.mask.items.length > 1 ? `${l.mask.items.length} parts` : l.opacity < 100 ? `${l.opacity}%` : '') },
      { id: 'invert', title: 'Invert', icon: 'invert', on: () => !!now().mask.invert, run: () => store.setMask(l.id, 'invert', !now().mask.invert) },
      { id: 'on', title: 'On', icon: 'eye', on: () => now().on, run: () => store.toggle(l.id) },
      { id: 'name', title: 'Rename', icon: 'pencil-simple', run: () => askName(l) },
      { id: 'twice', title: 'Duplicate', icon: 'copy', run: () => store.duplicate(l.id) },
      { id: 'copy', title: 'Copy to other photos', icon: 'clipboard-text', run: () => void copyLayer(l) },
      ...(store.layers().length > 1 ? [{ id: 'order', title: 'Order', icon: 'stack', open: 'layers' }] : []),
    ] });
  };
  const draw = () => {
    if (box.querySelector('[aria-busy]')) return;
    const ls = store.layers(), sel = store.chosenId(), fresh = !ls.length || adding, key = `${adding}|${store.segmentation()}|${sel}|${ls.map((l) => `${l.id}:${l.name}:${l.on}:${l.mask.items[0]?.kind}`).join('|')}`;
    if (sel !== last) { last = sel; if (view.adjusting) { setView({ adjusting: false }); } }   // (another mask in hand: it is seen first)
    if (key !== was) {
      was = key;
      const at = rail.scrollLeft;
      if (fresh) { eyed = ''; box.replaceChildren(starts(() => { adding = false; was = ''; draw(); }, { title: ls.length ? 'New mask' : 'What to change', cancel: ls.length ? () => { adding = false; draw(); } : undefined })); }
      else { rail.replaceChildren(...[...ls].reverse().map((l) => tile(l, l.id === sel))); box.replaceChildren(row); }
      if (!fresh) { rail.scrollLeft = at; const on = /** @type {HTMLElement | null} */ (rail.querySelector('[aria-selected=true]')); if (on) requestAnimationFrame(() => on.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })); }
    }
    const one = !fresh && !!store.chosen();
    if (one && !end) end = board(strip); else if (!one && end) { end(); end = null; strip.replaceChildren(); }
    for (const k of [eye, bin]) k.disabled = !one;
    if (!fresh) { pictures(); const e = one && shows() ? 'eye' : 'eye-slash'; if (e !== eyed) { eyed = e; eye.replaceChildren(icon(e, 22)); eye.setAttribute('aria-pressed', String(e === 'eye')); } }
  };
  /** Each mask's own picture, as it is now (the one it had stays until the new one is made; none is asked for while a finger works). */
  const pictures = () => {
    if (deps.engine.pinching()) return;
    for (const l of store.layers()) {
      const pic = /** @type {HTMLElement | null} */ (rail.querySelector(`[data-id="${l.id}"] .ly-pic`)); if (!pic) continue;
      const url = deps.maskPicture(l); if (!url || pic.dataset.url === url) continue;
      pic.dataset.url = url; pic.style.backgroundImage = `url("${url}")`; pic.classList.add('made');
    }
  };
  draw(); el.append(box, strip);
  const off = store.listen(draw), offPic = deps.onPicture((key) => { if (key.startsWith('mask:') && rail.isConnected) pictures(); });
  return () => { off(); offPic(); end?.(); box.remove(); strip.remove(); };
}
/** Takes a mask off, with a way back. @param {M.Layer} l */
function drop(l) {
  const ls = store.layers(), i = ls.findIndex((x) => x.id === l.id), next = ls[i - 1] || ls[i + 1];
  store.removeLayer(l.id); if (next) store.choose(next.id);
  env.tick('done'); toast(`${l.name} deleted`, { label: 'Undo', run: () => { store.undo(); store.choose(l.id); } });
}
/** @param {M.Layer} l */
function askName(l) {
  pop({ title: 'Name', body: (el, close) => {
    const f = h('input', { class: 'ly-name', type: 'text', value: l.name, maxlength: '40', enterkeyhint: 'done', 'aria-label': 'Mask name', autocomplete: 'off' });
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); close(); } });
    el.append(f); let kept = false;
    const keep = () => { if (!kept) { kept = true; store.rename(l.id, f.value); store.tell(); } };
    f.addEventListener('change', keep); requestAnimationFrame(() => { f.focus(); f.select(); });
  } });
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
    ['trash', 'Delete', () => drop(l)],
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
