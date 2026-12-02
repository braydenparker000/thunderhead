// @ts-check
// One recipe edited in place, over the Export screen (a `sub` layer: Back closes it, §3.3). The fields the
// catalogue's recipe holds are Settings' own recipe page (ui/settings/recipes.js `recipePage`), not a second editor;
// around it the export screen adds what that page does not have: every size mode (original, long or short edge,
// megapixels, percentage, fit within W × H) with never-upscale, the file-name template with its tokens and a live
// preview of the name, a subfolder and a suffix, and what today's engine writes for the format chosen. The rows of
// Settings' page these replace (its Size, File name and Bit depth) are left out of it (`omit`); its XMP sidecar row
// stays (the runner writes the sidecar beside each file, runner.js `sidecar`).
import { h, icon } from '../shell/dom.js';
import * as deps from './deps.js';
import { TOKENS, extraFor, withExtra, sizeOf, fileName, extOf, bytesOf, dims, mb } from './recipes.js';

/** @typedef {import('./recipes.js').Recipe} Recipe */
/** @typedef {import('./recipes.js').PhotoInfo} PhotoInfo */
const MODES = /** @type {[string, string][]} */ ([['full', 'Original'], ['long', 'Long edge'], ['short', 'Short edge'], ['mp', 'Megapixels'], ['pct', 'Percent'], ['fit', 'Fit in box']]);
const FILE_OK = /^(?=.*\S).{1,60}$/;   // what the catalogue keeps of a template (catalogue.js `normRecipe`: any text, and its {tokens})
const list = () => /** @type {Recipe[]} */ (deps.setting('export.recipes'));

