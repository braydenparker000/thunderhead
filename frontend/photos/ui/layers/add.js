// @ts-check
// New masks, as tiles in the Mask tab: one tap on Subject, Sky, People or Background and it is found; Object is tapped
// on the photo; Brush, Linear and Radial are drawn on it; Brightness, Color and Whole photo cover by tone or all of it;
// Paste, for a mask copied from this or another photo. Only what this engine and site offer is there: the AI kinds
// where the segmentation package is on the site (engine/seg/layer.js, Background being the subject's mask inverted). A
// gradient is drawn on the photo with one drag once it is picked (onphoto.js `drawNew`: a linear one from full effect to
// none, a radial one from its centre out); `startOf` is where one lies when it is placed without a drag (Enter while
// drawing, and an item added to a mask), in mask units, so it lies the same whatever the zoom or crop.
import * as deps from './deps.js';
import * as store from './store.js';
import * as M from './model.js';
import { kindIcon } from './list.js';
import { drawNew } from './onphoto.js';
import { h, toast } from './dom.js';
import { icon } from './icons.js';

/** The AI kinds (engine/seg/layer.js: a Background is a Subject item inverted, People and their parts Subject items
 * whose raster records which; the document knows subject and sky). The parts are offered once the high quality is
 * chosen (the face's own download their parser in place). */
const AI = ['object', 'subject', 'background', 'sky', 'people', ...M.PARTS];
const AI_NAMES = /** @type {Record<string, string>} */ ({ object: 'Object', background: 'Background', people: 'People', hair: 'Hair', skin: 'Skin', face: 'Face skin', body: 'Body skin', clothes: 'Clothes',
  brows: 'Eyebrows', eyes: 'Eyes', iris: 'Irises', sclera: 'Eye whites', lips: 'Lips', teeth: 'Teeth' });
const AI_ICONS = /** @type {Record<string, string>} */ ({ object: 'lasso', subject: 'selection-foreground', background: 'selection-inverse', sky: 'cloud-sun', people: 'users-three', hair: 'person', skin: 'drop', face: 'person', body: 'person', clothes: 'square',
  brows: 'eye', eyes: 'eye', iris: 'eye', sclera: 'eye', lips: 'drop', teeth: 'square' });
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
/** The tiles' words, short enough to read at a glance under an icon. */
const TILE = /** @type {Record<string, string>} */ ({ linear: 'Linear', radial: 'Radial', luma: 'Brightness', color: 'Color', all: 'Whole photo' });
/** Every way to start a mask, as tiles. `done(kind)` is told once a mask is on its way or there. @param {(kind: string) => void} done @returns {HTMLElement} */
export function tiles(done) {
  const c = deps.caps(), ls = store.layers(), full = ls.length >= c.layers, brushes = ls.filter((l) => l.mask.items[0]?.kind === 'brush').length;
  let high = false; try { high = localStorage.getItem('th.seg.tier') === 'high'; } catch { /* none */ }   // (engine/seg/files.js `chosen`: the parts once the high quality is chosen)
  const kinds = [...M.KINDS.filter((k) => c.kinds.includes(k) && !AI.includes(k)), ...(store.segmentation() ? AI.filter((k) => high || !M.PARTS.includes(k)) : [])];
  const el = h('div', { class: 'ly-tiles' });
  const tile = (/** @type {string} */ k) => {
    const words = k === 'paste' ? 'Paste' : TILE[k] || AI_NAMES[k] || M.NAMES[k];
    const b = h('button', { type: 'button', class: 'ly-tile', dataset: { kind: k }, disabled: full || (k === 'brush' && brushes >= c.brushes) },
      icon(k === 'paste' ? 'clipboard-text' : AI_ICONS[k] || kindIcon(k), 26), h('span', {}, words));
    b.addEventListener('click', async () => {
      if (k === 'paste') { await paste(); done(k); return; }
      if (k === 'linear' || k === 'radial') { void addKind(k); done(k); return; }
      b.classList.add('busy'); b.setAttribute('aria-busy', 'true');
      for (const x of el.querySelectorAll('button')) if (x !== b) x.disabled = true;
      try { await addKind(k); } finally { b.classList.remove('busy'); b.removeAttribute('aria-busy'); done(k); }
    });
    return b;
  };
  for (const g of M.addGroups(kinds)) el.append(h('h3', { class: 'ly-tiles-cap' }, g.caption), h('div', { class: 'ly-tiles-row' }, ...[...g.kinds, ...(g.kinds.includes('all') ? ['paste'] : [])].map(tile)));
  if (full) el.prepend(h('p', { class: 'ly-empty' }, `${c.layers} masks is the most on one photo`));
  return el;
}
