// @ts-check
// The tools under the photo (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.2; the finished look the owner said yes to, 2027-01-02).
// Five modes stand in a fixed row at the foot of the screen (Edit, Crop, Mask, Heal, Looks), where a thumb rests and where
// they never move. Over them stands the tool in hand, no taller than it needs: for Edit the strip of the tab's controls and
// the five words Light, Color, Detail, Effects, Lens; for the others their own. What a tab has besides (the curve, the
// mixer, the wheels, all its controls in one list) opens as a room: the tool alone under the photo, the bar and the modes
// gone, and a foot with Undo, Reset, its name and Done. The photo takes whatever is left, always. Landscape and wide
// screens: a panel docked right with every section of the tab and no rooms but the one asked for (§4.5).
// Tabs change by a tap only: nothing here listens for a sideways swipe.
//
// The tools come from their own modules through `registerTool` (WP7's: light, color, detail, effects, optics, looks;
// WP8's: crop, layers, retouch). This module only lays them out.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';

/** A part of a tab. `render(el)` fills its body once, the first time it is opened; `edited()` counts the changed controls
 * in it (0: no dot); `reset()` puts them back; `beforeAfter(on)` shows the photo without them while held. Optional:
 * `hidden()` true leaves it out (nothing in it the engine draws yet), `open` (expanded the first time), `bare` (no
 * header, always open: what a tool is for, as Crop's ruler or the new masks' tiles; it offers its own reset), `peek` (the
 * controls this section offers the peek row: [id, label, text()] and `activate(id)`), `refresh()` (the document changed), `keys()` (small keys for its header: Auto, an eyedropper).
 * @typedef {{ id: string, title: string, render: (el: HTMLElement) => void, edited: () => number, reset: () => void, beforeAfter: (on: boolean) => void,
 *   hidden?: () => boolean, open?: boolean, bare?: boolean, refresh?: () => void, keys?: () => HTMLElement[], paths?: () => string[] }} Section `paths`: the
 *   document's controls it holds, so a whole tab is put back as one change */
/** What stands behind a tab's word (editor/more.js): a tool to open (`open`: its section), something to do (`run`) or a switch (`on`). `says`: how it
 * is set, in a word or two ('' when it is not); `mini`: a small live picture of it. @typedef {{ id: string, title: string, icon?: string, sign?: string, open?: string, run?: () => void,
 *   on?: () => boolean, says?: () => string, mini?: string, hidden?: () => boolean }} Door */
/** A tab's tool. `mount(el)` runs each time the tab is shown (el: the tab's own element in the sheet), `unmount()` as
 * it is left: for what a tool puts over the photo (a crop frame, mask handles). `peek(el)`, when given, draws the
 * tab's peek height; `doors()`, what stands behind its word. `icon`: a glyph's name (controls/glyphs.js).
 * @typedef {{ title: string, icon?: string, sections: Section[], mount?: (el: HTMLElement) => void, unmount?: () => void,
 *   peek?: (el: HTMLElement) => (() => void) | void, doors?: () => Door[],
 *   finds?: () => { id: string, name: string, icon?: string, words: string, run: () => void }[] }} Tool `finds`: what it can do at once, for Find a tool */

/** The nine tabs in order (§4.2), their labels and icons. A tab no package has registered shows a line saying so. The ids
 * are the addresses' and the saved settings' (`layers`, `retouch`, `optics`): only the words the owner reads changed. */