/** Opens recipe `id` over `host`; `photo` names the preview. @param {string} id @param {HTMLElement | null} host @param {PhotoInfo | undefined} photo */
export function openEditor(id, host, photo) {
  if (!host || host.querySelector('.xp-edit')) return;
  const sample = photo || { id: 'x', name: 'DSCF0412.RAF', w: 7725, h: 5151, rating: 4, taken: '2026-11-09' };
  const bar = deps.topbar({ back: { label: 'Back to export', run: () => close() }, title: 'Recipe' });
  const preview = h('div', { class: 'xp-prev', 'aria-live': 'polite' }), sizeCard = h('div', { class: 'xp-card' }), nameCard = h('div', { class: 'xp-card' });
  const page = deps.recipePage(id, { omit: ['size', 'file', 'bits'] }), scroll = h('div', { class: 'xp-edit-body' },
    preview, h('h3', { class: 'ed-set-sub' }, 'Size'), sizeCard, page, h('h3', { class: 'ed-set-sub' }, 'File name and place'), nameCard);
  const panel = h('div', { class: 'xp-edit', role: 'dialog', 'aria-label': 'Edit recipe' }, bar.el, scroll);
  host.append(panel);
  let gone = false;
  const close = deps.overlay('sub', `recipe:${id}`, { onClose: () => { gone = true; stop(); stopX(); panel.classList.add('out'); setTimeout(() => panel.remove(), 260); } });

  const put = (/** @type {any} */ p) => deps.set('export.recipes', list().map((y) => (y.id === id ? withExtra(y, p, deps.extras()[id]) : y)));   // on the recipe itself
  const draw = () => {
    if (gone) return;
    const r = list().find((x) => x.id === id);
    if (!r) { close(); return; }
    const x = extraFor(r, deps.extras()[id]), s = sizeOf(r, x, sample.w, sample.h), mode = x.size ? x.size.mode : r.size.mode;
    bar.set({ title: r.name, sub: 'Recipe' });
    const name = fileName(r.file, { name: sample.name, date: sample.taken, seq: 1, recipe: r.name, rating: sample.rating, w: s.w, h: s.h }, x.suffix, extOf(r.format));
    preview.replaceChildren(h('span', { class: 'xp-cap' }, 'Makes'), h('b', { class: 'xp-prev-name' }, `${x.folder ? `${x.folder}/` : ''}${name}`),
      h('span', { class: 'xp-prev-line' }, `${dims(s)} · ${r.format === 'jpeg' ? `JPEG ${r.quality}` : r.format === 'png' ? 'PNG 8-bit' : 'TIFF 16-bit Deflate'} · ${r.space === 'srgb' ? 'sRGB' : 'Display P3'} · ≈ ${mb(bytesOf(/** @type {any} */ ({ ...s, format: r.format, quality: r.quality })))}`));
    if (!sizeCard.contains(document.activeElement)) drawSize(r, x, mode, s);
    if (!nameCard.contains(document.activeElement)) drawName(r, x);
  };
  /** @param {Recipe} r @param {import('./recipes.js').Extra} x @param {string} mode @param {{ w: number, h: number, scale: number }} s */
  const drawSize = (r, x, mode, s) => {
    const putR = (/** @type {any} */ size) => put({ size });
    const putX = (/** @type {any} */ p) => put(p);
    const pick = (/** @type {string} */ m) => putR(m === 'pct' ? { mode: 'pct', value: 50 } : m === 'fit' ? { mode: 'fit', value: 0, w: 2048, h: 2048 } : { mode: m, value: m === 'mp' ? 12 : m === 'full' ? 0 : 2048 });
    const field = (/** @type {string} */ label, /** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {string} */ unit, /** @type {(n: number) => void} */ put) => {
      const inp = h('input', { type: 'number', inputmode: 'numeric', class: 'ed-num xp-num-in', value: v, min: lo, max: hi, 'aria-label': label });
      inp.addEventListener('change', () => { const n = Math.round(Number(inp.value)); if (Number.isFinite(n)) put(Math.min(hi, Math.max(lo, n))); inp.blur(); });
      return h('label', { class: 'xp-field' }, h('span', { class: 'xp-cap' }, label), h('span', { class: 'xp-in' }, inp, unit ? h('span', { class: 'xp-unit' }, unit) : null));
    };
    const fs = x.size;
    const fields = mode === 'long' || mode === 'short' ? [field(mode === 'long' ? 'Long edge' : 'Short edge', r.size.value, 64, 7725, 'px', (n) => putR({ mode, value: n }))]
      : mode === 'mp' ? [field('Megapixels', r.size.value, 1, 40, 'MP', (n) => putR({ mode, value: n }))]
        : fs?.mode === 'pct' ? [field('Percent', fs.value, 1, 400, '%', (n) => putR({ mode: 'pct', value: n }))]
          : fs?.mode === 'fit' ? [field('Width', fs.w, 16, 20000, 'px', (n) => putR({ mode: 'fit', value: 0, w: n, h: fs.h })), h('span', { class: 'xp-times' }, '×'), field('Height', fs.h, 16, 20000, 'px', (n) => putR({ mode: 'fit', value: 0, w: fs.w, h: n }))] : [];
    const up = deps.toggle(`xp-up-${id}`, !x.upscale, (v) => putX({ upscale: !v }), 'Never upscale');
    sizeCard.replaceChildren(
      h('div', { class: 'xp-modes', role: 'radiogroup', 'aria-label': 'Size' }, ...MODES.map(([m, t]) => h('button', { type: 'button', role: 'radio', class: 'xp-mode', 'aria-checked': String(m === mode), onclick: () => pick(m) }, t))),
      fields.length ? h('div', { class: 'xp-fields' }, ...fields) : '',
      h('div', { class: 'xp-row' }, h('div', { class: 'xp-row-t' }, h('b', {}, 'Never upscale'), h('span', {}, s.scale > 1 ? `Makes ${Math.round(s.scale * 100)} % of ${sample.name.replace(/\.\w+$/, '')}` : 'A photo smaller than asked stays its own size.')), up),
      h('p', { class: 'xp-sub' }, `${sample.name.replace(/\.\w+$/, '')}: ${sample.w} × ${sample.h} → ${dims(s)}${mode === 'fit' ? ' (fits the box; nothing is cropped)' : ''}`),
      r.format !== 'jpeg' ? h('p', { class: 'xp-note' }, icon('info', 16), h('span', {}, r.format === 'png' ? 'PNG is written 8-bit (16-bit PNG is not made yet).' : 'TIFF is written 16-bit, losslessly compressed with Deflate (8-bit and other compressions are not made yet).')) : '');
  };
  /** @param {Recipe} r @param {import('./recipes.js').Extra} x */
  const drawName = (r, x) => {
    const tpl = h('input', { type: 'text', class: 'ed-text xp-tpl', value: r.file, maxlength: 60, 'aria-label': 'File name template', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', enterkeyhint: 'done' });
    const live = h('p', { class: 'xp-live' }), err = h('p', { class: 'xp-err', role: 'alert' });
    const show = () => {
      const ok = FILE_OK.test(tpl.value), s = sizeOf(r, x, sample.w, sample.h);
      live.textContent = fileName(ok ? tpl.value : r.file, { name: sample.name, date: sample.taken, seq: 1, recipe: r.name, rating: sample.rating, w: s.w, h: s.h }, x.suffix, extOf(r.format));
      err.textContent = ok ? '' : 'Up to 60 characters of text and {tokens}.';
    };
    tpl.addEventListener('input', show);
    tpl.addEventListener('change', () => { if (FILE_OK.test(tpl.value)) deps.set('export.recipes', list().map((y) => (y.id === id ? { ...y, file: tpl.value } : y))); });
    const chips = TOKENS.map(([t, what]) => h('button', { type: 'button', class: 'xp-chip', 'aria-label': `Add ${what}`, onclick: () => {
      const at = tpl.selectionStart ?? tpl.value.length; tpl.value = (tpl.value.slice(0, at) + t + tpl.value.slice(tpl.selectionEnd ?? at)).slice(0, 60); show(); tpl.dispatchEvent(new Event('change')); } }, t));
    const text = (/** @type {string} */ label, /** @type {string} */ v, /** @type {string} */ hint, /** @type {(s: string) => void} */ put) => {
      const inp = h('input', { type: 'text', class: 'ed-text', value: v, maxlength: 32, placeholder: hint, 'aria-label': label, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
      inp.addEventListener('change', () => put(inp.value));
      return h('label', { class: 'xp-field wide' }, h('span', { class: 'xp-cap' }, label), inp);
    };
    nameCard.replaceChildren(
      h('label', { class: 'xp-field wide' }, h('span', { class: 'xp-cap' }, 'Template'), tpl), live, err,
      h('div', { class: 'xp-tokens', role: 'group', 'aria-label': 'Tokens' }, ...chips),
      h('div', { class: 'xp-fields' }, text('Suffix', x.suffix, 'none', (v) => put({ suffix: v })), text('Subfolder', x.folder, 'none', (v) => put({ folder: v }))),
      h('p', { class: 'xp-sub' }, deps.canPickFolder() ? 'The subfolder is made when you save to a folder; Downloads takes the files as they are.' : 'This browser saves to Downloads, which has no subfolders.'));
    show();
  };
  const stop = deps.watch('export.recipes', draw), stopX = deps.watch('export.extra', draw);
  draw();
  requestAnimationFrame(() => panel.classList.add('in'));
}
