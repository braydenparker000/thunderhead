// @ts-check
// The Detail, Effects and Optics tabs (docs/design/EDITOR-ARCHITECTURE.md §4.2 rows 3–5; from boards/EditPlate.js's
// Detail, Effects and Optics faces). Detail: Sharpening and Noise, each one slider from 0 to 100 (a mark shows where the
// photo started), the photo shown at 100 % while either is dragged (detail is judged there; a 100 % key goes back), and the
// rest (Radius, Detail, Masking, XD Detail, Hot pixels) under More. Where the network can draw likely fine texture too
// (Supercell), that has a section of its own, Enhance, 0 until it is moved. Effects:
// Vignette (Amount, Midpoint, Roundness, Feather, Highlights) and Grain (Amount, Size, Roughness). Optics: Lens profile,
// Distortion, Lens vignetting, Chromatic aberration, Defringe (purple and green, each an amount and a hue range).
// Each control shows only when the engine draws it; the rest wait for WP2/WP3 (`?wip=1` shows them, marked).
import { h } from '../controls/h.js';
import { segmented, toggle } from '../controls/basic.js';
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { controlSection, key, note, wip, onRefresh } from './kit.js';
import { boardFor, door } from './board.js';

const SHARPEN_MAIN = ['detail.sharpen.amount'];
const NOISE_MAIN = ['detail.noise.starfish'];   // (Noise: how much of the grain Anvil took stays out, the one noise control that reaches the picture)
const DETAIL_MORE = ['detail.sharpen.radius', 'detail.sharpen.detail', 'detail.sharpen.masking', 'detail.noise.xd'];
const ENHANCE = ['detail.noise.enhance'], NAMES = { 'detail.sharpen.amount': 'Sharpening' };
const VIGNETTE = ['effects.vignette.amount', 'effects.vignette.midpoint', 'effects.vignette.roundness', 'effects.vignette.feather', 'effects.vignette.highlights'];
const GRAIN = ['effects.grain.amount', 'effects.grain.size', 'effects.grain.roughness'];
const HALATION = ['effects.halation.amount', 'effects.halation.threshold', 'effects.halation.radius'];
const BLOOM = ['effects.bloom.amount', 'effects.bloom.threshold', 'effects.bloom.radius'];
const LENS = ['optics.distortion', 'optics.vignetting'];
const DEFRINGE = ['optics.defringe.amount', 'optics.defringe.purpleHue.0', 'optics.defringe.purpleHue.1', 'optics.defringe.greenAmount', 'optics.defringe.greenHue.0', 'optics.defringe.greenHue.1'];

/** A 100 % key: detail is judged at one screen pixel a photo pixel (the viewer's zoom). */
const loupe = () => { const b = key('See the photo at 100 %', () => document.dispatchEvent(new CustomEvent('tools:zoom', { detail: 'toggle' })), { icon: 'magnifying-glass-plus', text: '100 %', cls: 't2-key-head' }); b.hidden = true; void deps.canZoom().then((ok) => { b.hidden = !ok; }); return b; };   // (shown once the viewer can zoom: WP10)

/** While a slider of this section is dragged the photo is shown at 100 % (once a drag: a photo the owner zoomed or moved
 * since is left alone). Gives back how to stop: the strip of quick sliders is one element every tab draws into, and
 * until 2026-12-12 a listener left on it zoomed the photo under Exposure's and Highlights' drags too, once Detail had
 * been shown. @param {HTMLElement} el @returns {() => void} */
function closeUp(el) {
  const stop = new AbortController();
  let armed = false;
  el.addEventListener('pointerdown', () => { armed = true; }, { passive: true, signal: stop.signal });
  el.addEventListener('pointermove', () => { if (armed && el.querySelector('.dragging')) { armed = false; void deps.zoomClose(); } }, { passive: true, signal: stop.signal });
  return () => stop.abort();
}

