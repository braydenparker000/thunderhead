// @ts-check
// The chosen mask's two sections. The first is the tool in hand, shown only where there is one: the brush (paint or
// erase, its size, hardness and flow) or a range's picked tone, its width and smoothness. The other, Mask, is the mask
// itself: its opacity, a gradient's feather, Invert, its density, and how it shows on the photo (the engine's red overlay,
// the mask in greys, its edges, or nothing; and whether it stays while a slider moves). The on-photo handles are the overlays' (overlays.js). Where the engine combines several items in
// one mask (deps.js `caps().combine`), the items are listed with their add / subtract / intersect mode and more can be
// added, "intersect with a range" among them; until then that part is not offered at all.
import * as deps from './deps.js';
import * as store from './store.js';
import * as M from './model.js';
import { DISPLAYS, setView, view } from './view.js';
import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { kindIcon, popover } from './list.js';
import { startOf } from './add.js';

/** @typedef {import('./deps.js').Section} Section */
const HINT = /** @type {Record<string, string>} */ ({ brush: 'One finger paints · two fingers zoom', linear: 'Drag the lines: the middle moves it, the ends turn it', radial: 'Drag the middle to move it, the rim to size it, the knob to turn it',
  luma: 'Tap the photo to pick a brightness', color: 'Tap the photo to pick a color', all: 'Covers the whole photo', subject: 'The main subject, found once and kept', sky: 'The sky, found once and kept' });

/** The picked tone as a swatch's colour: a lightness as grey, a colour (Oklab a, b over lightness) at a middle lightness.
 * @param {M.MaskItem} m */
export function swatch(m) {
  const p = m.pick; if (!p) return '';
  if (m.kind === 'luma') { const g = Math.round(255 * Math.pow(Math.max(0, Math.min(1, p[0])), 1)); return `rgb(${g},${g},${g})`; }
  const L = 0.7, a = p[0] * L, b = p[1] * L, l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s];
  const g8 = (/** @type {number} */ x) => Math.round(255 * Math.max(0, Math.min(1, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)));
  return `rgb(${lin.map(g8).join(',')})`;
}

const TOOLS = ['brush', 'luma', 'color'];
/** The chosen mask's tool in hand ('tool': the brush, a range's pick) or the mask itself ('mask').
 * @param {'tool' | 'mask'} part @returns {Section} */
