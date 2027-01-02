// @ts-check
// Import (EDITOR-ARCHITECTURE.md §4.6): photos from the phone's files, from a card or a camera over USB (a folder where
// the browser offers a folder picker, else the same file picker in the card's DCIM folder), or dropped on the page on
// a desktop. First a screen of what was found, by the day it was taken (a day is taken or left whole by its tick, or opened
// to choose among its photos; the ones already here marked by name, size and capture time and left out unless chosen; an
// album to put them in, the style on import from Settings), then
// the copy (store.js `add`: room checked before each file, a failed copy cleaned up) with its progress, Cancel and the
// phone kept awake, then what came of it. Reading and copying are awaited a file at a time: the page never stops.
import * as store from '../../app/store.js';
import * as deps from './deps.js';
import * as cols from './collections.js';
import { shot } from '/lab/engine/exif.js';
import { h, icon, sheet, snack, count, bytes, words } from './dom.js';
import { work } from './batch.js';

const OURS = /\.(raf|jpe?g)$/i;
/** @typedef {{ file: File, key: string, at: number, dupe: boolean, on: boolean }} Found */

export function importSheet() {
  const dirOk = typeof /** @type {any} */ (window).showDirectoryPicker === 'function';
  const row = (/** @type {string} */ ic, /** @type {string} */ name, /** @type {string} */ note, /** @type {() => void} */ run) => h('button.lib-row', { onclick: () => { s.close(); run(); } }, icon(ic, 20), h('span.lib-row-text', null, h('span.lib-row-name', null, name), note ? h('span.lib-row-note', null, note) : null));
  const s = sheet({ title: 'Import', body: h('div.lib-list', null,
    row('import', 'Choose photos', '', () => pick()),
    row('card', 'From a card or the camera', dirOk ? 'Plug it in by USB-C, then choose its DCIM folder' : 'Plug it in by USB-C, then choose the photos in DCIM', () => (dirOk ? folder() : pick())),
    matchMedia('(pointer: fine)').matches ? h('p.lib-list-note', null, 'Or drop photos anywhere on the Library.') : null,
    h('p.lib-list-note', null, 'Photos are copied. Nothing on the card changes.')) });
}
/** The phone's file picker. */
function pick() {
  const input = /** @type {HTMLInputElement} */ (h('input', { type: 'file', multiple: true, accept: '.raf,.RAF,image/x-fuji-raf,.jpg,.jpeg,.JPG,.JPEG,image/jpeg', hidden: true }));
  input.addEventListener('change', () => { const files = [...(input.files || [])]; input.remove(); if (files.length) review(files); });
  document.body.append(input); input.click();
}
/** A folder (a card's DCIM), every photo in it and its folders. */
async function folder() {
  let root;
  try { root = await /** @type {any} */ (window).showDirectoryPicker({ id: 'th-import', mode: 'read' }); } catch { return; }   // (cancelled)
  const files = /** @type {File[]} */ ([]);
  const walk = async (/** @type {any} */ d, depth = 0) => { for await (const e of d.values()) { if (e.kind === 'file' && OURS.test(e.name)) files.push(await e.getFile()); else if (e.kind === 'directory' && depth < 4) await walk(e, depth + 1); } };
  await walk(root);
  if (!files.length) { snack('No RAFs or JPEGs in that folder'); return; }
  review(files);
}
/** Files dropped on the Library (a desktop). @param {HTMLElement} root */
export function dropOn(root) {
  root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); root.classList.add('drop'); } });
  root.addEventListener('dragleave', (e) => { if (e.target === root || !root.contains(/** @type {Node} */ (e.relatedTarget))) root.classList.remove('drop'); });
  root.addEventListener('drop', (e) => { root.classList.remove('drop'); const files = [...(e.dataTransfer?.files || [])].filter((f) => OURS.test(f.name)); if (!files.length) return; e.preventDefault(); review(files); });
}

/** When the photo was taken by its Exif (the camera JPEG inside a RAF), or 0. @param {File} f */
async function takenOf(f) {
  try {
    let jpg = /** @type {Blob} */ (f);
    if (/\.raf$/i.test(f.name)) { const v = new DataView(await f.slice(0, 92).arrayBuffer()), off = v.getUint32(84), len = v.getUint32(88); if (off + len > f.size) return 0; jpg = f.slice(off, off + Math.min(len, 1 << 17)); }
    return shot(new Uint8Array(await jpg.slice(0, 1 << 17).arrayBuffer())).at || 0;
  } catch { return 0; }
}
/** What was picked, each marked if it is here already (same name and size, and the same capture time or file time). @param {File[]} files @returns {Promise<Found[]>} */
export async function scan(files) {
  const here = /** @type {Map<string, store.Photo[]>} */ (new Map());
  for (const p of store.photos()) { const k = `${p.name}|${p.size}`; here.set(k, [...(here.get(k) || []), p]); }
  const out = /** @type {Found[]} */ ([]);
  for (const file of files.filter((f) => OURS.test(f.name))) {
    const key = `${file.name}|${file.size}`, same = here.get(key);
    let dupe = false, at = 0;
    // the same file's time, or the same capture time; with no capture time to say (no Exif), the name and size alone
    if (same) { at = await takenOf(file); dupe = same.some((p) => (p.stamp ?? p.taken) === file.lastModified || (at ? p.taken === at : !p.shot?.camera)); }
    out.push({ file, key, at, dupe, on: !dupe });
  }
  return out;
}