/** What a choice row shows: the method's stored 'starfish' (an older choice) is the same as 'auto'. @param {string} path */
const shown = (path) => { const v = String(deps.doc().get(path)); return path === 'detail.noise.method' && v === 'starfish' ? 'auto' : v; };
/** A choice row bound to a document path (the noise method). @param {HTMLElement} el @param {string} path @param {string} label @param {[string, string][]} options */
function choiceRow(el, path, label, options) {
  if (!deps.renders(path)) return;
  const s = segmented({ label, options, value: shown(path), onChange: (v) => deps.doc().commit(path, v, '', `${label} ${v}`) });
  el.append(h('div', { class: 't2-field' }, h('span', { class: 't2-field-l' }, label), s.el));
  onRefresh(() => { if (s.el.isConnected) s.set(shown(path)); });
}
/** A switch row bound to a document path. @param {HTMLElement} el @param {string} path @param {string} label */
function switchRow(el, path, label) {
  if (!deps.renders(path)) return;
  const t = toggle({ label, on: !!deps.doc().get(path), onChange: (on) => deps.doc().commit(path, on, '', `${label} ${on ? 'on' : 'off'}`) });
  const kind = () => { t.el.hidden = deps.photo()?.kind === 'jpeg'; };   // (a JPEG's lens was corrected in the camera: there is nothing for it to switch)
  kind(); el.append(t.el);
  onRefresh(() => { if (t.el.isConnected) { t.set(!!deps.doc().get(path)); kind(); } });
}

const wipOn = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('wip') === '1';

/** Detail's strip: the four amounts, and under them what sharpening and the sensor's own faults are set by. */
const detailBoard = boardFor('detail', () => [['detail.sharpen.amount', 'detail.sharpen.radius', 'detail.sharpen.masking', 'detail.noise.starfish', 'detail.noise.xd', ...ENHANCE]],
  { ...NAMES, 'detail.noise.starfish': 'Noise', 'detail.sharpen.masking': 'Edges only' });
/** What an effect is set to, for its line in the tab's menu. @param {string} p */
const amount = (p) => (deps.doc().edited(p) ? String(deps.controlAt(p)?.format?.(Number(deps.doc().get(p))) ?? '') : '');

registerTool('detail', {
  title: 'Detail', icon: 'magnifying-glass-plus',
  sections: [
    controlSection({ id: 'sharpen', title: 'Sharpening', tab: 'detail', paths: SHARPEN_MAIN, open: true,
      keys: () => [loupe()],
      after: (el) => { if (!el.dataset.closeUp) { el.dataset.closeUp = '1'; closeUp(el); } } }),
    controlSection({ id: 'noise', title: 'Noise', tab: 'detail', paths: NOISE_MAIN, open: true,
      after: (el) => { if (!el.dataset.closeUp) { el.dataset.closeUp = '1'; closeUp(el); } } }),
    controlSection({ id: 'enhance', title: 'Enhance', tab: 'detail', paths: ENHANCE, open: true,
      after: (el) => { el.append(note('Adds likely fine texture where the light allows it. It is drawn, not photographed. At 0 nothing is added.')); if (!el.dataset.closeUp) { el.dataset.closeUp = '1'; closeUp(el); } } }),
    controlSection({ id: 'detail-more', title: 'More', tab: 'detail', paths: DETAIL_MORE, also: ['detail.noise.hot'], open: wipOn(),
      after: (el) => {
        choiceRow(el, 'detail.noise.hot', 'Hot pixels', [['off', 'Off'], ['auto', 'Auto'], ['strong', 'Strong']]);
      } }),
  ],
  doors: () => [
    { id: 'hot', title: 'Hot pixels', sign: 'hot', says: () => { const v = String(deps.doc().get('detail.noise.hot') || ''); return v[0]?.toUpperCase() + v.slice(1); }, hidden: () => !deps.renders('detail.noise.hot'),
      run: () => { const c = /** @type {any} */ (deps.controlAt('detail.noise.hot')), v = deps.doc().get('detail.noise.hot'), next = c.options[(c.options.indexOf(v) + 1) % c.options.length]; deps.doc().commit('detail.noise.hot', next, '', `Hot pixels ${next}`); } },
    { id: 'closer', title: 'See it at 100 %', icon: 'magnifying-glass-plus', run: () => document.dispatchEvent(new CustomEvent('tools:zoom', { detail: 'toggle' })) },
  ],
  peek: (el) => { const stop = closeUp(el), un = detailBoard(el); return () => { stop(); if (typeof un === 'function') un(); }; },
});

