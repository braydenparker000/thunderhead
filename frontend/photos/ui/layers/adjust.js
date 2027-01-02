// @ts-check
// The chosen mask's adjustments, as the Mask tab's sections: Light, Color, Effects (EDITOR-ARCHITECTURE.md §4.2 row 7),
// there only while a mask is chosen, under its row in the list, so it is never a guess whether a slider changes the mask
// or the photo (the whole photo's are Edit's). Only the controls the engine draws inside a layer are offered (deps.js
// `caps().adjust`). A drag is one step of the history; holding a section's eye shows the photo without that section.
import * as deps from './deps.js';
import * as store from './store.js';
import { setView, view } from './view.js';
import { boardFor, own } from '../tools/board.js';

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
/** The sections and the controls in each, by the document's keys. */
const SECTIONS = /** @type {[string, string, string[]][]} */ ([
  ['light', 'Light', ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']],
  ['color', 'Color', ['temp', 'tint', 'hue', 'saturation', 'vibrance', 'grade.h', 'grade.s']],
  ['effects', 'Effects', ['texture', 'clarity', 'dehaze', 'sharpness', 'noise']],
]);

let C = /** @type {Awaited<ReturnType<typeof deps.controls>>} */ (null);
const ready = deps.controls().then((c) => { C = c; });
/** A layer's control by its key. @param {string} key @returns {Def} */
function layerDef(key) { const d = C?.LOCAL.find((x) => x.path === `adjust.${key}`); return d ? { ...d, key } : OWN[key]; }
/** What a section offers: the controls the engine draws in a layer. @param {number} s */
const defs = (s) => SECTIONS[s][2].filter((k) => deps.caps().adjust.includes(k)).map(layerDef);
/** A control's value on the chosen mask; each starts at none. @param {Def} d */
const valueOf = (d) => { const l = store.chosen(); return l ? store.getAdjust(l.adjust, d.key) : 0; };

/** What draws each one's sign: the photo's own control of that name. */
const SIGN = /** @type {Record<string, string>} */ ({ temp: 'temp', tint: 'tint', hue: 'hue', saturation: 'saturation', vibrance: 'vibrance', 'grade.h': 'hue', 'grade.s': 'saturation', sharpness: 'sharpen', noise: 'noise' });
let hand = '';
const made = /** @type {Map<string, import('../tools/board.js').Own>} */ (new Map());
/** Controls of the chosen mask as tiles of a strip (tools/board.js), those the engine draws. @param {string[]} keys */
export const tiles = (keys) => keys.filter((k) => deps.caps().adjust.includes(k)).map((k) => {
  const d = layerDef(k), was = made.get(k);
  if (was && was.control.label === d.label && was.control.format === d.format) return was;
  const t = own(`layer.${k}`, d.label, { ...d, sign: SIGN[k] || k, get: () => valueOf(d), put: (v, g, done) => {
    if (!done && hand !== g) { hand = g; setView({ adjusting: true }); }
    set(d, v, `adj:${k}:${g}`);
    if (done) { hand = ''; if (view.adjusting) setView({ adjusting: false }); }
  } });
  made.set(k, t);
  return t;
});

/** The three adjustment sections. @returns {Section[]} */
export function sections() {
  return SECTIONS.map(([id, title], s) => {
    /** @type {Section} */
    const sec = {
      id, title, open: id === 'light', hidden: () => !store.chosen(),
      render(el) {
        void ready.then(() => { if (el.isConnected || !el.children.length) boardFor(`layer-${id}`, () => (s === 1 ? [tiles(['temp', 'tint', 'hue', 'saturation', 'vibrance']), tiles(['grade.h', 'grade.s'])] : [tiles(SECTIONS[s][2])]), {}, store.listen)(el); });
      },
      edited: () => defs(s).filter((d) => Math.abs(valueOf(d)) > 1e-9).length,
      reset() {
        const l = store.chosen();
        if (l) store.resetAdjust(l.id, defs(s).map((d) => d.key));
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
}
/** The photo shown without these controls while held. @param {Def[]} list @param {boolean} on */
function hold(list, on) {
  const l = store.chosen();
  if (!l) return;
  if (!on) { deps.engine.previewLayers(null); return; }
  const a = /** @type {Record<string, any>} */ ({ ...l.adjust, ...(l.adjust.grade ? { grade: { ...l.adjust.grade } } : {}) });
  for (const d of list) { const p = d.key.split('.'); if (p.length === 2 && a[p[0]]) a[p[0]][p[1]] = 0; else delete a[d.key]; }
  deps.engine.previewLayers(store.layers().map((x) => (x.id === l.id ? { ...x, adjust: a } : x)));
}
