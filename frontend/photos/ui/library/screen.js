// @ts-check
// The Library screen (EDITOR-ARCHITECTURE.md §3, §4.6): a top bar with the way home, what is shown (a tap picks another
// collection), search, the filter, select and the menu; one box of what to show (all, picks, rated, edited, rejects, with their
// counts), the other parts of a filter as chips under it; the virtualised grid; and Cull and Import over it, under the
// thumb (in select mode, the batch keys, the top bar saying how many).
// One state for the screen (`S`): what it shows (filter, sort, sections, tile size, the collection) and the selection;
// kept across a trip to the editor and a reload (§3.4: scroll anchored on the photo just left, the selection if in
// select mode). Photos come from app/store.js through the in-memory index (model.js); a change to some photos
// (store.js's `th-editor-photo`) re-derives their rows and repaints their tiles alone.
import * as store from '../../app/store.js';
import * as deps from './deps.js';
import * as cols from './collections.js';
import * as meta from './meta.js';
import * as thumbs from './thumbs.js';
import { Index, chips, compile, isEmpty } from './model.js';
import { Grid } from './grid.js';
import { h, icon, layer, count, sheetOpen } from './dom.js';
import { batchKeys, batchTop } from './batch.js';
import { filterSheet, collectionSheet, moreSheet } from './filters.js';
import * as left from '../../app/export-left.js';

/** Tile sizes, densest last: how wide a 3:2 photo is to be (portrait 412: 2, 3, 4, 6, 8 across; on its side more, and
 * half as wide again on a tablet or a desktop). */
const TARGET = [200, 136, 100, 68, 50];
const SAVED = 'ph.library';   // sessionStorage: the state to come back to after a reload (§3.4)
/** @typedef {import('./model.js').Filter} Filter @typedef {import('./model.js').Sort} Sort */
/** The screen's state. */
export const S = {
  filter: /** @type {Filter} */ ({}), sort: /** @type {Sort} */ ({ by: 'taken', dir: 'desc' }), by: /** @type {'day' | 'import'} */ ('day'), size: 1,
  selecting: false, sel: /** @type {Set<string>} */ (new Set()), last: '', open: /** @type {Set<string>} */ (new Set()), searching: false,
  anchor: /** @type {{ id: string, offset: number } | null} */ (null), left: /** @type {{ id: string, offset: number } | null} */ (null),
};
export const index = new Index();
/** The screen's parts while it is mounted. */
export const ui = { root: /** @type {HTMLElement | null} */ (null), grid: /** @type {Grid | null} */ (null), view: index.view({ filter: {}, sort: S.sort }), stop: new AbortController() };

/** Collection membership for the index's `collection` filter part. */
const ctx = { inCollection: (/** @type {import('./model.js').Row} */ r, /** @type {string} */ id) => cols.has(r.id, id, (rule) => compile(rule)(r)) };
/** The view now: the filter (with the collection), sort and sections. */
export const view = () => index.view({ filter: S.filter, sort: S.sort, by: S.by, open: S.open, ctx, key: JSON.stringify([S.filter, S.sort, S.by, [...S.open], cols.list().length]) });
/** A photo's record. @param {string} id */
export const photo = (id) => store.photos().find((p) => p.id === id);
/** The selection in the grid's order (those the filter hides now, after). */
export function selection() { const v = ui.view.rows.filter((r) => S.sel.has(r.id)).map((r) => r.id), seen = new Set(v); return [...v, ...[...S.sel].filter((id) => !seen.has(id))]; }

function persist() {
  try { sessionStorage.setItem(SAVED, JSON.stringify({ filter: S.filter, selecting: S.selecting, sel: S.selecting ? [...S.sel] : [], anchor: ui.grid?.anchor() || S.anchor, left: S.left })); } catch { /* a private window */ }
}
function revive() {
  try { const o = JSON.parse(sessionStorage.getItem(SAVED) || 'null'); if (o) Object.assign(S, { filter: o.filter || {}, selecting: !!o.selecting, sel: new Set(o.sel || []), anchor: o.anchor || null, left: o.left || null }); } catch { /* none */ }
  S.size = deps.setting('size', 1); S.sort = deps.setting('sort', S.sort); S.by = deps.setting('by', 'day');
}
let revived = false;

/** Shows the view again (the filter, sort or photos changed). `ids`: only these photos changed (one tile each when the
 * order holds). @param {string[]} [ids] */
