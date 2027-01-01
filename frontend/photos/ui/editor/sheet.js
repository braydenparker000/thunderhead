// @ts-check
// The tool sheet (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.2): under the photo, the tools. Five modes stand in a fixed
// row at the foot of the screen (Edit, Crop, Mask, Heal, Looks), where a thumb rests and where they never move; Edit's
// own five tabs (Light, Color, Detail, Effects, Lens) and Auto stand over its controls; between the two rows, the tab's
// sections. Portrait: three heights, peek (the tab's most-used controls as a row of discs and the active one's scale), half
// and full, dragged by the hump and remembered per tab; the photo gives way above it, never under it. Landscape and
// wide screens: a panel docked right with the same sections and no heights (§4.5), its modes along the top.
// A section collapses and expands from its header, which carries its edited dot (and count), its reset and its
// before/after eye (press and hold). Tabs change by a tap only: nothing here listens for a sideways swipe.
//
// The tools come from their own modules through `registerTool` (WP7's: light, color, detail, effects, optics, looks;
// WP8's: crop, layers, retouch). This module only lays them out.
import { h } from '../controls/h.js';
import { icon } from '../controls/icons.js';

const SVG = 'http://www.w3.org/2000/svg';
/** The hump of a camera's top plate, with the milled edge a thumb finds: what the sheet is dragged by. */
function hump() {
  const s = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 132 16', width: '132', height: '16', class: 't2-hump', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  for (const [cls, d] of [['t2-hump-plate', 'M0 14C16 14 20 0 38 0H94C112 0 116 14 132 14V16H0z'], ['t2-hump-knurl', 'M58 6.5v4M62 5v7M66 4v9M70 5v7M74 6.5v4']]) { const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', cls); p.setAttribute('d', d); s.append(p); }
  return s;
}

/** A part of a tab. `render(el)` fills its body once, the first time it is opened; `edited()` counts the changed controls
 * in it (0: no dot); `reset()` puts them back; `beforeAfter(on)` shows the photo without them while held. Optional:
 * `hidden()` true leaves it out (nothing in it the engine draws yet), `open` (expanded the first time), `bare` (no
 * header, always open: what a tool is for, as Crop's ruler or the new masks' tiles; it offers its own reset), `peek` (the
 * controls this section offers the peek row: [id, label, text()] and `activate(id)`), `refresh()` (the document changed), `keys()` (small keys for its header: Auto, an eyedropper).
 * @typedef {{ id: string, title: string, render: (el: HTMLElement) => void, edited: () => number, reset: () => void, beforeAfter: (on: boolean) => void,
 *   hidden?: () => boolean, open?: boolean, bare?: boolean, refresh?: () => void, keys?: () => HTMLElement[] }} Section */
/** A tab's tool. `mount(el)` runs each time the tab is shown (el: the tab's own element in the sheet), `unmount()` as
 * it is left: for what a tool puts over the photo (a crop frame, mask handles). `peek(el)`, when given, draws the
 * tab's peek height (else the first open section's first rows show). `icon`: a glyph's name (controls/glyphs.js).
 * @typedef {{ title: string, icon?: string, sections: Section[], mount?: (el: HTMLElement) => void, unmount?: () => void,
 *   peek?: (el: HTMLElement) => (() => void) | void }} Tool */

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
/** 'registered' { detail: tabId } after a tool is registered (a sheet already up draws it then); 'refresh' when what a
 * tool's sections show changed with no change to the photo (another mask chosen). */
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

/** @typedef {'peek' | 'half' | 'full'} Height */
export const HEIGHTS = /** @type {Height[]} */ (['peek', 'half', 'full']);
const KEY = 't2.sheet.';
const kept = (/** @type {string} */ k, /** @type {any} */ def) => { try { const v = localStorage.getItem(KEY + k); return v === null ? def : JSON.parse(v); } catch { return def; } };
const keep = (/** @type {string} */ k, /** @type {any} */ v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* not kept */ } };

/** The sheet in `host`. `start`: the height a tab with none remembered opens at (Settings › Tool sheet opens at).
 * @param {HTMLElement} host @param {{ start?: Height, onHeight?: (h: Height, px: number) => void, onTab?: (tab: string) => void,
 *   docked?: () => boolean, tabsEl: HTMLElement, subsEl?: HTMLElement }} o */
