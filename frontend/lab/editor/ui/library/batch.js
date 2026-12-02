// @ts-check
// Select mode's batch keys (EDITOR-ARCHITECTURE.md §4.6): rate, flag, label, add to a collection, the edit (copy, paste
// with the groups chosen, sync from the first selected, a style), export, and More (compare, stack, merge frames,
// info, delete). Marks are one transaction for the whole selection (store.js `updateMany`) with Undo in the snackbar;
// edits go through deps.js (WP5's clipboard and styles when they land, today's editor until then) with a progress
// sheet; delete asks first, plainly (the originals are only on this phone), and is undone from the snackbar or, for
// KEEP_DAYS, from Storage.
import * as store from '../../app/store.js';
import * as deps from './deps.js';
import * as cols from './collections.js';
import { h, icon, sheet, confirm, snack, count } from './dom.js';
import { LABELS, LABEL_INK } from './model.js';
import { S, ui, selection, selectMode, selected } from './screen.js';

/** The batch keys in the plate (made once; the count line kept current). @param {HTMLElement} el */
export function batchKeys(el) {
  if (!el.firstChild) {
    const key = (/** @type {string} */ ic, /** @type {string} */ name, /** @type {() => void} */ run) => h('button.lib-bkey', { 'aria-label': name[0] + name.slice(1).toLowerCase(), onclick: () => { if (S.sel.size) run(); else snack('Select photos first'); } }, icon(ic, 20), h('span', null, name));
    el.append(
      h('div.lib-batch-top', null, h('span.lib-batch-n', { 'aria-live': 'polite' }),
        h('button.lib-text-btn', { onclick: () => { for (const r of ui.view.rows) S.sel.add(r.id); selected(); } }, 'All'),
        h('button.lib-text-btn', { onclick: () => { S.sel.clear(); selected(); } }, 'None'),
        h('button.lib-text-btn.done', { 'aria-label': 'Done selecting', onclick: () => selectMode(false) }, 'Done')),
      h('div.lib-batch-keys', null, key('star', 'RATE', rateSheet), key('flag', 'FLAG', flagSheet), key('tag', 'LABEL', labelSheet), key('album', 'ADD TO', addSheet),
        key('edit', 'EDIT', editSheet), key('export', 'EXPORT', exportSel), key('more', 'MORE', moreBatch)));
  }
  /** @type {HTMLElement} */ (el.querySelector('.lib-batch-n')).textContent = `${count(S.sel.size, 'photo')} selected`;
}

/** The same change on every selected photo, one transaction, with Undo. @param {Partial<store.Photo>} patch @param {string} said */
async function mark(patch, said) {
  const ids = selection(), by = new Map(store.photos().map((p) => [p.id, p])), keys = /** @type {(keyof store.Photo)[]} */ (Object.keys(patch));
  const before = /** @type {[string, any][]} */ (ids.map((id) => [id, Object.fromEntries(keys.map((k) => [k, /** @type {any} */ (by.get(id))?.[k] ?? DEF[k]]))]));
  try { await store.updateMany(ids.map((id) => [id, patch])); } catch (e) { snack(store.isFull(e) ? 'Not kept: this phone is out of space' : 'Not kept: try again'); return; }
  snack(said, { action: 'Undo', run: () => store.updateMany(before).catch(() => snack('Not undone: try again')) });
}
const DEF = /** @type {Record<string, unknown>} */ ({ rating: 0, flag: 'none', label: 'none', stack: '', top: false });

function rateSheet() {
  const s = sheet({ title: `Rate ${count(S.sel.size, 'photo')}`, body: h('div.lib-stars', { role: 'group', 'aria-label': 'Stars' }, ...[0, 1, 2, 3, 4, 5].map((n) =>
    h('button.lib-star', { 'aria-label': n ? `${n} star${n > 1 ? 's' : ''}` : 'No stars', onclick: () => { s.close(); mark({ rating: n }, n ? `${count(S.sel.size, 'photo')} rated ${'★'.repeat(n)}` : 'Stars taken off'); } }, n ? '★'.repeat(n) : '✕'))) });
}
function flagSheet() {
  const s = sheet({ title: `Flag ${count(S.sel.size, 'photo')}`, body: h('div.lib-list', null, ...(/** @type {const} */ ([['pick', 'Pick', '⚑'], ['none', 'Unflag', '○'], ['reject', 'Reject', '✕']])).map(([f, name, g]) =>
    h('button.lib-row', { onclick: () => { s.close(); mark({ flag: f }, f === 'none' ? 'Flags taken off' : `${count(S.sel.size, 'photo')} ${f === 'pick' ? 'picked' : 'rejected'}`); } }, h(`span.lib-row-glyph.${f}`, null, g), h('span.lib-row-name', null, name)))) });
}
function labelSheet() {
  const s = sheet({ title: `Label ${count(S.sel.size, 'photo')}`, body: h('div.lib-labels', null, ...[...LABELS, 'none'].map((l) =>
    h('button.lib-label', { 'aria-label': l === 'none' ? 'No label' : l, onclick: () => { s.close(); mark({ label: /** @type {any} */ (l) }, l === 'none' ? 'Labels taken off' : `Labelled ${l}`); } }, h('i', { style: { background: l === 'none' ? 'transparent' : LABEL_INK[/** @type {import('./model.js').Label} */ (l)] } }), h('span', null, l === 'none' ? 'None' : l[0].toUpperCase() + l.slice(1))))) });
}

