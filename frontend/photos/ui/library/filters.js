// @ts-check
// The Library's sheets for what it shows (EDITOR-ARCHITECTURE.md §4.6): the filter sheet (every part of a filter,
// combinable, with the count it would show as it is set, and "Save as smart collection"), the
// collections sheet (all photos, albums, smart collections; new, rename, delete) and the ⋯ menu (the order, the tile
// size, Storage, Settings: what has a key on the screen is not said again there).
import * as deps from './deps.js';
import * as cols from './collections.js';
import { FILMS } from './meta.js';
import { LABELS, LABEL_INK, compile, isEmpty } from './model.js';
import { h, icon, sheet, snack, confirm, words, count } from './dom.js';
import { slide } from '../controls/slide.js';
import { S, index, setFilter, redraw, bars, resize } from './screen.js';

/** @typedef {import('./model.js').Filter} Filter */
/** Two numbers, low and high. @param {string} label @param {[number, number] | null} range @param {() => [number, number] | undefined} get @param {(v: [number, number] | undefined) => void} set */
function between(label, range, get, set) {
  if (!range) return null;
  const now = get() || range;
  const lo = /** @type {HTMLInputElement} */ (h('input.lib-num', { type: 'number', inputmode: 'numeric', value: String(Math.round(now[0])), 'aria-label': `${label} from` }));
  const hi = /** @type {HTMLInputElement} */ (h('input.lib-num', { type: 'number', inputmode: 'numeric', value: String(Math.round(now[1])), 'aria-label': `${label} to` }));
  const read = () => { const a = +lo.value, b = +hi.value; set(Number.isFinite(a) && Number.isFinite(b) && (a > range[0] || b < range[1]) ? [Math.min(a, b), Math.max(a, b)] : undefined); };
  lo.addEventListener('change', read); hi.addEventListener('change', read);
  return h('section.lib-fsec', null, h('h3.lib-fsec-title', null, label), h('div.lib-range', null, lo, h('span', null, 'to'), hi));
}
const dayIn = (/** @type {number | undefined} */ t) => (t == null ? '' : new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10));

