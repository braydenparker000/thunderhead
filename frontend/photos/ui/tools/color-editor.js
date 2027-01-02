// @ts-check
// Color › Color editor (docs/design/EDITOR-ARCHITECTURE.md §4.2, §6; Capture One's Color Editor): three parts.
//   Mixer      the eight hue bands (red … magenta), one in hand with its hue, saturation and lightness.
//   Advanced   colours picked from the photo, each a range (≤ 8) with its hue span and smoothness and its own hue,
//              saturation and lightness shift; "View range" greys what is outside the selected one on the photo.
//   Skin tone  a picked skin colour moved (hue, saturation, lightness) and made even (uniformity of each).
// Advanced and Skin tone wait for WP3's kernels: they show only when the engine draws them (or with `?wip=1`).
import { h } from '../controls/h.js';
import * as deps from '../editor/deps.js';
import { aimKey } from './aimkey.js';
import { pickFromPhoto, photoEl } from '../editor/pick.js';
import { bindSlider, key, note, wip, onRefresh, refreshAll, BAND_HUE } from './kit.js';
import { boardFor } from './board.js';
import { rangeFor, swatchOf, rangeView, toOklab } from './color-math.js';

const BANDS = deps.MIX_COLOURS.map((c) => c.toLowerCase());
const ATTR = /** @type {Record<string, string>} */ ({ h: 'Hue', s: 'Saturation', l: 'Lightness' });
const BASIC = BANDS.flatMap((b) => ['h', 's', 'l'].map((a) => `color.mixer.${b}.${a}`));
const cap = (/** @type {string} */ s) => s[0].toUpperCase() + s.slice(1);
let by = 's', rangeSel = '';
/** What the mixer moved last: h, s or l (a drag on the photo moves the same: editor/target.js). */
export const mixerBy = () => by;

/** The colour the mixer's lines move now. */
let band = 'red';
export const mixerBand = () => band;
const mixerHeard = /** @type {Set<() => void>} */ (new Set());
/** Another colour is in hand (touched on the photo, target.js). @param {string} b */
export const setMixerBand = (b) => { if (b === band || !BANDS.includes(b)) return; band = b; for (const f of mixerHeard) f(); };

/** The eight colours in a row, the one in hand ringed, and its hue, saturation and lightness as lines of colour under them.
 * @returns {import('../editor/sheet.js').Section} */
