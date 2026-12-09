// @ts-check
// Culling (EDITOR-ARCHITECTURE.md §4.6 "Loupe"): the photos the grid shows, one at a time and big, stepped by a swipe or
// the arrow keys, rated 0–5, flagged P / X / U, labelled 6–9, with auto-advance after a mark (remembered). Big is the
// edit's kept view where there is one (kept-view.js), else the camera's JPEG; the next ones are read ahead. 100 % is
// the viewer's (WP10, deps.js `viewerAt100`) when it is there; until then a double-tap or Z shows the camera's JPEG at
// its own pixels, panned by the finger. Leaving puts the grid at the photo last seen.
import * as store from '../../app/store.js';
import * as deps from './deps.js';
import { h, icon, layer, sheetOpen } from './dom.js';
import { LABELS, LABEL_INK, shutter } from './model.js';
import { ui } from './screen.js';

const LABEL_KEYS = /** @type {Record<string, import('./model.js').Label>} */ ({ 6: 'red', 7: 'yellow', 8: 'green', 9: 'blue' });
/** Opens the cull view at a photo (the first shown when none). @param {string} [at] */
export function cull(at) {
  const ids = ui.view.rows.map((r) => r.id);
  if (!ids.length) return;
  let i = Math.max(0, ids.indexOf(at || '')), advance = deps.setting('cullAdvance', true), zoomed = false, closeViewer = /** @type {null | (() => void)} */ (null);
  const urls = /** @type {Map<string, string>} */ (new Map());   // the kept views read as object URLs: revoked as they leave the neighbourhood
  const img = /** @type {HTMLImageElement} */ (h('img.lib-cull-img', { alt: '', draggable: 'false', decoding: 'async' }));
  const stage = /** @type {HTMLElement} */ (h('div.lib-cull-stage', null, img)), name = h('h2.lib-cull-name'), pos = h('span.lib-cull-pos'), shot = h('p.lib-cull-shot');
  const stars = h('div.lib-cull-stars', { role: 'radiogroup', 'aria-label': 'Rating' }), flags = h('div.lib-cull-flags', { role: 'group', 'aria-label': 'Flag' }), labels = h('div.lib-cull-labels', { role: 'group', 'aria-label': 'Colour label' });
  const adv = h('button.key.lib-key', { 'aria-pressed': String(advance), onclick: () => { advance = !advance; deps.setSetting('cullAdvance', advance); adv.setAttribute('aria-pressed', String(advance)); } }, h('i.lib-led'), h('span', null, 'AUTO-ADVANCE'));
  const el = h('div.lib-cull', { role: 'dialog', 'aria-label': 'Cull', tabindex: '-1' },
    h('header.lib-cull-top', null, h('button.lib-icon-btn', { 'aria-label': 'Back to the grid', onclick: () => close() }, icon('back')), h('div.lib-heading', null, name, shot), pos,
      h('button.lib-icon-btn', { 'aria-label': '100 %', onclick: () => zoom() }, icon('zoom')), h('button.lib-icon-btn', { 'aria-label': 'Info', onclick: () => import('./info.js').then((m) => m.infoSheet(ids[i])) }, icon('info'))),
    stage,
    h('footer.lib-plate.lib-cull-plate', null, stars, flags, labels, h('div.lib-keys', null, h('button.key.lib-key', { onclick: () => close() }, h('span', null, '‹ GRID')), adv,
      h('button.lib-key.primary', { onclick: () => { const id = ids[i]; close(); const t = ui.grid?.tile(id); deps.openPhoto(id, t); } }, h('span', null, 'EDIT ›')))));
  (layer.el || document.body).append(el);
  el.focus({ preventScroll: true });
  let closed = false, dropRoute = /** @type {null | (() => void)} */ (null);
  deps.overlay('sub', 'library-cull', () => { dropRoute = null; close(); }).then((c) => { if (typeof c === 'function') { if (closed) c(); else dropRoute = c; } }, () => {});

  const rec = () => store.photos().find((p) => p.id === ids[i]);
  /** The picture to show big: the kept view of an edited photo, else the camera's JPEG. @param {string} id */
  const big = async (id) => {
    if (urls.has(id)) return urls.get(id);
    const p = store.photos().find((x) => x.id === id), f = p?.edited ? await store.viewFile(id) : null;
    const u = f ? URL.createObjectURL(f) : (await store.jpegUrl(id)) || '';
    if (f) urls.set(id, u);
    return u;
  };
  const tidy = () => { for (const [id, u] of urls) { const k = ids.indexOf(id); if (Math.abs(k - i) > 2) { URL.revokeObjectURL(u); urls.delete(id); } } };
  const show = async () => {
    const id = ids[i], p = rec();
    if (!p) return;
    unzoom();
    name.textContent = p.name; pos.textContent = `${(i + 1).toLocaleString('en-US')} / ${ids.length.toLocaleString('en-US')}`;
    const s = p.shot; shot.textContent = [s?.mm ? `${Math.round(s.mm)} mm` : '', s?.f ? `f/${+s.f.toFixed(1)}` : '', shutter(s?.time || 0), s?.iso ? `ISO ${s.iso}` : '', p.meta?.film || ''].filter(Boolean).join(' · ');
    marks();
    const u = await big(id);
    if (ids[i] === id && u) img.src = u;
    img.classList.toggle('reject', p.flag === 'reject');
    for (const d of [1, -1, 2]) { const n = ids[i + d]; if (n) big(n).then((x) => { if (x) { const pre = new Image(); pre.decoding = 'async'; pre.src = x; } }); }   // the next ones read ahead
    tidy();
  };
  const marks = () => {
    const p = rec(); if (!p) return;
    stars.replaceChildren(...[0, 1, 2, 3, 4, 5].map((n) => h(`button.eng.lib-cull-star${(p.rating || 0) === n ? '.on' : ''}`, { role: 'radio', 'aria-checked': String((p.rating || 0) === n), 'aria-label': n ? `${n} star${n > 1 ? 's' : ''}` : 'No stars', onclick: () => set({ rating: n }) }, n ? '★'.repeat(n) : '✕')));
    flags.replaceChildren(...(/** @type {const} */ ([['pick', 'PICK ⚑'], ['none', 'UNFLAG'], ['reject', 'REJECT ✕']])).map(([f, t]) => h(`button.eng.lib-cull-flag${p.flag === f ? '.on' : ''}.${f}`, { 'aria-pressed': String(p.flag === f), onclick: () => set({ flag: f }) }, h('i.lib-q-dot'), t)));
    labels.replaceChildren(...[...LABELS, 'none'].map((l) => h(`button.lib-cull-label${(p.label || 'none') === l ? '.on' : ''}`, { 'aria-label': l === 'none' ? 'No label' : `${l} label`, 'aria-pressed': String((p.label || 'none') === l), onclick: () => set({ label: /** @type {any} */ (l) }) }, h('i', { style: { background: l === 'none' ? 'transparent' : LABEL_INK[/** @type {import('./model.js').Label} */ (l)] } }))));
  };
  /** A mark on the photo on screen (and the next one, with auto-advance). @param {Partial<store.Photo>} patch */
  const set = (patch) => {
    const id = ids[i];
    store.update(id, patch).catch(() => {});   // (the grid hears it: one tile)
    marks(); img.classList.toggle('reject', rec()?.flag === 'reject');
    if (advance && i < ids.length - 1) setTimeout(() => { if (ids[i] === id) step(1); }, 160);
  };
  /** @param {number} d */
  const step = (d) => { const n = Math.max(0, Math.min(ids.length - 1, i + d)); if (n === i) { stage.classList.add('edge'); setTimeout(() => stage.classList.remove('edge'), 200); return; } i = n; show(); };
  const zoom = async () => {
    if (zoomed) { unzoom(); return; }
    zoomed = true;
    closeViewer = await deps.viewerAt100(stage, ids[i]);
    if (!closeViewer) { const u = await store.jpegUrl(ids[i]); if (u) img.src = u; stage.classList.add('z'); requestAnimationFrame(() => { stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2; stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2; }); }
  };
  const unzoom = () => { if (!zoomed) return; zoomed = false; closeViewer?.(); closeViewer = null; stage.classList.remove('z'); };
  const close = () => {
    if (closed) return; closed = true;
    const d = dropRoute; dropRoute = null; try { d?.(); } catch { /* router already popped */ }
    removeEventListener('keydown', keys, true); el.remove(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); unzoom();
    ui.grid?.scrollTo(ids[i]);
  };
  /** @param {KeyboardEvent} e */
  const keys = (e) => {
    if (sheetOpen() || e.metaKey || e.ctrlKey || e.altKey || /** @type {HTMLElement} */ (e.target).closest?.('input, textarea')) return;
    const k = e.key.toLowerCase(), act = /** @type {Record<string, () => void>} */ ({ arrowright: () => step(1), arrowleft: () => step(-1), ' ': () => step(1), escape: () => (zoomed ? unzoom() : close()),
      p: () => set({ flag: 'pick' }), x: () => set({ flag: 'reject' }), u: () => set({ flag: 'none' }), z: () => zoom(), i: () => import('./info.js').then((m) => m.infoSheet(ids[i])) })[k];
    if (act) { e.preventDefault(); e.stopPropagation(); act(); return; }
    if (/^[0-5]$/.test(k)) { e.preventDefault(); set({ rating: +k }); }
    else if (LABEL_KEYS[k]) { e.preventDefault(); set({ label: rec()?.label === LABEL_KEYS[k] ? 'none' : LABEL_KEYS[k] }); }
  };
  addEventListener('keydown', keys, true);
  // a swipe steps; a double-tap toggles zoom (including touch double-tap to unzoom while zoomed)
  let down = /** @type {null | { x: number, y: number, t: number, id: number, z: boolean }} */ (null), lastTap = 0;
  stage.addEventListener('pointerdown', (e) => { if (!e.isPrimary) return; down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, z: zoomed }; if (!zoomed) stage.setPointerCapture(e.pointerId); });
  stage.addEventListener('pointermove', (e) => { if (down && !down.z && e.pointerId === down.id) img.style.transform = `translateX(${e.clientX - down.x}px)`; });
  const up = (/** @type {PointerEvent} */ e) => {
    if (!down || e.pointerId !== down.id) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y, quick = performance.now() - down.t < 300, wasZ = down.z; down = null;
    if (!wasZ) img.style.transform = '';
    if (!wasZ && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) { step(dx < 0 ? 1 : -1); return; }
    if (quick && Math.hypot(dx, dy) < 12) { const t = performance.now(); if (t - lastTap < 320) { lastTap = 0; if (zoomed) unzoom(); else void zoom(); } else lastTap = t; }
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('dblclick', () => { if (zoomed) unzoom(); });
  show();
  return { close, step };
}
