// @ts-check
// Find a tool (the key beside Edit's tabs, and / on a keyboard): every control, section and action of the editor, by its name or by
// what people call it ("fade", "crooked", "teal"). A tap goes there with the control in hand; one that has been moved says
// its value. With nothing typed it lists them all, tab by tab, after what was last looked for.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';
import { sign, signOf } from '../controls/signs.js';
import * as deps from './deps.js';
import { pop } from './pop.js';
import { TAB_INFO, toolEvents, toolOf } from './sheet.js';
import { active, setActive } from '../tools/kit.js';

/** What can be found: `path` a control, `section` a part of a tab, `run` something done at once.
 * @typedef {{ id: string, name: string, where: string, tab?: string, section?: string, path?: string, icon?: string, run?: () => void, words: string }} Found */

/** Where a control lives: its tab, and the section that opens for it (none: the strip has it). In order, the first that fits. */
const PLACES = /** @type {[RegExp, string, string][]} */ ([
  [/^light\.(tonemap|agx)/, 'light', 'exposure'], [/^light\./, 'light', ''], [/^presence\.(texture|clarity|dehaze)/, 'light', ''], [/^levels\./, 'light', 'levels'],
  [/^wb\.mode/, 'color', 'wb'], [/^wb\./, 'color', ''], [/^presence\./, 'color', ''], [/^color\.chrome/, 'color', ''], [/^color\.mixer/, 'color', 'mixer'], [/^color\.bw/, 'color', 'bw'],
  [/^color\.grading/, 'color', 'grading'], [/^color\.calibration/, 'color', 'calibration'], [/^color\.skin/, 'color', 'skin'],
  [/^detail\./, 'detail', ''], [/^effects\./, 'effects', ''], [/^optics\./, 'optics', ''],
  [/^geometry\.(vertical|horizontal|scale|keystone)/, 'crop', 'keystone'], [/^geometry\.angle/, 'crop', 'straighten'], [/^geometry\.aspect/, 'crop', 'aspect'], [/^geometry\./, 'crop', 'rotate'], [/^look\.lut/, 'looks', 'luts'], [/^look\./, 'looks', 'profiles'],
]);
/** What people call it, by what the name starts with. */
const ALSO = /** @type {[RegExp, string][]} */ ([
  [/exposure/, 'light bright dark ev stops'], [/brightness/, 'light lighten darken'], [/contrast/, 'punch pop flat'], [/highlights$/, 'sky bright recover blown'], [/shadows$/, 'dark lift open'],
  [/whites/, 'white point'], [/blacks/, 'black point fade matte'], [/texture/, 'detail crisp skin smooth'], [/clarity/, 'punch local contrast midtone soft'], [/dehaze/, 'haze fog mist sky'],
  [/wb\.temp/, 'warm cool kelvin white balance temperature blue yellow'], [/wb\.tint/, 'green magenta white balance'], [/vibrance|saturation$/, 'colour color vivid intense'], [/chrome/, 'fuji deep colour'],
  [/sharpen/, 'sharp crisp focus'], [/noise/, 'grain iso denoise clean supercell'], [/vignette/, 'corners edges dark'], [/grain/, 'film noise texture'], [/halation/, 'film glow red'], [/bloom/, 'glow soft mist'],
  [/distortion/, 'lens bend straight'], [/vignetting/, 'lens corners'], [/defringe|optics\.ca/, 'purple green fringe edges aberration'], [/geometry\.angle/, 'rotate level crooked horizon tilt'], [/geometry\.(vertical|horizontal)/, 'buildings perspective upright keystone'],
  [/mixer/, 'hsl colour teal orange skin'], [/grading/, 'wheels split tone teal orange shadows highlights'], [/levels/, 'black white point histogram'], [/curves/, 'tone curve rgb fade matte s-curve'], [/bw/, 'black and white mono monochrome acros'],
  [/calibration/, 'primaries red green blue'], [/skin/, 'face people'], [/ranges/, 'select one colour'], [/profiles/, 'film simulation provia velvia classic chrome roll'], [/recipes/, 'fuji film simulation'], [/styles/, 'preset look filter'], [/luts/, 'cube film look'],
  [/aspect/, 'crop ratio square 16:9 4:5'], [/rotate|flip|quarter/, 'turn mirror'], [/spot/, 'dust remove clone heal blemish'],
]);
const RECENT = 't2.find';
const recent = () => { try { return /** @type {string[]} */ (JSON.parse(localStorage.getItem(RECENT) || '[]')); } catch { return []; } };
const plain = (/** @type {string} */ s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/colour/g, 'color').replace(/\bgrey/g, 'gray');
/** A control's name on its own: its section said first where the name alone is another's too (Grain: Amount). @param {string} path @param {string} label */
function named(path, label) {
  if (path.startsWith('optics.defringe')) return label.replace(/^(Purple|Green) /, '$1 fringe ');
  const m = /^effects\.(\w+)\.(\w+)/.exec(path) || /^(?:color|detail)\.(mixer|bw\.mix|grading|sharpen|noise)\.(\w+)(?:\.(\w))?/.exec(path);
  if (!m) return label;
  const cap = (/** @type {string} */ s) => s[0].toUpperCase() + s.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase();
  if (m[1] === 'mixer') return `${cap(m[2])} ${{ h: 'hue', s: 'saturation', l: 'lightness' }[m[3]] || label}`;
  if (m[1] === 'bw.mix') return `${cap(m[2])} in black & white`;
  if (m[1] === 'grading') return m[3] ? `${cap(m[2])} ${{ h: 'hue', s: 'saturation', l: 'lightness' }[m[3]] || label}` : `Grading ${label.toLowerCase()}`;
  if (m[1] === 'sharpen') return m[2] === 'amount' ? 'Sharpening' : `Sharpening ${label.toLowerCase()}`;
  if (m[1] === 'noise') return /noise/i.test(label) ? label : `${label} noise`;
  return m[2] === 'amount' ? cap(m[1]) : `${cap(m[1])} ${label.toLowerCase()}`;
}

