// @ts-check
// New masks, as signs in the Mask tab: one tap on Subject, Sky, People or Background and it is found; Object is tapped
// on the photo; Brush, Linear and Radial are drawn on it; Brightness, Color and Whole photo cover by tone or all of it;
// Paste, for a mask copied from this or another photo. Only what this engine and site offer is there: the AI kinds
// where the segmentation package is on the site (engine/seg/layer.js, Background being the subject's mask inverted). A
// gradient is drawn on the photo with one drag once it is picked (onphoto.js `drawNew`: a linear one from full effect to
// none, a radial one from its centre out); `startOf` is where one lies when it is placed without a drag (Enter while
// drawing, and an item added to a mask), in mask units, so it lies the same whatever the zoom or crop.
import * as deps from './deps.js';
import * as store from './store.js';
import * as M from './model.js';
import { drawNew } from './onphoto.js';
import { h, toast } from './dom.js';
import { scene } from './scene.js';
import { icon } from '../controls/icons.js';
import { pop } from '../editor/pop.js';

/** The AI kinds (engine/seg/layer.js: a Background is a Subject item inverted, People and their parts Subject items
 * whose raster records which; the document knows subject and sky). The parts are offered once the high quality is
 * chosen (the face's own download their parser in place). */
const AI = ['object', 'subject', 'background', 'sky', 'people', ...M.PARTS];
const AI_NAMES = /** @type {Record<string, string>} */ ({ object: 'Object', background: 'Background', people: 'People', hair: 'Hair', skin: 'Skin', face: 'Face skin', body: 'Body skin', clothes: 'Clothes',
  brows: 'Eyebrows', eyes: 'Eyes', iris: 'Irises', sclera: 'Eye whites', lips: 'Lips', teeth: 'Teeth' });
/** Where a new item of `kind` lies on the picture as shown now. @param {string} kind */
export function startOf(kind) {
  const P = deps.engine.toMask, c = P(0.5, 0.5), e = P(0.75, 0.5), r = Math.hypot(e[0] - c[0], e[1] - c[1]);
  if (kind === 'linear') return { a: [...P(0.5, 0.2), ...P(0.5, 0.55)] };
  if (kind === 'radial') return { a: [c[0], c[1], r, r * 0.8] };
  return {};
}
/** Adds a mask of `kind`, chosen (store.js says why not at a limit); settled once it is there, or once the photo waits
 * for a tap or a drag. @param {string} kind @returns {Promise<unknown>} */
export async function addKind(kind) {
  if (kind === 'object') { await import('./pick.js').then((p) => p.start()); return; }   // taps first (pick.js), then the layer
  if (AI.includes(kind)) {
    const pid = deps.engine.id();
    await deps.addAi(/** @type {any} */ (kind), (/** @type {any} */ o) => (deps.engine.id() === pid ? store.addLayer(kind === 'sky' ? 'sky' : 'subject', o) : ''), toast, (id, name) => { if (deps.engine.id() === pid) store.rename(id, name); });
    return;
  }   // WP11: made by the networks, then frozen
  if (kind === 'linear' || kind === 'radial') { drawNew(kind); return; }   // drawn on the photo with one drag
  store.addLayer(kind, startOf(kind));
}
/** The text of a layer copied for pasting, from the clipboard or this phone's own note of it. */
async function copied() {
  let text = '';
  try { text = (await navigator.clipboard?.readText?.()) || ''; } catch { /* not allowed */ }
  if (!M.fromClip(text, [])) { try { text = localStorage.getItem('th.layers.clip') || ''; } catch { text = ''; } }
  return text;
}
/** Pastes a layer copied from this or another photo. */
export async function paste() {
  const l = M.fromClip(await copied(), store.layers());
  if (!l) { toast('No layer copied yet'); return; }
  store.addCopied(l);
}
/** The signs' words, short enough to read at a glance. */
const TILE = /** @type {Record<string, string>} */ ({ linear: 'Linear', radial: 'Radial', luma: 'Brightness', color: 'Color', all: 'Whole photo' });
/** The kinds this photo can start now, and what one is called. */
export function offered() {
  let high = false; try { high = localStorage.getItem('th.seg.tier') === 'high'; } catch { /* none */ }   // (engine/seg/files.js `chosen`: the parts once the high quality is chosen)
  const c = deps.caps();
  return [...M.KINDS.filter((k) => c.kinds.includes(k) && !AI.includes(k)), ...(store.segmentation() ? AI.filter((k) => high || !M.PARTS.includes(k)) : [])];
}
export const wordOf = (/** @type {string} */ k) => TILE[k] || AI_NAMES[k] || M.NAMES[k];
/** Each kind's sign. @type {Record<string, string>} */
const SIGN = { subject: 'selection-foreground', sky: 'cloud-sun', people: 'user', background: 'circle-dashed', object: 'hand-pointing', brush: 'paint-brush', linear: 'gradient', radial: 'circle', color: 'eyedropper', luma: 'sun', all: 'square', paste: 'paste' };
export const signOfKind = (/** @type {string} */ k) => SIGN[k] || (M.PARTS.includes(k) ? 'user' : 'mask');
const ORDER = ['subject', 'sky', 'people', 'background', 'object', 'brush', 'linear', 'radial', 'color', 'luma'];
/** Every way to start a mask: a sign for each, five across. `done(kind)` is told once a mask is on its way or there; `title` over them, `cancel` when there is a way back. @param {(kind: string) => void} done
 * @param {{ title?: string, cancel?: () => void }} [o] @returns {HTMLElement} */
