// @ts-check
// The Retouch tab (EDITOR-ARCHITECTURE.md §4.2 row 8): heal, clone and remove spots (engine/heal.js through today's
// session, or WP5's document over it). The tool section chooses the kind and the size, feather and opacity the next
// spot takes (the chosen spot takes them too); Show spots and Visualize spots (the photo's fine detail alone, white on black above a threshold, where specks stand out); the
// Spots section, there once there is one, lists them, each deleted alone, with Undo and Clear all. On the photo: ui/layers/spots.js.
import * as deps from '../layers/deps.js';
import * as store from '../layers/store.js';
import * as spots from '../layers/spots.js';
import { setView, view } from '../layers/view.js';
import { h, toast } from '../layers/dom.js';
import { icon } from '../layers/icons.js';

const TOOLS = /** @type {const} */ ([['Heal', 'bandaids'], ['Clone', 'stamp'], ['Remove', 'vanish']]);
/** The chosen spot's size on screen, in px across. */
function sizeOf(/** @type {number} */ i) {
  const s = spots.list()[i]; if (!s) return view.retouch.size;
  const a = deps.engine.toShown(s.x, s.y), b = deps.engine.toShown(s.x + s.r, s.y);
  const t = deps.viewer.transform();
  return Math.round(2 * Math.hypot((b[0] - a[0]) * t.width, (b[1] - a[1]) * t.height));
}
/** @type {import('../layers/deps.js').Section} */
const tool = {
  id: 'spot', title: 'Spot', bare: true,
  render(el) {
    let made = '', sl = /** @type {Record<string, any>} */ ({}), g = '';
    const draw = async () => {
      const R = view.retouch, i = spots.chosen(), key = `${R.tool}|${R.rings}|${R.dust}|${R.lasso}|${i}`;
      const vals = { size: i >= 0 ? sizeOf(i) : R.size, feather: i >= 0 ? Math.round(spots.list()[i].feather * 100) : R.feather, opacity: i >= 0 ? Math.round(spots.list()[i].opacity * 100) : R.opacity };
      if (key === made) { for (const k of Object.keys(sl)) sl[k]?.set?.(/** @type {any} */ (vals)[k]); return; }
      made = key; sl = {};
      const make = await deps.sliderFn();
      const slide = (/** @type {'size' | 'feather' | 'opacity'} */ k, /** @type {string} */ label, min = 0, max = 100, unit = '%', def = 50) => {
        const s = make({ control: { id: `retouch.${k}`, label, min, max, step: 1, def, fine: 0.1, unit, format: (/** @type {number} */ x) => `${Math.round(x)}${unit === '%' ? '%' : ' px'}` }, value: /** @type {any} */ (vals)[k], start: def,
          onInput: (/** @type {number} */ x) => { g ||= `spot:${k}:${Date.now()}`; put(k, x, g); }, onCommit: (/** @type {number} */ x) => { put(k, x, g || `spot:${k}:${Date.now()}`); g = ''; } });
        sl[k] = s; return s.el || s;
      };
      const put = (/** @type {string} */ k, /** @type {number} */ x, /** @type {string} */ gg) => {
        const v = Math.round(x), j = spots.chosen();
        setView({ retouch: { ...view.retouch, [k]: v } });
        if (j < 0) return;
        if (k === 'size') { const s = spots.list()[j], t = deps.viewer.transform(), [u, w] = deps.engine.toShown(s.x, s.y), e = deps.engine.toMask(u + v / 2 / t.width, w); spots.patch(j, { r: +Math.hypot(e[0] - s.x, e[1] - s.y).toFixed(5) }, 'Spot size', gg); }
        else spots.patch(j, { [k]: v / 100 }, `Spot ${k}`, gg);
      };
      const level = () => { const s = make({ control: { id: 'retouch.level', label: 'Threshold', min: 0, max: 100, step: 1, def: 30, fine: 0.1, unit: '%', format: (/** @type {number} */ x) => `${Math.round(x)}` }, value: R.level ?? 30, start: 30,
        onInput: (/** @type {number} */ x) => setView({ retouch: { ...view.retouch, level: Math.round(x) } }), onCommit: (/** @type {number} */ x) => setView({ retouch: { ...view.retouch, level: Math.round(x) } }) }); return s.el || s; };
      el.replaceChildren(
        h('div', { class: 'ly-seg', role: 'group', 'aria-label': 'Heal tool' }, ...TOOLS.map(([t, ic]) => h('button', { type: 'button', class: `ly-seg-key${R.tool === t ? ' on' : ''}`, 'aria-pressed': String(R.tool === t),
          onclick: () => { setView({ retouch: { ...view.retouch, tool: t } }); const j = spots.chosen(); if (j >= 0 && spots.list()[j].tool !== t) spots.patch(j, { tool: t }, `Spot · ${t}`); } }, icon(ic, 22), t))),
        // Remove's region: brushed (a stroke, the size wide) or lassoed (drawn round, any shape)
        ...(R.tool === 'Remove' ? [h('div', { class: 'ly-seg', role: 'group', 'aria-label': 'Remove region' }, ...(/** @type {const} */ ([['Brush', 'paint-brush', false], ['Lasso', 'pencil-simple', true]])).map(([t, ic, on]) => h('button', { type: 'button', class: `ly-seg-key${!!R.lasso === on ? ' on' : ''}`, 'aria-pressed': String(!!R.lasso === on),
          onclick: () => setView({ retouch: { ...view.retouch, lasso: on } }) }, icon(ic, 16), t)))] : []),
        h('p', { class: 'ly-hint' }, R.tool === 'Remove' ? (R.lasso ? 'Draw round what to remove' : 'Paint over what to remove') : 'Tap a spot, or drag along a scratch'),
        slide('size', 'Size', 8, 300, 'px', 40), slide('feather', 'Feather'), slide('opacity', 'Opacity', 0, 100, '%', 100),
        h('div', { class: 'ly-checks' },
          h('label', { class: 'ly-check' }, h('input', { type: 'checkbox', checked: R.rings, onchange: () => setView({ retouch: { ...view.retouch, rings: !view.retouch.rings } }) }), h('span', {}, 'Show spots')),
          h('label', { class: 'ly-check' }, h('input', { type: 'checkbox', checked: R.dust, onchange: () => setView({ retouch: { ...view.retouch, dust: !view.retouch.dust } }) }), h('span', {}, 'Visualize spots'))),
        ...(R.dust ? [level()] : []));
    };
    void draw();
    const off = store.listen(() => { if (el.isConnected) void draw(); else off(); });
  },
  edited: () => 0,
  reset: () => setView({ retouch: { ...view.retouch, size: 40, feather: 50, opacity: 100 } }),
  beforeAfter: (on) => deps.engine.previewSpots(on ? [] : null),
};
/** @type {import('../layers/deps.js').Section} */
const list = {
  id: 'spots', title: 'Spots', hidden: () => !spots.list().length,
  render(el) {
    let lastKey = '';
    const draw = () => {
      const s = spots.list(), i = spots.chosen();
      const pl = s.some((x) => x.path) ? spots.places() : 0;
      const key = `${s.length}|${i}|${pl}|${s.map((x) => `${x.tool}:${Math.round(x.feather * 100)}:${Math.round(x.opacity * 100)}:${!!x.path}`).join(',')}`;
      if (key === lastKey) return;
      lastKey = key;
      el.replaceChildren(
        h('div', { class: 'ly-list-head' }, h('span', { class: 'ly-count' }, `${s.length} of ${spots.MOST}`, s.some((x) => x.path) ? ` · ${pl} of ${spots.MOST} places` : ''),
          h('button', { type: 'button', class: 'ly-text-key', disabled: !s.length, onclick: () => { spots.remove(s.length - 1); } }, icon('arrow-counter-clockwise', 16), 'Undo spot'),
          h('button', { type: 'button', class: 'ly-text-key danger', disabled: !s.length, onclick: () => { const n = s.length; spots.clear(); toast(`${n} spots cleared`, { label: 'Undo', run: () => store.undo() }); } }, icon('trash', 16), 'Clear all')),
        s.length ? h('div', { class: 'ly-list', role: 'listbox', 'aria-label': 'Spots' }, ...s.map((x, k) => h('div', { class: `ly-row spot${k === i ? ' chosen' : ''}`, role: 'option', 'aria-selected': String(k === i), tabindex: '0', onclick: () => spots.choose(k) },
          h('span', { class: `ly-kind k-${x.tool.toLowerCase()}`, 'aria-hidden': 'true' }, icon(TOOLS.find((t) => t[0] === x.tool)?.[1] || 'bandaids', 18)),
          h('span', { class: 'ly-row-text' }, h('span', { class: 'ly-row-name' }, `${x.tool} ${x.path ? 'stroke ' : ''}${k + 1}`), h('span', { class: 'ly-row-sub' }, `${Math.round(x.feather * 100)}% feather · ${Math.round(x.opacity * 100)}% opacity`)),
          h('button', { type: 'button', class: 'ly-more', 'aria-label': `Delete ${x.tool} ${k + 1}`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); spots.remove(k); } }, icon('x', 18)))))
          : h('p', { class: 'ly-empty' }, 'No spots yet. Tap the photo where a speck is.'));
    };
    draw();
    const off = store.listen(() => { if (el.isConnected) draw(); else off(); });
  },
  edited: () => spots.list().length,
  reset: () => spots.clear(),
  /** The photo without its spots while held. */
  beforeAfter: (on) => deps.engine.previewSpots(on ? [] : null),
};

/** The sheet at its lowest: which tool, and its size (the rest of the section is there, but waits for room).
 * @param {HTMLElement} el */
function peek(el) {
  const box = h('div', { class: 'ly-peek' });
  el.append(box); tool.render(box);
  return () => box.remove();
}

export const TOOL = { title: 'Heal', icon: 'bandaids', opens: /** @type {const} */ ('half'), peek, sections: [tool, list], mount() { void deps.docReady(); spots.mount(); }, unmount() { spots.unmount(); } };
void deps.registerTool('retouch', TOOL);
