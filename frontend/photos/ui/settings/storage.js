// @ts-check
// Settings › Storage (docs/design/EDITOR-ARCHITECTURE.md §5.2, §5.3): what the editor keeps on this phone (the browser's
// estimate, and each of its own folders: app/store.js `sizes`), whether Chrome has promised to keep it, the caches
// cleared (store.js `clearCaches`: kept views, kept copies, an export's kept bands; never an original, a tile or an
// edit), the deleted photos' bin emptied, and the phone-only backup: "Save all edits to a file" and "Restore from a
// file" call WP5's doc/backup.js, loaded only when pressed and said to be not there yet while it is being written.
import { h, toast, bytes } from '../shell/dom.js';
import { confirmSheet } from '../shell/sheet.js';
import * as store from '../../app/store.js';
import { action, readout, toggle, segmented } from './rows.js';

/** What each folder holds, in the owner's words. */
const FOLDERS = /** @type {[string, string][]} */ ([['raw', 'Originals'], ['jpg', 'Camera JPEGs'], ['grid', 'Thumbnails'], ['thumb', 'Edited thumbnails'], ['view', 'Kept views'], ['copy', 'Full-size copies'], ['export', 'Unfinished exports']]);

/** The storage readouts and actions, filled in as they are measured. @returns {HTMLElement} */
export function storagePart() {
  const meter = h('div', { class: 'ed-meter', role: 'img', 'aria-label': 'Storage used' }, h('div', { class: 'ed-meter-fill' }));
  const used = h('div', { class: 'ed-meter-line' }, 'Measuring…');
  const folders = h('div', { class: 'ed-set-card' });
  const keep = h('span', {}, '…');
  const measure = async () => {
    const e = await navigator.storage?.estimate?.().catch(() => null);
    if (e?.quota) {
      const f = /** @type {HTMLElement} */ (meter.firstChild);
      f.style.setProperty('--fill', `${Math.min(100, ((e.usage || 0) / e.quota) * 100).toFixed(1)}%`);
      used.textContent = `${bytes(e.usage || 0)} used of ${bytes(e.quota)} this phone allows`;
      meter.setAttribute('aria-label', used.textContent);
    } else used.textContent = 'This browser does not say how much is used.';
    const sizes = /** @type {any} */ (store).sizes ? await /** @type {any} */ (store).sizes().catch(() => null) : null;
    folders.replaceChildren(...FOLDERS.filter(([k]) => !sizes || k in sizes).map(([k, name]) => readout(name, sizes ? bytes(sizes[k] || 0) : '–')));
    const kept = await navigator.storage?.persisted?.().catch(() => false);
    keep.textContent = kept ? 'Yes' : 'Not yet';
  };
  void measure();
  const persist = action({ label: 'Keep photos when space is short', help: 'Asks Chrome not to clear this phone’s photos when storage runs low.', key: 'Ask Chrome', run: async () => {
    const ok = await navigator.storage?.persist?.().catch(() => false);
    toast(ok ? 'Chrome will keep them' : 'Chrome said not now');
    void measure();
  } });
  const clear = action({ label: 'Clear caches', help: 'Kept views and full-size copies go; they are made again when a photo opens. Originals and edits stay.', key: 'Clear', run: async () => {
    if (!(await confirmSheet({ id: 'clear-caches', title: 'Clear caches?', line: 'Photos open a little slower the first time after.', yes: 'Clear' }))) return;
    try { if (/** @type {any} */ (store).clearCaches) await /** @type {any} */ (store).clearCaches(); toast('Caches cleared'); } catch { toast('Not cleared'); }
    void measure();
  } });
  const bin = action({ label: 'Empty the bin', help: 'Deleted photos go for good now, not after their days.', key: 'Empty', danger: true, run: async () => {
    const ids = store.deleted().map((p) => p.id);
    if (!ids.length) { toast('The bin is empty'); return; }
    if (!(await confirmSheet({ id: 'empty-bin', title: `Delete ${ids.length} photo${ids.length === 1 ? '' : 's'} for good?`, line: 'They cannot be brought back.', yes: 'Delete', danger: true }))) return;
    try { await store.empty(ids); toast('Bin emptied'); } catch { toast('Not emptied'); }
    void measure();
  } });
  const masks = h('div', { class: 'ed-set-card' });
  const seg = () => import(['/lab/engine/seg', 'index.js'].join('/')).catch(() => null);
  const showMasks = async () => {
    const m = await seg(), n = m?.size ? await m.size().catch(() => 0) : 0;
    masks.replaceChildren(...(n ? [action({ label: 'AI masks', help: `The AI mask networks take ${bytes(n)} on this phone. Masks already made stay with their photos.`, key: 'Remove', danger: true, run: async () => {
      try { await m.remove(); toast('AI masks removed'); } catch { toast('Not removed'); }
      void showMasks(); void measure();
    } })] : [readout('AI masks', 'Not downloaded')]), ...(m?.tierCard ? [h('div', { class: 'ed-set-sub' }, 'AI mask quality'), m.tierCard(() => { void showMasks(); void measure(); })] : []),
      ...(m?.modelsCard ? [h('div', { class: 'ed-set-sub' }, 'AI models'), m.modelsCard(() => void measure())] : []));   // (each network: size, licence, what it enables, Download or Delete)   // (engine/seg/sheet.js: Standard or High, with what each costs)
  };
  void showMasks();
  return h('div', {},
    h('div', { class: 'ed-set-card ed-meter-card' }, meter, used),
    h('h3', { class: 'ed-set-sub' }, 'On this phone'), folders,
    h('div', { class: 'ed-set-card' }, readout('Kept by Chrome', keep), persist, clear, bin),
    masks,
    h('h3', { class: 'ed-set-sub' }, 'Backup'),
    h('div', { class: 'ed-set-card' }, backupRows()));
}

