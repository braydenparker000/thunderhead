// @ts-check
// One row per setting, drawn from its catalogue entry (ui/settings/catalogue.js): a switch, a few words to choose from
// where they fit beside the name or a picker sheet (more), a slider with its value, Auto or a number, a small table. Each row
// writes through app/settings.js and redraws itself from its `change`, so two rows of one key (a search result and its
// page) never disagree. Hit areas are 44 px or more; every control has its label for a screen reader.
import { h, icon, toast } from '../shell/dom.js';
import { openSheet } from '../shell/sheet.js';
import { slide } from '../controls/slide.js';
import { setting, set, watch, changed } from '../../app/settings.js';

/** @typedef {import('./catalogue.js').Def} Def */

const fmt = (/** @type {Def} */ d, /** @type {any} */ v) => (v === 'auto' ? 'Auto' : `${d.step && d.step < 1 ? Number(v).toFixed(1) : v}${d.unit ? (d.unit === '%' || d.unit === '×' ? d.unit : ` ${d.unit}`) : ''}`);
const label = (/** @type {Def} */ d, /** @type {any} */ v) => d.options?.find(([o]) => o === v)?.[1] ?? String(v);
let uid = 0;
/** Sets a key; a value refused says so in a line, nothing changes. @param {string} key @param {any} v */
async function put(key, v) { try { await set(key, v); } catch (e) { toast(e instanceof RangeError ? 'That value is not allowed' : 'Not saved'); } }

/** A switch (role switch), the whole row its target. @param {string} id @param {boolean} on @param {(v: boolean) => void} flip @param {string} name */
export function toggle(id, on, flip, name) {
  const b = h('button', { type: 'button', role: 'switch', class: 'ed-switch', id, 'aria-checked': String(on), 'aria-label': name });
  b.addEventListener('click', () => flip(b.getAttribute('aria-checked') !== 'true'));
  return b;
}
/** A segmented choice (radio group). @param {string} name @param {[any, string][]} opts @param {any} now @param {(v: any) => void} pick */
export function segmented(name, opts, now, pick) {
  const g = h('div', { class: 'ed-seg', role: 'radiogroup', 'aria-label': name });
  for (const [v, text] of opts) {
    const b = h('button', { type: 'button', role: 'radio', class: 'ed-seg-opt', 'aria-checked': String(v === now) }, text);
    b.addEventListener('click', () => pick(v));
    g.append(b);
  }
  g.addEventListener('keydown', (e) => {
    const i = opts.findIndex(([v]) => v === now), d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return; e.preventDefault(); pick(opts[(i + d + opts.length) % opts.length][0]);
  });
  return g;
}
/** A picker sheet: the options as rows, the chosen one ticked. @param {string} title @param {[any, string][]} opts @param {any} now @param {(v: any) => void} pick */
export function picker(title, opts, now, pick) {
  openSheet({ id: 'pick', title, height: 'auto', items: opts.map(([v, text]) => ({ label: text, icon: v === now ? 'check' : undefined, hint: '', run: () => pick(v) })) });
}

/** The row of one key: label, line, control; a red dot when it is away from its default (EDITOR-ARCHITECTURE §4.3's
 * edited mark). `options` gives choices known only at run time (styles). Returns the row and a function that stops it.
 * @param {Def} d @param {{ options?: [any, string][] }} [o] @returns {HTMLElement} */
