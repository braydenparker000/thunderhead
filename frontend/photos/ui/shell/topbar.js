// @ts-check
// The top bar (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.6): 52 px, three slots in keyboard order: back · title (a
// name and a line under it) · actions. Every screen draws its own, so it moves with its screen. An action is an icon
// key (44 × 44, its label for a screen reader) or a text key; one may be the primary (Export, Import: the blue as now).
import { h, icon } from './dom.js';

/** @typedef {{ id: string, label: string, icon?: string, text?: string, primary?: boolean, pressed?: boolean, hidden?: boolean, run: (e: Event) => void }} Action */
/** @typedef {{ back?: { label: string, text?: string, run: () => void } | null, title?: string, sub?: string, subRun?: (() => void) | null, actions?: Action[] }} Bar */

/** A top bar. `set(patch)` changes what it shows; keys keep their element (focus stays where it was).
 * @param {Bar} bar @returns {{ el: HTMLElement, set: (patch: Bar) => void, key: (id: string) => HTMLButtonElement | null }} */
export function topbar(bar) {
  const el = h('header', { class: 'ed-bar' });
  const backKey = h('button', { class: 'ed-bar-back', type: 'button' }), titles = h('div', { class: 'ed-bar-title' });
  const name = h('div', { class: 'ed-bar-name' }), sub = h('div', { class: 'ed-bar-sub' }), acts = h('div', { class: 'ed-bar-acts' });
  titles.append(name, sub); el.append(backKey, titles, acts);
  /** @type {Bar} */
  let now = {};
  const keys = /** @type {Map<string, HTMLButtonElement>} */ (new Map());
  backKey.addEventListener('click', () => now.back?.run());
  sub.addEventListener('click', () => now.subRun?.());
  const set = (/** @type {Bar} */ patch) => {
    now = { ...now, ...patch };
    const b = now.back;
    backKey.hidden = !b;
    if (b) {
      backKey.setAttribute('aria-label', b.label);
      if (backKey.dataset.text !== (b.text || '')) { backKey.dataset.text = b.text || ''; backKey.replaceChildren(icon('caret-left', 22), ...(b.text ? [h('span', {}, b.text)] : [])); }
    }
    if (name.textContent !== (now.title || '')) name.textContent = now.title || '';
    if (sub.textContent !== (now.sub || '')) sub.textContent = now.sub || '';
    sub.hidden = !now.sub;
    if (now.subRun) { sub.setAttribute('role', 'button'); sub.tabIndex = 0; } else { sub.removeAttribute('role'); sub.removeAttribute('tabindex'); }
    const want = (now.actions || []).filter((a) => !a.hidden);
    for (const [id, k] of keys) if (!want.some((a) => a.id === id)) { k.remove(); keys.delete(id); }
    want.forEach((a, i) => {
      let k = keys.get(a.id);
      if (!k) {
        k = h('button', { type: 'button', class: 'ed-key', dataset: { id: a.id } });
        k.addEventListener('click', (e) => (now.actions || []).find((x) => x.id === a.id)?.run(e));
        keys.set(a.id, k);
      }
      k.className = a.text ? `ed-key ed-key-text${a.primary ? ' ed-primary' : ''}` : 'ed-key ed-key-icon';
      k.setAttribute('aria-label', a.label);
      if (a.pressed !== undefined) k.setAttribute('aria-pressed', String(a.pressed)); else k.removeAttribute('aria-pressed');
      const look = a.text ? `t:${a.text}` : `i:${a.icon}`;
      if (k.dataset.look !== look) { k.dataset.look = look; k.replaceChildren(a.text ? a.text : icon(a.icon || 'dots-three', 22)); }
      if (acts.children[i] !== k) acts.insertBefore(k, acts.children[i] || null);
    });
  };
  // the sub line is a button when it does something: Enter and Space press it as a tap would
  sub.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && now.subRun) { e.preventDefault(); now.subRun(); } });
  set(bar);
  return { el, set, key: (id) => keys.get(id) || null };
}
