// @ts-check
// The Settings screen (docs/design/EDITOR-ARCHITECTURE.md §5), drawn from the catalogue (ui/settings/catalogue.js):
// a home with search and the six pages, each page its keys with an Advanced fold and "Reset this page", Export
// recipes with their own pages, Storage with the backup. Its pages are places (`/…/?settings=<page>`): each slides in
// from the right inside the screen and Back slides it away; a drag from the left edge or on the bar leaves too
// (GESTURES §4.4). The page and its scroll come back on return and after a reload (router `uiState`).
import { h, icon, bytes } from '../shell/dom.js';
import { topbar } from '../shell/topbar.js';
import { confirmSheet } from '../shell/sheet.js';
import { registerScreen, go, back } from '../../app/router.js';
import { reset, setting, changed, ready } from '../../app/settings.js';
import { openDoc as open, request } from '../../app/db.js';   // (th-editor-doc)
import { route as moveTo } from '../motion/motion.js';
import { edgeDrag } from '../motion/edge.js';
import { CATALOGUE, GROUPS, defOf } from './catalogue.js';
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

/** How a page stands now, beside its name on the home: a word or a number, or nothing. @param {import('./catalogue.js').GroupId} id */
function stands(id) {
  const el = h('span', { class: 'ed-set-now' });
  const word = (/** @type {string} */ key) => defOf(key)?.options?.find(([v]) => v === setting(key))?.[1] || '';
  if (id === 'rendering') el.textContent = setting('render.hdrPreview') ? 'HDR' : '';
  else if (id === 'defaults') el.textContent = word('defaults.look').replace('The camera’s film simulation', 'Film simulation');
  else if (id === 'interface') el.textContent = word('ui.input').replace('The dial', 'Dial');
  else if (id === 'export') { const on = /** @type {any[]} */ (setting('export.recipes')).filter((r) => r.on); el.textContent = on.length === 1 ? on[0].name : `${on.length || 'None'} on`; }
  else if (id === 'storage') void navigator.storage?.estimate?.().then((e) => { el.textContent = bytes(e.usage || 0); }, () => {});
  return el;
}

/** Registers the screen under `settings`. */
export function registerSettings() {
  let host = /** @type {HTMLElement | null} */ (null), pages = /** @type {HTMLElement | null} */ (null);
  /** @type {ReturnType<typeof topbar> | null} */ let bar = null;
  /** @type {{ name: string, el: HTMLElement } | null} */ let now = null;
  let find = '', scrolls = /** @type {Record<string, number>} */ ({}), stopDrag = () => {};
  const scrollerOf = (/** @type {HTMLElement} */ el) => /** @type {HTMLElement | null} */ (el.querySelector('.ed-set-scroll'));

  /** The home: search, then the pages (or the keys the search finds). */
  const home = () => {
    const list = h('div', { class: 'ed-set-list' });
    const field = h('input', { type: 'search', class: 'ed-search', placeholder: 'Search settings', 'aria-label': 'Search settings', value: find, enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false' });
    const draw = () => {
      const q = find.trim().toLowerCase();
      if (!q) {
        list.replaceChildren(h('div', { class: 'ed-set-card' }, ...GROUPS.map((g) => {
          const n = CATALOGUE.filter((d) => d.group === g.id && changed(d.key)).length;
          const b = h('button', { type: 'button', class: 'ed-set-nav', dataset: { page: g.id }, 'aria-description': g.line },
            icon(g.icon, 24), h('span', { class: 'ed-set-name' }, g.title, n ? h('span', { class: 'ed-dot', role: 'img', 'aria-label': `${n} changed` }) : null),
            stands(g.id), icon('caret-right', 18));
          b.addEventListener('click', () => go({ screen: 'settings', page: g.id }));
          return b;
        })));
        return;
      }
      const hits = CATALOGUE.filter((d) => d.kind !== 'action' && d.kind !== 'recipes' && q.split(/\s+/).every((w) => words(d).includes(w)));
      list.replaceChildren(hits.length
        ? h('div', { class: 'ed-set-card' }, ...hits.map((d) => { const r = rowOf(d); r.prepend(h('div', { class: 'ed-set-where' }, GROUPS.find((g) => g.id === d.group)?.title || '')); return r; }))
        : h('p', { class: 'ed-set-help ed-empty' }, `Nothing found for “${find.trim()}”.`));
    };
    field.addEventListener('input', () => { find = field.value; draw(); });
    draw();
    return h('div', {}, h('div', { class: 'ed-search-wrap' }, icon('magnifying-glass', 18), field), list);
  };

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

  /** The page for a name: '' the home, a group's id, or `recipe:<id>`. @param {string} name */
  const pageFor = (name) => {
    const scroll = h('div', { class: 'ed-set-scroll' });
    const inner = h('div', { class: 'ed-set-inner' });
    const isGroup = GROUPS.some((g) => g.id === name), isRecipe = name.startsWith('recipe:');
    if (!name) inner.append(home());
    else if (isGroup) inner.append(group(/** @type {any} */ (name)));
    else if (isRecipe) inner.append(recipePage(name.slice(7)));
    else inner.append(h('p', { class: 'ed-set-help ed-empty' }, 'There is no such page.'));
    scroll.append(inner);
    const el = h('div', { class: 'ed-set-page', dataset: { page: name || 'home' } }, scroll);
    scroll.addEventListener('scroll', () => { scrolls[name] = scroll.scrollTop; }, { passive: true });
    return el;
  };
  const titleOf = (/** @type {string} */ name) => {
    if (!name) return 'Settings';
    if (name.startsWith('recipe:')) return /** @type {any[]} */ (setting('export.recipes')).find((r) => r.id === name.slice(7))?.name || 'Recipe';
    return GROUPS.find((g) => g.id === name)?.title || 'Settings';
  };
  /** Shows a page, sliding (forward: in from the right; back: the top one away). @param {string} name @param {'forward' | 'back'} dir */
  const showPage = (name, dir) => {
    if (!pages || !bar) return;
    if (now?.name === name) return;
    const was = now, el = pageFor(name);
    now = { name, el };
    pages.append(el);
    bar.set({ title: titleOf(name) });
    const sc = scrollerOf(el);
    if (sc && scrolls[name]) requestAnimationFrame(() => { sc.scrollTop = scrolls[name]; });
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
    save() { return { page: now?.name || '', scrolls, find }; },
    restore(s) { if (s) { scrolls = s.scrolls || {}; find = s.find || ''; } },
    unmount() { stopDrag(); host = null; pages = null; bar = null; now = null; },
  });
}
/** Opens Settings at a page (from the Library's or the editor's ⋯). @param {string} [page] */
export const openSettings = (page) => go({ screen: 'settings', ...(page ? { page } : {}) });
