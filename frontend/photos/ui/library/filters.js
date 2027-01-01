// @ts-check
// The Library's sheets for what it shows (EDITOR-ARCHITECTURE.md §4.6): the filter sheet (every part of a filter,
// combinable, with the count it would show as it is set, and "Save as smart collection"), the sort sheet, the
// collections sheet (all photos, albums, smart collections; new, rename, delete) and the ⋯ menu (Import, Select,
// Cull, Storage, the tile size).
import * as deps from './deps.js';
import * as cols from './collections.js';
import { FILMS } from './meta.js';
import { LABELS, LABEL_INK, SORTS, compile, isEmpty } from './model.js';
import { h, icon, sheet, snack, count, confirm, starRow } from './dom.js';
import { S, index, setFilter, redraw, bars, selectMode, resize, ui } from './screen.js';

/** @typedef {import('./model.js').Filter} Filter */
/** A row of toggles; `multi` many at once, else one (tapped again: none). @param {string} label @param {{ v: any, name: string, ink?: string, stars?: number }[]} opts
 * @param {() => any[]} get @param {(v: any[]) => void} set @param {boolean} [multi] */
function toggles(label, opts, get, set, multi = true) {
  const row = h('div.lib-tog-row', { role: 'group', 'aria-label': label });
  const paint = () => row.replaceChildren(...opts.map((o) => {
    const on = get().some((x) => JSON.stringify(x) === JSON.stringify(o.v));
    return h(`button.lib-tog${on ? '.on' : ''}`, { 'aria-pressed': String(on), 'aria-label': o.stars ? `${o.stars} star${o.stars > 1 ? 's' : ''}${o.stars < 5 ? ' or more' : ''}` : null, onclick: () => { const now = get(), has = now.some((x) => JSON.stringify(x) === JSON.stringify(o.v)); set(multi ? (has ? now.filter((x) => JSON.stringify(x) !== JSON.stringify(o.v)) : [...now, o.v]) : has ? [] : [o.v]); paint(); } },
      o.ink ? h('i.lib-tog-dot', { style: { background: o.ink } }) : null, o.stars ? starRow(o.stars, 15) : null, o.stars ? (o.stars < 5 ? '+' : null) : o.name);
  }));
  paint();
  return h('section.lib-fsec', null, h('h3.lib-fsec-title', null, label), row);
}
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
  const tally = () => { const t = compile(f, { inCollection: (r, id) => cols.has(r.id, id, (rule) => compile(rule)(r)) }); let n = 0; for (const r of rows) if (t(r)) n++; show.textContent = `Show ${n.toLocaleString('en-US')}`; };
  const from = /** @type {HTMLInputElement} */ (h('input.lib-num.date', { type: 'date', value: dayIn(f.from), 'aria-label': 'From the day', onchange: (/** @type {Event} */ e) => { const v = /** @type {HTMLInputElement} */ (e.target).value; set({ from: v ? new Date(`${v}T00:00`).getTime() : undefined }); } }));
  const to = /** @type {HTMLInputElement} */ (h('input.lib-num.date', { type: 'date', value: dayIn(f.to), 'aria-label': 'To the day', onchange: (/** @type {Event} */ e) => { const v = /** @type {HTMLInputElement} */ (e.target).value; set({ to: v ? new Date(`${v}T23:59:59.999`).getTime() : undefined }); } }));
  const listOf = (/** @type {{ name: string, n: number }[]} */ l) => l.map((x) => ({ v: x.name, name: `${x.name} · ${x.n}` }));
  const body = h('div.lib-filters', null,
    toggles('Flag', [{ v: 'pick', name: 'Picks' }, { v: 'none', name: 'Unflagged' }, { v: 'reject', name: 'Rejects' }], () => f.flag || [], (v) => set({ flag: v })),
    toggles('Rating', [{ v: -1, name: 'No stars' }, ...[1, 2, 3, 4, 5].map((n) => ({ v: n, name: '', stars: n }))], () => (f.rating ? [f.rating] : []), (v) => set({ rating: v[0] }), false),
    toggles('Color label', LABELS.map((l) => ({ v: l, name: l[0].toUpperCase() + l.slice(1), ink: LABEL_INK[l] })), () => f.labels || [], (v) => set({ labels: v })),
    toggles('Edited', [{ v: true, name: 'Edited' }, { v: false, name: 'Not edited' }], () => (f.edited == null ? [] : [f.edited]), (v) => set({ edited: v[0] }), false),
    toggles('Exported', [{ v: true, name: 'Exported' }, { v: false, name: 'Not exported' }], () => (f.exported == null ? [] : [f.exported]), (v) => set({ exported: v[0] }), false),
    toggles('File', [{ v: 'raf', name: 'RAF' }, { v: 'jpeg', name: 'JPEG' }, { v: 'stack', name: 'Merged' }], () => f.kind || [], (v) => set({ kind: v })),
    facets.cameras.length ? toggles('Camera', listOf(facets.cameras), () => f.camera || [], (v) => set({ camera: v })) : null,
    facets.lenses.length ? toggles('Lens', listOf(facets.lenses), () => f.lens || [], (v) => set({ lens: v })) : null,
    facets.films.length ? toggles('Film simulation', listOf(facets.films).sort((a, b) => FILMS.indexOf(a.v) - FILMS.indexOf(b.v)), () => f.film || [], (v) => set({ film: v })) : null,
    between('ISO', /** @type {[number, number] | null} */ (facets.iso), () => f.iso, (v) => set({ iso: v })),
    between('Focal length (mm)', /** @type {[number, number] | null} */ (facets.focal), () => f.focal, (v) => set({ focal: v })),
    h('section.lib-fsec', null, h('h3.lib-fsec-title', null, 'Taken'), h('div.lib-range', null, from, h('span', null, 'to'), to)),
    cols.list().length ? toggles('Collection', cols.list().map((c) => ({ v: c.id, name: c.name })), () => (f.collection ? [f.collection] : []), (v) => set({ collection: v[0] }), false) : null,
    facets.keywords.length ? toggles('Keyword', listOf(facets.keywords), () => f.keyword || [], (v) => set({ keyword: v })) : null,
    toggles('More', [{ v: 'burst', name: 'In a burst' }, { v: 'missing', name: 'Original missing' }], () => [...(f.burst ? ['burst'] : []), ...(f.missing ? ['missing'] : [])], (v) => set({ burst: v.includes('burst') || undefined, missing: v.includes('missing') || undefined })));
  show.addEventListener('click', () => { s.close(); setFilter(f); });
  body.append(h('button.lib-row', { onclick: () => saveSmart(f, () => s.close()) }, icon('plus', 20), h('span.lib-row-text', null, h('span.lib-row-name', null, 'Save as smart collection'), h('span.lib-row-note', null, 'Photos that match now and later'))));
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