export const TABS = /** @type {const} */ (['light', 'color', 'detail', 'effects', 'optics', 'crop', 'layers', 'retouch', 'looks']);
export const TAB_INFO = /** @type {Record<string, { title: string, icon: string, owner: string }>} */ ({
  light: { title: 'Light', icon: 'sun', owner: 'WP7' }, color: { title: 'Color', icon: 'palette', owner: 'WP7' }, detail: { title: 'Detail', icon: 'magnifying-glass-plus', owner: 'WP7' },
  effects: { title: 'Effects', icon: 'sparkle', owner: 'WP7' }, optics: { title: 'Lens', icon: 'aperture', owner: 'WP7' }, crop: { title: 'Crop', icon: 'crop', owner: 'WP8' },
  layers: { title: 'Mask', icon: 'mask', owner: 'WP8' }, retouch: { title: 'Heal', icon: 'bandaids', owner: 'WP8' }, looks: { title: 'Looks', icon: 'cassette', owner: 'WP7' },
});
/** The five modes at the foot of the screen, and the tabs each holds: Edit has five of its own, the others are one tab. */
export const MODES = /** @type {{ id: string, title: string, icon: string, tabs: string[] }[]} */ ([
  { id: 'edit', title: 'Edit', icon: 'tone', tabs: ['light', 'color', 'detail', 'effects', 'optics'] },
  ...['crop', 'layers', 'retouch', 'looks'].map((id) => ({ id, title: TAB_INFO[id].title, icon: TAB_INFO[id].icon, tabs: [id] })),
]);
/** The mode a tab is in. @param {string} tab */
export const modeOf = (tab) => MODES.find((m) => m.tabs.includes(tab))?.id || 'edit';
const tools = /** @type {Map<string, Tool>} */ (new Map());
/** 'open' { detail: { tab, section } } shows one section alone over the sheet (the strip's doors, the search).
 * 'registered' { detail: tabId } after a tool is registered (a sheet already up draws it then); 'refresh' when what a
 * tool's sections show changed with no change to the photo (another mask chosen); 'room' { detail: id } as a room opens ('' as it closes). */
export const toolEvents = new EventTarget();
/** Puts a tool in a tab (§7.2: WP7 → WP8). A later registration for the same tab replaces the earlier one.
 * @param {string} tabId one of TABS @param {Tool} tool */
export function registerTool(tabId, tool) {
  if (!TABS.includes(/** @type {any} */ (tabId))) throw new RangeError(`no tab ${tabId}`);
  tools.set(tabId, tool);
  toolEvents.dispatchEvent(new CustomEvent('registered', { detail: tabId }));
}
/** The tool in a tab, or null. @param {string} tabId */
export const toolOf = (tabId) => tools.get(tabId) || null;

/** 'peek': the tool in hand; 'full': a room (`half`, an older word for it, is taken as 'full'). @typedef {'peek' | 'half' | 'full'} Height */
const KEY = 't2.sheet.';
const kept = (/** @type {string} */ k, /** @type {any} */ def) => { try { const v = localStorage.getItem(KEY + k); return v === null ? def : JSON.parse(v); } catch { return def; } };
const keep = (/** @type {string} */ k, /** @type {any} */ v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* not kept */ } };
/** The room of all a tab's controls. */
const ALL = '*';

/** The tools in `host`. `start` 'full': a tab opens with all its controls (Settings › Tools open with).
 * @param {HTMLElement} host @param {{ start?: () => string, onHeight?: (h: Height, px: number) => void, onTab?: (tab: string) => void,
 *   docked?: () => boolean, tabsEl: HTMLElement, subsEl?: HTMLElement, onOpen?: (tab: string) => void, onRoom?: (id: string) => void, undo?: () => void, redo?: () => void,
 *   reset?: (paths: string[], label: string) => void, edited?: (paths: string[]) => boolean, layer?: (id: string, close: () => void) => (() => void) | null, settle?: () => void }} o `onOpen`: a section asked for in another
 *   tab: that tab is shown first; `onRoom`: a room opened ('' as it closes); `layer`: puts a room on the back ladder and gives what takes it off; `settle`: ends what still moves by itself */