export function maskSection(part) {
  const inHand = part === 'tool';
  return {
    id: inHand ? 'mask-tool' : 'mask', title: 'Mask', bare: inHand,
    hidden: () => { const m = store.chosenItem(); return !m || (inHand && !TOOLS.includes(m.kind)); },
    render(el) {
      let made = '', sliders = /** @type {Record<string, any>} */ ({}), g = '';
      const draw = async () => {
        const l = store.chosen(), m = store.chosenItem();
        if (!l || !m) { el.replaceChildren(); made = ''; return; }
        const opsKey = l.mask.items.map((x) => `${x.id}:${x.kind}:${x.op}`).join(',');
        const key = `${l.id}|${m.id}|${m.kind}|${opsKey}|${!!l.mask.invert}|${!!m.invert}|${view.display}|${view.whileAdjusting}|${view.brush.erase}|${!!view.brush.auto}|${!!m.pick}|${m.strokes?.length || 0}|${(m.amount ?? 100) !== 100}`;
        if (key === made) {
          for (const [k, s] of Object.entries(sliders)) {
            if (k === 'size' || k === 'hardness' || k === 'flow') s?.set?.(/** @type {any} */ (view.brush)[k]);
            else if (k === 'opacity') s?.set?.(l.opacity);
            else if (k === 'layerFeather') s?.set?.(l.mask.feather ?? 0);
            else if (k === 'layerDensity') s?.set?.(l.mask.density ?? 100);
            else s?.set?.(/** @type {any} */ (m)[k] ?? (k === 'amount' ? 100 : k === 'range' ? 30 : 50));
          }
          refreshSwatch(m); return;
        }
        made = key; sliders = {};
        const make = await deps.sliderFn();
        const slide = (/** @type {string} */ k, /** @type {string} */ label, /** @type {number} */ v, /** @type {number} */ def, /** @type {(v: number, g: string) => void} */ put, min = 0, max = 100, unit = '', id = `item.${k}`) => {
          const s = make({ control: { id, label, min, max, step: 1, def, fine: 0.1, unit, format: (/** @type {number} */ x) => `${Math.round(x)}${unit}` }, value: v, start: def,
            onInput: (/** @type {number} */ x) => { g ||= `item:${k}:${Date.now()}`; put(x, g); }, onCommit: (/** @type {number} */ x) => { put(x, g || `item:${k}:${Date.now()}`); g = ''; } });
          sliders[k] = s; return s.el || s;
        };
        const it = (/** @type {Partial<M.MaskItem>} */ p, /** @type {string} */ what, /** @type {string} */ gg = '', text = '') => store.setItem(l.id, m.id, p, what, gg, text);
        const parts = /** @type {HTMLElement[]} */ ([]);
        if (!inHand) parts.push(slide('opacity', 'Opacity', l.opacity, 100, (x, gg) => store.opacity(l.id, x, gg), 0, 100, '%', 'layer.opacity'));
        if (inHand ? !((m.kind === 'luma' || m.kind === 'color') && m.pick) : m.kind === 'linear' || m.kind === 'radial') parts.push(h('p', { class: 'ly-hint' }, icon(kindIcon(m.kind), 16), HINT[m.kind] || ''));   // (once picked, the swatch's line says it)
        if (inHand && m.kind === 'brush') {
          parts.push(h('div', { class: 'ly-seg', role: 'group', 'aria-label': 'Brush' },
            segKey('Paint', !view.brush.erase, () => setView({ brush: { ...view.brush, erase: false } }), 'paint-brush'),
            segKey('Erase', view.brush.erase, () => setView({ brush: { ...view.brush, erase: true } }), 'eraser')));
          parts.push(slide('size', 'Size', view.brush.size, 60, (x) => setView({ brush: { ...view.brush, size: Math.round(x) } }), 4, 300, ' px'));
          parts.push(slide('hardness', 'Hardness', view.brush.hardness, 50, (x) => setView({ brush: { ...view.brush, hardness: Math.round(x) } })));
          parts.push(slide('flow', 'Flow', view.brush.flow, 60, (x) => setView({ brush: { ...view.brush, flow: Math.round(x) } }), 1));
          // Auto mask (engine/brush-auto.js): a stroke keeps to the colour and tone where it began (each stroke its own)
          if (deps.caps().autoMask) parts.push(h('label', { class: 'ly-check ly-auto' }, h('input', { type: 'checkbox', checked: !!view.brush.auto, onchange: () => setView({ brush: { ...view.brush, auto: !view.brush.auto } }) }),
            h('span', {}, 'Auto mask', h('small', {}, ' · keeps to the color where a stroke begins'))));
          if (m.strokes?.length) parts.push(h('button', { type: 'button', class: 'ly-text-key', onclick: () => it({ strokes: [] }, 'strokes cleared') }, icon('trash', 16), 'Clear the painting'));
        }
        if (!inHand && (m.kind === 'linear' || m.kind === 'radial')) parts.push(slide('feather', 'Feather', m.feather ?? 50, 50, (x, gg) => it({ feather: Math.round(x) }, '· Feather', gg, String(Math.round(x)))));
        if (inHand && (m.kind === 'luma' || m.kind === 'color')) {
          const sw = h('span', { class: 'ly-swatch', 'aria-hidden': 'true' });
          parts.push(h('div', { class: 'ly-pick' }, sw, h('span', { class: 'ly-pick-words' }, m.pick ? (m.kind === 'luma' ? 'Brightness picked · tap again to change' : 'Color picked · tap again to change') : 'Nothing picked yet: tap the photo')));
          parts.push(slide('range', 'Range', m.range ?? 30, 30, (x, gg) => it({ range: Math.round(x) }, '· Range', gg, String(Math.round(x)))));
          parts.push(slide('feather', 'Smoothness', m.feather ?? 50, 50, (x, gg) => it({ feather: Math.round(x) }, '· Smoothness', gg, String(Math.round(x)))));
        }
        if (inHand) { el.replaceChildren(...parts); refreshSwatch(m); return; }
        if (l.mask.items.length > 1 || (m.amount ?? 100) !== 100) parts.push(slide('amount', 'Item amount', m.amount ?? 100, 100, (x, gg) => it({ amount: Math.round(x) }, '· Amount', gg, `${Math.round(x)}%`), 0, 100, '%'));
        if (m.kind !== 'all') parts.push(h('label', { class: 'ly-check' }, h('input', { type: 'checkbox', checked: !!m.invert, onchange: () => it({ invert: !m.invert }, m.invert ? 'not inverted' : 'inverted') }), h('span', {}, l.mask.items.length > 1 ? 'Invert item' : 'Invert')));
        // Whole-layer mask refinement (engine/graph/wgsl/layers.js combined + layerAt)
        if (deps.caps().layerFeather) {
          parts.push(h('div', { class: 'ly-layer-mask' },
            slide('layerFeather', 'Mask feather', l.mask.feather ?? 0, 0, (x, gg) => store.setMask(l.id, 'feather', x, gg)),
            slide('layerDensity', 'Mask density', l.mask.density ?? 100, 100, (x, gg) => store.setMask(l.id, 'density', x, gg), 0, 100, '%'),
            ...(l.mask.items.length > 1 || l.mask.invert ? [h('label', { class: 'ly-check' }, h('input', { type: 'checkbox', checked: !!l.mask.invert, onchange: () => store.setMask(l.id, 'invert', !l.mask.invert) }), h('span', {}, 'Invert whole mask'))] : [])));
        }
        if (deps.caps().combine) parts.push(itemsRow(l, m));
        parts.push(displayRow());
        el.replaceChildren(...parts);
      };
      const refreshSwatch = (/** @type {M.MaskItem} */ m) => { const sw = /** @type {HTMLElement | null} */ (el.querySelector('.ly-swatch')); if (sw) { sw.style.background = swatch(m) || 'transparent'; sw.classList.toggle('empty', !m.pick); } };
      void draw();
      const off = store.listen(() => { if (el.isConnected) void draw(); else off(); });
    },
    edited: () => { if (inHand) return 0; const l = store.chosen(), m = store.chosenItem(); return (m ? Number(!!m.invert) + Number((m.feather ?? 50) !== 50) + Number((m.range ?? 30) !== 30) + Number((m.amount ?? 100) !== 100) : 0) + (l ? Number(!!l.mask.invert) + Number((l.mask.feather ?? 0) !== 0) + Number((l.mask.density ?? 100) !== 100) : 0); },
    reset() { const l = store.chosen(), m = store.chosenItem(); if (l && m) { store.setItem(l.id, m.id, { invert: false, feather: 50, range: 30, amount: 100 }, 'mask reset'); store.setMask(l.id, 'feather', 0); store.setMask(l.id, 'density', 100); store.setMask(l.id, 'invert', false); } },
    beforeAfter(on) { const l = store.chosen(); if (l) store.beforeAfter(l.id, on); },
  };
}