/** The days a run of files was taken on, newest first; each file's capture time is read for it, a few at a time, unless
 * there are very many (then the files' own times say). @param {Found[]} found */
async function daysOf(found) {
  const wait = found.length > 1500 ? [] : found.filter((f) => !f.at);
  await Promise.all(Array.from({ length: 8 }, async () => { for (let f = wait.pop(); f; f = wait.pop()) f.at = await takenOf(f.file); }));
  const when = (/** @type {Found} */ f) => f.at || f.file.lastModified || 0, days = /** @type {Map<string, { t: number, list: Found[] }>} */ (new Map());
  for (const f of [...found].sort((a, b) => when(b) - when(a))) { const k = new Date(when(f)).toDateString(), d = days.get(k); if (d) d.list.push(f); else days.set(k, { t: when(f), list: [f] }); }
  return [...days.values()];
}

/** The screen before the copy. @param {File[]} files */
export async function review(files) {
  const found = await scan(files);
  if (!found.length) { snack('No RAFs or JPEGs among those'); return; }
  const days = await daysOf(found), dupes = found.filter((f) => f.dupe).length;
  let again = false, album = '';
  const styleId = deps.importStyle(), styleName = styleId ? (await deps.styles()).find((/** @type {{ id: string, name: string }} */ x) => x.id === styleId)?.name || '' : '';
  let useStyle = !!styleName;
  const newName = /** @type {HTMLInputElement} */ (h('input.lib-input', { placeholder: 'New album’s name', 'aria-label': 'New album’s name', hidden: true, maxlength: '60' }));
  const go = h('button.lib-btn.primary'), much = h('span'), said = h('p.lib-imp-said', { role: 'status' }, h('span', null, `${count(found.length, 'photo')} found`), much);
  const tiles = /** @type {Map<Found, HTMLElement>} */ (new Map()), rows = /** @type {(() => void)[]} */ ([]);
  const mark = (/** @type {Found} */ f) => { const el = tiles.get(f); el?.setAttribute('aria-pressed', String(f.on)); el?.classList.toggle('on', f.on); };
  const tally = () => {
    const on = found.filter((f) => f.on);
    for (const f of rows) f();
    go.textContent = on.length ? `Import ${count(on.length, 'photo')}` : 'Nothing chosen'; go.toggleAttribute('disabled', !on.length);
    much.textContent = bytes(on.reduce((n, f) => n + f.file.size, 0));
  };
  const take = (/** @type {Found[]} */ list, /** @type {boolean} */ on) => { const fresh = on ? list.filter((f) => !f.dupe || again) : list; for (const f of fresh.length ? fresh : list) { f.on = on; mark(f); } tally(); };
  const tile = (/** @type {Found} */ f) => {
    const el = h('button.lib-imp', { 'aria-pressed': String(f.on), 'aria-label': `${f.file.name}${f.dupe ? ', already here' : ''}`, onclick: () => { f.on = !f.on; mark(f); tally(); } },
      h('canvas.lib-imp-pic', { width: '200', height: '200' }), h('span.lib-imp-name', null, f.file.name), f.dupe ? h('span.lib-imp-dupe', null, 'Already here') : null, h('span.lib-check', null, icon('check', 15)));
    el.classList.toggle('on', f.on); el.classList.toggle('dupe', f.dupe); tiles.set(f, el); seen(el, f);
    return el;
  };
  const day = (/** @type {{ t: number, list: Found[] }} */ d) => {
    const t = new Date(d.t), say = (/** @type {Intl.DateTimeFormatOptions} */ o) => t.toLocaleDateString('en-US', o), grid = h('div.lib-imp-grid', { hidden: true });
    const open = (/** @type {boolean} */ on) => { if (on && !grid.firstChild) grid.append(...d.list.map(tile)); grid.hidden = !on; head.setAttribute('aria-expanded', String(on)); };
    const four = h('span.lib-imp-four', null, ...d.list.slice(0, 4).map((f) => { const c = h('canvas', { width: '102', height: '132' }); seen(c, f); return c; }));
    const small = h('small'), head = h('button.lib-imp-open', { 'aria-expanded': 'false', onclick: () => open(!!grid.hidden) }, h('b', null, say({ day: 'numeric' })), h('span.lib-imp-when', null, `${say({ weekday: 'long' })}`, small), four);
    const tick = h('button.lib-imp-tick', { 'aria-label': `All of ${say({ weekday: 'long', month: 'long', day: 'numeric' })}`, onclick: () => take(d.list, !d.list.some((f) => f.on)) }, h('i', null, icon('check', 15)));
    const el = h('section.lib-imp-d', null, h('div.lib-imp-day', null, head, tick), grid);
    rows.push(() => { const n = d.list.filter((f) => f.on).length, all = n === d.list.length; tick.setAttribute('aria-pressed', all ? 'true' : n ? 'mixed' : 'false'); el.classList.toggle('off', !n); small.textContent = `${say({ month: 'long' })}, ${all ? count(n, 'photo') : `${n} of ${d.list.length}`}`; });
    if (days.length === 1) open(true);
    return el;
  };
  const albums = cols.list().filter((c) => c.kind === 'manual');
  const set = h('div.lib-imp-set', null,
    words('Album', [...albums.map((c) => ({ v: c.id, name: c.name })), { v: '+', name: 'New album' }], () => (album ? [album] : []), (v) => { album = v[0] || ''; newName.hidden = album !== '+'; if (!newName.hidden) newName.focus(); }, { multi: false, any: 'None' }), newName,
    dupes ? words(`${dupes} already here`, [{ v: false, name: 'Skip' }, { v: true, name: 'Import again' }], () => [again], (v) => { again = v[0]; for (const f of found) if (f.dupe) { f.on = again; mark(f); } tally(); }, { multi: false }) : null,
    styleName ? words('Style', [{ v: true, name: styleName }], () => (useStyle ? [true] : []), (v) => { useStyle = !!v[0]; }, { multi: false, any: 'None' }) : null);
  const io = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { io.unobserve(e.target); draw(/** @type {HTMLElement} */ (e.target), /** @type {Found} */ (pics.get(e.target))); } }, { rootMargin: '200px' }), pics = /** @type {WeakMap<Element, Found>} */ (new WeakMap());
  const seen = (/** @type {HTMLElement} */ el, /** @type {Found} */ f) => { pics.set(el, f); io.observe(el); };
  const s = sheet({ title: 'Import', wide: true, body: h('div.lib-imp-body', null, said, set, ...days.map(day)), foot: h('div.lib-row-end', null, go), onClose: () => io.disconnect() });
  tally();
  go.addEventListener('click', async () => {
    const chosen = found.filter((f) => f.on).map((f) => f.file);
    if (!chosen.length) return;
    if (album === '+') { if (!newName.value.trim()) { newName.focus(); return; } album = (await cols.create(newName.value)).id; }
    s.close();
    copy(chosen, { again: again || found.some((f) => f.dupe && f.on), album, style: useStyle ? styleId : '', left: found.filter((f) => f.dupe && !f.on).length });
  });
}
/** A candidate's picture, drawn as it comes into view (the camera's JPEG inside a RAF, a JPEG itself), decoded off the page's
 * thread. @param {HTMLElement} el its canvas, or what holds it @param {Found} f */