export function basicSection() {
  return {
    id: 'mixer', title: 'Color mixer', open: false, paths: () => BASIC,
    hidden: () => !BASIC.some((p) => deps.renders(p)),
    render(el) {
      const edited = (/** @type {string} */ b) => ['h', 's', 'l'].some((a) => deps.doc().edited(`color.mixer.${b}.${a}`));
      const dots = BANDS.map((b) => { const k = h('button', { type: 'button', role: 'radio', class: 't2-mx-b', 'aria-label': cap(b), 'aria-checked': 'false' }, h('i', {})); k.style.setProperty('--c', `hsl(${BAND_HUE[b]} 85% 60%)`); k.addEventListener('click', () => setMixerBand(b)); return k; });
      const row = h('div', { class: 't2-mx', role: 'radiogroup', 'aria-label': 'Color' }, ...dots), lines = h('div', { class: 't2-lines' });
      const photo = aimKey({ cls: 't2-mx-k', label: 'Pick and move a color in the photo', size: 22 });
      let shown = '';
      const wear = () => dots.forEach((k, i) => { k.setAttribute('aria-checked', String(BANDS[i] === band)); k.classList.toggle('set', edited(BANDS[i])); });
      const draw = () => {
        wear();
        if (shown === band) return;
        shown = band;
        lines.replaceChildren(...['h', 's', 'l'].map((a) => { const s = bindSlider(`color.mixer.${band}.${a}`, { label: ATTR[a], sign: a === 'h' ? 'hue' : a === 's' ? 'saturation' : 'brightness', fling: true }); s.el.addEventListener('pointerdown', () => { by = a; }, true); return s.el; }));
      };
      el.append(h('div', { class: 't2-mx-row' }, row, photo), lines); draw();
      mixerHeard.add(draw);
      onRefresh(() => { if (row.isConnected) wear(); else mixerHeard.delete(draw); });
    },
    edited: () => BASIC.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(BASIC, 'Color mixer reset'),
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
    id: 'ranges', title: 'Picked colors', open: false,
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
      }, { icon: 'eyedropper', text: 'Pick a color', cls: 'plain' });
      const viewKey = key('View the selected range on the photo', () => { viewing = !viewing; viewKey.setAttribute('aria-pressed', String(viewing)); void showRange(viewing ? ranges().find((r) => r.id === rangeSel) || null : null); }, { icon: 'eye', pressed: false, cls: 'plain' });
      const del = key('Delete the selected range', () => { deps.doc().commit('color.ranges', ranges().filter((r) => r.id !== rangeSel), '', 'Color range removed'); rangeSel = ranges()[0]?.id || ''; draw(); void showRange(null); }, { icon: 'trash', cls: 'plain' });
      el.append(h('div', { class: 't2-pick-row' }, chips, add, h('span', { class: 't2-gap' }), viewKey, del), list);
      /** The chosen range's own controls: what it does to the colour, then how far it reaches. */
      const own = Object.fromEntries(RANGE_CONTROLS.map(([k, label, min, max, def]) => [k, { id: `range.${k}`, control: { id: `range.${k}`, label, min, max, step: 1, def, fine: 0.1, format: (/** @type {number} */ v) => `${min < 0 && v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}` },
        start: () => def, get: () => Number(ranges().find((x) => x.id === rangeSel)?.[k] ?? def), put: (/** @type {number} */ v, /** @type {string} */ g, /** @type {boolean} */ done) => put(k, v, `cr:${rangeSel}:${g}`, done) }]));
      const strip = h('div', { class: 't2-in-strip', hidden: true });
      list.append(strip);
      boardFor('ranges', () => [['h', 's', 'l'].map((k) => own[k]), ['width', 'lWidth', 'cWidth', 'smooth'].map((k) => own[k])])(strip);
      let drawnKey = '';
      const draw = () => {
        const pid = deps.photo()?.id || '';
        if (pid !== rangePhoto) { rangePhoto = pid; rangeSel = ''; if (viewing) { viewing = false; void showRange(null); } }
        const rs = ranges();
        if (!rs.some((r) => r.id === rangeSel)) rangeSel = rs[0]?.id || '';
        viewKey.setAttribute('aria-pressed', String(viewing));
        const keySig = `${pid}|${rangeSel}|${rs.map((x) => `${x.id}:${x.center.join(',')}`).join(';')}`;
        if (keySig === drawnKey) return;
        drawnKey = keySig;
        chips.replaceChildren(...rs.map((x, i) => {
          const c = h('button', { type: 'button', role: 'tab', class: `t2-band${x.id === rangeSel ? ' on' : ''}`, 'aria-selected': String(x.id === rangeSel), 'aria-label': `Range ${i + 1}` }, h('span', { class: 't2-band-sw' }));
          /** @type {HTMLElement} */ (c.firstChild).style.background = swatchOf(x.center);
          c.addEventListener('click', () => { rangeSel = x.id; draw(); refreshAll(); if (viewing) void showRange(x); });
          return c;
        }));
        chips.hidden = strip.hidden = viewKey.hidden = del.hidden = !rs.length; /** @type {HTMLElement} */ (add.lastChild).hidden = !!rs.length; add.hidden = rs.length >= 8;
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
    id: 'skin', title: 'Skin', open: false,
    hidden: () => !SKIN.some((p) => deps.renders(p)),
    render(el) {
      const w = wip(SKIN); if (w) el.append(w);
      const sw = h('span', { class: 't2-band-sw t2-skin-sw' });
      const syncSw = () => {
        const p = deps.doc().get('color.skin.pick');
        sw.hidden = !Array.isArray(p); if (Array.isArray(p)) sw.style.background = swatchOf(p);
      };
      const pickKey = key('Pick the skin color from the photo', async () => {
        const pid = deps.photo()?.id || '';
        const got = await pickFromPhoto('Tap the skin to even out');
        if (!got || (deps.photo()?.id || '') !== pid) return;
        const [L, a, b] = toOklab(got.rgb);
        deps.doc().commit('color.skin.pick', [+a.toFixed(5), +b.toFixed(5), +L.toFixed(5)], '', 'Skin tone picked');
        syncSw();
      }, { icon: 'eyedropper', text: 'Pick skin', cls: 'plain' });
      el.append(h('div', { class: 't2-pick-row' }, sw, pickKey));
      const strip = h('div', { class: 't2-in-strip' });
      el.append(strip);
      boardFor('skin', () => [SKIN.slice(0, 3), SKIN.slice(3)], { 'color.skin.hue': 'Hue', 'color.skin.sat': 'Saturation', 'color.skin.lum': 'Lightness', 'color.skin.uniformity.hue': 'Even hue', 'color.skin.uniformity.sat': 'Even satur.', 'color.skin.uniformity.lum': 'Even light' })(strip);
      syncSw();
      onRefresh(() => { if (el.isConnected) syncSw(); });
    },
    edited: () => SKIN.filter((p) => deps.doc().edited(p)).length,
    reset: () => deps.doc().reset(SKIN, 'Skin tone reset'),
    beforeAfter: (on) => deps.doc().compare(SKIN, on),
  };
}
