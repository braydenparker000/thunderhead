// @ts-check
// Storage (EDITOR-ARCHITECTURE.md §4.6 ⋯ › Storage): what Photos keeps on this phone, by kind (originals, the cameras'
// JPEGs, tiles, kept views and copies, an export's kept bands), the room left, whether Chrome has promised to keep it
// all, "Free up space" (only what is made again when wanted: never an original, a tile or an edit), and the photos
// deleted lately: brought back, or gone for good now (asked first: that cannot be undone).
import * as store from '../../app/store.js';
import { h, sheet, confirm, snack, bytes, count } from './dom.js';

export async function storageSheet() {
  const body = h('div.lib-storage', null, h('p.lib-list-note', { role: 'status' }, 'Measuring…'));
  const s = sheet({ title: 'Storage', body });
  s.el.classList.add('tall');
  await fill(body, () => s.close());
}
/** @param {HTMLElement} body @param {() => void} close */
async function fill(body, close) {
  const [sz, est] = await Promise.all([store.sizes().catch(() => /** @type {Record<string, number>} */ ({})), navigator.storage?.estimate?.().catch(() => null)]);
  const gone = store.deleted(), goneBytes = gone.reduce((n, p) => n + (p.size || 0), 0), cache = (sz.view || 0) + (sz.copy || 0) + (sz.export || 0);
  const free = est?.quota ? Math.max(0, est.quota - (est.usage || 0)) : null, used = est?.usage ?? Object.values(sz).reduce((a, b) => a + b, 0);
  const KINDS = /** @type {[string, number, string][]} */ ([
    ['Originals', (sz.raw || 0), 'RAFs and JPEGs as they came, only here'],
    ['Camera previews', sz.jpg || 0, 'The JPEG inside each RAF'],
    ['Tiles', (sz.grid || 0) + (sz.thumb || 0), 'The Library’s small pictures'],
    ['Kept views and copies', (sz.view || 0) + (sz.copy || 0), 'Make photos open faster · made again when wanted'],
    ['Export in progress', sz.export || 0, 'Bands of an export that stopped'],
  ]);
  const total = KINDS.reduce((n, k) => n + k[1], 0) || 1;
  const bar = h('div.lib-store-bar', { role: 'img', 'aria-label': KINDS.map(([n, b]) => `${n} ${bytes(b)}`).join(', ') }, ...KINDS.map(([, b], i) => h(`i.k${i}`, { style: { width: `${(b / total) * 100}%` } })));
  body.replaceChildren(...[
    h('div.lib-store-head', null, h('p.lib-store-big', null, bytes(used)), h('p.lib-list-note', null, free != null ? `used · ${bytes(free)} free for Photos on this phone` : 'used on this phone')),
    bar,
    h('dl.lib-kvs', null, ...KINDS.map(([name, b, note], i) => h('div.lib-kv', null, h('dt', null, h('b', null, h(`i.lib-store-dot.k${i}`), name), h('small', null, note)), h('dd', null, bytes(b))))),
    h('p.lib-list-note', null, store.kept() ? 'Chrome has promised to keep these photos when space runs low.' : 'Chrome has not promised to keep these photos: if this phone runs low on space it may clear them. Back them up from Settings.'),
    h('button.lib-btn.wide', { disabled: cache < 1, onclick: async () => {
      if (!(await confirm({ title: 'Free up space?', text: `Clears ${bytes(cache)} of kept views, copies and an unfinished export’s bands. They are made again when needed; photos may open a little slower the first time. Originals, tiles and edits stay.`, ok: 'Free up space', safe: 'Keep' }))) return;
      await store.clearCaches().catch(() => {}); snack(`${bytes(cache)} freed`); fill(body, close);
    } }, cache < 1 ? 'Nothing to free up now' : `Free up ${bytes(cache)}`),
    h('h3.lib-fsec-title', null, 'DELETED LATELY'),
    gone.length ? h('p.lib-list-note', null, `${count(gone.length, 'photo')}, ${bytes(goneBytes)}. Each comes back with its edit for ${store.keepDays()} days after it was deleted, then goes for good.`) : h('p.lib-list-note', null, 'None.'),
    gone.length ? h('div.lib-row-end', null,
      h('button.lib-btn', { onclick: async () => { await store.restore().catch(() => {}); snack(`${count(gone.length, 'photo')} back`); fill(body, close); } }, 'Bring all back'),
      h('button.lib-btn.danger', { onclick: async () => { if (!(await confirm({ title: `Delete ${count(gone.length, 'photo')} for good?`, text: `${bytes(goneBytes)} freed. Their originals are only on this phone: this cannot be undone.`, ok: 'Delete for good', danger: true }))) return; await store.empty().catch(() => {}); snack('Gone for good'); fill(body, close); } }, 'Delete for good')) : null].filter((x) => !!x));
}
