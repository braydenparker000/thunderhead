// @ts-check
// Color › Color editor (docs/design/EDITOR-ARCHITECTURE.md §4.2, §6; Capture One's Color Editor): three parts.
//   Basic      the eight hue bands (red … magenta), each with hue, saturation and lightness: by band (a band's chip, its
//              three sliders) or by attribute (one attribute, all eight bands), the two ways Lightroom and C1 show it.
//   Advanced   colours picked from the photo, each a range (≤ 8) with its hue span and smoothness and its own hue,
//              saturation and lightness shift; "View range" greys what is outside the selected one on the photo.
//   Skin tone  a picked skin colour moved (hue, saturation, lightness) and made even (uniformity of each).
// Advanced and Skin tone wait for WP3's kernels: they show only when the engine draws them (or with `?wip=1`).
import { h } from '../controls/h.js';
import { slider } from '../controls/slider.js';
import { segmented } from '../controls/basic.js';
import * as deps from '../editor/deps.js';
import { pickFromPhoto, photoEl } from '../editor/pick.js';
import { sliders, key, note, wip, onRefresh, BAND_HUE } from './kit.js';
import { rangeFor, swatchOf, rangeView, toOklab } from './color-math.js';

const BANDS = deps.MIX_COLOURS.map((c) => c.toLowerCase());
const ATTR = /** @type {Record<string, string>} */ ({ h: 'Hue', s: 'Saturation', l: 'Lightness' });
const BASIC = BANDS.flatMap((b) => ['h', 's', 'l'].map((a) => `color.mixer.${b}.${a}`));
let band = 'red', by = 'band', rangeSel = '';

/** @returns {import('../editor/sheet.js').Section} */
export function basicSection() {
  return {
    id: 'mixer', title: 'Color editor', open: false,
    hidden: () => !BASIC.some((p) => deps.renders(p)),
    render(el) {
      const view = segmented({ label: 'Show', options: [['band', 'By color'], ['h', 'Hue'], ['s', 'Saturation'], ['l', 'Lightness']], value: by, small: true, onChange: (v) => { by = v; draw(); } });
      const chips = h('div', { class: 't2-bands', role: 'tablist', 'aria-label': 'Color band' });
      const list = h('div', { class: 't2-band-sliders' });
      el.append(view.el, chips, list);
      const draw = () => {
        chips.hidden = by !== 'band';
        chips.replaceChildren(...BANDS.map((b) => {
          const edited = ['h', 's', 'l'].some((a) => deps.doc().edited(`color.mixer.${b}.${a}`));
          const c = h('button', { type: 'button', role: 'tab', class: `t2-band${b === band ? ' on' : ''}${edited ? ' edited' : ''}`, 'aria-selected': String(b === band), 'aria-label': `${b}${edited ? ', changed' : ''}` }, h('span', { class: 't2-band-sw' }));
          /** @type {HTMLElement} */ (c.firstChild).style.background = `hsl(${BAND_HUE[b]} 72% 52%)`;
          c.addEventListener('click', () => { band = b; draw(); });
          return c;
        }));
        list.replaceChildren();
        if (by === 'band') sliders(list, ['h', 's', 'l'].map((a) => `color.mixer.${band}.${a}`), { tab: 'color', labels: Object.fromEntries(['h', 's', 'l'].map((a) => [`color.mixer.${band}.${a}`, ATTR[a]])) });
        else sliders(list, BANDS.map((b) => `color.mixer.${b}.${by}`), { tab: 'color', labels: Object.fromEntries(BANDS.map((b) => [`color.mixer.${b}.${by}`, b[0].toUpperCase() + b.slice(1)])) });
      };
      draw();
      onRefresh(() => { if (!chips.isConnected || by !== 'band') return; for (const [i, b] of BANDS.entries()) chips.children[i]?.classList.toggle('edited', ['h', 's', 'l'].some((a) => deps.doc().edited(`color.mixer.${b}.${a}`))); });
    },
    edited: () => BASIC.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(BASIC, 'Color editor reset'),
    beforeAfter: (on) => deps.doc().compare(BASIC, on),
  };
}

