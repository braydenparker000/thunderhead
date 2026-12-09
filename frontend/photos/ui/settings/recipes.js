// @ts-check
// Export recipes (docs/design/EDITOR-ARCHITECTURE.md §5.2): the list (turn several on at once; edit, duplicate, delete,
// move up or down) and one recipe's page. Each change is one `set('export.recipes', list)`, checked whole by
// app/settings.js (catalogue.js `normRecipe`), so a recipe is never kept half made.
import { h, icon } from '../shell/dom.js';
import { confirmSheet } from '../shell/sheet.js';
import { go } from '../../app/router.js';
import { setting, set, watch } from '../../app/settings.js';
import { RECIPE, normRecipe, recipeLine } from './catalogue.js';
import { toggle, segmented, picker } from './rows.js';

/** @typedef {import('./catalogue.js').Recipe} Recipe */
const list = () => /** @type {Recipe[]} */ (setting('export.recipes'));
const save = (/** @type {Recipe[]} */ l) => set('export.recipes', l);

/** The list of recipes, kept drawn as it changes. @returns {HTMLElement} */
export function recipeList() {
  const el = h('div', { class: 'ed-recipes' });
  const draw = () => {
    const l = list();
    el.replaceChildren(...l.map((r, i) => {
      const name = h('div', { class: 'ed-recipe-name' }, r.name), line = h('div', { class: 'ed-recipe-line' }, recipeLine(r));
      const sw = toggle(`recipe-on-${r.id}`, r.on, (on) => save(l.map((x) => (x.id === r.id ? { ...x, on } : x))), `Export with ${r.name}`);
      const edit = h('button', { type: 'button', class: 'ed-recipe-main', 'aria-label': `Edit ${r.name}` }, name, line, icon('caret-right', 18));
      edit.addEventListener('click', () => go({ screen: 'settings', page: `recipe:${r.id}` }));
      const keys = h('div', { class: 'ed-recipe-keys' },
        mini('Move up', 'arrow-up', i === 0, () => save(swap(l, i, i - 1))),
        mini('Move down', 'arrow-down', i === l.length - 1, () => save(swap(l, i, i + 1))),
        mini('Duplicate', 'copy', l.length >= 24, () => save([...l.slice(0, i + 1), normRecipe({ ...r, id: `${r.id.slice(0, 30)}-${Date.now().toString(36).slice(-4)}`, name: `${r.name} copy`.slice(0, 40), on: false }, i + 1), ...l.slice(i + 1)])),
        mini('Delete', 'trash', false, async () => { if (await confirmSheet({ id: 'delete-recipe', title: `Delete ${r.name}?`, line: 'The recipe goes. Photos already exported stay.', yes: 'Delete', danger: true })) save(l.filter((x) => x.id !== r.id)); }));
      return h('div', { class: 'ed-recipe', dataset: { id: r.id } }, h('div', { class: 'ed-recipe-top' }, edit, sw), keys);
    }));
    const add = h('button', { type: 'button', class: 'ed-link-btn', disabled: l.length >= 24 }, icon('plus', 18), h('span', {}, 'Add a recipe'));
    add.addEventListener('click', async () => {
      const r = normRecipe({ id: `r${Date.now().toString(36)}`, name: `Recipe ${l.length + 1}`, on: false }, l.length);
      await save([...l, r]);
      go({ screen: 'settings', page: `recipe:${r.id}` });
    });
    if (!l.length) el.append(h('p', { class: 'ed-set-help ed-empty' }, 'No recipes. Add one to export with it.'));
    el.append(add);
  };
  draw();
  const stop = watch('export.recipes', () => { if (!el.isConnected) stop(); else draw(); });
  return el;
}
/** @param {Recipe[]} l @param {number} a @param {number} b */
const swap = (l, a, b) => { const c = l.slice(); [c[a], c[b]] = [c[b], c[a]]; return c; };
/** @param {string} label @param {string} ic @param {boolean} off @param {() => void} run */
function mini(label, ic, off, run) {
  const b = h('button', { type: 'button', class: 'ed-key ed-key-icon', 'aria-label': label, disabled: off }, icon(ic, 18));
  b.addEventListener('click', run);
  return b;
}

