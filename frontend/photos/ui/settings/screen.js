// @ts-check
// The Settings screen (docs/design/EDITOR-ARCHITECTURE.md §5), drawn from the catalogue (ui/settings/catalogue.js): one
// page, its parts (Editor, New photos, Screen, Export, Storage, Diagnostics) as words along its top; a part's keys under
// it with an Advanced fold and "Reset this page"; a search that takes the words' place. A part named in the address
// (`/…/?settings=<part>`) is the one it opens at. A recipe's own page slides in over it from the right and Back slides it
// away; a drag from the left edge or on the bar leaves (GESTURES §4.4). The part, its scroll and the search come back on
// return and after a reload (router `uiState`).
import { h, icon } from '../shell/dom.js';
import { topbar } from '../shell/topbar.js';
import { confirmSheet } from '../shell/sheet.js';
import { registerScreen, go, back } from '../../app/router.js';
import { reset, setting, changed, ready, events } from '../../app/settings.js';
import { openDoc as open, request } from '../../app/db.js';   // (th-editor-doc)
import { route as moveTo, play } from '../motion/motion.js';
import { edgeDrag } from '../motion/edge.js';
import { CATALOGUE, GROUPS } from './catalogue.js';
import { row } from './rows.js';
import { recipeList, recipePage } from './recipes.js';
import { storagePart } from './storage.js';
import { diagPart, benchRow, verifyRow } from './diag.js';

/** @typedef {import('./catalogue.js').Def} Def */
/** The styles there are (WP5's `styles` store), for "Style on import". @type {[string, string][]} */
let styles = [];
const loadStyles = async () => {
  try { const all = await request(await open(), 'styles', (s) => s.getAll()); styles = all.filter((s) => s && s.id).map((s) => [String(s.id), String(s.name || s.id)]); } catch { styles = []; }
};
const rowOf = (/** @type {Def} */ d) => row(d, d.more === 'styles' ? { options: [['none', 'None'], ...styles] } : {});
/** The words a search looks in. @param {Def} d */
const words = (d) => `${d.label} ${d.help} ${d.key} ${GROUPS.find((g) => g.id === d.group)?.title || ''} ${(d.options || []).map(([, t]) => t).join(' ')}`.toLowerCase();