/** @typedef {{ id: string, center: number[], width: number, smooth: number, lWidth?: number, cWidth?: number, h: number, s: number, l: number }} Range */
const ranges = () => /** @type {Range[]} */ (deps.doc().get('color.ranges') || []);
const RANGE_CONTROLS = /** @type {const} */ ([['width', 'Hue range', 0, 100, 30], ['lWidth', 'Lightness range', 0, 100, 100], ['cWidth', 'Saturation range', 0, 100, 100], ['smooth', 'Smoothness', 0, 100, 50], ['h', 'Hue', -100, 100, 0], ['s', 'Saturation', -100, 100, 0], ['l', 'Lightness', -100, 100, 0]]);
let viewing = false, overlay = /** @type {HTMLCanvasElement | null} */ (null), rangePhoto = '';

/** Clears any active range overlay (called on tab leave or photo switch). */
export function clearRangeView() {
  if (!viewing && !overlay) return;
  viewing = false;
  void showRange(null);
}

/** Shows the selected range's 3D OkLCh reach directly on the GPU (extras.js view == 3u; falls back to CPU canvas if engine lacks showRange). @param {Range | null} r */
async function showRange(r) {
  overlay?.remove(); overlay = null;
  if (typeof deps.engine.showRange === 'function') {
    const idx = r && viewing ? ranges().findIndex((x) => x.id === r.id) : -1;
    deps.engine.showRange(idx);
    return;
  }
  if (!r || !viewing) return;
  const host = photoEl(), pic = /** @type {HTMLElement | null} */ (host?.querySelector('canvas, img'));
  const im = await deps.engine.pixels();
  if (!host || !pic || !im || !viewing) return;
  const c = h('canvas', { class: 't2-range-view', 'aria-hidden': 'true', width: String(im.width), height: String(im.height) });
  c.getContext('2d')?.putImageData(rangeView(im, r), 0, 0);
  const hr = host.getBoundingClientRect(), pr = pic.getBoundingClientRect();
  Object.assign(c.style, { left: `${pr.left - hr.left}px`, top: `${pr.top - hr.top}px`, width: `${pr.width}px`, height: `${pr.height}px` });
  host.append(c); overlay = c;
}

/** @returns {import('../editor/sheet.js').Section} */
export function advancedSection() {
  return {
    id: 'ranges', title: 'Color ranges', open: false,
    hidden: () => !deps.renders('color.ranges'),
    render(el) {
      const w = wip(['color.ranges']); if (w) el.append(w);
      const chips = h('div', { class: 't2-bands', role: 'tablist', 'aria-label': 'Color ranges' });
      const list = h('div', {});
      const add = key('Pick a color from the photo for a new range', async () => {
        if (ranges().length >= 8) { deps.say('Eight ranges at most'); return; }
        const pid = deps.photo()?.id || '';
        const got = await pickFromPhoto('Tap the color to change');
        if (!got || (deps.photo()?.id || '') !== pid) return;
        const id = `R${Date.now().toString(36).slice(-5)}`, r = rangeFor(got.rgb, id);
        deps.doc().commit('color.ranges', [...ranges(), r], '', 'Color range added');
        rangeSel = id; draw();
      }, { icon: 'eyedropper', text: 'Pick color' });
      const viewKey = key('View the selected range on the photo', () => { viewing = !viewing; viewKey.setAttribute('aria-pressed', String(viewing)); void showRange(viewing ? ranges().find((r) => r.id === rangeSel) || null : null); }, { icon: 'eye', text: 'View range', pressed: false });
      const del = key('Delete the selected range', () => { deps.doc().commit('color.ranges', ranges().filter((r) => r.id !== rangeSel), '', 'Color range removed'); rangeSel = ranges()[0]?.id || ''; draw(); void showRange(null); }, { icon: 'trash' });
      el.append(h('div', { class: 't2-row' }, add, viewKey, del), chips, list);
      let drawnKey = '', drawnSliders = /** @type {Record<string, any>} */ ({});
      const draw = () => {
        const pid = deps.photo()?.id || '';
        if (pid !== rangePhoto) { rangePhoto = pid; rangeSel = ''; if (viewing) { viewing = false; viewKey.setAttribute('aria-pressed', 'false'); void showRange(null); } }
        const rs = ranges();
        if (!rs.some((r) => r.id === rangeSel)) rangeSel = rs[0]?.id || '';
        const r = rs.find((x) => x.id === rangeSel);
        const keySig = `${pid}|${rangeSel}|${rs.map((x) => `${x.id}:${x.center.join(',')}`).join(';')}`;
        if (keySig === drawnKey && r) {
          for (const [k, , , , def] of RANGE_CONTROLS) drawnSliders[k]?.set?.(r[k] ?? def);
          viewKey.setAttribute('aria-pressed', String(viewing));
          return;
        }
        drawnKey = keySig; drawnSliders = {};
        viewKey.setAttribute('aria-pressed', String(viewing));
        chips.replaceChildren(...rs.map((x, i) => {
          const c = h('button', { type: 'button', role: 'tab', class: `t2-band${x.id === rangeSel ? ' on' : ''}`, 'aria-selected': String(x.id === rangeSel), 'aria-label': `Range ${i + 1}` }, h('span', { class: 't2-band-sw' }));
          /** @type {HTMLElement} */ (c.firstChild).style.background = swatchOf(x.center);
          c.addEventListener('click', () => { rangeSel = x.id; draw(); if (viewing) void showRange(x); });
          return c;
        }));
        del.disabled = !rangeSel;
        list.replaceChildren();
        if (!r) { list.append(note('Pick a color in the photo: its range is shifted on its own, as many as eight.')); return; }
        for (const [k, label, min, max, def] of RANGE_CONTROLS) {
          let gest = '';
          const s = slider({
            control: { id: `range.${k}`, label, min, max, step: 1, def, fine: 0.1 }, value: r[k] ?? def,
            onInput: (v) => { gest ||= `cr:${rangeSel}:${k}:${Date.now()}`; put(k, v, gest, false); },
            onCommit: (v) => { put(k, v, gest || `cr:${rangeSel}:${k}:${Date.now()}`, true); gest = ''; },
          });
          drawnSliders[k] = s;
          list.append(s.el);
        }
      };
      /** @param {string} k @param {number} v @param {string} g @param {boolean} commit */
      const put = (k, v, g, commit) => {
        const next = ranges().map((x) => (x.id === rangeSel ? { ...x, [k]: v } : x));
        if (commit) deps.doc().commit('color.ranges', next, g, `Color range · ${k}`);
        else deps.doc().input('color.ranges', next, g);
        if (viewing && (k === 'width' || k === 'smooth' || k === 'lWidth' || k === 'cWidth')) void showRange(next.find((x) => x.id === rangeSel) || null);
      };
      draw();
      onRefresh(() => {
        if (!el.isConnected) { clearRangeView(); return; }
        draw();
      });
    },
    edited: () => ranges().length,
    reset: () => { deps.doc().commit('color.ranges', [], '', 'Color ranges reset'); clearRangeView(); },
    beforeAfter: (on) => deps.doc().compare(['color.ranges'], on),
  };
}