/** One recipe's page: every field of the schema, but the rows whose key is in `o.omit` ('size', 'file', 'xmp'). A recipe
 * gone (deleted elsewhere) says so. @param {string} id @param {{ omit?: string[] }} [o] */
export function recipePage(id, o = {}) {
  const shows = (/** @type {string} */ k) => !o.omit?.includes(k);
  const el = h('div', { class: 'ed-set-group' });
  const draw = () => {
    const l = list(), r = l.find((x) => x.id === id);
    if (!r) { el.replaceChildren(h('p', { class: 'ed-set-help ed-empty' }, 'This recipe is not there any more.')); return; }
    const put = (/** @type {Partial<Recipe>} */ p) => save(l.map((x) => (x.id === id ? normRecipe({ ...x, ...p }) : x)));
    const field = (/** @type {string} */ name, /** @type {Node} */ control, help = '') => h('div', { class: 'ed-set-row stack' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, name), help ? h('p', { class: 'ed-set-help' }, help) : null), control);
    const choose = (/** @type {string} */ name, /** @type {any[][]} */ opts, /** @type {any} */ now, /** @type {(v: any) => void} */ pick) => {
      if (opts.length <= 3) return field(name, segmented(name, /** @type {[any, string][]} */ (opts), now, pick));
      const b = h('button', { type: 'button', class: 'ed-set-value', 'aria-haspopup': 'dialog', 'aria-label': `${name}: ${opts.find(([v]) => v === now)?.[1]}` }, h('span', {}, String(opts.find(([v]) => v === now)?.[1] ?? now)), icon('caret-right', 18));
      b.addEventListener('click', () => picker(name, /** @type {[any, string][]} */ (opts), now, pick));
      return h('div', { class: 'ed-set-row' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, name)), b);
    };
    const nameIn = h('input', { type: 'text', class: 'ed-text', value: r.name, maxlength: 40, 'aria-label': 'Name', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done' });
    nameIn.addEventListener('change', () => put({ name: nameIn.value }));
    const q = h('input', { type: 'range', class: 'ed-range', min: 1, max: 100, step: 1, value: r.quality, 'aria-label': 'Quality' }), qOut = h('output', { class: 'ed-set-out' }, String(r.quality));
    q.style.setProperty('--fill', `${r.quality}%`);
    q.addEventListener('input', () => { qOut.textContent = q.value; q.style.setProperty('--fill', `${q.value}%`); });
    q.addEventListener('change', () => put({ quality: Number(q.value) }));
    const sizeIn = h('input', { type: 'number', inputmode: 'numeric', class: 'ed-num', value: r.size.value, min: r.size.mode === 'mp' ? 1 : 64, max: r.size.mode === 'mp' ? 40 : 7725, 'aria-label': r.size.mode === 'mp' ? 'Megapixels' : 'Pixels' });
    sizeIn.addEventListener('change', () => put({ size: { mode: r.size.mode, value: Number(sizeIn.value) } }));
    const wm = r.watermark || { text: '', pos: 'br', opacity: 60, scale: 3 };
    const wmText = h('input', { type: 'text', class: 'ed-text', value: wm.text || '', maxlength: 80, placeholder: 'None (e.g. © Name)', 'aria-label': 'Watermark text', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done' });
    wmText.addEventListener('change', () => { const t = wmText.value.trim(); put({ watermark: t ? { ...wm, text: t } : undefined }); });
    const wmOp = h('input', { type: 'range', class: 'ed-range', min: 10, max: 100, step: 5, value: wm.opacity ?? 60, 'aria-label': 'Watermark opacity' }), wmOpOut = h('output', { class: 'ed-set-out' }, `${wm.opacity ?? 60}%`);
    wmOp.style.setProperty('--fill', `${((wm.opacity ?? 60) - 10) / 0.9}%`);
    wmOp.addEventListener('input', () => { wmOpOut.textContent = `${wmOp.value}%`; wmOp.style.setProperty('--fill', `${(Number(wmOp.value) - 10) / 0.9}%`); });
    wmOp.addEventListener('change', () => { if (wm.text) put({ watermark: { ...wm, opacity: Number(wmOp.value) } }); });
    const hdrVal = r.hdr === true ? 'on' : r.hdr === false ? 'off' : 'default';
    const del = h('button', { type: 'button', class: 'ed-btn ed-danger-text' }, 'Delete this recipe');
    del.addEventListener('click', async () => { if (await confirmSheet({ id: 'delete-recipe', title: `Delete ${r.name}?`, line: 'The recipe goes. Photos already exported stay.', yes: 'Delete', danger: true })) { await save(l.filter((x) => x.id !== id)); history.back(); } });
    el.replaceChildren(
      h('div', { class: 'ed-set-card' },
        field('Name', nameIn),
        h('div', { class: 'ed-set-row' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, 'Export with this recipe'), h('p', { class: 'ed-set-help' }, 'On recipes all run when you export.')), toggle(`r-on-${id}`, r.on, (on) => put({ on }), 'Export with this recipe'))),
      h('h3', { class: 'ed-set-sub' }, 'File'),
      h('div', { class: 'ed-set-card' },
        choose('Format', RECIPE.format, r.format, (v) => put({ format: v })),
        r.format === 'jpeg' ? h('div', { class: 'ed-set-row stack' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, 'Quality', qOut)), q) : null,
        r.format === 'png' ? choose('Bit depth', RECIPE.depth, r.depth, (v) => put({ depth: v })) : null,
        r.format === 'jpeg' ? choose('Ultra HDR', [['default', 'Default'], ['on', 'On'], ['off', 'Off']], hdrVal, (v) => put({ hdr: v === 'default' ? undefined : v === 'on' })) : null,
        choose('Colour space', RECIPE.space, r.space, (v) => put({ space: v })),
        shows('file') ? choose('File name', RECIPE.file, r.file, (v) => put({ file: v })) : null),
      h('h3', { class: 'ed-set-sub' }, shows('size') ? 'Size and sharpening' : 'Sharpening'),
      h('div', { class: 'ed-set-card' },
        shows('size') ? choose('Size', RECIPE.sizeMode, r.size.mode, (v) => put({ size: { mode: v, value: v === 'mp' ? 12 : 2048 } })) : null,
        !shows('size') || r.size.mode === 'full' ? null : field(r.size.mode === 'mp' ? 'Megapixels' : 'Pixels', sizeIn),
        choose('Sharpen for', RECIPE.sharpenFor, r.sharpen.for === 'glossy' ? 'matte' : r.sharpen.for, (v) => put({ sharpen: { ...r.sharpen, for: v } })),
        r.sharpen.for === 'none' ? null : choose('Amount', RECIPE.sharpenAmount, r.sharpen.amount, (v) => put({ sharpen: { ...r.sharpen, amount: v } }))),
      h('h3', { class: 'ed-set-sub' }, 'Metadata & watermark'),
      h('div', { class: 'ed-set-card' },
        choose('Include', RECIPE.metadata, r.metadata, (v) => put({ metadata: v })),
        h('div', { class: 'ed-set-row' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, 'Location')), toggle(`r-loc-${id}`, r.location, (v) => put({ location: v }), 'Location')),
        shows('xmp') ? h('div', { class: 'ed-set-row' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, 'XMP sidecar'), h('p', { class: 'ed-set-help' }, 'The edit as a file beside the photo, for other editors.')), toggle(`r-xmp-${id}`, r.sidecar, (v) => put({ sidecar: v }), 'XMP sidecar')) : null,
        field('Watermark', wmText, 'Subtle translucent text stamped onto exported files.'),
        wm.text ? choose('Position', RECIPE.watermarkPos, wm.pos || 'br', (v) => put({ watermark: { ...wm, pos: v } })) : null,
        wm.text ? h('div', { class: 'ed-set-row stack' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, 'Opacity', wmOpOut)), wmOp) : null),
      h('div', { class: 'ed-set-foot' }, del));
  };
  draw();
  const stop = watch('export.recipes', () => { if (!el.isConnected) stop(); else if (!el.contains(document.activeElement) || document.activeElement?.getAttribute('role') === 'switch' || document.activeElement?.getAttribute('role') === 'radio') draw(); });
  return el;
}
