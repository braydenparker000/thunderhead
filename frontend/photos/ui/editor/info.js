// @ts-check
// The info sheet (docs/design/EDITOR-ARCHITECTURE.md §4.4 "Info", §6 "Metadata panel"): shutter, aperture and ISO large, then the
// camera, the lens, the file, the camera's own recipe, and the edit in a list: every control moved from where it starts, with its value.
import { h } from '../controls/h.js';
import * as deps from './deps.js';
import { pop, row } from './pop.js';
import { TAB_INFO } from './sheet.js';

/** What was set, large: as many as are known, side by side. @param {[string, string][]} cells */
const big = (cells) => { const got = cells.filter(([, v]) => v); return got.length ? h('dl', { class: 't2-big' }, ...got.map(([k, v]) => h('div', {}, h('dd', {}, v), h('dt', {}, k)))) : null; };
/** A name on the left, what it is at the right, a line between. @param {[string, string][]} rows */
const list = (rows) => h('dl', { class: 't2-dl' }, ...rows.filter(([, v]) => v).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
const MB = (/** @type {number} */ n) => (n > 0 ? `${(n / 1e6).toFixed(1)} MB` : '');
/** The edit as a list: the moved controls by tab. */
export function editSummary() {
  const d = deps.doc(), out = /** @type {[string, string, string][]} */ ([]);
  for (const c of deps.CONTROLS) {
    if (c.type !== 'range' || !d.renders(c.path) || !d.edited(c.path)) continue;
    out.push([TAB_INFO[c.tab]?.title || c.tab, c.section === c.label ? c.label : `${c.section} · ${c.label}`, c.format(Number(d.get(c.path)))]);
  }
  for (const ch of ['rgb', 'luma', 'r', 'g', 'b']) if (d.edited(`curves.${ch}`)) out.push(['Light', `Curve · ${ch === 'rgb' ? 'RGB' : ch === 'luma' ? 'Luma' : ch.toUpperCase()}`, `${(d.get(`curves.${ch}`) || []).length} points`]);
  const mode = String(d.get('wb.mode')); if (mode !== 'shot') out.push(['Color', 'White balance', deps.WB_NAMES[mode] || mode]);
  return out;
}

/** @param {{ openKeys?: () => void }} [o] */
export function openInfo(o = {}) {
  pop({
    title: 'Info',
    body: (el, close) => {
      const p = deps.photo(), s = p?.shot || {}, rec = p?.record || {};
      const t = Number(s.time) || 0, speed = !t ? '' : t >= 0.4 ? `${+t.toFixed(1)} s` : `1/${Math.round(1 / t)}`;
      const kind = p?.kind === 'jpeg' ? 'JPEG' : p?.kind === 'stack' ? 'RAW Stack (.stk)' : 'RAF (Fujifilm)';
      const mode = String(deps.doc().get('wb.mode')), kelvin = Number(deps.doc().get('wb.temp')), px = rec.w && rec.h ? `${rec.w} × ${rec.h}` : '';
      el.append(...[
        big([['Shutter', speed], ['Aperture', s.f ? `f/${+Number(s.f).toFixed(1)}` : ''], ['ISO', s.iso ? String(s.iso) : '']]),
        list([
          ['Camera', [s.make, s.camera || s.model].filter(Boolean).join(' ')], ['Lens', s.lens || ''], ['Length', s.mm ? `${Math.round(s.mm)} mm` : ''],
          ['White balance', p?.kind === 'jpeg' || !kelvin ? '' : `${mode === 'shot' ? 'As shot' : deps.WB_NAMES[mode] || mode}, ${Math.round(kelvin).toLocaleString('en-US')} K`],
          ['Taken', s.date || rec.taken ? new Date(s.date || rec.taken).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''],
          ['File', [p?.name || '', MB(Number(rec.size) || 0)].filter(Boolean).join(', ')], ['Kind', kind], ['Pixels', px],
        ]),
      ].filter((x) => x !== null));
      const fuji = deps.fuji(), rf = deps.fujiFacts(fuji);
      if (fuji && rf.length) {
        el.append(h('h3', { class: 't2-find-cap' }, 'In the camera'), list(rf.map(([k, v]) => [k, v])),
          row({ label: 'Match the camera’s recipe', line: fuji.filmSimulation || '', icon: 'film-strip', run: () => { close(); void deps.matchCameraRecipe(); } }));
      }
      const sum = editSummary();
      if (sum.length) el.append(h('h3', { class: 't2-find-cap' }, `${sum.length} changed`), list(sum.map(([, what, v]) => [what, v])));
      if (o.openKeys && matchMedia('(any-pointer: fine)').matches) el.append(row({ label: 'Keyboard shortcuts', icon: 'keyboard', run: () => { close(); o.openKeys?.(); } }));   // (named where there may be keys)
    },
  });
}