const SKIN = ['color.skin.hue', 'color.skin.sat', 'color.skin.lum', 'color.skin.uniformity.hue', 'color.skin.uniformity.sat', 'color.skin.uniformity.lum'];
/** @returns {import('../editor/sheet.js').Section} */
export function skinSection() {
  return {
    id: 'skin', title: 'Skin tone', open: false,
    hidden: () => !SKIN.some((p) => deps.renders(p)),
    render(el) {
      const w = wip(SKIN); if (w) el.append(w);
      const sw = h('span', { class: 't2-band-sw t2-skin-sw' });
      const syncSw = () => {
        const p = deps.doc().get('color.skin.pick');
        sw.style.background = Array.isArray(p) ? swatchOf(p) : 'transparent';
      };
      const pickKey = key('Pick the skin color from the photo', async () => {
        const pid = deps.photo()?.id || '';
        const got = await pickFromPhoto('Tap the skin to even out');
        if (!got || (deps.photo()?.id || '') !== pid) return;
        const [L, a, b] = toOklab(got.rgb);
        deps.doc().commit('color.skin.pick', [+a.toFixed(5), +b.toFixed(5), +L.toFixed(5)], '', 'Skin tone picked');
        syncSw();
      }, { icon: 'eyedropper', text: 'Pick skin' });
      el.append(h('div', { class: 't2-row' }, pickKey, sw));
      sliders(el, SKIN.slice(0, 3), { tab: 'color', sub: 'Shift', labels: { 'color.skin.hue': 'Hue', 'color.skin.sat': 'Saturation', 'color.skin.lum': 'Lightness' } });
      sliders(el, SKIN.slice(3), { tab: 'color', sub: 'Uniformity', labels: { 'color.skin.uniformity.hue': 'Hue', 'color.skin.uniformity.sat': 'Saturation', 'color.skin.uniformity.lum': 'Lightness' } });
      syncSw();
      onRefresh(() => { if (el.isConnected) syncSw(); });
    },
    edited: () => SKIN.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(SKIN, 'Skin tone reset'),
    beforeAfter: (on) => deps.doc().compare(SKIN, on),
  };
}