export function row(d, o = {}) {
  const id = `set-${++uid}`, el = h('div', { class: 'ed-set-row', dataset: { key: d.key } });
  const draw = () => {
    const v = setting(d.key), opts = /** @type {[any, string][]} */ (o.options || d.options || []);
    const head = h('div', { class: 'ed-set-text' },
      h('label', { class: 'ed-set-label', for: id }, changed(d.key) ? h('span', { class: 'ed-dot', 'aria-hidden': 'true' }) : null, d.label),
      h('p', { class: `ed-set-help${d.quiet ? ' quiet' : ''}`, id: `${id}-help` }, d.help));
    el.className = `ed-set-row ed-kind-${d.kind}`;
    if (d.kind === 'bool') { el.replaceChildren(head, toggle(id, v === true, (x) => put(d.key, x), d.label)); el.querySelector('.ed-switch')?.setAttribute('aria-describedby', `${id}-help`); return; }
    const [no, yes] = opts;
    if (d.kind === 'choice' && opts.length === 2 && no[1] === 'Off' && yes[1] === 'On') {   // (two words that are a switch are drawn as one)
      const b = toggle(id, v === yes[0], (x) => put(d.key, x ? yes[0] : no[0]), d.label);
      b.setAttribute('aria-describedby', `${id}-help`); el.replaceChildren(head, b); return;
    }
    if (d.kind === 'choice') {
      const short = !d.open && opts.length <= 3 && opts.reduce((n, [, t]) => n + t.length + 4, d.label.length) <= 34;
      if (short) { const seg = segmented(d.label, opts, v, (x) => put(d.key, x)); seg.id = id; el.replaceChildren(head, seg); return; }
      const b = h('button', { type: 'button', class: 'ed-set-value', id, 'aria-haspopup': 'dialog', 'aria-describedby': `${id}-help` }, h('span', {}, label({ ...d, options: opts }, v)), icon('caret-right', 18));
      b.addEventListener('click', () => picker(d.label, opts, v, (x) => put(d.key, x)));
      el.replaceChildren(head, b); return;
    }
    if (d.kind === 'number' || d.kind === 'auto') {
      const isAuto = v === 'auto', out = h('output', { class: 'ed-set-out', for: id }, fmt(d, v));
      const r = h('input', { type: 'range', id, class: 'ed-range', min: d.min, max: d.max, step: d.step || 1, value: isAuto ? d.def === 'auto' ? d.min : d.def : v, 'aria-describedby': `${id}-help`, disabled: isAuto });
      r.addEventListener('input', () => { out.textContent = fmt(d, Number(r.value)); r.style.setProperty('--fill', `${((Number(r.value) - (d.min ?? 0)) / ((d.max ?? 1) - (d.min ?? 0))) * 100}%`); });
      r.addEventListener('change', () => put(d.key, Number(r.value)));
      r.style.setProperty('--fill', `${(((isAuto ? d.min ?? 0 : v) - (d.min ?? 0)) / ((d.max ?? 1) - (d.min ?? 0))) * 100}%`);
      head.querySelector('.ed-set-label')?.append(out);
      const parts = /** @type {HTMLElement[]} */ ([head]);
      if (d.kind === 'auto') parts.push(h('div', { class: 'ed-set-auto' }, h('span', {}, 'Auto'), toggle(`${id}-auto`, isAuto, (x) => put(d.key, x ? 'auto' : Number(r.value)), `${d.label}: Auto`)));
      parts.push(slide(r));
      el.replaceChildren(...parts); el.classList.add('stack'); return;
    }
    if (d.kind === 'table') {
      const rows = /** @type {[number, number][]} */ (v), t = h('div', { class: 'ed-table', role: 'group', 'aria-label': d.label });
      t.append(h('div', { class: 'ed-table-head', 'aria-hidden': 'true' }, h('span', {}, 'From ISO'), h('span', {}, 'Amount'), h('span', {})));
      rows.forEach(([iso, amt], i) => {
        const a = h('input', { type: 'number', inputmode: 'numeric', class: 'ed-num', value: iso, min: 50, max: 102400, 'aria-label': `Row ${i + 1}: from ISO` });
        const b = h('input', { type: 'number', inputmode: 'numeric', class: 'ed-num', value: amt, min: d.min, max: d.max, 'aria-label': `Row ${i + 1}: amount` });
        const x = h('button', { type: 'button', class: 'ed-key ed-key-icon', 'aria-label': `Remove row ${i + 1}`, disabled: rows.length === 1 }, icon('x', 18));
        const commit = () => put(d.key, rows.map((r, j) => (j === i ? [Number(a.value), Number(b.value)] : r)));
        a.addEventListener('change', commit); b.addEventListener('change', commit);
        x.addEventListener('click', () => put(d.key, rows.filter((_, j) => j !== i)));
        t.append(h('div', { class: 'ed-table-row' }, a, b, x));
      });
      const add = h('button', { type: 'button', class: 'ed-link-btn', disabled: rows.length >= 12 }, icon('plus', 18), h('span', {}, 'Add a row'));
      add.addEventListener('click', () => { const last = rows[rows.length - 1]; put(d.key, [...rows, [Math.min(102400, last[0] * 2), last[1]]]); });
      el.replaceChildren(head, t, add); el.classList.add('stack'); return;
    }
    if (d.kind === 'text') {
      const inp = h('input', { type: 'text', id, class: 'ed-text', value: String(v || ''), maxlength: d.max ?? 160, placeholder: d.placeholder || '', 'aria-describedby': `${id}-help`, autocomplete: 'off', enterkeyhint: 'done' });
      inp.addEventListener('change', () => put(d.key, inp.value));
      el.replaceChildren(head, inp); el.classList.add('stack'); return;
    }
    el.replaceChildren(head);
  };
  draw();
  // drawn again when its key changes (here, on its page, or in a search result), unless a finger is on it
  const stop = watch(d.key, () => { if (!el.isConnected) { stop(); return; } if (!el.contains(document.activeElement) || (d.kind !== 'number' && d.kind !== 'text')) draw(); });
  return el;
}

/** A row that does something (an action key of the catalogue, or a page's own): label, line, a key.
 * @param {{ label: string, help?: string, key: string, run: (b: HTMLButtonElement) => void, danger?: boolean, href?: string }} a */
export function action(a) {
  const k = a.href
    ? h('a', { class: 'ed-btn', href: a.href, target: '_blank', rel: 'noopener' }, a.key)
    : h('button', { type: 'button', class: `ed-btn${a.danger ? ' ed-danger-text' : ''}` }, a.key);
  if (!a.href) k.addEventListener('click', () => a.run(/** @type {HTMLButtonElement} */ (k)));
  return h('div', { class: 'ed-set-row ed-kind-action' }, h('div', { class: 'ed-set-text' }, h('div', { class: 'ed-set-label' }, a.label), a.help ? h('p', { class: 'ed-set-help' }, a.help) : null), k);
}
/** A read-only line: a name and its value. @param {string} name @param {string | Node} value */
export const readout = (name, value) => h('div', { class: 'ed-set-row ed-kind-readout' }, h('div', { class: 'ed-set-label' }, name), h('div', { class: 'ed-set-read' }, value));
