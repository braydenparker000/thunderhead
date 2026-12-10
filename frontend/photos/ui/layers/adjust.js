// @ts-check
// The chosen layer's adjustments, or the Background's (the photo's own), as the Layers tab's sections: Light, Color,
// Effects (EDITOR-ARCHITECTURE.md §4.2 row 7). Each section starts with a line that says what its sliders move (a red
// swatch and the layer's name, or "Background"), so it is never a guess whether a slider changes the layer or the photo.
// Only the controls the engine draws inside a layer are offered (deps.js `caps().adjust`: no vibrance, grade or noise
// in a layer yet). A drag is one step of the history; holding a section's eye shows the photo without that section.
import * as deps from './deps.js';
import * as store from './store.js';
import { setView } from './view.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/** @typedef {import('./deps.js').Section} Section */
/** @typedef {{ id: string, key: string, label: string, min: number, max: number, step: number, def: number, fine?: number, unit?: string, format?: (v: number) => string }} Def */
const sign = (/** @type {number} */ v, /** @type {number} */ dp) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)}`;
/** The layer's controls when doc/controls.js is not there: its LOCAL table's ranges (engine/local.js reads them so). */
const OWN = /** @type {Record<string, Def>} */ (Object.fromEntries([
  ['exposure', 'Exposure', -4, 4, 0.01], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'], ['blacks', 'Blacks'],
  ['temp', 'Temp'], ['tint', 'Tint'], ['hue', 'Hue'], ['saturation', 'Saturation'], ['vibrance', 'Vibrance'], ['grade.h', 'Grade hue', 0, 360, 1], ['grade.s', 'Grade saturation', 0, 100, 1],
  ['texture', 'Texture'], ['clarity', 'Clarity'], ['dehaze', 'Dehaze'], ['sharpness', 'Sharpness'], ['noise', 'Noise'],
].map(([key, label, min = -100, max = 100, step = 1]) => [key, { id: `layer.${key}`, key: String(key), label: String(label), min: +min, max: +max, step: +step, def: 0, fine: +step / 10,
  format: (/** @type {number} */ v) => (key === 'grade.h' ? `${Math.round(v)}°` : key === 'grade.s' ? `${Math.round(v)}` : sign(v, +step < 1 ? 2 : 0)) }])));
/** The sections and the controls in each, for a layer (document keys) and for the Background (today's names). */
const SECTIONS = /** @type {[string, string, string[], string[]][]} */ ([
  ['light', 'Light', ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'], ['Exposure', 'Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks']],
  ['color', 'Color', ['temp', 'tint', 'hue', 'saturation', 'vibrance', 'grade.h', 'grade.s'], ['Vibrance', 'Saturation']],
  ['effects', 'Effects', ['texture', 'clarity', 'dehaze', 'sharpness', 'noise'], ['Texture', 'Clarity', 'Dehaze']],
]);
/** The Background's controls when doc/controls.js is not there. @param {string} name */
const ownGlobal = (name) => (/** @type {Def} */ ({ id: name, key: name, label: name, min: name === 'Exposure' ? -5 : -100, max: name === 'Exposure' ? 5 : 100, step: name === 'Exposure' ? 0.01 : 1, def: 0,
  format: (/** @type {number} */ v) => sign(v, name === 'Exposure' ? 2 : 0) }));

let C = /** @type {Awaited<ReturnType<typeof deps.controls>>} */ (null);
const ready = deps.controls().then((c) => { C = c; });
/** A layer's control by its key. @param {string} key @returns {Def} */
function layerDef(key) { const d = C?.LOCAL.find((x) => x.path === `adjust.${key}`); return d ? { ...d, key } : OWN[key]; }
/** A global control by today's name. @param {string} name @returns {Def} */
function globalDef(name) { const d = C?.legacy?.(name); return d ? { ...d, key: name } : ownGlobal(name); }
/** What a section offers now: the chosen layer's controls the engine draws, or the Background's. @param {number} s */
function defs(s) {
  const l = store.chosen(), [, , keys, names] = SECTIONS[s];
  return l ? keys.filter((k) => deps.caps().adjust.includes(k)).map(layerDef) : names.map(globalDef);
}
/** A control's value on the current target. @param {Def} d */
const valueOf = (d) => { const l = store.chosen(); return l ? store.getAdjust(l.adjust, d.key) : deps.engine.value(d.key); };
/** Where it starts: a layer's at none; the photo's at 0 for these (a camera's own start, where one is kept, is what the
 * section's Reset returns to: app/adjust.js `resetAll`). @param {Def} _d */
const startOf = (_d) => 0;

/** The line at the head of a section: what its sliders move. */
export function target() {
  const l = store.chosen();
  return h('div', { class: `ly-target${l ? ' layer' : ''}`, 'aria-live': 'polite' },
    h('span', { class: 'ly-target-swatch', 'aria-hidden': 'true' }), h('span', { class: 'ly-target-what' }, l ? 'Layer' : 'Photo'),
    h('span', { class: 'ly-target-name' }, l ? l.name : 'Background'), l && !l.on ? h('span', { class: 'ly-target-off' }, 'hidden') : null);
}

/** The three adjustment sections. @returns {Section[]} */
export function sections() {
  return SECTIONS.map(([id, title], s) => {
    /** @type {Section} */
    const sec = {
      id, title,
      render(el) {
        let made = '', targetSig = '', sliders = /** @type {Map<string, any>} */ (new Map()), gesture = '';
        const build = async () => {
          await ready;
          const l = store.chosen(), list = defs(s), key = `${l?.id || 'bg'}|${list.map((d) => d.key).join()}`;
          const tSig = l ? `${l.id}|${l.name}|${!!l.on}` : 'bg';
          if (key === made) {
            if (tSig !== targetSig) { targetSig = tSig; el.firstElementChild?.replaceWith(target()); }
            for (const d of list) sliders.get(d.key)?.set?.(valueOf(d));
            return;
          }
          made = key; targetSig = tSig; sliders = new Map();
          const make = await deps.sliderFn(), rows = h('div', { class: 'ly-rows' });
          for (const d of list) {
            const sl = make({ control: d, value: valueOf(d), start: startOf(d),
              onInput: (/** @type {number} */ v) => {
                if (!gesture) { gesture = `adj:${id}:${d.key}:${Date.now()}`; setView({ adjusting: true }); }
                set(d, v, gesture);
              },
              onCommit: (/** @type {number} */ v) => { set(d, v, gesture || `adj:${d.key}:${Date.now()}`); gesture = ''; setView({ adjusting: false }); },
              onHold: (/** @type {boolean} */ on) => hold([d], on) });
            const node = sl?.el || sl;
            sliders.set(d.key, sl);
            rows.append(node);
          }
          el.replaceChildren(target(), rows);
        };
        void build();
        const off = store.listen(() => { if (el.isConnected) void build(); else off(); });
      },
      edited: () => defs(s).filter((d) => (store.chosen() ? Math.abs(valueOf(d) - startOf(d)) > 1e-9 : deps.engine.edited(d.key))).length,
      reset() {
        const l = store.chosen(), list = defs(s);
        if (l) store.resetAdjust(l.id, list.map((d) => d.key));
        else deps.engine.resetValues(list.map((d) => d.key), `${title} reset`);
      },
      beforeAfter: (on) => hold(defs(s), on),
    };
    return sec;
  });
}
/** A value set on the target. @param {Def} d @param {number} v @param {string} g */
function set(d, v, g) {
  const l = store.chosen(), text = d.format ? d.format(v) : String(v);
  if (l) store.adjust(l.id, d.key, v, g, text);
  else deps.engine.setValues({ [d.key]: v }, g, d.label, text);
}
/** The photo shown without these controls while held. @param {Def[]} list @param {boolean} on */
function hold(list, on) {
  const l = store.chosen();
  if (l) {
    if (!on) { deps.engine.previewLayers(null); return; }
    const a = /** @type {Record<string, any>} */ ({ ...l.adjust, ...(l.adjust.grade ? { grade: { ...l.adjust.grade } } : {}) });
    for (const d of list) { const p = d.key.split('.'); if (p.length === 2 && a[p[0]]) a[p[0]][p[1]] = 0; else delete a[d.key]; }
    deps.engine.previewLayers(store.layers().map((x) => (x.id === l.id ? { ...x, adjust: a } : x)));
    return;
  }
  deps.engine.previewValues(on ? Object.fromEntries(list.map((d) => [d.key, 0])) : null);
}

/** The small eye that holds a section's before/after, for hosts that draw their own section heads. @param {Section} sec */
export const beforeAfterKey = (sec) => {
  const b = h('button', { type: 'button', class: 'ly-iconkey', 'aria-label': `Hold to see the photo without ${sec.title}` }, icon('eye', 18));
  const off = () => sec.beforeAfter(false);
  b.addEventListener('pointerdown', () => sec.beforeAfter(true)); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
  return b;
};