export function starts(done, o = {}) {
  const c = deps.caps(), ls = store.layers(), full = ls.length >= c.layers, brushes = ls.filter((l) => l.mask.items[0]?.kind === 'brush').length, kinds = offered(), parts = kinds.filter((k) => M.PARTS.includes(k));
  const el = h('div', { class: 'ly-new', role: 'group', 'aria-label': 'New mask' });
  const start = async (/** @type {string} */ k, /** @type {HTMLButtonElement} */ b) => {
    if (k === 'paste') { await paste(); done(k); return; }
    if (k === 'linear' || k === 'radial') { void addKind(k); done(k); return; }
    b.setAttribute('aria-busy', 'true'); el.classList.add('busy');
    for (const x of el.querySelectorAll('button')) if (x !== b) x.disabled = true;
    try { await addKind(k); } finally { b.removeAttribute('aria-busy'); el.classList.remove('busy'); done(k); }
  };
  const sign = (/** @type {string} */ k) => {
    const b = h('button', { type: 'button', class: 't2-act', dataset: { kind: k }, disabled: full || (k === 'brush' && brushes >= c.brushes) }, icon(signOfKind(k), 26), h('span', {}, wordOf(k)));
    b.addEventListener('click', () => { if (k === 'people' && parts.length) pickPart([k, ...parts], (p) => void start(p, b)); else void start(k, b); });
    return b;
  };
  const small = (/** @type {string} */ k, /** @type {string} */ words) => { const b = h('button', { type: 'button', class: 'ly-word', dataset: { kind: k }, disabled: full }, words); b.addEventListener('click', () => void start(k, b)); return b; };
  el.append(h('header', {}, h('h2', {}, full ? `${c.layers} masks is the most` : o.title || 'What to change'), ...(kinds.includes('all') ? [small('all', 'Whole photo')] : []), small('paste', 'Paste'), o.cancel ? h('button', { type: 'button', class: 'ly-word', onclick: o.cancel }, 'Cancel') : null),
    h('div', { class: 'ly-kinds' }, ...ORDER.filter((k) => kinds.includes(k)).map(sign)));
  return el;
}
/** People, or a part of them. @param {string[]} kinds @param {(kind: string) => void} run */
const pickPart = (kinds, run) => { pop({ title: 'People', body: (el, close) => el.append(h('div', { class: 'ly-parts' }, ...kinds.map((k) => h('button', { type: 'button', dataset: { kind: k }, onclick: () => { close(); run(k); } }, scene(k), h('span', {}, k === 'people' ? 'All of them' : wordOf(k)))))) }); };
