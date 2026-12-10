// @ts-check
// The Library screen (EDITOR-ARCHITECTURE.md §3, §4.6): a top bar with the way home, the title and search, the filter
// chips, the virtualised grid, and the plate at the bottom (quick filters and keys; in select mode, the batch keys).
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
import { batchKeys } from './batch.js';
import { filterSheet, sortSheet, collectionSheet, moreSheet } from './filters.js';
import * as left from '../../app/export-left.js';

/** Tile sizes, densest last: the target width of a tile (portrait 412: 2, 3, 4, 6, 8 across; landscape more). */
const TARGET = [200, 136, 100, 68, 50];
const SAVED = 'ph.library';   // sessionStorage: the state to come back to after a reload (§3.4)
/** @typedef {import('./model.js').Filter} Filter @typedef {import('./model.js').Sort} Sort */
/** The screen's state. */
export const S = {
  filter: /** @type {Filter} */ ({}), sort: /** @type {Sort} */ ({ by: 'taken', dir: 'desc' }), by: /** @type {'day' | 'import'} */ ('day'), size: 2,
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
  S.size = deps.setting('size', 2); S.sort = deps.setting('sort', S.sort); S.by = deps.setting('by', 'day');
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
  if (els.sub) els.sub.textContent = S.selecting ? `${count(S.sel.size, 'photo')} selected` : els.sub.textContent;
  if (els.batch && S.selecting) batchKeys(els.batch);
  clearTimeout(persistT); persistT = /** @type {any} */ (setTimeout(persist, 300));
}
let persistT = 0;
/** Select mode on or off. @param {boolean} on */
export function selectMode(on) { S.selecting = on; if (!on) S.sel.clear(); ui.root?.classList.toggle('selecting', on); selected(); bars(); }
/** A new filter (chips, the sheet, the quick row, search). @param {Filter} f */
export function setFilter(f) { S.filter = f; redraw(); ui.grid?.scroll.scrollTo({ top: 0 }); persist(); }

// ---- the top bar and the plate ----
const els = /** @type {Record<string, HTMLElement>} */ ({});
function top() {
  els.title = h('h1.lib-title', null, 'Photos'); els.sub = h('p.lib-sub', { 'aria-live': 'polite' });
  els.find = h('input.lib-find', { type: 'search', placeholder: 'Find · a lens, a camera, ISO 3200, a name', 'aria-label': 'Find photos', enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false',
    oninput: (/** @type {Event} */ e) => { const t = /** @type {HTMLInputElement} */ (e.target).value; S.filter = { ...S.filter, text: t }; if (!t) delete S.filter.text; redraw(); persist(); } });
  els.findRow = h('div.lib-find-row', { hidden: true }, icon('search', 18), els.find);
  els.chips = h('div.lib-chips', { role: 'toolbar', 'aria-label': 'Filters' });
  els.selBtn = h('button.lib-icon-btn', { 'aria-label': 'Select', 'aria-pressed': 'false', onclick: () => selectMode(!S.selecting) }, icon('select'));
  return h('header.lib-top', null,
    h('div.lib-top-row', null,
      h('button.lib-home', { 'aria-label': 'Home', onclick: () => { persist(); deps.home(); } }, icon('back'), h('span', null, 'Home')),
      h('div.lib-heading', null, els.title, els.sub),
      h('button.lib-icon-btn', { 'aria-label': 'Find', 'aria-expanded': 'false', onclick: (/** @type {Event} */ e) => search(/** @type {HTMLElement} */ (e.currentTarget)) }, icon('search')),
      els.selBtn,
      h('button.lib-icon-btn', { 'aria-label': 'Menu', onclick: () => moreSheet() }, icon('more'))),
    els.findRow, els.chips);
}
/** @param {HTMLElement} btn */
function search(btn) {
  S.searching = !S.searching; els.findRow.hidden = !S.searching; btn.setAttribute('aria-expanded', String(S.searching));
  if (S.searching) /** @type {HTMLInputElement} */ (els.find).focus(); else if (S.filter.text) { const f = { ...S.filter }; delete f.text; /** @type {HTMLInputElement} */ (els.find).value = ''; setFilter(f); }
}
const QUICK = /** @type {[string, Filter][]} */ ([['ALL', {}], ['PICKS', { flag: ['pick'] }], ['RATED', { rating: 1 }], ['EDITED', { edited: true }], ['REJECTS', { flag: ['reject'] }]]);
const quickOf = (/** @type {Filter} */ f) => { const g = { ...f }; delete g.flag; delete g.rating; delete g.edited; return g; };
function plate() {
  els.quick = h('nav.lib-quick', { 'aria-label': 'Show' });
  els.keys = h('div.lib-keys', null,
    h('button.key.lib-key', { onclick: () => import('./cull.js').then((m) => m.cull(ui.view.rows[0]?.id)) }, icon('cull', 18), h('span', null, 'CULL')),
    h('button.key.lib-key', { 'aria-label': `Tile size`, onclick: () => resize(1, true) }, icon('grid', 18), h('span', null, 'SIZE')),
    h('button.lib-key.primary', { onclick: () => import('./import.js').then((m) => m.importSheet()) }, icon('import', 18), h('span', null, 'IMPORT')));
  els.batch = h('div.lib-batch', { hidden: true });
  return h('footer.lib-plate', null, els.quick, els.keys, els.batch);
}
/** One step denser (1) or sparser (-1), remembered; `cycle` goes round from the densest to the biggest (the SIZE key). @param {number} d @param {boolean} [cycle] */
export function resize(d, cycle = false) {
  const n = S.size + d;
  S.size = cycle && n >= TARGET.length ? 0 : Math.max(0, Math.min(TARGET.length - 1, n));
  deps.setSetting('size', S.size); colsNow();
}
const colsFor = (/** @type {number} */ w) => Math.max(2, Math.min(12, Math.round(w / TARGET[S.size])));
function colsNow() { const g = ui.grid; if (g) g.setCols(colsFor(g.scroll.clientWidth || innerWidth)); }