export function createSheet(host, o) {
  const grab = h('div', { class: 't2-grab', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Sheet height', tabindex: '0' }, hump());
  const body = h('div', { class: 't2-sheet-body' });
  const peekEl = h('div', { class: 't2-peek' });
  host.append(grab, o.tabsEl, ...(o.subsEl ? [o.subsEl] : []), peekEl, body);   // (the modes stand last on a phone by CSS order: the keyboard meets them first either way)
  /** @type {Map<string, { el: HTMLElement, built: Set<string>, heads: Map<string, HTMLElement> }>} */
  const panes = new Map();
  let tab = '', height = /** @type {Height} */ ('peek'), unpeek = /** @type {(() => void) | void} */ (undefined);

  /** The px of a height on this screen (§4.1: peek 214 over the modes' row, half 40 %, full 88 % of the screen; half was 46 %
   * until the rows went from 56 to 48 px: the same rows show and the photo has 50 px more on a 832 px screen). @param {Height} hh */
  const px = (hh) => { const H = host.parentElement?.clientHeight || innerHeight; return hh === 'peek' ? 214 + 64 : hh === 'half' ? Math.round(H * 0.40) + 56 : Math.round(H * 0.88); };
  function setHeight(/** @type {Height} */ hh, remember = true) {
    height = hh;
    host.dataset.height = hh;
    host.style.setProperty('--t2-sheet-h', `${px(hh)}px`);
    if (remember && tab) keep(`h.${tab}`, hh);
    peekEl.hidden = hh !== 'peek' || !!o.docked?.();
    body.hidden = hh === 'peek' && !o.docked?.();
    grab.setAttribute('aria-valuetext', hh);
    o.onHeight?.(hh, px(hh));
  }

  /** @param {string} id */
  function paneOf(id) {
    let p = panes.get(id);
    if (!p) { p = { el: h('div', { class: 't2-pane', role: 'tabpanel', id: `t2-pane-${id}`, 'aria-labelledby': `t2-tab-${id}`, dataset: { tab: id } }), built: new Set(), heads: new Map() }; panes.set(id, p); body.append(p.el); }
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
  /** One section: its header (chevron, title, edited dot, eye, reset) and its body. @param {string} tabId @param {Section} s @param {{ el: HTMLElement, built: Set<string>, heads: Map<string, HTMLElement> }} p */
  function sectionEl(tabId, s, p) {
    const open = s.bare || kept(`open.${tabId}.${s.id}`, s.open ?? true);
    const bodyEl = h('div', { class: 't2-sec-body', id: `t2-sec-${tabId}-${s.id}`, hidden: !open });
    const toggle = h('button', { type: 'button', class: 't2-sec-toggle', 'aria-expanded': String(open), 'aria-controls': bodyEl.id },
      icon('caret-down', 16), h('span', { class: 't2-sec-title' }, s.title), h('span', { class: 't2-sec-dot', 'aria-hidden': 'true' }), h('span', { class: 't2-sec-count' }));
    const eye = h('button', { type: 'button', class: 't2-sec-key t2-sec-eye', 'aria-label': `Hold to see the photo without ${s.title}` }, icon('eye', 18));
    const reset = h('button', { type: 'button', class: 't2-sec-key', 'aria-label': `Reset ${s.title}` }, icon('arrow-counter-clockwise', 18));
    const head = h('div', { class: 't2-sec-head' }, toggle, ...(s.keys?.() || []), eye, reset);
    const sec = h('section', { class: `t2-sec${open ? ' open' : ''}${s.bare ? ' bare' : ''}`, dataset: { section: s.id } }, head, bodyEl);
    toggle.addEventListener('click', () => {
      const now = bodyEl.hidden;
      bodyEl.hidden = !now; sec.classList.toggle('open', now); toggle.setAttribute('aria-expanded', String(now)); keep(`open.${tabId}.${s.id}`, now);
      if (now) build();
    });
    reset.addEventListener('click', () => { s.reset(); refreshHeads(tabId); });
    holdKey(eye, (on) => { s.beforeAfter(on); eye.classList.toggle('on', on); });
    const build = () => { if (p.built.has(s.id)) return; p.built.add(s.id); s.render(bodyEl); };
    if (open) build();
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
  }
  /** Shows a tab: its pane, its peek, its remembered height. @param {string} id */
  function show(id) {
    if (id === tab) return;
    const was = tab ? toolOf(tab) : null;
    if (was?.unmount) try { was.unmount(); } catch (e) { console.error(e); }
    tab = id;
    for (const [k, p] of panes) p.el.hidden = k !== id;
    drawPane(id);
    paneOf(id).el.hidden = false;
    const t = toolOf(id);
    if (typeof unpeek === 'function') unpeek();
    peekEl.replaceChildren();
    unpeek = t?.peek ? t.peek(peekEl) : undefined;
    if (!t?.peek) peekEl.append(h('p', { class: 't2-empty' }, t ? 'Drag the sheet up for this tab’s tools.' : `${TAB_INFO[id]?.title || id} comes with ${TAB_INFO[id]?.owner}.`));
    // its remembered height; a tab with nothing to show at peek height (Crop, Layers, Retouch) opens at half rather
    // than on a line asking for a drag
    const to = kept(`h.${id}`, o.start || 'peek');
    setHeight(to === 'peek' && !t?.peek ? 'half' : to, false);
    if (t?.mount) try { t.mount(paneOf(id).el); } catch (e) { console.error(e); }
    body.scrollTop = 0;
    o.onTab?.(id);
  }
  toolEvents.addEventListener('registered', (e) => { const id = /** @type {CustomEvent} */ (e).detail; if (panes.has(id)) { panes.get(id)?.el.remove(); panes.delete(id); } if (id === tab) { const at = body.scrollTop; tab = ''; show(id); body.scrollTop = at; } });

  toolEvents.addEventListener('refresh', () => { if (tab && host.isConnected) refreshHeads(tab); });

  // the grabber: dragged, the sheet follows the finger and snaps to the nearest height; tapped, it steps up (peek → half → full → peek)
  /** @type {null | { y: number, h0: number, id: number, moved: boolean }} */
  let g = null;
  const startDrag = (/** @type {PointerEvent} */ e) => {
    if (o.docked?.()) return;
    g = { y: e.clientY, h0: px(height), id: e.pointerId, moved: false };
    try { /** @type {HTMLElement} */ (e.currentTarget).setPointerCapture(e.pointerId); } catch { /* still dragged */ }
    host.classList.add('dragging');
  };
  const drag = (/** @type {PointerEvent} */ e) => {
    if (!g || e.pointerId !== g.id) return;
    const dy = g.y - e.clientY;
    if (Math.abs(dy) > 4) g.moved = true;
    if (g.moved) host.style.setProperty('--t2-sheet-h', `${Math.max(px('peek') - 40, Math.min(px('full'), g.h0 + dy))}px`);
  };
  const drop = (/** @type {PointerEvent} */ e) => {
    if (!g || e.pointerId !== g.id) return;
    const dy = g.y - e.clientY, moved = g.moved; g = null; host.classList.remove('dragging');
    if (!moved) { setHeight(height === 'peek' ? 'half' : height === 'half' ? 'full' : 'peek'); return; }
    const to = px(height) + dy, near = HEIGHTS.reduce((a, b) => (Math.abs(px(b) - to) < Math.abs(px(a) - to) ? b : a));
    // a fling past half a step carries on in its direction
    setHeight(near);
  };
  for (const el of [grab]) {
    el.addEventListener('pointerdown', startDrag); el.addEventListener('pointermove', drag);
    el.addEventListener('pointerup', drop); el.addEventListener('pointercancel', drop);
  }
  grab.addEventListener('keydown', (e) => {
    const i = HEIGHTS.indexOf(height);
    if (e.key === 'ArrowUp' && i < 2) { e.preventDefault(); setHeight(HEIGHTS[i + 1]); }
    else if (e.key === 'ArrowDown' && i > 0) { e.preventDefault(); setHeight(HEIGHTS[i - 1]); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setHeight(HEIGHTS[(i + 1) % 3]); }
  });

  return {
    show, tab: () => tab, height: () => height, setHeight, px,
    /** The document changed: each shown section's dots, and the section's own refresh. */
    refresh: () => { if (tab) refreshHeads(tab); },
    /** Sections a tool says are hidden now may show (the engine's abilities known, a photo opened). */
    redraw: () => { if (tab) drawPane(tab); },
    /** Re-lays for docked or not (landscape ↔ portrait). */
    relayout: () => setHeight(height, false),
    /** A tap on the active tab: peek ↔ half. */
    toggle: () => setHeight(height === 'peek' ? 'half' : 'peek'),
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