export function createSheet(host, o) {
  const body = h('div', { class: 't2-sheet-body' });
  const peekEl = h('div', { class: 't2-peek' });
  const undoK = h('button', { type: 'button', class: 't2-foot-k', 'aria-label': 'Undo the last change' }, icon('undo', 23)), redoK = h('button', { type: 'button', class: 't2-foot-k', 'aria-label': 'Redo', hidden: true }, icon('redo', 23)), resetK = h('button', { type: 'button', class: 't2-foot-t' }, 'Reset');
  const titleK = h('button', { type: 'button', class: 't2-foot-n' }), doneK = h('button', { type: 'button', class: 't2-done' }, 'Done');
  const foot = h('div', { class: 't2-foot', hidden: true }, h('div', {}, undoK, resetK), titleK, h('div', {}, redoK, doneK));   // (Redo only when there is something to do again, where it moves no other key)
  host.append(o.tabsEl, peekEl, ...(o.subsEl ? [o.subsEl] : []), body, foot);   // (the modes stand last on a phone by CSS order: the keyboard meets them first either way)
  /** @type {Map<string, { el: HTMLElement, built: Set<string>, heads: Map<string, HTMLElement>, open: Map<string, () => void> }>} */
  const panes = new Map();
  /** A room that is no part of a tab (compare, history, look closer, drag on the photo). `strip`: the tab's strip stays; `body` fills it; `paths`: what its Reset puts back; `reset`: or what it does; `undo` false: no Undo;
   * `done`: what Done does instead of closing it; `closed`: it is over; `own`: it is on the back ladder by itself.
   * @typedef {{ id: string, title: string, strip?: boolean, body?: (el: HTMLElement) => void, paths?: () => string[], reset?: () => void, undo?: boolean, done?: () => void, closed?: () => void, own?: boolean }} Special */
  let solo = /** @type {null | { id: string, drop: (() => void) | null, sp?: Special }} */ (null);   // (the room that is open)
  const spEl = h('div', { class: 't2-pane t2-special', hidden: true });
  let tab = '', unpeek = /** @type {(() => void) | void} */ (undefined);
  const onRoom = (/** @type {string} */ id) => { o.onRoom?.(id); toolEvents.dispatchEvent(new CustomEvent('room', { detail: id })); };
  let again = false;   // (whether something undone can be done again)
  const alone = () => (solo && solo.id !== ALL ? solo.sp?.id || solo.id : '');
  const height = () => /** @type {Height} */ (solo ? 'full' : 'peek');

  /** How tall the tools stand now: what is laid out, a room no taller than leaves the photo its share. */
  const px = () => {
    const H = host.parentElement?.clientHeight || innerHeight;
    const round = [...host.children].reduce((n, c) => n + (c === body ? 0 : /** @type {HTMLElement} */ (c).offsetHeight), 0);
    if (body.hidden) return round;
    const pane = solo?.sp ? spEl : panes.get(tab)?.el, cs = pane ? getComputedStyle(body) : null, need = (pane?.offsetHeight || 0) + (cs ? parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) : 0);
    return Math.min(Math.round(H * (alone() ? 0.68 : 0.62)), round + Math.ceil(need));
  };
  let stood = 0;
  /** The tools' room follows what they need (a row that comes or goes, a list that opens). */
  const fit = () => {
    if (o.docked?.()) return;
    const n = px();
    if (Math.abs(n - stood) < 1) return;
    stood = n;
    host.style.setProperty('--t2-sheet-h', `${n}px`);
    o.onHeight?.(height(), n);
  };
  const grown = new ResizeObserver(fit);
  for (const el of [peekEl, foot, o.tabsEl, ...(o.subsEl ? [o.subsEl] : []), spEl]) grown.observe(el);
  body.append(spEl);
  /** Lays out the tool in hand or the room, whichever it is now. */
  function lay() {
    const docked = !!o.docked?.();
    host.dataset.height = height();
    const sp = solo?.sp;
    host.classList.toggle('room', !!solo); host.classList.toggle('solo', !!alone());
    foot.hidden = !solo;
    peekEl.hidden = (!!solo && !sp?.strip) || docked; body.hidden = sp ? !sp.body && !docked : !solo && !docked;
    spEl.hidden = !sp?.body; if (tab) paneOf(tab).el.hidden = !!sp?.body;
    fillPeek(); drawFoot();
    fit();
  }
  /** @param {Height} hh */
  function setHeight(hh) {
    if (hh === 'peek') closeRoom(); else if (!solo) openRoom(ALL); else lay();
  }

  // ---- a room ------------------------------------------------------------------------------------------------------
  /** One section alone, or all the tab's. @param {string} id */
  function openRoom(id) {
    const s = id === ALL ? null : toolOf(tab)?.sections.find((x) => x.id === id);
    if (id !== ALL && (!s || s.hidden?.())) return;
    if (solo?.id === id) return;
    if (id === ALL && o.docked?.()) return;
    o.settle?.();
    const drop = endSpecial() ?? (solo ? solo.drop : o.layer?.(tab, () => { if (solo) { solo.drop = null; closeRoom(); } }) || null);
    solo = { id, drop };
    drawPane(tab);
    const p = paneOf(tab), sec = s ? /** @type {HTMLElement | null} */ (p.heads.get(id)?.parentElement || null) : null;
    for (const el of p.el.children) el.classList.toggle('alone', el === sec);
    body.hidden = false;   // (before it is drawn: a histogram asks whether it is in sight)
    if (sec) { sec.classList.add('open'); p.open.get(id)?.(); }
    titleK.textContent = s?.title || (tab === 'looks' ? 'All looks' : `All ${TAB_INFO[tab].title.toLowerCase()} controls`);
    titleK.setAttribute('aria-label', s ? `${s.title}: hold to see the photo without it` : titleK.textContent);
    lay();
    body.scrollTop = 0;
    onRoom(id === ALL ? 'all' : id);
    doneK.focus({ preventScroll: true });
  }
  /** Ends a room that is no part of a tab, when one is open; its place on the back ladder, for the room that follows it. */
  function endSpecial() {
    const was = solo;
    if (!was?.sp) return null;
    solo = { id: '', drop: was.drop }; spEl.replaceChildren(); was.sp.closed?.();
    return was.drop;
  }
  /** Opens a room that is no part of a tab. @param {Special} sp */
  function special(sp) {
    if (solo?.sp?.id === sp.id) return;
    o.settle?.();
    if (sp.own) closeRoom();
    const drop = sp.own ? null : endSpecial() ?? (solo ? solo.drop : o.layer?.(sp.id, () => { if (solo) { solo.drop = null; closeRoom(); } }) || null);
    solo = { id: `!${sp.id}`, drop, sp };
    spEl.replaceChildren(); sp.body?.(spEl);
    titleK.textContent = sp.title; titleK.setAttribute('aria-label', sp.title);
    lay();
    body.scrollTop = 0;
    onRoom(sp.id);
    doneK.focus({ preventScroll: true });
  }
  /** Back to the strip, every section in its place again. */
  function closeRoom() {
    if (!solo) return;
    o.settle?.();
    const sp = solo.sp; if (sp) { const drop = endSpecial(); solo = null; drop?.(); lay(); onRoom(''); return; }
    const was = solo, sec = panes.get(tab)?.heads.get(was.id)?.parentElement, s = toolOf(tab)?.sections.find((x) => x.id === was.id);
    solo = null;
    was.drop?.();
    for (const el of panes.get(tab)?.el.children || []) el.classList.remove('alone');
    if (sec && s && !s.bare && !kept(`open.${tab}.${was.id}`, s.open ?? true)) { sec.classList.remove('open'); /** @type {HTMLElement} */ (sec.lastElementChild).hidden = true; }
    lay();
    onRoom('');
  }
  const inRoom = () => { if (solo?.sp) return []; const l = toolOf(tab)?.sections.filter((x) => !x.hidden?.()) || []; return alone() ? l.filter((x) => x.id === alone()) : l; };
  const count = (/** @type {Section[]} */ l) => l.reduce((n, x) => { try { return n + x.edited(); } catch { return n; } }, 0);
  function drawFoot() {
    if (!solo) return;
    const sp = solo.sp; undoK.hidden = sp?.undo === false; redoK.hidden = undoK.hidden || !again; resetK.hidden = !!sp && !sp.paths && !sp.reset;
    resetK.disabled = sp ? !!sp.paths && !o.edited?.(sp.paths()) : !count(inRoom());
  }
  undoK.addEventListener('click', () => o.undo?.()); redoK.addEventListener('click', () => o.redo?.());
  doneK.addEventListener('click', () => { if (solo?.sp?.done) solo.sp.done(); else closeRoom(); });
  resetK.addEventListener('click', () => {
    o.settle?.();
    if (solo?.sp) { if (solo.sp.reset) solo.sp.reset(); else if (solo.sp.paths) o.reset?.(solo.sp.paths(), `${solo.sp.title} reset`); drawFoot(); return; }
    const l = inRoom().filter((x) => count([x]));
    if (l.length === 1 || !o.reset) { l.forEach((x) => x.reset()); } else {
      const paths = l.flatMap((x) => x.paths?.() || []);
      if (paths.length) o.reset(paths, `${TAB_INFO[tab].title} reset`);
      for (const x of l) if (!x.paths) x.reset();
    }
    refreshHeads(tab);
  });
  holdKey(titleK, (on) => { const s = alone() && !solo?.sp && inRoom()[0]; if (s) { s.beforeAfter(on); titleK.classList.toggle('on', on); } });

  /** The tab's peek, drawn while that height shows and taken away when it does not (nothing of it is there twice). */
  let peeked = '';
  function fillPeek() {
    const want = peekEl.hidden ? '' : tab;
    if (want === peeked) return;
    if (typeof unpeek === 'function') unpeek();
    unpeek = undefined; peeked = want; peekEl.replaceChildren();
    if (!want) return;
    const t = toolOf(want);
    if (t?.peek) unpeek = t.peek(peekEl);
    else if (!t) peekEl.append(h('p', { class: 't2-empty' }, `${TAB_INFO[want]?.title || want} comes with ${TAB_INFO[want]?.owner}.`));
  }

  /** @param {string} id */
  function paneOf(id) {
    let p = panes.get(id);
    if (!p) { p = { el: h('div', { class: 't2-pane', role: 'tabpanel', id: `t2-pane-${id}`, 'aria-labelledby': `t2-tab-${id}`, dataset: { tab: id } }), built: new Set(), heads: new Map(), open: new Map() }; panes.set(id, p); body.append(p.el); grown.observe(p.el); }
    return p;
  }
  /** Draws a tab's sections (each header always; a body the first time it is open), preserving `t.sections` order. @param {string} id */
  function drawPane(id) {
    const p = paneOf(id), t = toolOf(id);
    if (!t) { p.el.replaceChildren(h('p', { class: 't2-empty' }, `${TAB_INFO[id]?.title || id} comes with ${TAB_INFO[id]?.owner || 'its package'}.`)); return; }
    for (let i = 0; i < t.sections.length; i++) {
      const s = t.sections[i];
      if (s.hidden?.() || p.heads.has(s.id)) continue;
      let before = /** @type {HTMLElement | null} */ (null);
      for (let j = i + 1; j < t.sections.length; j++) { const hNext = p.heads.get(t.sections[j].id); if (hNext?.parentElement) { before = hNext.parentElement; break; } }
      const el = sectionEl(id, s, p);
      if (before) p.el.insertBefore(el, before); else p.el.append(el);
    }
    for (const [sid, el] of p.heads) { const s = t.sections.find((x) => x.id === sid); /** @type {HTMLElement} */ (el.parentElement).hidden = !s || !!s.hidden?.(); }
    refreshHeads(id);
  }
  /** One section: its header (chevron, title, edited dot, eye, reset) and its body. @param {string} tabId @param {Section} s @param {{ el: HTMLElement, built: Set<string>, heads: Map<string, HTMLElement>, open: Map<string, () => void> }} p */
  function sectionEl(tabId, s, p) {
    const open = s.bare || kept(`open.${tabId}.${s.id}`, s.open ?? true);
    const bodyEl = h('div', { class: 't2-sec-body', id: `t2-sec-${tabId}-${s.id}`, hidden: !open });
    const toggle = h('button', { type: 'button', class: 't2-sec-toggle', 'aria-expanded': String(open), 'aria-controls': bodyEl.id },
      icon('caret-down', 18), h('span', { class: 't2-sec-title' }, s.title), h('span', { class: 't2-sec-dot', 'aria-hidden': 'true' }), h('span', { class: 't2-sec-count' }));
    const eye = h('button', { type: 'button', class: 't2-sec-key t2-sec-eye', 'aria-label': `Hold to see the photo without ${s.title}` }, icon('eye', 18));
    const reset = h('button', { type: 'button', class: 't2-sec-key', 'aria-label': `Reset ${s.title}` }, icon('arrow-counter-clockwise', 18));
    const head = h('div', { class: 't2-sec-head' }, toggle, ...(s.keys?.() || []), eye, reset);
    const sec = h('section', { class: `t2-sec${open ? ' open' : ''}${s.bare ? ' bare' : ''}`, dataset: { section: s.id } }, head, bodyEl);
    toggle.addEventListener('click', () => {
      if (alone()) return;
      const now = bodyEl.hidden;
      bodyEl.hidden = !now; sec.classList.toggle('open', now); toggle.setAttribute('aria-expanded', String(now)); keep(`open.${tabId}.${s.id}`, now);
      if (now) build();
    });
    reset.addEventListener('click', () => { s.reset(); refreshHeads(tabId); });
    holdKey(eye, (on) => { s.beforeAfter(on); eye.classList.toggle('on', on); });
    const build = () => { if (p.built.has(s.id)) return; p.built.add(s.id); s.render(bodyEl); };
    if (open) build();
    p.open.set(s.id, () => { bodyEl.hidden = false; build(); });
    p.heads.set(s.id, head);
    return sec;
  }
  /** The edited dots, counts, and live hidden() visibility of a tab's sections. @param {string} id */
  function refreshHeads(id) {
    const p = panes.get(id), t = toolOf(id);
    if (!p || !t) return;
    for (let i = 0; i < t.sections.length; i++) {
      const s = t.sections[i], hide = !!s.hidden?.();
      let head = p.heads.get(s.id);
      if (!hide && !head) {
        let before = /** @type {HTMLElement | null} */ (null);
        for (let j = i + 1; j < t.sections.length; j++) { const hNext = p.heads.get(t.sections[j].id); if (hNext?.parentElement) { before = hNext.parentElement; break; } }
        const el = sectionEl(id, s, p);
        if (before) p.el.insertBefore(el, before); else p.el.append(el);
        head = p.heads.get(s.id);
      }
      if (!head) continue;
      /** @type {HTMLElement} */ (head.parentElement).hidden = hide;
      if (hide) continue;
      let n = 0; try { n = s.edited(); } catch { n = 0; }
      head.classList.toggle('edited', n > 0);
      /** @type {HTMLElement} */ (head.querySelector('.t2-sec-count')).textContent = n > 1 ? String(n) : '';
      /** @type {HTMLElement} */ (head.querySelector('.t2-sec-toggle')).setAttribute('aria-label', `${s.title}${n ? `, ${n} changed` : ''}`);
      s.refresh?.();
    }
    if (id === tab) drawFoot();
  }
  /** Shows a tab: its tool in hand, its sections. @param {string} id */
  function show(id) {
    if (id === tab) { closeRoom(); return; }
    o.settle?.(); closeRoom();
    const was = tab ? toolOf(tab) : null;
    if (was?.unmount) try { was.unmount(); } catch (e) { console.error(e); }
    tab = id;
    for (const [k, p] of panes) p.el.hidden = k !== id;
    const t = toolOf(id);
    // (a room's sections are drawn as it opens: the strip alone is what a tab costs)
    if (o.docked?.()) drawPane(id); else if (panes.has(id)) refreshHeads(id);
    paneOf(id).el.hidden = false;
    lay();
    if (t?.mount) try { t.mount(paneOf(id).el); } catch (e) { console.error(e); }
    body.scrollTop = 0;
    o.onTab?.(id);
    if (o.start?.() === 'full' && MODES[0].tabs.includes(id) && !o.docked?.()) openRoom(ALL);
  }
  toolEvents.addEventListener('registered', (e) => {
    const id = /** @type {CustomEvent} */ (e).detail, p = panes.get(id);
    if (p) { grown.unobserve(p.el); p.el.remove(); panes.delete(id); }
    if (id !== tab) return;
    // (the tab that is up is drawn afresh, and its room with it: the room keeps its place on the back ladder)
    const at = body.scrollTop, was = solo;
    solo = null; tab = ''; peeked = '';
    show(id);
    if (!was || solo) return;
    if (was.sp) { solo = was; lay(); return; }
    solo = { id: '', drop: was.drop }; openRoom(was.id); body.scrollTop = at;
    if (!/** @type {any} */ (solo).id) { solo = null; was.drop?.(); lay(); onRoom(''); }
  });

  toolEvents.addEventListener('open', (e) => { const { tab: t, section } = /** @type {CustomEvent} */ (e).detail; if (!host.isConnected) return; if (t !== tab) o.onOpen?.(t); openRoom(section || ALL); });
  // (the strip asked for: a tool was found there)
  toolEvents.addEventListener('strip', (e) => { if (host.isConnected && /** @type {CustomEvent} */ (e).detail === tab && !o.docked?.()) closeRoom(); });
  toolEvents.addEventListener('refresh', () => { if (tab && host.isConnected) refreshHeads(tab); });

  return {
    show, tab: () => tab, height, setHeight, px,
    /** The document changed: each shown section's dots, and the section's own refresh. */
    refresh: () => { if (tab) refreshHeads(tab); },
    /** Sections a tool says are hidden now may show (the engine's abilities known, a photo opened). */
    redraw: () => { if (tab && (solo || o.docked?.())) drawPane(tab); },
    /** Re-lays for docked or not (landscape ↔ portrait). */
    relayout: () => { stood = 0; if (o.docked?.()) { if (solo?.id === ALL) closeRoom(); if (tab) drawPane(tab); host.style.removeProperty('--t2-sheet-h'); } lay(); },
    /** All the tab's controls, in a room of their own. */
    all: () => openRoom(ALL),
    close: closeRoom, special,
    /** Whether there is anything to take back (the room's own Undo). @param {boolean} u */
    can: (/** @type {boolean} */ u, /** @type {boolean} */ r) => { undoK.disabled = !u; again = r; redoK.hidden = undoK.hidden || !r; },
    /** The section shown alone, or ''. */
    alone,
    /** How many of the tab's controls are changed. */
    count: () => count(toolOf(tab)?.sections.filter((x) => !x.hidden?.()) || []),
  };
}

/** A key that is held: `fn(true)` once it has been held 120 ms (a tap does nothing), `fn(false)` as it lets go.
 * Keyboard: held Space or Enter. @param {HTMLElement} el @param {(on: boolean) => void} fn */
export function holdKey(el, fn) {
  let t = 0, on = false;
  const end = (/** @type {Event} */ e) => { if (e?.type === 'lostpointercapture' && e.target !== el) return; clearTimeout(t); if (on) { on = false; fn(false); } };
  el.addEventListener('pointerdown', (e) => { try { el.setPointerCapture(e.pointerId); } catch { /* fine */ } t = window.setTimeout(() => { on = true; fn(true); }, 120); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, end);
  el.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !on && !e.repeat) { e.preventDefault(); on = true; fn(true); } });
  el.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') end(e); });
  el.addEventListener('blur', end);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