export function filterSheet() {
  /** @type {Filter} */
  let f = { ...S.filter };
  const facets = index.facets(), rows = [...index.rows.values()], show = h('button.lib-btn.primary');
  const set = (/** @type {Partial<Filter>} */ patch) => { f = { ...f, ...patch }; for (const [k, v] of Object.entries(f)) if (v == null || (Array.isArray(v) && !v.length)) delete /** @type {any} */ (f)[k]; tally(); };
  const tally = () => { const t = compile(f, { inCollection: (r, id) => cols.has(r.id, id, (rule) => compile(rule)(r)) }); let n = 0; for (const r of rows) if (t(r)) n++; show.textContent = `Show ${count(n, 'photo')}`; };
  const from = /** @type {HTMLInputElement} */ (h('input.lib-num.date', { type: 'date', value: dayIn(f.from), 'aria-label': 'From the day', onchange: (/** @type {Event} */ e) => { const v = /** @type {HTMLInputElement} */ (e.target).value; set({ from: v ? new Date(`${v}T00:00`).getTime() : undefined }); } }));
  const to = /** @type {HTMLInputElement} */ (h('input.lib-num.date', { type: 'date', value: dayIn(f.to), 'aria-label': 'To the day', onchange: (/** @type {Event} */ e) => { const v = /** @type {HTMLInputElement} */ (e.target).value; set({ to: v ? new Date(`${v}T23:59:59.999`).getTime() : undefined }); } }));
  const listOf = (/** @type {{ name: string, n: number }[]} */ l) => l.map((x) => ({ v: x.name, name: x.name, n: x.n }));
  const body = h('div.lib-filters', null,
    words('Flag', [{ v: 'pick', name: 'Picks' }, { v: 'reject', name: 'Rejects' }, { v: 'none', name: 'Unflagged' }], () => f.flag || [], (v) => set({ flag: v }), { any: 'Any' }),
    words('Stars', [...[1, 2, 3, 4].map((n) => ({ v: n, name: `${n} star${n > 1 ? 's' : ''} or more`, short: `${n}+` })), { v: 5, name: '5 stars', short: '5' }, { v: -1, name: 'No stars', short: 'None' }], () => (f.rating ? [f.rating] : []), (v) => set({ rating: v[0] }), { multi: false, any: 'Any' }),
    words('Edits', [{ v: true, name: 'Edited' }, { v: false, name: 'Not edited', short: 'Untouched' }], () => (f.edited == null ? [] : [f.edited]), (v) => set({ edited: v[0] }), { multi: false, any: 'Any' }),
    words('Exported', [{ v: true, name: 'Exported', short: 'Yes' }, { v: false, name: 'Not exported', short: 'No' }], () => (f.exported == null ? [] : [f.exported]), (v) => set({ exported: v[0] }), { multi: false, any: 'Any' }),
    words('Label', LABELS.map((l) => ({ v: l, name: l[0].toUpperCase() + l.slice(1), ink: LABEL_INK[l] })), () => f.labels || [], (v) => set({ labels: v }), { any: 'Any' }),
    words('File', [{ v: 'raf', name: 'RAF' }, { v: 'jpeg', name: 'JPEG' }, { v: 'stack', name: 'Merged' }], () => f.kind || [], (v) => set({ kind: v }), { any: 'Any' }),
    facets.films.length ? words('Film', listOf(facets.films).sort((a, b) => FILMS.indexOf(a.v) - FILMS.indexOf(b.v)), () => f.film || [], (v) => set({ film: v }), { any: 'Any' }) : null,
    facets.cameras.length ? words('Camera', listOf(facets.cameras), () => f.camera || [], (v) => set({ camera: v }), { any: 'Any' }) : null,
    facets.lenses.length ? words('Lens', listOf(facets.lenses), () => f.lens || [], (v) => set({ lens: v }), { any: 'Any' }) : null,
    between('ISO', /** @type {[number, number] | null} */ (facets.iso), () => f.iso, (v) => set({ iso: v })),
    between('Focal mm', /** @type {[number, number] | null} */ (facets.focal), () => f.focal, (v) => set({ focal: v })),
    h('section.lib-fsec', null, h('h3.lib-fsec-title', null, 'Taken'), h('div.lib-range', null, from, h('span', null, 'to'), to)),
    cols.list().length ? words('Collection', cols.list().map((c) => ({ v: c.id, name: c.name })), () => (f.collection ? [f.collection] : []), (v) => set({ collection: v[0] }), { multi: false, any: 'Any' }) : null,
    facets.keywords.length ? words('Keyword', listOf(facets.keywords), () => f.keyword || [], (v) => set({ keyword: v }), { any: 'Any' }) : null,
    words('Only', [{ v: 'burst', name: 'In a burst' }, { v: 'missing', name: 'Original missing' }], () => [...(f.burst ? ['burst'] : []), ...(f.missing ? ['missing'] : [])], (v) => set({ burst: v.includes('burst') || undefined, missing: v.includes('missing') || undefined })));
  show.addEventListener('click', () => { s.close(); setFilter(f); });
  body.append(h('button.lib-row', { onclick: () => saveSmart(f, () => s.close()) }, icon('plus', 20), h('span.lib-row-name', null, 'Save as smart collection')));
  const s = sheet({ title: 'Filter', body, foot: h('div.lib-row-end', null, h('button.lib-text-btn', { onclick: () => { s.close(); setFilter(f.collection ? { collection: f.collection } : {}); } }, 'Clear all'), show) });
  s.el.classList.add('tall');
  tally();
}
/** Saves a filter as a smart collection, named by the owner, and shows it. @param {Filter} f @param {() => void} [after] */
export function saveSmart(f, after) {
  const rule = { ...f }; delete rule.collection;
  if (isEmpty(rule)) { snack('Set a filter first'); return; }
  const name = /** @type {HTMLInputElement} */ (h('input.lib-input', { placeholder: 'Name', 'aria-label': 'Smart collection’s name', maxlength: '60', autofocus: true }));
  const s = sheet({ title: 'New smart collection', body: h('form.lib-new', { onsubmit: async (/** @type {Event} */ e) => { e.preventDefault(); if (!name.value.trim()) { name.focus(); return; } s.close(); after?.(); const c = await cols.create(name.value, { kind: 'smart', rule }); setFilter({ collection: c.id }); snack(`${c.name} saved`); } },
    h('p.lib-list-note', null, 'Photos that match now and later show in it.'), name, h('button.lib-btn.primary', { type: 'submit' }, 'Save')) });
}

