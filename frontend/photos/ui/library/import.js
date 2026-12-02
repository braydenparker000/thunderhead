// @ts-check
// Import (EDITOR-ARCHITECTURE.md §4.6): photos from the phone's files, from a card or a camera over USB (a folder where
// the browser offers a folder picker, else the same file picker in the card's DCIM folder), or dropped on the page on
// a desktop. First a screen of what was found (thumbnails, each to keep or leave, the ones already here marked by name,
// size and capture time and left out unless chosen, an album to put them in, the style on import from Settings), then
// the copy (store.js `add`: room checked before each file, a failed copy cleaned up) with its progress, Cancel and the
// phone kept awake, then what came of it. Reading and copying are awaited a file at a time: the page never stops.
import * as store from '../../app/store.js';
import * as deps from './deps.js';
import * as cols from './collections.js';
import { shot } from '/lab/engine/exif.js';
import { h, icon, sheet, snack, count, bytes } from './dom.js';
import { work } from './batch.js';

const OURS = /\.(raf|jpe?g)$/i;
/** @typedef {{ file: File, key: string, at: number, dupe: boolean, on: boolean }} Found */

export function importSheet() {
  const dirOk = typeof /** @type {any} */ (window).showDirectoryPicker === 'function';
  const row = (/** @type {string} */ ic, /** @type {string} */ name, /** @type {string} */ note, /** @type {() => void} */ run) => h('button.lib-row', { onclick: () => { s.close(); run(); } }, icon(ic, 20), h('span.lib-row-text', null, h('span.lib-row-name', null, name), h('span.lib-row-note', null, note)));
  const s = sheet({ title: 'Import', body: h('div.lib-list', null,
    row('import', 'Choose photos', 'RAFs and JPEGs from this phone’s files', () => pick()),
    row('card', 'From a card or the camera', dirOk ? 'Plug in the reader or the camera by USB-C, then choose its DCIM folder' : 'Plug in the reader or the camera by USB-C, then choose the photos in its DCIM folder', () => (dirOk ? folder() : pick())),
    matchMedia('(pointer: fine)').matches ? h('p.lib-list-note', null, 'Or drop photos anywhere on the Library.') : null,
    h('p.lib-list-note', null, 'They are copied onto this phone and stay here. The originals on the card are not touched.')) });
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

/** The screen before the copy. @param {File[]} files */
export async function review(files) {
  const found = await scan(files);
  if (!found.length) { snack('No RAFs or JPEGs among those'); return; }
  let skip = true;
  const styleId = deps.importStyle(), styleName = styleId ? (await deps.styles()).find((/** @type {{ id: string, name: string }} */ x) => x.id === styleId)?.name || '' : '';
  let useStyle = !!styleName;
  const albums = cols.list().filter((c) => c.kind === 'manual');
  const dest = /** @type {HTMLSelectElement} */ (h('select.lib-input', { 'aria-label': 'Put them in' }, h('option', { value: '' }, 'No album'), ...albums.map((c) => h('option', { value: c.id }, c.name)), h('option', { value: '+' }, 'A new album…')));
  const newName = /** @type {HTMLInputElement} */ (h('input.lib-input', { placeholder: 'New album’s name', 'aria-label': 'New album’s name', hidden: true, maxlength: '60' }));
  dest.addEventListener('change', () => { newName.hidden = dest.value !== '+'; if (!newName.hidden) newName.focus(); });
  const go = h('button.lib-btn.primary'), note = h('p.lib-list-note', { role: 'status' });
  const tiles = found.map((f) => {
    const c = h('canvas.lib-imp-pic', { width: '160', height: '160' });
    const el = h('button.lib-imp', { 'aria-pressed': String(f.on), 'aria-label': `${f.file.name}${f.dupe ? ', already here' : ''}`, onclick: () => { f.on = !f.on; el.setAttribute('aria-pressed', String(f.on)); el.classList.toggle('on', f.on); tally(); } },
      c, h('span.lib-imp-name', null, f.file.name), f.dupe ? h('span.lib-imp-dupe', null, 'Already here') : null, h('span.lib-check', null, icon('check', 16)));
    el.classList.toggle('on', f.on); el.classList.toggle('dupe', f.dupe);
    /** @type {any} */ (el)._found = f;
    return el;
  });
  const tally = () => {
    const on = found.filter((f) => f.on), size = on.reduce((n, f) => n + f.file.size, 0), dupes = found.filter((f) => f.dupe).length;
    go.textContent = on.length ? `Import ${count(on.length, 'photo')}` : 'Choose photos to import'; go.toggleAttribute('disabled', !on.length);
    note.textContent = `${count(found.length, 'photo')} found · ${bytes(size)} to copy${dupes ? ` · ${dupes} already here` : ''}`;
  };
  const skipBtn = h('button.lib-tog.on', { 'aria-pressed': 'true', onclick: () => { skip = !skip; skipBtn.classList.toggle('on', skip); skipBtn.setAttribute('aria-pressed', String(skip)); for (const [k, f] of found.entries()) if (f.dupe) { f.on = !skip; tiles[k].classList.toggle('on', f.on); tiles[k].setAttribute('aria-pressed', String(f.on)); } tally(); } }, 'Skip ones already here');
  const styleBtn = styleName ? h(`button.lib-tog${useStyle ? '.on' : ''}`, { 'aria-pressed': String(useStyle), onclick: () => { useStyle = !useStyle; styleBtn?.classList.toggle('on', useStyle); styleBtn?.setAttribute('aria-pressed', String(useStyle)); } }, `Apply ${styleName}`) : null;
  const all = (/** @type {boolean} */ on) => { for (const [k, f] of found.entries()) { f.on = on && !(skip && f.dupe); tiles[k].classList.toggle('on', f.on); tiles[k].setAttribute('aria-pressed', String(f.on)); } tally(); };
  const grid = h('div.lib-imp-grid', null, ...tiles);
  const s = sheet({ title: 'Import', wide: true, body: h('div.lib-imp-body', null, note,
    h('div.lib-tog-row', null, h('button.lib-tog', { onclick: () => all(true) }, 'All'), h('button.lib-tog', { onclick: () => all(false) }, 'None'), found.some((f) => f.dupe) ? skipBtn : null, styleBtn),
    h('div.lib-imp-dest', null, h('label.lib-fsec-title', null, 'PUT THEM IN'), dest, newName), grid), foot: h('div.lib-row-end', null, go) });
  tally();
  thumbsFor(tiles, grid);
  go.addEventListener('click', async () => {
    const chosen = found.filter((f) => f.on).map((f) => f.file);
    if (!chosen.length) return;
    let album = dest.value;
    if (album === '+') { if (!newName.value.trim()) { newName.focus(); return; } album = (await cols.create(newName.value)).id; }
    s.close();
    copy(chosen, { again: !skip, album, style: useStyle ? styleId : '', left: found.filter((f) => f.dupe && !f.on).length });
  });
}
/** Each candidate's thumbnail as it comes into view (the camera's JPEG inside a RAF, a JPEG itself), decoded off the page's thread. @param {HTMLElement[]} tiles @param {HTMLElement} grid */
function thumbsFor(tiles, grid) {
  const io = new IntersectionObserver((list) => {
    for (const e of list) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const f = /** @type {Found} */ (/** @type {any} */ (e.target)._found), c = /** @type {HTMLCanvasElement} */ (e.target.querySelector('canvas'));
      (async () => {
        let src = /** @type {Blob} */ (f.file);
        if (/\.raf$/i.test(f.file.name)) { const v = new DataView(await f.file.slice(0, 92).arrayBuffer()), off = v.getUint32(84), len = v.getUint32(88); src = f.file.slice(off, off + len, 'image/jpeg'); }
        const bm = await createImageBitmap(src, { resizeWidth: 160, resizeQuality: 'low' });
        const g = c.getContext('2d'), s = Math.min(bm.width, bm.height);
        g?.drawImage(bm, (bm.width - s) / 2, (bm.height - s) / 2, s, s, 0, 0, 160, 160); bm.close();
      })().catch(() => { c.classList.add('none'); });
    }
  }, { root: grid.closest('.lib-sheet-body'), rootMargin: '200px' });
  for (const t of tiles) io.observe(t);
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