export function redraw(ids) {
  const was = ui.view, v = view();
  ui.view = v;
  if (!ui.grid) return;
  const same = ids && was.rows.length === v.rows.length && was.sections.length === v.sections.length && v.rows.every((r, i) => r.id === was.rows[i].id);
  if (same) ui.grid.refresh(ids, v); else ui.grid.setView(v);
  bars();
}
/** The selection changed: marks, the count, the batch bar (not the chips: a paint calls this at every move). */
export function selected() {
  ui.grid?.marks();
  if (els.batch && S.selecting) { batchTop(els.batchTop); batchKeys(els.batch); }
  clearTimeout(persistT); persistT = /** @type {any} */ (setTimeout(persist, 300));
}
let persistT = 0;
/** Select mode on or off. @param {boolean} on */
export function selectMode(on) { S.selecting = on; if (!on) S.sel.clear(); ui.root?.classList.toggle('selecting', on); selected(); bars(); }
/** Select mode as a rung of the back ladder (EDITOR-ARCHITECTURE.md §3.2): Back ends the selecting before it leaves
 * Photos. Another screen on top takes the rung, not what is selected: it is put in again when the Library is back. A hold
 * begins it before the finger is up, when the browser takes no entry yet: the rung waits for the touch to end. */
let rung = /** @type {{ close: () => void } | null} */ (null), owed = false;
export function ladder() {
  if (!S.selecting) { const r = rung; rung = null; r?.close(); return; }
  if (rung) return;
  if (navigator.userActivation?.isActive === false) {
    if (owed) return;
    owed = true;
    const now = () => { if (owed) { owed = false; removeEventListener('click', now, true); removeEventListener('pointerup', soon, true); ladder(); } }, soon = () => { setTimeout(now); };
    addEventListener('click', now, true); addEventListener('pointerup', soon, true);   // (before the click is heard by a key, so a sheet it opens stands on this)
    return;
  }
  const me = { close: () => {} }, close = deps.rung('library-select', (why) => { if (rung !== me) return; rung = null; if (why === 'back') selectMode(false); });
  if (close) { me.close = close; rung = me; }
}
/** A new filter (chips, the sheet, the quick row, search). @param {Filter} f */
export function setFilter(f) { S.filter = f; redraw(); ui.grid?.scroll.scrollTo({ top: 0 }); persist(); }