export function collectionSheet() {
  const n = (/** @type {cols.Collection} */ c) => (c.kind === 'manual' ? c.ids?.length || 0 : [...index.rows.values()].filter(compile(c.rule || {})).length);
  const pick = (/** @type {string} */ id) => { s.close(); const f = { ...S.filter }; if (id) f.collection = id; else delete f.collection; setFilter(f); };
  const row = (/** @type {cols.Collection | null} */ c) => h(`div.lib-row-pair${(c ? S.filter.collection === c.id : !S.filter.collection) ? '.on' : ''}`, null,
    h('button.lib-row', { onclick: () => pick(c?.id || '') }, icon(c?.kind === 'smart' ? 'filter' : c ? 'album' : 'grid', 20), h('span.lib-row-name', null, c ? c.name : 'All photos'), h('span.lib-row-n', null, (c ? n(c) : index.rows.size).toLocaleString('en-US'))),
    c ? h('button.lib-icon-btn', { 'aria-label': `Change ${c.name}`, onclick: () => { s.close(); editCollection(c); } }, icon('edit', 18)) : null);
  const name = /** @type {HTMLInputElement} */ (h('input.lib-input', { placeholder: 'New album’s name', 'aria-label': 'New album’s name', maxlength: '60' }));
  const manual = cols.list().filter((c) => c.kind === 'manual'), smart = cols.list().filter((c) => c.kind === 'smart');
  const s = sheet({ title: 'Collections', body: h('div.lib-list', null, row(null),
    manual.length ? h('p.lib-list-head', null, 'Albums') : null, ...manual.map(row),
    smart.length ? h('p.lib-list-head', null, 'Smart collections') : null, ...smart.map(row),
    h('form.lib-new', { onsubmit: async (/** @type {Event} */ e) => { e.preventDefault(); if (!name.value.trim()) { name.focus(); return; } const c = await cols.create(name.value); pick(c.id); snack('Album made'); } }, name, h('button.lib-btn', { type: 'submit' }, 'New album')),
    isEmpty({ ...S.filter, collection: undefined }) ? null : h('button.lib-row', { onclick: () => { s.close(); saveSmart(S.filter); } }, icon('plus', 20), h('span.lib-row-name', null, 'Save this filter as a smart collection'))) });
}
/** @param {cols.Collection} c */
function editCollection(c) {
  const name = /** @type {HTMLInputElement} */ (h('input.lib-input', { value: c.name, 'aria-label': 'Name', maxlength: '60' }));
  const s = sheet({ title: c.kind === 'smart' ? 'Smart collection' : 'Album', body: h('form.lib-new', { onsubmit: async (/** @type {Event} */ e) => { e.preventDefault(); s.close(); await cols.edit(c.id, { name: name.value }); bars(); } }, name, h('button.lib-btn.primary', { type: 'submit' }, 'Rename')),
    foot: h('div.lib-row-end', null, c.kind === 'smart' ? h('button.lib-btn', { onclick: async () => { s.close(); const rule = { ...S.filter }; delete rule.collection; if (isEmpty(rule)) { snack('Set a filter first'); return; } await cols.edit(c.id, { rule }); snack('Rule changed to this filter'); } }, 'Use this filter') : null,
      h('button.lib-btn.danger', { onclick: async () => { s.close(); if (await confirm({ title: `Delete ${c.name}?`, text: 'The collection goes. Its photos stay in the Library.', ok: 'Delete', danger: true })) { await cols.drop(c.id); if (S.filter.collection === c.id) { const f = { ...S.filter }; delete f.collection; setFilter(f); } } } }, 'Delete')) });
}

export function moreSheet() {
  const go = (/** @type {() => void} */ f) => () => { s.close(); f(); };
  const size = /** @type {HTMLInputElement} */ (h('input.lib-slider.ed-range', { type: 'range', min: '0', max: '4', step: '1', value: String(4 - S.size), 'aria-label': 'Photo size', oninput: () => { resize(4 - +size.value - S.size); fill(); } })), fill = () => size.style.setProperty('--fill', `${+size.value * 25}%`);
  fill();
  const order = h('div.lib-filters'), by = () => S.sort.by;
  const sorted = (/** @type {Partial<typeof S.sort>} */ o) => { S.sort = { ...S.sort, ...o }; deps.setSetting('sort', S.sort); redraw(); draw(); };
  const draw = () => order.replaceChildren(...[
    words('Sort', [{ v: 'taken', name: 'Taken' }, { v: 'added', name: 'Imported' }, { v: 'name', name: 'Name' }, { v: 'rating', name: 'Stars' }], () => [by()], (v) => sorted({ by: v[0] }), { multi: false }),
    words('Order', by() === 'name' ? [{ v: 'asc', name: 'A to Z' }, { v: 'desc', name: 'Z to A' }] : by() === 'rating' ? [{ v: 'desc', name: 'Most first' }, { v: 'asc', name: 'Fewest first' }] : [{ v: 'desc', name: 'Newest first' }, { v: 'asc', name: 'Oldest first' }], () => [S.sort.dir], (v) => sorted({ dir: v[0] }), { multi: false }),
    by() === 'taken' ? words('Group', [{ v: 'day', name: 'By day' }, { v: 'import', name: 'By import' }], () => [S.by], (v) => { S.by = v[0]; deps.setSetting('by', S.by); redraw(); }, { multi: false }) : h('section.lib-fsec', { 'aria-hidden': 'true' }),
    h('section.lib-fsec', null, h('h3.lib-fsec-title', null, 'Size'), slide(size))]);
  draw();
  const row = (/** @type {string} */ name, /** @type {() => void} */ run) => h('button.lib-row', { onclick: go(run) }, h('span.lib-row-name', null, name), icon('right', 18));
  const s = sheet({ title: 'Library', body: h('div.lib-list.lib-menu', null, order,
    row('Storage', () => void import('./storage.js').then((m) => m.storageSheet())),
    row('Settings', () => void deps.openSettings())) });
}
