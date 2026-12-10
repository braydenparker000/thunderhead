// @ts-check
// The Detail, Effects and Optics tabs (docs/design/EDITOR-ARCHITECTURE.md §4.2 rows 3–5; from boards/EditPlate.js's
// Detail, Effects and Optics faces). Detail: Sharpening (Amount, Radius, Detail, Masking: hold Masking to see the edge
// mask) and Noise (Luminance, Color, Method, Starfish strength), with a 100 % key, since detail is judged there. Effects:
// Vignette (Amount, Midpoint, Roundness, Feather, Highlights) and Grain (Amount, Size, Roughness). Optics: Lens profile,
// Distortion, Lens vignetting, Chromatic aberration, Defringe (purple and green, each an amount and a hue range).
// Each control shows only when the engine draws it; the rest wait for WP2/WP3 (`?wip=1` shows them, marked).
import { h } from '../controls/h.js';
import { segmented, toggle } from '../controls/basic.js';
import { registerTool } from '../editor/sheet.js';
import * as deps from '../editor/deps.js';
import { controlSection, peekFor, key, wip, onRefresh } from './kit.js';

const SHARPEN_MAIN = ['detail.sharpen.amount'];
const NOISE_MAIN = ['detail.noise.luma', 'detail.noise.starfish'];
const DETAIL_MORE = ['detail.sharpen.radius', 'detail.sharpen.detail', 'detail.sharpen.masking', 'detail.noise.color', 'detail.noise.detail', 'detail.noise.contrast', 'detail.noise.xd'];
const VIGNETTE = ['effects.vignette.amount', 'effects.vignette.midpoint', 'effects.vignette.roundness', 'effects.vignette.feather', 'effects.vignette.highlights'];
const GRAIN = ['effects.grain.amount', 'effects.grain.size', 'effects.grain.roughness'];
const HALATION = ['effects.halation.amount', 'effects.halation.threshold', 'effects.halation.radius'];
const BLOOM = ['effects.bloom.amount', 'effects.bloom.threshold', 'effects.bloom.radius'];
const LENS = ['optics.distortion', 'optics.vignetting'];
const DEFRINGE = ['optics.defringe.amount', 'optics.defringe.purpleHue.0', 'optics.defringe.purpleHue.1', 'optics.defringe.greenAmount', 'optics.defringe.greenHue.0', 'optics.defringe.greenHue.1'];

/** A 100 % key: detail is judged at one screen pixel a photo pixel (the viewer's zoom). */
const loupe = () => { const b = key('See the photo at 100 %', () => document.dispatchEvent(new CustomEvent('tools:zoom', { detail: 'toggle' })), { icon: 'magnifying-glass-plus', text: '100 %', cls: 't2-key-head' }); b.hidden = true; void deps.canZoom().then((ok) => { b.hidden = !ok; }); return b; };   // (shown once the viewer can zoom: WP10)

let netName = 'Starfish';
const methodBtns = /** @type {Set<HTMLElement>} */ (new Set());
const syncModel = (/** @type {string} */ n) => {
  if (!n || n === netName) return;
  netName = n;
  for (const b of methodBtns) { if (b.isConnected) b.textContent = n; else methodBtns.delete(b); }
  const sl = document.querySelector('[data-path="detail.noise.starfish"]');
  if (sl) {
    const lbl = `${n} strength`;
    const btn = sl.querySelector('.t2-sl-label'); if (btn) { btn.textContent = lbl; btn.setAttribute('aria-label', `${lbl}: two taps to reset, hold to compare`); }
    sl.querySelector('.t2-sl-track')?.setAttribute('aria-label', lbl);
  }
};
void import(/* computed path: keeps tools package isolated */ ['/lab/engine', 'neural.js'].join('/')).then((m) => {
  if (m.activeModelName) syncModel(m.activeModelName());
  return m.probeModelName?.();
}).then((n) => { if (n) syncModel(n); }, () => {});
globalThis.addEventListener?.('th-model', (e) => syncModel(/** @type {CustomEvent} */ (e).detail?.name));