// ---- the top bar and the plate ----
const els = /** @type {Record<string, HTMLElement>} */ ({});
function top() {
  els.title = h('span', null, 'Photos'); els.sub = h('p.lib-sub', { 'aria-live': 'polite' });
  els.find = h('input.lib-find', { type: 'search', placeholder: 'Find · a lens, a camera, ISO 3200, a name', 'aria-label': 'Find photos', enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false',
    oninput: (/** @type {Event} */ e) => { const t = /** @type {HTMLInputElement} */ (e.target).value; S.filter = { ...S.filter, text: t }; if (!t) delete S.filter.text; redraw(); persist(); } });
  els.findRow = h('div.lib-find-row', { hidden: true }, icon('search', 18), els.find);
  els.quick = h('nav.lib-quick', { 'aria-label': 'Show' }); els.chips = h('div.lib-chips', { role: 'toolbar', 'aria-label': 'Filters' });
  els.filter = h('button.lib-icon-btn', { onclick: () => filterSheet() }, icon('filter', 24), h('b.lib-chip-n'));
  els.batchTop = h('div.lib-batch-top', { hidden: true });
  els.selBtn = h('button.lib-icon-btn', { 'aria-label': 'Select', 'aria-pressed': 'false', onclick: () => selectMode(!S.selecting) }, icon('select'));
  els.titleBtn = h('button.lib-title-btn', { 'aria-haspopup': 'dialog', onclick: () => collectionSheet() }, els.title, icon('caret', 16));
  els.topRow = h('div.lib-top-row', null,
      h('button.lib-home.lib-icon-btn', { 'aria-label': 'Home', onclick: () => { persist(); deps.home(); } }, icon('back')),
      h('div.lib-heading', null, h('h1.lib-title', null, els.titleBtn), els.sub),
      h('button.lib-icon-btn', { 'aria-label': 'Find', 'aria-expanded': 'false', onclick: (/** @type {Event} */ e) => search(/** @type {HTMLElement} */ (e.currentTarget)) }, icon('search')),
      els.filter, els.selBtn,
      h('button.lib-icon-btn', { 'aria-label': 'Menu', onclick: () => moreSheet() }, icon('more')));
  return h('header.lib-top', null, els.topRow, els.batchTop, els.findRow, h('div.lib-show', null, els.quick), els.chips);
}
/** @param {HTMLElement} btn */
function search(btn) {
  S.searching = !S.searching; els.findRow.hidden = !S.searching; btn.setAttribute('aria-expanded', String(S.searching));
  if (S.searching) /** @type {HTMLInputElement} */ (els.find).focus(); else if (S.filter.text) { const f = { ...S.filter }; delete f.text; /** @type {HTMLInputElement} */ (els.find).value = ''; setFilter(f); }
}
const QUICK = /** @type {[string, Filter][]} */ ([['All', {}], ['Picks', { flag: ['pick'] }], ['Rated', { rating: 1 }], ['Edited', { edited: true }], ['Rejects', { flag: ['reject'] }]]);
const quickOf = (/** @type {Filter} */ f) => { const g = { ...f }; delete g.flag; delete g.rating; delete g.edited; return g; };
function plate() {
  els.keys = h('div.lib-keys', null,
    h('button.lib-key', { onclick: () => import('./cull.js').then((m) => m.cull(ui.view.rows[0]?.id)) }, icon('cull', 21), 'Cull'),
    h('button.lib-key.primary', { onclick: () => import('./import.js').then((m) => m.importSheet()) }, icon('import', 21), 'Import'));
  els.batch = h('div.lib-batch', { hidden: true });
  return h('footer.lib-plate', null, els.keys, els.batch);
}
/** `d` steps denser (sparser when under 0), remembered: a pinch on the grid, the slider in the menu. @param {number} d */
export function resize(d) {
  S.size = Math.max(0, Math.min(TARGET.length - 1, S.size + d));
  deps.setSetting('size', S.size); colsNow();
}
const colsFor = (/** @type {number} */ w) => Math.max(2, Math.min(12, Math.round(w / TARGET[S.size] / (Math.min(innerWidth, innerHeight) > 600 ? 1.5 : 1))));
function colsNow() { const g = ui.grid; if (g) g.setCols(colsFor(g.scroll.clientWidth || innerWidth)); }

