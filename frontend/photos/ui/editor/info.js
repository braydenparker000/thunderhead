// @ts-check
// The info sheet (docs/design/EDITOR-ARCHITECTURE.md §4.4 "Info", §6 "Metadata panel"): the photo's histogram, how it was
// shot (camera, lens, focal length, aperture, shutter, ISO, date), the file (name, kind, size, pixels), and the edit in a list: every control moved from where it starts, by tab, with its value.
import { h } from '../controls/h.js';
import * as deps from './deps.js';
import { pop, row } from './pop.js';
import { TAB_INFO } from './sheet.js';

/** A histogram drawn into a canvas: R, G, B over each other (screen blend). @param {HTMLCanvasElement} c @param {{ r: ArrayLike<number>, g: ArrayLike<number>, b: ArrayLike<number> } | null} hg */
export function drawHistogram(c, hg) {
  const g = c.getContext('2d'), W = c.width, H = c.height;
  if (!g) return;
  g.clearRect(0, 0, W, H);
  if (!hg) return;
  let top = 1;
  for (const ch of [hg.r, hg.g, hg.b]) for (let i = 3; i < 253; i++) top = Math.max(top, ch[i]);
  g.globalCompositeOperation = 'screen';
  for (const [ch, col] of /** @type {[ArrayLike<number>, string][]} */ ([[hg.r, 'rgba(255,80,80,0.75)'], [hg.g, 'rgba(80,220,120,0.75)'], [hg.b, 'rgba(90,140,255,0.75)']])) {
    g.fillStyle = col; g.beginPath(); g.moveTo(0, H);
    for (let i = 0; i < 256; i++) g.lineTo((i / 255) * W, H - Math.min(1, ch[i] / top) * (H - 2));
    g.lineTo(W, H); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
}
/** What was set, as a camera's own screen lays it out: each name over its value, four across (`wide`: two). @param {[string, string, boolean?][]} cells */
const tiles = (cells) => h('dl', { class: 't2-q' }, ...cells.filter(([, v]) => v).map(([k, v, wide]) => h('div', { class: `t2-q-c${wide || v.length > 9 ? ' two' : ''}` }, h('dt', {}, k), h('dd', {}, v))));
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
      const c = h('canvas', { class: 't2-info-hist', width: '640', height: '160', 'aria-label': 'Histogram of the photo as edited' });
      el.append(c);
      void deps.engine.histogram().then((hg) => drawHistogram(c, hg));
      const t = Number(s.time) || 0, speed = !t ? '' : t >= 0.4 ? `${+t.toFixed(1)} s` : `1/${Math.round(1 / t)}`;
      const kind = p?.kind === 'jpeg' ? 'JPEG' : p?.kind === 'stack' ? 'RAW Stack (.stk)' : 'RAF (Fujifilm)';
      el.append(tiles([
        ['Aperture', s.f ? `f/${+Number(s.f).toFixed(1)}` : ''], ['Shutter', speed], ['ISO', s.iso ? String(s.iso) : ''], ['Length', s.mm ? `${Math.round(s.mm)} mm` : ''],
        ['Camera', [s.make, s.camera || s.model].filter(Boolean).join(' '), true], ['Lens', s.lens || '', true],
        ['Taken', s.date || rec.taken ? new Date(s.date || rec.taken).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '', true], ['File', p?.name || '', true], ['Kind', kind, true], ['Size', MB(Number(rec.size) || 0), true],
      ]));
      const fuji = deps.fuji(), rf = deps.fujiFacts(fuji);
      if (fuji && rf.length) {
        el.append(
          h('h3', { class: 't2-cap' }, 'In-camera recipe'),
          tiles(rf),
          row({ label: 'Match camera recipe', line: `${fuji.filmSimulation || 'Fujifilm'} · apply tone, color, grain & WB`, icon: 'sliders-horizontal', run: () => { close(); void deps.matchCameraRecipe(); } }),
        );
      }
      const sum = editSummary();
      if (sum.length) el.append(h('h3', { class: 't2-cap' }, `Changed ${sum.length}`), h('dl', { class: 't2-facts' }, ...sum.flatMap(([tab, what, v]) => [h('dt', {}, `${tab} · ${what}`), h('dd', {}, v)])));
      if (o.openKeys) el.append(row({ label: 'Keyboard shortcuts', icon: 'keyboard', run: () => { close(); o.openKeys?.(); } }));
    },
  });
}