async function draw(el, f) {
  const c = /** @type {HTMLCanvasElement} */ (el instanceof HTMLCanvasElement ? el : el.querySelector('canvas'));
  try {
    let src = /** @type {Blob} */ (f.file);
    if (/\.raf$/i.test(f.file.name)) { const v = new DataView(await f.file.slice(0, 92).arrayBuffer()), off = v.getUint32(84), len = v.getUint32(88); src = f.file.slice(off, off + len, 'image/jpeg'); }
    const bm = await createImageBitmap(src, { resizeWidth: 240, resizeQuality: 'medium' }), k = Math.min(bm.width / c.width, bm.height / c.height), w = c.width * k, hh = c.height * k;
    c.getContext('2d')?.drawImage(bm, (bm.width - w) / 2, (bm.height - hh) / 2, w, hh, 0, 0, c.width, c.height); bm.close();
  } catch { c.classList.add('none'); }
}

/** The copy, with its progress and what came of it. @param {File[]} files @param {{ again: boolean, album: string, style: string, left?: number }} o */
export function copy(files, o) {
  const batch = `i${Date.now().toString(36)}`;
  return work('Copying to this phone', async (step, signal) => {
    const r = await store.add(files, step, { signal, again: o.again, more: { batch } });
    if (o.album && r.ids.length) await cols.add(o.album, r.ids).catch(() => {});
    let styled = '';
    if (o.style && r.ids.length) { const sr = await deps.applyStyle(r.ids, o.style, () => {}).catch(() => null); styled = sr ? ` · style on ${sr.done}` : ''; }
    return summary({ ...r, had: r.had + (o.left || 0) }) + styled;   // (those left out on the screen as already here count with those found here in the copy)
  });
}
/** What came of an import, in plain words. @param {Awaited<ReturnType<typeof store.add>>} r */
export function summary(r) {
  return [`${count(r.added, 'photo')} copied`, r.had ? `${r.had} already here` : '', r.bad ? `${r.bad} could not be read` : '', r.full ? `${r.full} not copied: this phone is out of space` : '', r.stopped ? `${r.stopped} left when it was cancelled` : ''].filter(Boolean).join(' · ');
}