/** The red line under the kind shown, as under the editor's tabs. */
function quickLine() {
  const on = /** @type {HTMLElement | null} */ (els.quick?.querySelector('.lib-q.on')), line = /** @type {HTMLElement | null} */ (els.quick?.querySelector('.lib-q-line'));
  els.quick?.classList.remove('tight');
  if (els.quick && els.quick.scrollWidth > els.quick.clientWidth + 1) els.quick.classList.add('tight');
  if (!line) return;
  line.style.opacity = on ? '1' : '0';
  if (on?.offsetWidth) line.style.transform = `translateX(${on.offsetLeft + 10}px) scaleX(${((on.offsetWidth - 20) / 100).toFixed(4)})`;
}
let chipsSig = '', quickSig = '', emptySig = '';
/** The bars' words and counts. */
export function bars() {
  const v = ui.view, n = v.total, shown = v.rows.reduce((s, r) => s + Math.max(1, r.count), 0), c = S.filter.collection ? cols.get(S.filter.collection) : null;
  const titleText = c ? c.name : 'Photos';
  if (els.title.textContent !== titleText) els.title.textContent = titleText;
  ui.root?.classList.toggle('none', !n);
  const subText = !n ? 'Kept on this phone' : isEmpty(S.filter) ? count(n, 'photo') : `${shown.toLocaleString('en-US')} of ${count(n, 'photo')}`;
  if (els.sub.textContent !== subText) els.sub.textContent = subText;
  const selStr = String(S.selecting);
  if (els.selBtn.getAttribute('aria-pressed') !== selStr) els.selBtn.setAttribute('aria-pressed', selStr);
  els.titleBtn.setAttribute('aria-label', `Collection: ${titleText}`);
  const base = quickOf(S.filter), curFilter = JSON.stringify(S.filter), baseStr = JSON.stringify(base);
  const quickOn = QUICK.find(([name, f]) => JSON.stringify({ ...base, ...f }) === curFilter || (name === 'All' && baseStr === curFilter))?.[1];
  // the filter key, and each other part of the filter with its × (rebuilt only when changed; what a quick key says is not said twice)
  const chipsKey = JSON.stringify([c?.name || '', S.filter]);
  if (chipsKey !== chipsSig) {
    chipsSig = chipsKey;
    const all = chips(S.filter, (id) => cols.get(id)?.name || 'Collection').filter((p) => p.key !== 'text' && p.key !== 'collection');
    const parts = quickOn ? all.filter((p) => !(p.key in quickOn)) : all;
    els.filter.setAttribute('aria-label', `Filters${all.length ? `, ${all.length} on` : ''}`); els.filter.classList.toggle('on', !!parts.length);
    /** @type {HTMLElement} */ (els.filter.lastChild).textContent = parts.length ? String(parts.length) : '';
    els.chips.replaceChildren(...parts.map((p) => h('button.lib-chip.on', { onclick: () => setFilter(p.without), 'aria-label': `${p.text}: remove` }, p.text, icon('x', 16))));
  }
  // the quick row's counts, updated in place when changed
  {
    const rows = [...index.rows.values()];
    const items = QUICK.map(([name, f]) => {
      const want = { ...base, ...f }, on = f === quickOn, t = compile(want, ctx);
      let k = 0; for (const r of rows) if (t(r)) k++;
      return { name, want, on, k };
    });
    const quickKey = JSON.stringify([baseStr, items.map((q) => [q.on, q.k])]), rejects = items[items.length - 1];
    if (quickKey !== quickSig) {
      quickSig = quickKey;
      if (els.quick.children.length > items.length) {
        items.forEach((q, idx) => {
          const btn = /** @type {HTMLElement & { _want?: Filter }} */ (els.quick.children[idx]);
          btn._want = q.want;
          btn.classList.toggle('on', q.on); btn.classList.toggle('none', !q.k && !q.on);
          btn.setAttribute('aria-current', String(q.on));
          const cnt = /** @type {HTMLElement} */ (btn.lastChild), txt = q.k.toLocaleString('en-US');
          if (cnt.textContent !== txt) cnt.textContent = txt;
        });
      } else {
        els.quick.replaceChildren(...items.map((q) => {
          const btn = /** @type {HTMLElement & { _want?: Filter }} */ (h(`button.lib-q${q.on ? '.on' : ''}${q.k || q.on ? '' : '.none'}`, { 'aria-current': String(q.on), onclick: () => setFilter(btn._want || q.want) }, h('span', null, q.name), h('span.lib-q-n', null, q.k.toLocaleString('en-US'))));
          btn._want = q.want;
          return btn;
        }), h('i.lib-q-line', { 'aria-hidden': 'true' }));
      }
      /** @type {HTMLElement} */ (els.quick.children[items.length - 1]).hidden = !rejects.k && !rejects.on;   // (a word for what is there)
      quickLine();
    }
  }
  // select mode: the batch keys in the plate
  ladder();
  els.keys.hidden = els.topRow.hidden = S.selecting; els.batch.hidden = els.batchTop.hidden = !S.selecting;
  if (S.selecting) { batchTop(els.batchTop); batchKeys(els.batch); }
  empty();
}
function empty() {
  const v = ui.view, none = !v.total, nothing = !none && !v.rows.length;
  els.empty.hidden = !(none || nothing) || !!els.blocked && !els.blocked.hidden;
  if (els.empty.hidden) return;
  const key = `${none ? 1 : 0}|${S.filter.text || ''}|${S.filter.collection || ''}`;
  if (key === emptySig) return;
  emptySig = key;
  els.empty.replaceChildren(
    h('p.lib-empty-title', { role: 'status' }, none ? 'No photos yet' : 'No photos match'),
    h('p.lib-empty-note', null, none ? 'Import brings RAFs and JPEGs from the phone’s files or a card. They stay on this phone.' : S.filter.text ? `Nothing for “${S.filter.text}” with these filters.` : 'Nothing with these filters.'),
    none ? h('button.lib-btn.primary', { onclick: () => import('./import.js').then((m) => m.importSheet()) }, 'Import photos') : h('button.lib-btn', { onclick: () => { /** @type {HTMLInputElement} */ (els.find).value = ''; setFilter(S.filter.collection ? { collection: S.filter.collection } : {}); } }, 'Clear filters'));
}