/** A key of a segmented choice. @param {string} words @param {boolean} on @param {() => void} run @param {string} [ic] */
const segKey = (words, on, run, ic) => h('button', { type: 'button', class: `ly-seg-key${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: run }, ic ? icon(ic, 16) : null, words);
/** How the mask shows on the photo. */
function displayRow() {
  return h('div', { class: 'ly-display' },
    h('div', { class: 'ly-seg', role: 'group', 'aria-label': 'Show the mask as' }, ...DISPLAYS.map(([k, words]) => segKey(words, view.display === k, () => setView({ display: k })))),
    h('label', { class: 'ly-check small' }, h('input', { type: 'checkbox', checked: view.whileAdjusting, onchange: () => setView({ whileAdjusting: !view.whileAdjusting }) }), h('span', {}, 'Show while adjusting')));
}
/** The mask's items with their modes, where the engine combines items. @param {M.Layer} l @param {M.MaskItem} m */
function itemsRow(l, m) {
  const MODES = /** @type {const} */ (['add', 'subtract', 'intersect']), WORD = { add: 'Add', subtract: 'Subtract', intersect: 'Intersect' };
  const rows = l.mask.items.map((x, k) => h('div', { class: `ly-item${x.id === m.id ? ' chosen' : ''}`, onclick: () => store.chooseItem(x.id) },
    h('span', { class: `ly-kind k-${x.kind}`, 'aria-hidden': 'true' }, icon(kindIcon(x.kind), 16)), h('span', { class: 'ly-item-name' }, M.NAMES[x.kind]),
    k ? h('button', { type: 'button', class: `ly-mode m-${x.op}`, 'aria-label': `Mode: ${WORD[x.op]}, tap to change`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); store.setItem(l.id, x.id, { op: MODES[(MODES.indexOf(x.op) + 1) % 3] }, `mask item ${MODES[(MODES.indexOf(x.op) + 1) % 3]}`); } }, WORD[x.op]) : h('span', { class: 'ly-mode base' }, 'Base'),
    k ? h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': `Remove ${M.NAMES[x.kind]} from the mask`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); store.removeItem(l.id, x.id); } }, icon('x', 16)) : null));
  /** Adds an AI mask item (Subject, Background, Sky) to this layer in mode `op`. @param {'subject' | 'background' | 'sky'} aiKind @param {'add' | 'subtract' | 'intersect'} op */
  const addAiItem = (aiKind, op) => {
    const itemKind = aiKind === 'sky' ? 'sky' : 'subject', pid = deps.engine.id();
    void deps.addAi(aiKind, (/** @type {any} */ o) => (deps.engine.id() === pid ? store.addItem(l.id, M.newItem(itemKind, { ...o, op })) : ''), toast);
  };
  const more = h('button', { type: 'button', class: 'ly-text-key', 'aria-haspopup': 'menu', onclick: (/** @type {MouseEvent} */ e) => {
    const kinds = M.KINDS.filter((k) => deps.caps().kinds.includes(k) && k !== 'all' && k !== 'subject' && k !== 'sky');
    const aiRows = store.segmentation() ? /** @type {[string, string, () => void][]} */ ([
      ['user', 'Add subject', () => addAiItem('subject', 'add')],
      ['cloud', 'Add sky', () => addAiItem('sky', 'add')],
      ['subtract', 'Subtract subject', () => addAiItem('subject', 'subtract')],
      ['subtract', 'Subtract sky', () => addAiItem('sky', 'subtract')],
      ['intersect', 'Intersect with subject', () => addAiItem('subject', 'intersect')],
      ['intersect', 'Intersect with sky', () => addAiItem('sky', 'intersect')],
    ]) : [];
    popover(/** @type {HTMLElement} */ (e.currentTarget), 'Add to the mask', [
      ...kinds.map((k) => /** @type {[string, string, () => void]} */ ([kindIcon(k), `Add ${M.NAMES[k].toLowerCase()}`, () => store.addItem(l.id, M.newItem(k, startOf(k)))])),
      ['subtract', 'Subtract a brush', () => store.addItem(l.id, M.newItem('brush', { op: 'subtract' }))],
      ['intersect', 'Intersect with luminance range', () => store.addItem(l.id, M.newItem('luma', { op: 'intersect' }))],
      ['intersect', 'Intersect with color range', () => store.addItem(l.id, M.newItem('color', { op: 'intersect' }))],
      ...aiRows,
    ]);
  } }, icon('plus', 16), 'Add to mask');
  return h('div', { class: 'ly-items' }, ...rows, more);
}
