// @ts-check
// Culling (EDITOR-ARCHITECTURE.md §4.6 "Loupe"): the photos the grid shows, one at a time and big (pager.js: a swipe carries
// the next one in, two fingers or a double tap zoom it), the filmstrip, and five stars, Reject and Pick under the thumb
// (marks.js), going on to the next by itself after a mark (remembered). The ⋯ menu holds what is used less: the colour
// labels, going on by itself, Info. Keys: 0–5 rate, P / X / U flag, 6–9 label, Z 100 %, I info, the arrows. Big is the
// edit's kept view where there is one (kept-view.js), else the camera's JPEG; the next ones are read ahead. Leaving puts
// the grid at the photo last seen.
import * as store from '../../app/store.js';
import * as deps from './deps.js';
import { h, icon, layer, sheet, sheetOpen } from './dom.js';
import { LABELS, LABEL_INK, shutter } from './model.js';
import { markKeys } from './marks.js';
import { filmstrip } from './filmstrip.js';
import { pager } from './pager.js';
import { ui } from './screen.js';

const LABEL_KEYS = /** @type {Record<string, import('./model.js').Label>} */ ({ 6: 'red', 7: 'yellow', 8: 'green', 9: 'blue' });
/** How many pixels across the sensor gave a photo, 0 where that is not known or it is cropped (its picture's own then say). @param {store.Photo | undefined} p */
function across(p) {
  const m = p?.meta, a = p?.ar || 0;
  if (!m?.w || !m?.h || !a) return 0;
  const long = Math.max(m.w, m.h), short = Math.min(m.w, m.h);
  return Math.abs(a * short / long - 1) < 0.03 ? long : Math.abs((a * long) / short - 1) < 0.03 ? short : 0;
}
/** Opens the cull view at a photo (the first shown when none). @param {string} [at] */
export function cull(at) {
  const ids = ui.view.rows.map((r) => r.id);
  if (!ids.length) return;
  let i = Math.max(0, ids.indexOf(at || '')), advance = deps.setting('cullAdvance', true), soon = 0;
  const urls = /** @type {Map<string, string>} */ (new Map());   // the kept views read as object URLs: revoked as they leave the neighbourhood
  const said = h('span.lib-cull-said', { 'aria-hidden': 'true' }), near = h('span.lib-cull-z', { hidden: true }), stage = h('div.lib-cull-stage');
  const name = h('h2.lib-cull-name'), pos = h('span.lib-cull-pos'), shot = h('p.lib-cull-shot');
  const keysEl = markKeys({ get: () => rec(), set: (patch) => set(patch) });
  const photoOf = (/** @type {number} */ k) => store.photos().find((p) => p.id === ids[k]);
  const view = pager(stage, { n: ids.length, url: (k) => big(ids[k]), full: (k) => across(photoOf(k)),
    rejected: (k) => photoOf(k)?.flag === 'reject', step: (d) => step(d), zoomed: (pct) => { near.hidden = !pct; if (pct) near.textContent = `${pct} %`; } });
  stage.append(said, near);
  const strip = filmstrip({ ids, photo: (id) => store.photos().find((p) => p.id === id), go: (k, run) => { if (k === i) return; i = k; show(run); } });
  const el = h('div.lib-cull', { role: 'dialog', 'aria-label': 'Cull', tabindex: '-1' },
    h('header.lib-cull-top', null, h('button.lib-icon-btn', { 'aria-label': 'Back to the grid', onclick: () => close() }, icon('back')),
      h('div.lib-heading', null, pos, h('div.lib-cull-tag', null, name, shot)),
      h('div', null, h('button.lib-icon-btn', { 'aria-label': 'Edit', onclick: () => { const id = ids[i]; close(); const t = ui.grid?.tile(id); deps.openPhoto(id, t); } }, icon('sliders-horizontal')),
        h('button.lib-icon-btn', { 'aria-label': 'More', onclick: () => more() }, icon('more')))),
    stage, strip.el, h('footer.lib-cull-plate', null, keysEl.el));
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
  /** @param {boolean} [run] the filmstrip is running under the finger: the big photo waits until it slows */
  const show = (run = false) => {
    const p = rec();
    if (!p) return;
    name.textContent = p.name.replace(/\.(raf|jpe?g)$/i, ''); pos.textContent = `${(i + 1).toLocaleString('en-US')} of ${ids.length.toLocaleString('en-US')}`;
    const s = p.shot; shot.textContent = [s?.mm ? `${Math.round(s.mm)} mm` : '', s?.f ? `f/${+s.f.toFixed(1)}` : '', shutter(s?.time || 0), s?.iso ? `ISO ${s.iso}` : ''].filter(Boolean).join('  ');
    marks(); strip.to(i);
    clearTimeout(soon);
    const now = () => { view.to(i); const n = ids[i + 2]; if (n) void big(n).then((x) => { if (x) { const pre = new Image(); pre.decoding = 'async'; pre.src = x; } }); tidy(); };   // (the one after the next is read ahead)
    if (run) soon = window.setTimeout(now, 90); else now();
  };
  const marks = () => {
    keysEl.paint(); strip.mark(i); view.mark();
    const f = rec()?.flag || 'none', word = f === 'pick' ? 'Pick' : f === 'reject' ? 'Rejected' : '';
    if (said.dataset.f !== `${i}${f}`) { said.dataset.f = `${i}${f}`; said.replaceChildren(...(word ? [icon(f, 15), word] : [])); }
  };
  /** What is used less while culling: the colour labels, going on after a mark, 100 %, Info. */
  const more = () => {
    const now = () => rec()?.label || 'none';
    const labels = h('div.lib-swatches', { role: 'group', 'aria-label': 'Color label' });
    const paint = () => labels.replaceChildren(...[...LABELS, 'none'].map((l) => h('button.lib-swatch', { 'aria-label': l === 'none' ? 'No label' : `${l} label`, 'aria-pressed': String(now() === l),
      onclick: () => { store.update(ids[i], { label: /** @type {any} */ (l) }).catch(() => {}); marks(); paint(); } }, l === 'none' ? icon('x', 18) : h('i', { style: { background: LABEL_INK[/** @type {import('./model.js').Label} */ (l)] } }))));
    paint();
    const go = (/** @type {() => void} */ f) => () => { s.close(); f(); };
    const adv = h('button.lib-row', { role: 'switch', 'aria-checked': String(advance), onclick: () => { advance = !advance; deps.setSetting('cullAdvance', advance); adv.setAttribute('aria-checked', String(advance)); } },
      h('span.lib-row-name', null, 'Next photo after each mark'), h('i.lib-switch'));
    const s = sheet({ title: rec()?.name.replace(/\.(raf|jpe?g)$/i, '') || 'Photo', body: h('div.lib-list', null, labels, adv,
      h('button.lib-row', { onclick: go(() => void import('./info.js').then((m) => m.infoSheet(ids[i]))) }, h('span.lib-row-name', null, 'Info'), icon('right', 18))) });
  };
  /** A mark on the photo on screen (and the next one, with auto-advance). @param {Partial<store.Photo>} patch */
  const set = (patch) => {
    const id = ids[i];
    store.update(id, patch).catch(() => {});   // (the grid hears it: one tile)
    navigator.vibrate?.(8); marks();
    if (advance && i < ids.length - 1) setTimeout(() => { if (ids[i] === id) step(1); }, 160);
  };
  /** @param {number} d */
  const step = (d) => { const n = Math.max(0, Math.min(ids.length - 1, i + d)); if (n === i) { view.bump(d); return; } i = n; show(); };
  const close = () => {
    if (closed) return; closed = true;
    const d = dropRoute; dropRoute = null; try { d?.(); } catch { /* router already popped */ }
    removeEventListener('keydown', keys, true); clearTimeout(soon); strip.stop(); view.stop(); el.remove(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear();
    ui.grid?.scrollTo(ids[i]);
  };
  /** @param {KeyboardEvent} e */
  const keys = (e) => {
    if (sheetOpen() || e.metaKey || e.ctrlKey || e.altKey || /** @type {HTMLElement} */ (e.target).closest?.('input, textarea')) return;
    const k = e.key.toLowerCase(), act = /** @type {Record<string, () => void>} */ ({ arrowright: () => step(1), arrowleft: () => step(-1), ' ': () => step(1), escape: () => (view.zoomed() ? view.toggle() : close()),
      p: () => set({ flag: 'pick' }), x: () => set({ flag: 'reject' }), u: () => set({ flag: 'none' }), z: () => view.toggle(), i: () => import('./info.js').then((m) => m.infoSheet(ids[i])) })[k];
    if (act) { e.preventDefault(); e.stopPropagation(); act(); return; }
    if (/^[0-5]$/.test(k)) { e.preventDefault(); set({ rating: +k }); }
    else if (LABEL_KEYS[k]) { e.preventDefault(); set({ label: rec()?.label === LABEL_KEYS[k] ? 'none' : LABEL_KEYS[k] }); }
  };
  addEventListener('keydown', keys, true);
  show();
  return { close, step };
}