/** Registers the screen under `settings`. */
export function registerSettings() {
  let host = /** @type {HTMLElement | null} */ (null), pages = /** @type {HTMLElement | null} */ (null);
  /** @type {ReturnType<typeof topbar> | null} */ let bar = null;
  /** @type {{ name: string, el: HTMLElement } | null} */ let now = null;
  let find = '', looking = false, tab = /** @type {string} */ (GROUPS[0].id), scrolls = /** @type {Record<string, number>} */ ({}), stopDrag = () => {};
  /** The main page's own: another part, the search on or off. */
  let main = { pick: (/** @type {string} */ _id) => {}, look: (/** @type {boolean} */ _on) => {} };

  /** What a search finds: its rows, each under the part it is in. @returns {HTMLElement} */
  const found = () => {
    const q = find.trim().toLowerCase(), hits = !q ? [] : CATALOGUE.filter((d) => d.kind !== 'action' && d.kind !== 'recipes' && q.split(/\s+/).every((w) => words(d).includes(w)));
    return hits.length
      ? h('div', { class: 'ed-set-card' }, ...hits.map((d) => { const r = rowOf(d); r.prepend(h('div', { class: 'ed-set-where' }, GROUPS.find((g) => g.id === d.group)?.title || '')); return r; }))
      : h('p', { class: 'ed-set-help ed-empty' }, q ? `Nothing found for “${find.trim()}”.` : '');
  };
  /** The page itself: the parts' words (or the search) over the part in hand. */
  const home = () => {
    const scroll = h('div', { class: 'ed-set-scroll' }), inner = h('div', { class: 'ed-set-inner' }), line = h('i', { class: 'ed-set-line', 'aria-hidden': 'true' });
    const tabs = GROUPS.map((g) => {
      const b = h('button', { type: 'button', role: 'tab', class: 'ed-set-tab', dataset: { page: g.id }, 'aria-selected': 'false', 'aria-description': g.line }, g.title);
      b.addEventListener('click', () => pick(g.id));
      return b;
    });
    const row = h('div', { class: 'ed-set-tabs', role: 'tablist', 'aria-label': 'Settings' }, ...tabs, line);
    const field = h('input', { type: 'search', class: 'ed-search', placeholder: 'Search settings', 'aria-label': 'Search settings', value: find, enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false' });
    const wrap = h('div', { class: 'ed-search-wrap' }, icon('magnifying-glass', 18), field);
    const el = h('div', { class: 'ed-set-page' }, h('div', { class: 'ed-set-head' }, row, wrap), scroll);
    scroll.append(inner);
    scroll.addEventListener('scroll', () => { if (!looking) scrolls[tab] = scroll.scrollTop; }, { passive: true });
    const draw = () => {
      tabs.forEach((b, i) => { const on = GROUPS[i].id === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
      row.hidden = looking; wrap.hidden = !looking; el.dataset.page = looking ? 'find' : tab;
      inner.replaceChildren(looking ? found() : group(/** @type {any} */ (tab)));
      scroll.scrollTop = looking ? 0 : scrolls[tab] || 0;
      dots(); under();
    };
    const dots = () => tabs.forEach((b, i) => { const n = CATALOGUE.filter((d) => d.group === GROUPS[i].id && d.kind !== 'recipes' && changed(d.key)).length, was = b.querySelector('.ed-dot'); if (!n) was?.remove(); else if (!was) b.append(h('span', { class: 'ed-dot', role: 'img', 'aria-label': 'changed' })); });
    const under = () => { const b = tabs.find((x) => x.dataset.page === tab); if (b?.offsetWidth) line.style.transform = `translateX(${b.offsetLeft + 10}px) scaleX(${((b.offsetWidth - 20) / 100).toFixed(4)})`; };
    const pick = (/** @type {string} */ id) => {
      if (id === tab && !looking) return;
      const d = GROUPS.findIndex((g) => g.id === id) - GROUPS.findIndex((g) => g.id === tab), b = tabs.find((x) => x.dataset.page === id);
      tab = id; if (looking) { looking = false; mark(); }
      draw();
      if (b) row.scrollTo({ left: b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' });
      play(inner, [{ transform: `translateX(${Math.sign(d) * 28}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { ms: 220 });
    };
    row.addEventListener('keydown', (e) => { const i = GROUPS.findIndex((g) => g.id === tab), j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1; if (j < 0 || j >= tabs.length) return; e.preventDefault(); pick(GROUPS[j].id); tabs[j].focus(); });
    field.addEventListener('input', () => { find = field.value; inner.replaceChildren(found()); });
    const changedNow = () => { if (!el.isConnected) { events.removeEventListener('change', changedNow); return; } dots(); };
    events.addEventListener('change', changedNow);
    new ResizeObserver(under).observe(row);
    main = { pick, look: (on) => { looking = on; if (!on) { find = ''; field.value = ''; } mark(); draw(); if (on) field.focus(); } };
    draw();
    return el;
  };
  /** The search key says whether it is on. */
  const mark = () => bar?.set({ actions: [{ id: 'find', label: 'Search settings', icon: looking ? 'x' : 'magnifying-glass', hidden: now?.name.startsWith('recipe:'), pressed: looking, run: () => main.look(!looking) }] });

  /** One page of keys. @param {import('./catalogue.js').GroupId} id */
  const group = (id) => {
    const g = /** @type {typeof GROUPS[number]} */ (GROUPS.find((x) => x.id === id));
    const defs = CATALOGUE.filter((d) => d.group === id && d.kind !== 'action' && d.kind !== 'recipes');
    const basic = defs.filter((d) => !d.adv), adv = defs.filter((d) => d.adv);
    const parts = /** @type {(HTMLElement | null)[]} */ ([]);
    if (id === 'export') parts.push(recipeList(), h('h3', { class: 'ed-set-sub' }, 'Every export'));
    if (id === 'diagnostics') parts.push(diagPart());
    if (id === 'storage') parts.push(storagePart(basic.map(rowOf)));
    else if (basic.length) parts.push(h('div', { class: 'ed-set-card' }, ...basic.map(rowOf)));
    if (adv.length || id === 'diagnostics') {
      const body = h('div', { class: 'ed-set-card', hidden: true, id: `adv-${id}` }, ...adv.map(rowOf), ...(id === 'diagnostics' ? [verifyRow(), benchRow()] : []));
      const fold = h('button', { type: 'button', class: 'ed-fold', 'aria-expanded': 'false', 'aria-controls': `adv-${id}` }, h('span', {}, 'Advanced'), icon('caret-right', 18));
      fold.addEventListener('click', () => { const on = fold.getAttribute('aria-expanded') !== 'true'; fold.setAttribute('aria-expanded', String(on)); body.hidden = !on; });
      parts.push(fold, body);
    }
    const keys = CATALOGUE.filter((d) => d.group === id && d.kind !== 'action').map((d) => d.key);
    const resetKey = h('button', { type: 'button', class: 'ed-btn ed-btn-plain' }, 'Reset this page');
    resetKey.addEventListener('click', async () => {
      if (await confirmSheet({ id: 'reset-page', title: `Reset ${g.title}?`, line: 'Every setting on this page goes back to how it started.', yes: 'Reset', danger: true })) {
        await reset(keys);
        rebuild();
      }
    });
    parts.push(h('div', { class: 'ed-set-foot' }, resetKey));
    return h('div', {}, ...parts);
  };

  /** The page for a name: '' the settings themselves, or `recipe:<id>`. @param {string} name */
  const pageFor = (name) => {
    if (!name) return home();
    const scroll = h('div', { class: 'ed-set-scroll' }, h('div', { class: 'ed-set-inner' }, recipePage(name.slice(7))));
    scroll.addEventListener('scroll', () => { scrolls[name] = scroll.scrollTop; }, { passive: true });
    requestAnimationFrame(() => { scroll.scrollTop = scrolls[name] || 0; });
    return h('div', { class: 'ed-set-page', dataset: { page: name } }, scroll);
  };
  const titleOf = (/** @type {string} */ name) => (!name ? 'Settings' : /** @type {any[]} */ (setting('export.recipes')).find((r) => r.id === name.slice(7))?.name || 'Recipe');
  /** Shows a page, sliding (forward: in from the right; back: the top one away). @param {string} page @param {'forward' | 'back'} dir */
  const showPage = (page, dir) => {
    if (!pages || !bar) return;
    const name = page.startsWith('recipe:') ? page : '', part = GROUPS.some((g) => g.id === page) ? page : '';
    if (now?.name === name) { if (part) main.pick(part); return; }
    if (part) { tab = part; looking = false; }
    const was = now, el = pageFor(name);
    now = { name, el };
    pages.append(el);
    bar.set({ title: titleOf(name) }); mark();
    // a drag from the edge moved the whole screen: the page leaving carries on from there, the screen is back in place
    if (was && dir === 'back' && host?.style.transform) { was.el.style.transform = host.style.transform; host.style.transform = ''; }
    if (was) void moveTo(was.el, el, { dir, kind: 'page', left: (gone) => gone.remove() });
  };
  const rebuild = () => { if (!now || !pages) return; const n = now.name; now.el.remove(); now = null; showPage(n, 'forward'); };

  registerScreen('settings', {
    kind: 'page',
    keep: false,
    async mount(el) {
      host = el;
      el.classList.add('ed-settings');
      bar = topbar({ back: { label: 'Back', run: back }, title: 'Settings' });
      pages = h('div', { class: 'ed-set-pages' });
      el.append(bar.el, pages);
      stopDrag = edgeDrag(el, { header: bar.el, leave: back });
      await Promise.all([ready, loadStyles()]);
    },
    route(r, how) { if (r.screen === 'settings') showPage(r.page || '', how.dir === 'back' ? 'back' : 'forward'); },
    save() { return { page: now?.name || '', tab, scrolls, find: looking ? find : '' }; },
    restore(s) { if (s) { scrolls = s.scrolls || {}; find = s.find || ''; looking = !!find; if (GROUPS.some((g) => g.id === s.tab)) tab = s.tab; } },
    unmount() { stopDrag(); looking = false; find = ''; host = null; pages = null; bar = null; now = null; },
  });
}
/** Opens Settings at a page (from the Library's or the editor's ⋯). @param {string} [page] */
export const openSettings = (page) => go({ screen: 'settings', ...(page ? { page } : {}) });