/** What a choice row shows: the method's stored 'starfish' (an older choice) is the same as 'auto'. @param {string} path */
const shown = (path) => { const v = String(deps.doc().get(path)); return path === 'detail.noise.method' && v === 'starfish' ? 'auto' : v; };
/** A choice row bound to a document path (the noise method). @param {HTMLElement} el @param {string} path @param {string} label @param {[string, string][]} options */
function choiceRow(el, path, label, options) {
  if (!deps.renders(path)) return;
  const s = segmented({ label, options, value: shown(path), onChange: (v) => deps.doc().commit(path, v, '', `${label} ${v}`) });
  if (path === 'detail.noise.method') { const first = /** @type {HTMLElement | null} */ (s.el.querySelector('button')); if (first) methodBtns.add(first); }
  el.append(h('div', { class: 't2-field' }, h('span', { class: 't2-field-l' }, label), s.el));
  onRefresh(() => { if (s.el.isConnected) s.set(shown(path)); });
}
/** A switch row bound to a document path. @param {HTMLElement} el @param {string} path @param {string} label @param {string} [hint] */
function switchRow(el, path, label, hint) {
  if (!deps.renders(path)) return;
  const t = toggle({ label, hint, on: !!deps.doc().get(path), onChange: (on) => deps.doc().commit(path, on, '', `${label} ${on ? 'on' : 'off'}`) });
  el.append(t.el);
  onRefresh(() => { if (t.el.isConnected) t.set(!!deps.doc().get(path)); });
}

const wipOn = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('wip') === '1';

registerTool('detail', {
  title: 'Detail', icon: 'magnifying-glass-plus',
  sections: [
    controlSection({ id: 'sharpen', title: 'Sharpening', tab: 'detail', paths: SHARPEN_MAIN, open: true,
      keys: () => [loupe()] }),
    controlSection({ id: 'noise', title: 'Noise reduction', tab: 'detail', paths: NOISE_MAIN, also: ['detail.noise.method'], open: true,
      labels: { 'detail.noise.luma': 'Luminance', get 'detail.noise.starfish'() { return `${netName} strength`; } },
      // Method: active neural model (Anvil / Anvil Pro / V3 / Starfish; stored 'starfish' reads as 'auto') or
      // Classic (the patch-weighted blur and the wavelet levels, never the network): graph/nodes/sensor-photo.js `sceneProducer`
      before: (el) => { choiceRow(el, 'detail.noise.method', 'Method', [['auto', netName], ['classic', 'Classic']]); } }),
    controlSection({ id: 'detail-more', title: 'More', tab: 'detail', paths: DETAIL_MORE, also: ['detail.noise.hot'], open: wipOn(),
      labels: { 'detail.noise.detail': 'Noise detail', 'detail.noise.contrast': 'Noise contrast' },
      after: (el) => { choiceRow(el, 'detail.noise.hot', 'Hot pixels', [['off', 'Off'], ['auto', 'Auto'], ['strong', 'Strong']]); } }),
  ],
  peek: peekFor('detail', ['detail.sharpen.amount', 'detail.noise.luma', 'detail.noise.starfish', 'detail.noise.color'],
    { 'detail.sharpen.amount': 'Sharpening', 'detail.noise.luma': 'Luminance noise', get 'detail.noise.starfish'() { return `${netName} strength`; }, 'detail.noise.color': 'Color noise' }),
});

registerTool('effects', {
  title: 'Effects', icon: 'sparkle',
  sections: [
    controlSection({ id: 'vignette', title: 'Vignette', tab: 'effects', paths: VIGNETTE, open: true, before: (el) => { const w = wip(VIGNETTE.slice(1)); if (w && deps.renders(VIGNETTE[1])) el.append(w); } }),
    controlSection({ id: 'grain', title: 'Grain', tab: 'effects', paths: GRAIN, open: true, before: (el) => { const w = wip(['effects.grain.roughness']); if (w && deps.renders('effects.grain.roughness')) el.append(w); } }),
    controlSection({ id: 'halation', title: 'Halation', tab: 'effects', paths: HALATION, open: false }),
    controlSection({ id: 'bloom', title: 'Bloom', tab: 'effects', paths: BLOOM, open: false }),
  ],
  peek: peekFor('effects', ['effects.vignette.amount', 'effects.grain.amount', 'effects.halation.amount', 'effects.bloom.amount'], { 'effects.vignette.amount': 'Vignette', 'effects.grain.amount': 'Grain', 'effects.halation.amount': 'Halation', 'effects.bloom.amount': 'Bloom' }),
});

registerTool('optics', {
  title: 'Optics', icon: 'aperture',
  sections: [
    controlSection({ id: 'lens', title: 'Lens corrections', tab: 'optics', paths: LENS, also: ['optics.profile', 'optics.ca'], open: true,
      before: (el) => { switchRow(el, 'optics.profile', 'Lens profile', 'From the RAF'); switchRow(el, 'optics.ca', 'Chromatic aberration', 'Automatic'); } }),
    controlSection({ id: 'defringe', title: 'Defringe', tab: 'optics', paths: DEFRINGE, open: true,
      labels: { get 'optics.defringe.amount'() { return deps.renders('optics.defringe.greenAmount') ? 'Purple amount' : 'Amount'; } },
      before: (el) => { const w = wip(DEFRINGE.slice(1)); if (w && deps.renders(DEFRINGE[1])) el.append(w); } }),
  ],
  peek: peekFor('optics', [...LENS, 'optics.defringe.amount']),
});
