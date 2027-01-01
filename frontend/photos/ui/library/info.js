// @ts-check
// A photo's info sheet (EDITOR-ARCHITECTURE.md §4.6, §6 "Metadata panel"): everything known of it (the shot, the file,
// where it is kept), a histogram of its tile (cheap: 64 levels of a 96-pixel copy), its title, caption and keywords to
// edit, its edit in a few words, the collections it is in. A photo whose original is missing says so and offers to
// take it out of the Library (recoverable, as any delete).
import * as store from '../../app/store.js';
import * as deps from './deps.js';
import * as cols from './collections.js';
import * as thumbs from './thumbs.js';
import { h, sheet, snack, bytes, icon, starRow } from './dom.js';
import { LABEL_INK, shutter } from './model.js';
import { index } from './screen.js';

/** @param {string} id */
export async function infoSheet(id) {
  const p = store.photos().find((x) => x.id === id);
  if (!p) return;
  const s = p.shot, m = p.meta, row = index.rows.get(id), missing = !!row?.missing;
  const kv = (/** @type {string} */ k, /** @type {string | number | undefined | null} */ v) => (v || v === 0 ? h('div.lib-kv', null, h('dt', null, k), h('dd', null, String(v))) : null);
  const when = (/** @type {number} */ t) => new Date(t).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const kind = p.kind === 'jpeg' ? 'JPEG' : p.kind === 'stack' ? 'Merged frames' : 'RAF';
  const hist = h('canvas.lib-hist', { width: '640', height: '144', 'aria-label': 'Histogram', role: 'img' });
  const title = /** @type {HTMLInputElement} */ (h('input.lib-input', { value: p.title || '', placeholder: 'Title', 'aria-label': 'Title', maxlength: '120' }));
  const caption = /** @type {HTMLTextAreaElement} */ (h('textarea.lib-input.lib-caption', { placeholder: 'Caption', 'aria-label': 'Caption', maxlength: '2000', rows: '2' }));
  caption.value = p.caption || '';
  const kws = h('div.lib-kws'), kwIn = /** @type {HTMLInputElement} */ (h('input.lib-input.lib-kw-in', { placeholder: 'Add a keyword', 'aria-label': 'Add a keyword', enterkeyhint: 'done', maxlength: '40' }));
  let keywords = [...(p.keywords || [])];
  const paintKws = () => kws.replaceChildren(...keywords.map((k) => h('button.lib-chip.on', { 'aria-label': `${k}: remove`, onclick: () => { keywords = keywords.filter((x) => x !== k); paintKws(); save(); } }, k, icon('x', 14))), kwIn);
  const save = () => store.update(id, { title: title.value.trim(), caption: caption.value.trim(), keywords }).catch((e) => snack(store.isFull(e) ? 'Not kept: this phone is out of space' : 'Not kept: try again'));
  kwIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); const k = kwIn.value.trim().replace(/,$/, ''); if (k && !keywords.includes(k)) { keywords = [...keywords, k]; save(); } kwIn.value = ''; paintKws(); kwIn.focus(); } });
  title.addEventListener('change', save); caption.addEventListener('change', save);
  paintKws();
  const edit = h('div.lib-edit-sum', null, p.edited ? 'Reading the edit…' : 'Not edited');
  const inCols = cols.list().filter((c) => c.kind === 'manual');
  const colRows = h('div.lib-tog-row', null, ...inCols.map((c) => {
    const on = cols.of(id).includes(c.id);
    return h(`button.lib-tog${on ? '.on' : ''}`, { 'aria-pressed': String(on), onclick: async (/** @type {Event} */ e) => { const b = /** @type {HTMLElement} */ (e.currentTarget), now = b.getAttribute('aria-pressed') === 'true'; await (now ? cols.take(c.id, [id]) : cols.add(c.id, [id])); b.setAttribute('aria-pressed', String(!now)); b.classList.toggle('on', !now); } }, c.name);
  }));
  // how it was shot, the four a photographer reads first; and only the marks it has
  const made = /** @type {[string, string, string?][]} */ ([['Aperture', s?.f ? `f/${+s.f.toFixed(1)}` : ''], ['Shutter', shutter(s?.time || 0)], ['ISO', s?.iso ? String(s.iso) : ''], ['Focal length', s?.mm ? String(Math.round(s.mm)) : '', ' mm']]).filter(([, v]) => v);
  const marks = [p.flag === 'pick' ? h('span', null, icon('pick', 20), 'Pick') : p.flag === 'reject' ? h('span', null, icon('reject', 20), 'Reject') : null, p.rating ? h('span', { role: 'img', 'aria-label': `${p.rating} star${p.rating > 1 ? 's' : ''}` }, starRow(p.rating, 18)) : null,
    p.label && p.label !== 'none' ? h('span.lib-info-label', null, h('i', { style: { background: LABEL_INK[p.label] } }), p.label) : null].filter(Boolean);
  const body = h('div.lib-info', null,
    missing ? h('div.lib-missing', { role: 'alert' }, icon('warn', 20), h('p', null, 'Its original is not on this phone any more. The tile and edit are kept, but it cannot be opened or exported.'),
      h('button.lib-btn.danger', { onclick: () => { sh.close(); import('./batch.js').then((b) => b.del([id])); } }, 'Remove from the Library')) : null,
    h('div.lib-shot', null,
      h('p.lib-shot-when', null, when(p.taken)),
      made.length ? h('dl.lib-shot-row', null, ...made.map(([k, v, small]) => h('div', null, h('dt', null, k), h('dd', null, v, small ? h('small', null, small) : null)))) : null,
      hist,
      s?.camera || m?.film ? h('p.lib-shot-with', null, h('b', null, s?.camera || '', s?.lens ? h('small', null, s.lens) : null), m?.film ? h('span', null, m.film) : null) : null),
    marks.length ? h('div.lib-info-marks', null, ...marks) : null,
    h('h3.lib-fsec-title', null, 'File'),
    h('dl.lib-kvs', null, kv('Name', p.name), kv('Kind', `${kind}, ${bytes(p.size)}`), kv('Pixels', m?.w && m?.h ? `${m.w} × ${m.h} (${((m.w * m.h) / 1e6).toFixed(1)} MP)` : ''), kv('Frame', m?.seq || ''), kv('Burst', row?.burst ? 'Yes, shot in a run' : ''),
      kv('Imported', when(p.added)), kv('From', p.source || ''), kv('Exported', p.exported ? when(p.exported) : ''), kv('Kept', missing ? 'Original missing' : 'Only on this phone')),
    h('h3.lib-fsec-title', null, 'Title and caption'), title, caption,
    h('h3.lib-fsec-title', null, 'Keywords'), kws,
    h('h3.lib-fsec-title', null, 'Edit'), edit,
    inCols.length ? h('h3.lib-fsec-title', null, 'In albums') : null, inCols.length ? colRows : null);
  const sh = sheet({ title: p.name.replace(/\.(raf|jpe?g)$/i, ''), label: `Info for ${p.name}`, body, foot: h('div.lib-row-end', null, h('button.lib-btn', { onclick: () => { sh.close(); deps.openPhoto(id); } }, 'Edit'), h('button.lib-btn.primary', { onclick: () => { save(); sh.close(); } }, 'Done')) });
  sh.el.classList.add('tall');
  if (p.edited) deps.editSummary(id).then((r) => { edit.textContent = r.lines.length ? `${r.lines.join(' · ')}${r.steps ? ` · ${r.steps} step${r.steps === 1 ? '' : 's'} of history` : ''}` : 'Edited'; }, () => { edit.textContent = 'Edited'; });
  histogram(hist, id, thumbs.verOf(p));
}
/** The tile's histogram: luminance filled, red, green and blue as lines. @param {HTMLCanvasElement} c @param {string} id @param {string} ver */
async function histogram(c, id, ver) {
  const bm = await thumbs.get(id, 96, ver);
  const g = c.getContext('2d');
  if (!bm || !g) return;
  const o = new OffscreenCanvas(96, 96), og = /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d', { willReadFrequently: true }));
  og.drawImage(bm, 0, 0, 96, 96);
  const d = og.getImageData(0, 0, 96, 96).data, bins = [new Uint32Array(64), new Uint32Array(64), new Uint32Array(64), new Uint32Array(64)];
  for (let i = 0; i < d.length; i += 4) { bins[0][d[i] >> 2]++; bins[1][d[i + 1] >> 2]++; bins[2][d[i + 2] >> 2]++; bins[3][(d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19) >> 10]++; }
  const top = Math.max(...bins.map((b) => Math.max(...b.subarray(1, 63)))) || 1, W = c.width, H = c.height;
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(242,239,232,0.22)'; g.beginPath(); g.moveTo(0, H);
  bins[3].forEach((v, i) => g.lineTo((i / 63) * W, H - Math.min(1, v / top) * (H - 2)));
  g.lineTo(W, H); g.fill();
  ['rgba(255,90,95,0.9)', 'rgba(90,210,120,0.9)', 'rgba(110,160,255,0.9)'].forEach((ink, k) => { g.strokeStyle = ink; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); bins[k].forEach((v, i) => { const x = (i / 63) * W, y = H - Math.min(1, v / top) * (H - 2); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); });
}