function addSheet() {
  const ids = selection(), here = S.filter.collection ? cols.get(S.filter.collection) : null, manual = cols.list().filter((c) => c.kind === 'manual');
  const name = /** @type {HTMLInputElement} */ (h('input.lib-input', { placeholder: 'New collection’s name', 'aria-label': 'New collection’s name', maxlength: '60' }));
  const s = sheet({ title: `Add ${count(ids.length, 'photo')} to`, body: h('div.lib-list', null,
    ...manual.map((c) => h('button.lib-row', { onclick: async () => { s.close(); await cols.add(c.id, ids); snack(`Added to ${c.name}`, { action: 'Undo', run: () => cols.take(c.id, ids) }); } }, icon('album', 20), h('span.lib-row-name', null, c.name), h('span.lib-row-n', null, String(c.ids?.length || 0)))),
    here?.kind === 'manual' ? h('button.lib-row', { onclick: async () => { s.close(); await cols.take(here.id, ids); snack(`Taken out of ${here.name}`, { action: 'Undo', run: () => cols.add(here.id, ids) }); } }, icon('x', 20), h('span.lib-row-name', null, `Take out of ${here.name}`)) : null,
    h('form.lib-new', { onsubmit: async (/** @type {Event} */ e) => { e.preventDefault(); if (!name.value.trim()) { name.focus(); return; } s.close(); const c = await cols.create(name.value, { ids }); snack(`Added to ${c.name}`); } }, name, h('button.lib-btn.primary', { type: 'submit' }, 'Create'))) });
}

/** A long job's sheet: its progress, Cancel where it can stop, then what came of it. @param {string} title
 * @param {(step: (k: number, n: number, part?: number) => void, signal: AbortSignal) => Promise<string | null>} run */
export async function work(title, run) {
  const stop = new AbortController(), bar = h('div.lib-bar-fill'), line = h('p.lib-work-line', { role: 'status' }, 'Starting…'), n = h('span.lib-work-n'), cancel = h('button.lib-btn', { onclick: () => { stop.abort(); cancel.disabled = true; line.textContent = 'Stopping after this photo…'; } }, 'Cancel');
  const s = sheet({ title, body: h('div.lib-work', null, h('div.lib-work-row', null, line, n), h('div.lib-bar', null, bar)), foot: h('div.lib-row-end', null, cancel) });
  const lock = await /** @type {any} */ (navigator).wakeLock?.request('screen').catch(() => null);   // the phone stays awake while it works
  try {
    const said = await run((k, total, part = 0) => { bar.style.width = `${Math.round(((k + part) / Math.max(1, total)) * 100)}%`; n.textContent = `${k} / ${total}`; line.textContent = `${title}…`; }, stop.signal);
    if (said == null) { s.close(); return; }
    line.textContent = said;
  } catch (e) { line.textContent = deps.cancelled(e) ? 'Stopped · what was done stays' : `It stopped: ${/** @type {any} */ (e)?.message || e}`; }
  finally { lock?.release?.().catch(() => {}); }
  bar.style.width = '100%';
  cancel.replaceWith(h('button.lib-btn.primary', { onclick: () => s.close() }, 'Done'));
}