// ---- mount ----
/** Puts the Library into `el` (the router's screen). @param {HTMLElement} el @param {any} [route] */
export async function mount(el, route = {}) {
  chipsSig = quickSig = emptySig = '';
  await deps.ready();
  if (!revived) { revive(); revived = true; }
  if (route?.filter) S.filter = route.filter;
  if (route?.collection) S.filter = { ...S.filter, collection: route.collection };
  ui.stop = new AbortController();
  const lay = h('div.lib-layer'); layer.el = lay;
  els.empty = h('div.lib-empty', { hidden: true }); els.blocked = h('div.lib-blocked', { hidden: true, role: 'alert' });
  els.left = h('div.lib-left', { hidden: true, role: 'status' });
  const main = h('main.lib-main');
  const root = h('div.lib', { 'data-screen': 'library' }, top(), els.left, main, els.empty, els.blocked, plate(), lay);
  root.classList.toggle('selecting', S.selecting);
  el.append(root); ui.root = root;
  import('./import.js').then((m) => m.dropOn(root), () => {});   // photos dropped on it (a desktop)
  ui.grid = new Grid(main, {
    open: (id, tile) => { S.left = { id, offset: tile.getBoundingClientRect().top - (ui.grid?.scroll.getBoundingClientRect().top || 0) }; persist(); deps.openPhoto(id, tile); },
    hold: (id) => { const was = S.selecting; if (!was) { S.selecting = true; root.classList.add('selecting'); } S.sel.add(id); S.last = id; navigator.vibrate?.(8); selected(); if (!was) bars(); },
    toggle: (id, range) => {
      if (range && S.last) { const at = ui.view.rows.findIndex((r) => r.id === S.last), to = ui.view.rows.findIndex((r) => r.id === id), [a, b] = at < to ? [at, to] : [to, at]; if (at >= 0 && to >= 0) for (const r of ui.view.rows.slice(a, b + 1)) S.sel.add(r.id); }
      else if (S.sel.has(id)) S.sel.delete(id); else S.sel.add(id);
      S.last = id; selected();
    },
    paint: (ids, on, base) => { S.sel = new Set(base); for (const id of ids) if (on) S.sel.add(id); else S.sel.delete(id); S.last = ids[ids.length - 1] || S.last; selected(); },
    base: () => S.sel, selected: (id) => S.sel.has(id), selecting: () => S.selecting,
    section: (key) => { const s = ui.view.sections.find((x) => x.key === key); if (!s) return; const ids = ui.view.rows.slice(s.start, s.start + s.count).map((r) => r.id), all = ids.every((id) => S.sel.has(id)); for (const id of ids) if (all) S.sel.delete(id); else S.sel.add(id); selected(); },
    stackToggle: (sid) => { if (!sid) return; if (S.open.has(sid)) S.open.delete(sid); else S.open.add(sid); redraw(); },
    stackOpen: (sid) => S.open.has(sid),
    pinch: (d) => resize(d), scrolled: () => { S.anchor = null; },
  });
  colsNow();
  addEventListener('resize', () => { colsNow(); quickLine(); }, { signal: ui.stop.signal });
  document.fonts?.ready.then(quickLine);
  addEventListener('keydown', keys, { signal: ui.stop.signal, capture: true });
  // photos and collections changing elsewhere (the editor saving an edit's tile, the old boards, another part of this screen)
  addEventListener('th-editor-photo', (e) => {
    const d = /** @type {CustomEvent} */ (e).detail || {}, ids = /** @type {string[]} */ (d.ids || []), by = ids.length > 8 ? new Map(store.photos().map((p) => [p.id, p])) : null;
    if (d.stale) thumbs.invalidate(ids);
    index.touch(ids, by ? (id) => by.get(id) : photo); redraw(ids);
  }, { signal: ui.stop.signal });
  addEventListener('th-editor-photos', () => { index.setAll(store.photos()); redraw(); }, { signal: ui.stop.signal });
  cols.events.addEventListener('change', () => { index.gen++; redraw(); }, { signal: ui.stop.signal });
  try {
    await Promise.race([store.loaded(), new Promise((res, rej) => setTimeout(() => rej(Object.assign(new Error('still blocked'), { name: 'BlockedError' })), route?.wait ?? 60_000))]);
    await cols.load().catch(() => []);
  } catch (e) {
    if (/** @type {any} */ (e)?.name === 'BlockedError') { blocked(); return; }
    console.warn('photos:', e);
  }
  index.setAll(store.photos());
  // (photos from before their proportion was kept: the first screens' are read first, so they do not move as they are seen)
  await Promise.race([meta.shapes(store, (ids) => index.touch(ids, photo), { first: view().rows.slice(0, 40).map((r) => r.id) }), new Promise((res) => setTimeout(res, 400))]).catch(() => {});
  if (!ui.grid) return;
  ui.view = view(); ui.grid.setView(ui.view); bars();
  leftBanner();
  restore();
  later(ui.stop.signal);
}
/** An export the page did not live to finish (app/export-left.js), offered here once a visit: Carry on (the Export
 * screen, going on at once from what was made) or Discard. */