/** Everything there is for the open photo. @param {Found[]} more the screen's own actions @returns {Found[]} */
function everything(more) {
  const out = /** @type {Found[]} */ ([...more]), also = (/** @type {string} */ k) => ALSO.filter(([re]) => re.test(k)).map(([, w]) => w).join(' ');
  for (const tab of Object.keys(TAB_INFO)) for (const f of toolOf(tab)?.finds?.() || []) out.push({ where: TAB_INFO[tab].title, ...f });
  for (const tab of Object.keys(TAB_INFO)) for (const s of toolOf(tab)?.sections || []) {
    if (tab === 'looks' ? s.id === 'find' || (s.id === 'profiles' || s.id === 'recipes') && deps.photo()?.kind === 'jpeg' : s.hidden?.() || s.bare || /^(exposure|presence|find|sharpen|noise|enhance|detail-more|vignette|grain|halation|bloom|lens|defringe)$/.test(s.id)) continue;   // (the strip has these whole)
    out.push({ id: `${tab}/${s.id}`, name: s.title, where: TAB_INFO[tab].title, tab, section: s.id, icon: SECTION_ICON[s.id] || TAB_INFO[tab].icon, words: also(s.id) });
  }
  const seen = new Set(out.map((f) => f.name));
  for (const c of deps.CONTROLS) {
    if (c.local && /^(layer|item|range)\./.test(c.id) || !deps.renders(c.id) || c.type === 'text') continue;
    const at = PLACES.find(([re]) => re.test(c.id));
    if (!at || !toolOf(at[1])?.sections.some((s) => !s.hidden?.())) continue;
    const name = named(c.id, c.label);
    if (seen.has(name) && c.type !== 'range') continue;
    seen.add(name);
    out.push({ id: c.id, name, where: TAB_INFO[at[1]].title, tab: at[1], section: at[2], path: c.id, icon: c.id.startsWith('color.bw.mix') ? 'circle-half' : c.type === 'range' ? '' : TAB_INFO[at[1]].icon, words: also(c.id) });
  }
  return out;
}
const SECTION_ICON = /** @type {Record<string, string>} */ ({ curves: 'curve', levels: 'levels', wb: 'eyedropper', mixer: 'mixer', bw: 'bw', grading: 'wheels', ranges: 'ranges', skin: 'skin', calibration: 'calibration', keystone: 'upright', frame: 'grid', profiles: 'film-strip', styles: 'cassette', luts: 'grid', recipes: 'cassette' });

/** How well `f` answers the words typed: 0 not at all, more is better. @param {Found} f @param {string[]} ws */
export function score(f, ws) {
  const n = plain(f.name), w = plain(`${f.where} ${f.words}`).split(/\s+/);
  let sum = 0;
  for (const q of ws) {
    const s = n.startsWith(q) ? 8 : n.split(/[\s&-]+/).some((x) => x.startsWith(q)) ? 5 : n.includes(q) && q.length > 2 ? 3 : w.some((x) => x.startsWith(q)) ? 2 : 0;
    if (!s) return 0;
    sum += s;
  }
  return sum - n.length / 100;
}