/** The groups to take, ticked as last chosen (remembered). @param {string} title @param {string} go @param {(groups: string[]) => void} then */
async function groupsSheet(title, go, then) {
  const all = await deps.groups(), had = /** @type {string[] | null} */ (deps.setting('groups', null)), on = new Set(had || all.filter((g) => g.on).map((g) => g.id));
  const boxes = all.map((g) => h('label.lib-check-row', null, h('input', { type: 'checkbox', checked: on.has(g.id), onchange: (/** @type {Event} */ e) => { if (/** @type {HTMLInputElement} */ (e.target).checked) on.add(g.id); else on.delete(g.id); } }), h('span', null, g.name)));
  const s = sheet({ title, body: h('div.lib-checks', null, ...boxes), foot: h('div.lib-row-end', null, h('button.lib-btn.primary', { onclick: () => { const picked = all.filter((g) => on.has(g.id)).map((g) => g.id); if (!picked.length) { snack('Choose at least one'); return; } deps.setSetting('groups', picked); s.close(); then(picked); } }, go)) });
}
async function editSheet() {
  const ids = selection(), first = store.photos().find((p) => p.id === ids[0]), held = await deps.held(), list = await deps.styles(), stem = (/** @type {string} */ n) => n.replace(/\.(raf|jpe?g)$/i, '');
  const row = (/** @type {string} */ ic, /** @type {string} */ name, /** @type {string} */ note, /** @type {() => void} */ run, ok = true) => h('button.lib-row', { disabled: !ok, onclick: () => { s.close(); run(); } }, icon(ic, 20), h('span.lib-row-text', null, h('span.lib-row-name', null, name), h('span.lib-row-note', null, note)));
  const s = sheet({ title: 'Edit', body: h('div.lib-list', null,
    row('copy', 'Copy edit', first ? `From ${stem(first.name)} · choose what` : '', () => groupsSheet(`Copy from ${stem(first?.name || '')}`, 'Copy', async (g) => { const c = await deps.copyEdit(ids[0], g); snack(c ? 'Edit copied' : 'Not copied: it did not open'); }), !!first),
    row('paste', 'Paste edit', held ? `${stem(held.name)}’s edit on ${count(ids.length, 'photo')}` : 'Copy an edit first', () => groupsSheet(`Paste on ${count(ids.length, 'photo')}`, 'Paste', (g) => work('Pasting', async (step) => { const r = await deps.pasteEdit(ids, g, step); return `Pasted on ${count(r.done, 'photo')}${r.bad ? ` · ${r.bad} could not be opened` : ''}`; })), !!held),
    row('sync', 'Sync from the first', ids.length > 1 && first ? `${stem(first.name)}’s edit on the other ${ids.length - 1}` : 'Select two or more', () => groupsSheet(`Sync from ${stem(first?.name || '')}`, 'Sync', (g) => work('Syncing', async (step) => { const r = await deps.syncEdit(ids[0], ids, g, step); return `Synced ${count(r.done, 'photo')}${r.bad ? ` · ${r.bad} could not be opened` : ''}`; })), ids.length > 1),
    h('p.lib-list-head', null, 'APPLY A STYLE'),
    ...(list.length ? list.map((/** @type {{ id: string, name: string }} */ st) => row('style', st.name, `On ${count(ids.length, 'photo')}`, () => work(`Applying ${st.name}`, async (step) => { const r = await deps.applyStyle(ids, st.id, step); return `${st.name} on ${count(r.done, 'photo')}${r.bad ? ` · ${r.bad} could not be opened` : ''}`; }))) : [h('p.lib-list-note', null, 'Styles you save in Looks show here.')])) });
}
async function exportSel() {
  const ids = selection(), kinds = await deps.exportKinds();
  if (await deps.exportScreen(ids)) return;   // the export screen took the selection (§3.1)
  if (!kinds.length) { snack('Both files are off on the Export board'); return; }
  if (!(await confirm({ title: `Export ${count(ids.length, 'photo')}?`, text: `${kinds.join(' and ')} of each, to Downloads. The files are set on the Export board.`, ok: 'Export', safe: 'Cancel' }))) return;
  work('Exporting', async (step, signal) => {
    const r = await deps.exportPhotos(ids, step, signal);
    if (r.done && !r.bad) await store.updateMany(ids.map((id) => [id, { exported: Date.now() }])).catch(() => {});   // (with some not opened, which is not said: none marked)
    return `${count(r.files, 'file')} from ${count(r.done, 'photo')} in Downloads${r.bad ? ` · ${r.bad} could not be opened` : ''}`;
  });
}