let offered = false;
function leftBanner() {
  const k = offered ? null : left.leftOff();
  els.left.hidden = !k;
  if (!k) return;
  offered = true;
  const n = k.photos.length, one = n === 1 ? photo(k.photos[0])?.name.replace(/\.\w+$/, '') : '';
  els.left.replaceChildren(icon('export', 20),
    h('p.lib-left-text', null, h('b', null, `The export of ${one || count(n, 'photo')} did not finish`), h('span', null, `${k.done.length} of ${count(k.total, 'file')} made · what was made is kept`)),
    h('button.lib-btn.primary', { onclick: () => { els.left.hidden = true; void deps.exportScreen(k.photos, true); } }, 'Carry on'),
    h('button.lib-btn', { onclick: () => { left.forget(); els.left.hidden = true; } }, 'Discard'));
}
/** What the Library learns after it shows: each photo's extra Exif (film, size, frame number), and which originals are missing. @param {AbortSignal} signal */
function later(signal) {
  setTimeout(() => {
    if (signal.aborted) return;
    store.originals().then((have) => { if (!signal.aborted) { index.setLost(have); redraw(); } }, () => {});
    const seen = (/** @type {string[]} */ ids) => { index.touch(ids, photo); redraw(ids); };
    meta.shapes(store, seen, { signal }).then(() => meta.backfill(store, seen, { signal })).catch(() => {});
  }, 400);
}
/** Another tab holds the database at its old version (§9): said plainly, with a way to try again. */
function blocked() {
  els.blocked.hidden = false; els.empty.hidden = true;
  els.blocked.replaceChildren(icon('warn', 28), h('p.lib-empty-title', null, 'Photos is open in another tab: close it'), h('p.lib-empty-note', null, 'Your photos are safe. This tab can open them once the other one is closed.'),
    h('button.lib-btn.primary', { onclick: () => { const host = /** @type {HTMLElement} */ (ui.root?.parentElement); store.init().catch(() => {}); unmount(); if (host) mount(host, { wait: 3000 }); } }, 'Try again'));   // (still held after 3 s: said again)
}
/** Back on the screen (§3.4): the scroll anchored on the photo just left (or where it was), the selection as it was. */
function restore() {
  const g = ui.grid;
  if (!g) return;
  if (S.selecting) { ui.root?.classList.add('selecting'); g.marks(); bars(); }
  if (S.left && g.scrollTo(S.left.id, S.left.offset)) { S.left = null; return; }
  if (S.anchor) g.scrollTo(S.anchor.id, S.anchor.offset);
}
export function unmount() {
  if (ui.grid) { S.anchor = ui.grid.anchor() || S.anchor; ui.grid.destroy(); }
  persist();
  chipsSig = quickSig = emptySig = '';
  ui.stop.abort(); ui.root?.remove(); ui.root = null; ui.grid = null; layer.el = null;
  thumbs.drop();
}
/** Keys on a desktop: Escape leaves select mode (the router's Back, or here while it has no rung yet), ⌘A / Ctrl A selects all, C opens the cull view. @param {KeyboardEvent} e */
function keys(e) {
  if (!ui.root?.isConnected || ui.root.closest('[hidden]') || sheetOpen() || document.querySelector('.lib-cull') || /** @type {HTMLElement} */ (e.target).closest?.('input, textarea')) return;
  if (e.key === 'Escape') { if (S.selecting && !rung && deps.here()) { e.preventDefault(); selectMode(false); } }
  else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); const was = S.selecting; S.selecting = true; ui.root?.classList.add('selecting'); for (const r of ui.view.rows) S.sel.add(r.id); selected(); if (!was) bars(); }
  else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey) import('./cull.js').then((m) => m.cull(S.sel.size ? selection()[0] : ui.view.rows[0]?.id));
}