/** Goes to what was found. @param {Found} f */
function go(f) {
  try { localStorage.setItem(RECENT, JSON.stringify([f.id, ...recent().filter((x) => x !== f.id)].slice(0, 8))); } catch { /* not kept */ }
  if (f.run) { f.run(); return; }
  const tab = f.tab || 'light', t = toolOf(tab);
  if (f.path && !f.section) setActive(tab, f.path);
  document.dispatchEvent(new CustomEvent('tools:tab', { detail: tab }));
  if (!f.section) { toolEvents.dispatchEvent(new CustomEvent('strip', { detail: tab })); if (f.path && active(tab) !== f.path) setActive(tab, f.path); return; }
  if (tab === 'looks') { toolEvents.dispatchEvent(new CustomEvent('looks:show', { detail: f.section })); return; }
  if (t?.sections.find((s) => s.id === f.section)?.bare) return;   // (Crop's own parts are in sight already)
  toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab, section: f.section, path: f.path } }));
}

/** The sheet: every tool and `more`, or, with `own`, `more` alone under a title of its own (Looks finds its looks with it).
 * @param {Found[]} [more] @param {{ title: string, hint: string } | null} [own] */
export function openFind(more = [], own = null) {
  const all = own ? more : everything(more), by = new Map(all.map((f) => [f.id, f]));
  pop({
    title: own?.title || 'Find a tool', cls: 't2-find-pop',
    body: (el, close) => {
      const field = h('input', { type: 'search', class: 't2-search', placeholder: own?.hint || 'Warm, haze, crooked…', 'aria-label': own?.title || 'Find a tool', enterkeyhint: 'go', autocomplete: 'off' });
      const list = h('div', { class: 't2-find-list', role: 'listbox', 'aria-label': 'Tools' });
      /** @param {Found} f @param {boolean} [told] with where it is, where the list does not say so */
      const line = (f, told) => {
        const d = deps.doc(), c = f.path ? /** @type {any} */ (deps.controlAt(f.path)) : null, moved = !!f.path && d.edited(f.path), v = moved ? c.format(d.get(/** @type {string} */ (f.path))) : '';
        const art = f.icon || !f.path ? icon(f.icon || 'tone', 22) : sign(signOf(f.path), 22).el;
        const b = h('button', { type: 'button', role: 'option', class: `t2-find-row${moved ? ' edited' : ''}` }, h('span', { class: 't2-find-i' }, art), h('span', { class: 't2-find-n' }, f.name), h('span', { class: 't2-find-w' }, v || (told ? f.where : '')));
        b.addEventListener('click', () => { close(); go(f); });
        return b;
      };
      /** Some of them in two columns under a name. @param {string} name @param {Found[]} fs */
      const part = (name, fs) => (fs.length ? [h('h3', { class: 't2-find-cap' }, name), h('div', { class: 't2-find-two', role: 'presentation' }, ...fs.map((f) => line(f)))] : []);
      const draw = () => {
        const ws = plain(field.value).split(/\s+/).filter(Boolean);
        list.scrollTop = 0;
        if (ws.length) {
          const hits = all.map((f) => ({ f, s: score(f, ws) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 24);
          list.replaceChildren(...(hits.length ? hits.map((x) => line(x.f, true)) : [h('p', { class: 't2-empty' }, own ? 'No look by that name' : 'No tool by that name')]));
          return;
        }
        const last = /** @type {Found[]} */ (recent().map((id) => by.get(id)).filter(Boolean)).slice(0, 4);
        if (own) { list.replaceChildren(...[...last, ...all.filter((f) => !last.includes(f)).slice(0, 40)].map((f) => line(f, true))); return; }
        const whole = all.filter((f) => !f.path || !f.section), of = (/** @type {string} */ w) => { const fs = whole.filter((f) => f.where.split(', ')[0] === w); return [...fs.filter((f) => f.path), ...fs.filter((f) => !f.path)]; };
        list.replaceChildren(...part('Last found', last), ...[...new Set([...Object.values(TAB_INFO).map((t) => t.title), ...whole.map((f) => f.where.split(', ')[0])])].flatMap((w) => part(w, of(w))));
      };
      field.addEventListener('input', draw);
      field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); /** @type {HTMLElement | null} */ (list.querySelector('.t2-find-row'))?.click(); } });
      el.append(h('label', { class: 't2-find-top' }, icon('magnifying-glass', 18), field), list);
      draw();
      requestAnimationFrame(() => field.focus());
    },
  });
}