/** After a restore: discards stale dirty in-memory doc state and shuts the open photo cleanly without flushing so
 * `S.open()` reads the freshly restored IndexedDB document rather than clobbering it; also refreshes the Library roll. */
export async function refresh() {
  try {
    const [S, O] = await Promise.all([import('../../app/session.js'), import('../../app/doc/open.js')]);
    const c = S.current();
    if (c) {
      const id = c.id;
      O.discard();
      S.shut();
      await store.invalidateTiles?.([id]).catch(() => {});
      await S.open(id, false, true);
    }
    dispatchEvent(new Event('th-editor-photos'));
  } catch (e) { console.warn('restore: reload', e); }
}

/** The backup's options and keys, through doc/backup.js (WP5). */
function backupRows() {
  const box = h('div', { class: 'ed-set-rows' });
  const backup = () => import('../../app/doc/backup.js').catch(() => null);
  const missing = () => toast('Not available yet');
  let includeOriginals = false, conflict = /** @type {'both' | 'backup' | 'phone'} */ ('both');
  const conflictOpts = /** @type {['both' | 'backup' | 'phone', string][]} */ ([['both', 'Keep both'], ['backup', 'Use backup'], ['phone', 'Keep phone']]);
  const conflictWrap = h('div', { class: 'ed-set-row stack' });
  const drawConflict = () => {
    conflictWrap.replaceChildren(
      h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, 'When a backup edit is newer'), h('p', { class: 'ed-set-help' }, 'Keep both adds the backup as a variant beside yours.')),
      segmented('When a backup edit is newer', conflictOpts, conflict, (v) => { conflict = v; drawConflict(); }));
  };
  drawConflict();
  box.append(
    h('div', { class: 'ed-set-row' },
      h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, 'Include originals'), h('p', { class: 'ed-set-help' }, 'Packs RAW/JPEG files into the backup ZIP (much larger).')),
      toggle('backup-originals', includeOriginals, (v) => { includeOriginals = v; }, 'Include originals')),
    action({ label: 'Save all edits to a file', help: 'Your edits, styles, collections and settings in one ZIP you keep. Nothing leaves the phone.', key: 'Save', run: async (b) => {
      const m = /** @type {any} */ (await backup());
      if (!m?.saveAll) { missing(); return; }
      b.disabled = true;
      try {
        const blob = await m.saveAll({ originals: includeOriginals });
        const a = h('a', { href: URL.createObjectURL(blob), download: `photos-edits-${new Date().toISOString().slice(0, 10)}.zip` });
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      } catch (e) { console.warn('backup', e); toast('Not saved'); } finally { b.disabled = false; }
    } }),
    conflictWrap,
    action({ label: 'Restore from a file', help: 'Brings edits back from a saved ZIP. Nothing on the phone is deleted.', key: 'Restore', run: async (b) => {
      const m = /** @type {any} */ (await backup());
      if (!m?.restore) { missing(); return; }
      const pick = h('input', { type: 'file', accept: '.zip,application/zip', hidden: true });
      pick.addEventListener('change', async () => {
        const f = pick.files?.[0]; pick.remove();
        if (!f) return;
        b.disabled = true;
        try { await m.restore(f, async () => conflict); toast('Edits restored'); await refresh(); } catch (e) { console.warn('restore', e); toast('Not restored'); } finally { b.disabled = false; }
      });
      document.body.append(pick); pick.click();
    } }));
  return box;
}