let chipsSig = '', quickSig = '', emptySig = '';
/** The bars' words and counts. */
export function bars() {
  const v = ui.view, n = v.total, shown = v.rows.reduce((s, r) => s + Math.max(1, r.count), 0), c = S.filter.collection ? cols.get(S.filter.collection) : null;
  const titleText = c ? c.name : 'Photos';
  if (els.title.textContent !== titleText) els.title.textContent = titleText;
  ui.root?.classList.toggle('none', !n);
  const subText = !n ? 'Kept on this phone' : S.selecting ? `${count(S.sel.size, 'photo')} selected` : isEmpty(S.filter) ? count(n, 'photo') : `${shown.toLocaleString('en-US')} of ${count(n, 'photo')}`;
  if (els.sub.textContent !== subText) els.sub.textContent = subText;
  const selStr = String(S.selecting);
  if (els.selBtn.getAttribute('aria-pressed') !== selStr) els.selBtn.setAttribute('aria-pressed', selStr);
  // chips: the filter sheet, sort, the collection, and each part of the filter with its × (rebuilt only when changed)
  const chipsKey = JSON.stringify([S.sort.by, S.sort.dir, c?.name || '', S.filter]);
  if (chipsKey !== chipsSig) {
    chipsSig = chipsKey;
    const parts = chips(S.filter, (id) => cols.get(id)?.name || 'Collection').filter((p) => p.key !== 'text' && p.key !== 'collection');
    const sortName = { taken: 'Capture time', added: 'Import time', name: 'Name', rating: 'Rating' }[S.sort.by];
    els.chips.replaceChildren(
      h('button.lib-chip.lead', { onclick: () => filterSheet(), 'aria-label': `Filters${parts.length ? `, ${parts.length} on` : ''}` }, icon('filter', 16), 'Filter', parts.length ? h('b.lib-chip-n', null, String(parts.length)) : null),
      h('button.lib-chip', { onclick: () => sortSheet() }, icon('sort', 16), `${sortName} ${S.sort.dir === 'desc' ? '↓' : '↑'}`),
      h(`button.lib-chip${c ? '.on' : ''}`, { onclick: () => collectionSheet() }, icon('album', 16), c ? c.name : 'All photos'),
      ...parts.map((p) => h('button.lib-chip.on', { onclick: () => setFilter(p.without), 'aria-label': `${p.text}: remove` }, p.text, icon('x', 14))));
  }
  // the quick row's counts: skipped while hidden in select mode, updated in place when changed
  if (!S.selecting) {
    const base = quickOf(S.filter), rows = [...index.rows.values()], curFilter = JSON.stringify(S.filter), baseStr = JSON.stringify(base);
    const items = QUICK.map(([name, f]) => {
      const want = { ...base, ...f }, on = JSON.stringify(want) === curFilter || (name === 'ALL' && baseStr === curFilter), t = compile(want, ctx);
      let k = 0; for (const r of rows) if (t(r)) k++;
      return { name, want, on, k };
    });
    const quickKey = JSON.stringify([baseStr, items.map((q) => [q.on, q.k])]);
    if (quickKey !== quickSig) {
      quickSig = quickKey;
      if (els.quick.children.length === items.length) {
        items.forEach((q, idx) => {
          const btn = /** @type {HTMLElement & { _want?: Filter }} */ (els.quick.children[idx]);
          btn._want = q.want;
          btn.classList.toggle('on', q.on);
          btn.setAttribute('aria-current', String(q.on));
          const cnt = /** @type {HTMLElement} */ (btn.lastChild), txt = q.k.toLocaleString('en-US');
          if (cnt.textContent !== txt) cnt.textContent = txt;
        });
      } else {
        els.quick.replaceChildren(...items.map((q) => {
          const btn = /** @type {HTMLElement & { _want?: Filter }} */ (h(`button.eng.lib-q${q.on ? '.on' : ''}`, { 'aria-current': String(q.on), onclick: () => setFilter(btn._want || q.want) }, h('i.lib-q-dot'), h('span.lib-q-name', null, q.name), h('span.lib-q-n', null, q.k.toLocaleString('en-US'))));
          btn._want = q.want;
          return btn;
        }));
      }
    }
  }
  // select mode: the batch keys in the plate
  els.quick.hidden = S.selecting; els.keys.hidden = S.selecting; els.batch.hidden = !S.selecting;
  if (S.selecting) batchKeys(els.batch);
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
  addEventListener('resize', colsNow, { signal: ui.stop.signal });
  addEventListener('keydown', keys, { signal: ui.stop.signal });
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
    meta.backfill(store, (ids) => { index.touch(ids, photo); redraw(ids); }, { signal }).catch(() => {});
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
/** Keys on a desktop: Escape leaves select mode, ⌘A / Ctrl A selects all, C opens the cull view. @param {KeyboardEvent} e */
function keys(e) {
  if (!ui.root?.isConnected || ui.root.closest('[hidden]') || sheetOpen() || document.querySelector('.lib-cull') || /** @type {HTMLElement} */ (e.target).closest?.('input, textarea')) return;
  if (e.key === 'Escape' && S.selecting) { e.preventDefault(); selectMode(false); }
  else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); const was = S.selecting; S.selecting = true; ui.root?.classList.add('selecting'); for (const r of ui.view.rows) S.sel.add(r.id); selected(); if (!was) bars(); }
  else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey) import('./cull.js').then((m) => m.cull(S.sel.size ? selection()[0] : ui.view.rows[0]?.id));
}