function moreBatch() {
  const ids = selection(), ps = ids.map((id) => store.photos().find((p) => p.id === id)).filter((p) => !!p), raws = ps.filter((p) => !p.kind), stacked = ps.some((p) => p.stack);
  const bursts = new Map(); for (const r of ui.view.rows) if (S.sel.has(r.id) && r.burst) bursts.set(r.burst, [...(bursts.get(r.burst) || []), r.id]);
  const row = (/** @type {string} */ ic, /** @type {string} */ name, /** @type {string} */ note, /** @type {() => void} */ run, ok = true, cls = '') => h(`button.lib-row${cls}`, { disabled: !ok, onclick: () => { s.close(); run(); } }, icon(ic, 20), h('span.lib-row-text', null, h('span.lib-row-name', null, name), h('span.lib-row-note', null, note)));
  const s = sheet({ title: count(ids.length, 'photo'), body: h('div.lib-list', null,
    row('compare', 'Compare', ids.length >= 2 ? 'Side by side, two to eight' : 'Select two or more', () => import('../survey-pick.js').then((m) => m.surveyFrom(ids)), ids.length >= 2),
    row('stack', 'Stack', 'One tile for these, the first on top', () => stack(ids), ids.length >= 2 && !stacked),
    row('stack', 'Unstack', 'Each its own tile again', () => mark({ stack: '', top: false }, 'Unstacked'), stacked),
    row('stack', 'Stack each burst', bursts.size ? `${count(bursts.size, 'burst')} among these` : 'No bursts among these', () => stackBursts(bursts), bursts.size > 0),
    row('copy', 'Merge frames', raws.length >= 2 && raws.length <= 64 ? 'A new photo from a tripod series: less noise, or a bracket’s range' : 'Two to 64 RAFs', () => merge(raws.map((p) => p.id)), raws.length >= 2 && raws.length <= 64),
    row('info', 'Info', ids.length === 1 ? 'Everything known of it' : 'Select one photo', () => import('./info.js').then((m) => m.infoSheet(ids[0])), ids.length === 1),
    row('trash', 'Delete', 'From this phone, with a week to bring back', () => del(ids), true, '.danger')) });
}
/** @param {string[]} ids */
async function stack(ids) { const sid = `s${Date.now().toString(36)}`; await store.updateMany(ids.map((id, i) => [id, { stack: sid, top: i === 0 }])).catch(() => {}); snack(`${count(ids.length, 'photo')} stacked`, { action: 'Undo', run: () => store.updateMany(ids.map((id) => [id, { stack: '', top: false }])) }); }
/** @param {Map<string, string[]>} bursts */
async function stackBursts(bursts) {
  const patches = /** @type {[string, any][]} */ ([]);
  for (const [b, ids] of bursts) if (ids.length > 1) ids.forEach((id, i) => patches.push([id, { stack: `b${b.slice(0, 8)}`, top: i === 0 }]));
  await store.updateMany(patches).catch(() => {}); snack(`${count(bursts.size, 'burst')} stacked`, { action: 'Undo', run: () => store.updateMany(patches.map(([id]) => [id, { stack: '', top: false }])) });
}
/** @param {string[]} ids */
function merge(ids) {
  work('Merging frames', async (step) => {
    const r = await deps.mergeFrames(ids, step), left = [r.moved ? `${count(r.moved, 'frame')} had moved` : '', r.differ ? `${r.differ} shot otherwise` : '', r.bad ? `${r.bad} could not be read` : ''].filter(Boolean).join(' · ');
    return r.id ? `${r.name} is in the Library${left ? ` · left out: ${left}` : ''}` : `Not merged: fewer than two frames lie on each other${left ? ` (${left})` : ''}`;
  });
}
/** Deletes after asking: out of the Library at once, back with Undo, or from Storage for KEEP_DAYS. @param {string[]} ids */
export async function del(ids) {
  const n = ids.length, one = n === 1 ? store.photos().find((p) => p.id === ids[0])?.name : '';
  const yes = await confirm({ title: `Delete ${one || count(n, 'photo')}?`, text: `${n === 1 ? 'Its original is' : 'Their originals are'} only on this phone. ${n === 1 ? 'It leaves' : 'They leave'} the Library now; you can bring ${n === 1 ? 'it' : 'them'} back for ${store.KEEP_DAYS} days from Storage, then ${n === 1 ? 'it is' : 'they are'} gone for good.`, ok: 'Delete', danger: true });
  if (!yes) return;
  await deps.shutIfOpen(ids);
  try { await store.remove(ids); } catch { snack('Not deleted: try again'); return; }
  for (const id of ids) S.sel.delete(id);
  if (S.selecting && !S.sel.size) selectMode(false);
  snack(`Deleted ${count(n, 'photo')}`, { action: 'Undo', run: () => store.restore(ids).catch(() => snack('Not brought back: try Storage')) });
}