registerTool('effects', {
  title: 'Effects', icon: 'sparkle',
  sections: [
    controlSection({ id: 'vignette', title: 'Vignette', tab: 'effects', paths: VIGNETTE, open: true, before: (el) => { const w = wip(VIGNETTE.slice(1)); if (w && deps.renders(VIGNETTE[1])) el.append(w); } }),
    controlSection({ id: 'grain', title: 'Grain', tab: 'effects', paths: GRAIN, open: true, before: (el) => { const w = wip(['effects.grain.roughness']); if (w && deps.renders('effects.grain.roughness')) el.append(w); } }),
    controlSection({ id: 'halation', title: 'Halation', tab: 'effects', paths: HALATION, open: false }),
    controlSection({ id: 'bloom', title: 'Bloom', tab: 'effects', paths: BLOOM, open: false }),
  ],
  peek: boardFor('effects', () => [[GRAIN[0], GRAIN[1], VIGNETTE[0], VIGNETTE[1], HALATION[0], BLOOM[0]]], { 'effects.vignette.amount': 'Vignette', 'effects.vignette.midpoint': 'Midpoint', 'effects.grain.amount': 'Grain', 'effects.grain.size': 'Grain size', 'effects.halation.amount': 'Halation', 'effects.bloom.amount': 'Bloom' }),
  doors: () => [door('grain', 'Grain', { sign: 'grain', says: () => amount(GRAIN[0]) }), door('vignette', 'Vignette', { sign: 'vignette', says: () => amount(VIGNETTE[0]) }),
    door('halation', 'Halation', { sign: 'halation', says: () => amount(HALATION[0]) }), door('bloom', 'Bloom', { sign: 'bloom', says: () => amount(BLOOM[0]) })],
});

/** A switch of the lens's own corrections, in the tab's menu. @param {string} path @param {string} title @param {string} ic @returns {import('../editor/sheet.js').Door} */
const lensSwitch = (path, title, ic) => ({ id: path, title, icon: ic, on: () => !!deps.doc().get(path), hidden: () => jpeg() || !deps.renders(path), run: () => { const on = !deps.doc().get(path); deps.doc().commit(path, on, '', `${title} ${on ? 'on' : 'off'}`); } });
/** A JPEG's lens was corrected in the camera: its switches have nothing to switch. */
const jpeg = () => deps.photo()?.kind === 'jpeg';

registerTool('optics', {
  title: 'Lens', icon: 'aperture',
  sections: [
    controlSection({ id: 'lens', title: 'Lens corrections', tab: 'optics', paths: LENS, also: ['optics.profile', 'optics.ca'], open: true,
      before: (el) => { switchRow(el, 'optics.profile', 'Lens profile'); switchRow(el, 'optics.ca', 'Chromatic aberration'); } }),
    controlSection({ id: 'defringe', title: 'Defringe', tab: 'optics', paths: DEFRINGE, open: true,
      labels: { get 'optics.defringe.amount'() { return deps.renders('optics.defringe.greenAmount') ? 'Purple amount' : 'Amount'; } },
      before: (el) => { const w = wip(DEFRINGE.slice(1)); if (w && deps.renders(DEFRINGE[1])) el.append(w); } }),
  ],
  peek: boardFor('optics', () => [[...LENS, DEFRINGE[0], DEFRINGE[3]]], { 'optics.vignetting': 'Dark corners', 'optics.defringe.amount': 'Purple fringe', 'optics.defringe.greenAmount': 'Green fringe' }),
  doors: () => [lensSwitch('optics.profile', 'Lens profile', 'aperture'), lensSwitch('optics.ca', 'Color edges', 'swap'), door('defringe', 'Defringe', { sign: 'defringe', says: () => (DEFRINGE.some((p) => deps.doc().edited(p)) ? 'On' : '') })],
});