export function sortSheet() {
  const s = sheet({ title: 'Sort', body: h('div.lib-list', null,
    ...SORTS.map((o) => h(`button.lib-row${S.sort.by === o.by ? '.on' : ''}`, { 'aria-pressed': String(S.sort.by === o.by), onclick: () => { S.sort = { ...S.sort, by: o.by }; deps.setSetting('sort', S.sort); s.close(); redraw(); } }, h('span.lib-row-name', null, o.name), S.sort.by === o.by ? icon('check', 18) : null)),
    h('p.lib-list-head', null, 'Order'),
    toggles('', [{ v: 'desc', name: S.sort.by === 'name' ? 'Z to A' : S.sort.by === 'rating' ? 'Most stars first' : 'Newest first' }, { v: 'asc', name: S.sort.by === 'name' ? 'A to Z' : S.sort.by === 'rating' ? 'Fewest first' : 'Oldest first' }], () => [S.sort.dir], (v) => { if (v[0]) { S.sort = { ...S.sort, dir: v[0] }; deps.setSetting('sort', S.sort); redraw(); } }, false),
    S.sort.by === 'taken' ? h('p.lib-list-head', null, 'Group by') : null,
    S.sort.by === 'taken' ? toggles('', [{ v: 'day', name: 'Day taken' }, { v: 'import', name: 'Import' }], () => [S.by], (v) => { if (v[0]) { S.by = v[0]; deps.setSetting('by', S.by); redraw(); } }, false) : null) });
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
    h('form.lib-new', { onsubmit: async (/** @type {Event} */ e) => { e.preventDefault(); if (!name.value.trim()) { name.focus(); return; } const c = await cols.create(name.value); pick(c.id); snack('Album made · add photos in Select'); } }, name, h('button.lib-btn', { type: 'submit' }, 'New album')),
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
  const size = /** @type {HTMLInputElement} */ (h('input.lib-slider.ed-range', { type: 'range', min: '0', max: '4', step: '1', value: String(4 - S.size), 'aria-label': 'Tile size', oninput: () => { resize(4 - +size.value - S.size); fill(); } })), fill = () => size.style.setProperty('--fill', `${+size.value * 25}%`);
  fill();
  const s = sheet({ title: 'Library', body: h('div.lib-list', null,
    h('button.lib-row', { onclick: go(() => import('./import.js').then((m) => m.importSheet())) }, icon('import', 20), h('span.lib-row-name', null, 'Import')),
    h('button.lib-row', { onclick: go(() => selectMode(true)) }, icon('select', 20), h('span.lib-row-name', null, 'Select')),
    h('button.lib-row', { onclick: go(() => import('./cull.js').then((m) => m.cull(ui.view.rows[0]?.id))) }, icon('cull', 20), h('span.lib-row-text', null, h('span.lib-row-name', null, 'Cull'), h('span.lib-row-note', null, `Through the ${count(ui.view.rows.length, 'photo')} shown, one at a time`))),
    h('button.lib-row', { onclick: go(collectionSheet) }, icon('album', 20), h('span.lib-row-name', null, 'Collections')),
    h('button.lib-row', { onclick: go(() => import('./storage.js').then((m) => m.storageSheet())) }, icon('disk', 20), h('span.lib-row-name', null, 'Storage')),
    h('button.lib-row', { onclick: go(() => void deps.openSettings()) }, icon('gear', 20), h('span.lib-row-name', null, 'Settings')),
    h('p.lib-list-head', null, 'Tile size'), h('div.lib-slider-row', null, h('span', null, 'Small'), size, h('span', null, 'Big'))) });
}
