// @ts-check
// The editor screen (docs/design/EDITOR-ARCHITECTURE.md §4.1, §4.5): the top bar; the photo (hosted: WP10's viewer, or
// today's slot); the sheet under it with the five modes at its foot in portrait, a 360 px panel docked right on wide or
// landscape screens. Registered as the shell's `editor` screen (WP6: ui/shell/start.js imports this module). Its keys (§4.5)
// work whenever it shows and no field or sheet has them.
import { h } from '../controls/h.js';
import * as deps from './deps.js';
import { createSheet, MODES, TABS, toolEvents, toolOf } from './sheet.js';
import { tabRow } from './tabs.js';
import { topbar } from './topbar.js';
import { openMenu, openVersions, openView, historyRoom, copy, paste, resetAll } from './menu.js';
import { openFind } from './find.js';
import { openMore, closeMore, moreOpen } from './more.js';
import { settle } from '../controls/slider.js';
import { target } from './target.js';
import { popRoot, popOpen, closeAll } from './pop.js';
import { cornerHistogram } from './hist.js';
import { photoArea, stopPicking } from './pick.js';
import { dial } from '../controls/dial.js';
import { scheduleRefresh, active, activeEvents, refreshAll } from '../tools/kit.js';
import { aiming } from '../tools/aimkey.js';
import '../tools/light.js';
import '../tools/color.js';
import '../tools/detail.js';
import '../tools/looks.js';

const TAB_KEY = 't2.tab';
/** Whether one of Edit's five tabs is up in this editor. */
const EDIT_TABS = MODES[0].tabs;
/** The editor in `el`. Returns its handle (route, unmount). @param {HTMLElement} el @param {{ tool?: string }} [o] */
export async function mountEditor(el, o = {}) {
  await deps.ready;
  void deps.loadOtherTools();   // (their tabs fill in as they register: sheet.js redraws a shown tab)
  const root = h('div', { class: 't2-ed', dataset: { layout: 'portrait' } });
  const photo = h('div', { class: 't2-photo' });
  const status = h('div', { class: 't2-status', role: 'status', hidden: true });
  photo.append(status);
  const sheetEl = h('div', { class: 't2-sheet' });
  const dialSlot = h('div', { class: 't2-dial-slot', hidden: true });
  const undo = () => { settle(); const t = deps.doc().undo(); deps.say(t ? `Undid ${t}` : 'Nothing to undo'); if (t) deps.tick('end'); };
  const redo = () => { settle(); const t = deps.doc().redo(); deps.say(t ? `Redid ${t}` : 'Nothing to redo'); if (t) deps.tick('end'); };
  const bar = topbar({
    back: () => deps.back(),
    undo: () => undo(), redo: () => redo(),
    history: () => history(),
    compare: () => compare(),
    peek: (on) => { settle(); const v = deps.viewer(); if (v?.holdBefore) v.holdBefore(on); else deps.doc().compare('*', on); root.classList.toggle('comparing', on); corner?.place(); },   // (the viewer's before pane when it is there)
    histogram: (on) => scopes(on),
    menu: () => openMenu({ viewer: () => vw, compare: () => compare(), closer: () => closer(), view: () => view(), find: () => find(), history: () => history() }),
    exportIt: () => deps.openExport(),
  });
  const tabs = tabRow({ onPick: (id) => show(id), onAgain: () => sheet.close(), more: (id, word, held) => more(id, word, held), auto: () => auto() });
  const docked = () => root.dataset.layout === 'docked';
  const sheet = createSheet(sheetEl, {
    tabsEl: tabs.el, subsEl: tabs.subs, docked, start: () => (deps.setting('ui.sheetStart', 'peek') === 'peek' ? 'peek' : 'full'),
    onOpen: (id) => show(id), undo: () => undo(), settle, reset: (paths, label) => deps.doc().reset(paths, label), edited: (paths) => paths.some((p) => deps.doc().edited(p)),
    layer: (id, close) => deps.overlay('sheet', `ed-room-${id}`, close),
    onRoom: (id) => { root.dataset.room = id; root.classList.toggle('roomy', !!id); aim.sync(); corner?.place(); syncDial(); },
    onTab: (id) => { tabs.select(id); try { sessionStorage.setItem(TAB_KEY, id); } catch { /* not kept */ } },
  });
  sheetEl.append(dialSlot);
  // (dragging on the photo is a room of its own over Light's or Color's strip, unless the curve or the mixer is open: then it is theirs)
  const aim = target({ tab: () => sheet.tab(), alone: () => sheet.alone(), changed: (on) => {
    root.classList.toggle('aiming', on); aiming(on);
    if (on && !sheet.alone()) sheet.special({ id: 'aim', title: 'Drag on the photo', strip: true, closed: () => aim.stop() }); else if (!on && sheet.alone() === 'aim') sheet.close();
  } });
  /** Before and after: the comparison's own mode, its keys in the sheet where the sheet is under the photo. */
  const compare = () => { settle(); closeMore(); aim.stop(); const v = deps.viewer(); if (v?.toggleCompare) v.toggleCompare(); };
  const offKeys = { f: () => {} };
  /** The history as a strip of film. */
  const history = () => { let off = () => {}; root.classList.remove('bare'); sheet.special({ id: 'history', title: 'History', body: (el) => { off = historyRoom(el, deps.viewer()); }, closed: () => off() }); };
  /** The photo as large as it can be, at its own pixels. */
  const closer = () => {
    const v = deps.viewer();
    root.classList.remove('bare'); stopPicking(); aim.stop();
    sheet.special({ id: 'closer', title: 'Look closer', undo: false, closed: () => { v?.closer?.(false); v?.zoomTo?.('fit'); } });
    v?.closer?.(true); setTimeout(() => { if (sheet.alone() === 'closer') v?.zoomTo?.('100'); }, 340);   // (once the photo has its new room)
  };
  const view = () => openView(deps.viewer(), corner ? { on: corner.on, flip: () => { corner?.toggle(); } } : null);
  let corner = /** @type {ReturnType<typeof cornerHistogram> | null} */ (null);
  /** What a tab has besides its strip, from its word: its larger tools, drag on the photo, and all its controls. @param {string} id @param {HTMLElement} word @param {boolean} held */
  const more = (id, word, held) => {
    settle();
    const n = sheet.count(), name = toolOf(id)?.title || '';
    const doors = [...(toolOf(id)?.doors?.() || []).filter((d) => !d.hidden?.()),
      ...(['light', 'color'].includes(id) ? [{ id: 'aim', title: 'Drag on the photo', icon: 'target', run: () => { if (!aim.on()) aim.toggle(); } }] : []),
      ...(docked() ? [] : [{ id: 'all', title: `All ${name.toLowerCase()} controls`, icon: 'sliders-horizontal', says: () => (n ? `${n} set` : ''), run: () => sheet.all() }])];
    return doors.length ? openMore({ root, word, name, doors, held, open: (section) => toolEvents.dispatchEvent(new CustomEvent('open', { detail: { tab: id, section } })) }) : null;
  };
  /** Auto for the tab that is up (Color: the white balance; the others: the light), and back with a second tap while the photo still has what it set. */
  let autoSet = /** @type {null | { color: boolean, edit: any }} */ (null);
  const modeIsEdit = () => EDIT_TABS.includes(sheet.tab());
  const isAuto = () => !!autoSet && autoSet.color === (sheet.tab() === 'color') && autoSet.edit === deps.doc().edit();
  const auto = async () => {
    settle();
    if (isAuto()) { autoSet = null; undo(); return; }
    const color = sheet.tab() === 'color', was = deps.doc().edit();
    await (color ? deps.engine.autoWb() : deps.engine.auto());
    deps.tick('end');
    const now = deps.doc().edit();
    if (now !== was) autoSet = { color, edit: now };
    tabs.auto(isAuto());
  };
  /** Finds any tool, and what the screen itself can do. */
  const find = () => openFind([
    { id: 'target', name: 'Drag on the photo', where: 'Light, Color', icon: 'target', words: 'point pick tone part touch targeted', run: () => { if (!['light', 'color'].includes(sheet.tab())) show('light'); if (!aim.on()) aim.toggle(); } },
    { id: 'auto', name: 'Auto light', where: 'Light', icon: 'magic-wand', words: 'automatic fix enhance', run: () => { if (!modeIsEdit()) show('light'); void auto(); } },
    { id: 'upright', name: 'Upright', where: 'Crop', icon: 'upright', words: 'straighten buildings perspective vertical lines crooked auto', run: () => { show('crop'); document.dispatchEvent(new CustomEvent('tools:upright')); } },
    { id: 'compare', name: 'Before and after', where: 'View', icon: 'compare', words: 'compare original side by side', run: () => compare() },
    { id: 'closer', name: 'Look closer', where: 'View', icon: 'zoom', words: 'zoom 100% 200% pixels full detail sharp', run: () => closer() },
    { id: 'scopes', name: 'Scopes', where: 'View', icon: 'chart-bar', words: 'histogram waveform vectorscope clipping', run: () => scopes() },
    { id: 'view', name: 'View', where: 'View', icon: 'chart-bar', words: 'histogram clipping grid focus peaking false color soft proof gamut', run: () => view() },
    { id: 'history', name: 'History', where: 'Photo', icon: 'clock-counter-clockwise', words: 'steps undo back', run: () => history() },
    { id: 'versions', name: 'Versions', where: 'Photo', icon: 'copy', words: 'snapshot variant copy virtual', run: () => openVersions() },
    { id: 'copy', name: 'Copy settings', where: 'Photo', icon: 'copy', words: 'sync batch', run: () => void copy(true) },
    { id: 'paste', name: 'Paste settings', where: 'Photo', icon: 'paste', words: 'sync batch', run: () => void paste(false) },
    { id: 'reset', name: 'Reset all', where: 'Photo', icon: 'arrow-counter-clockwise', words: 'start over clear original', run: () => void resetAll() },
    { id: 'export', name: 'Export', where: 'Photo', icon: 'export', words: 'save share jpeg download', run: () => deps.openExport() },
  ]);
  root.append(bar.el, photo, sheetEl);
  el.append(root);
  popRoot(root); photoArea(photo);
  const offViewer = await deps.mountViewer(photo);
  const vw = deps.viewer();
  if (vw?.onCompare) offKeys.f = vw.onCompare((/** @type {HTMLElement | null} */ keys) => {
    root.classList.remove('bare'); stopPicking(); corner?.place();
    if (!keys) { if (sheet.alone() === 'compare') sheet.close(); return false; }
    if (docked()) return false;   // (beside the photo the sheet stays: an edit there shows in the comparison as it is made)
    sheet.special({ id: 'compare', title: 'Before and after', body: (el) => el.append(keys), undo: false, own: true, done: () => vw.toggleCompare(), closed: () => { if (vw.comparing()) vw.toggleCompare(); } });
    return true;
  });
  if (vw?.corner) corner = cornerHistogram({ viewer: vw, view: () => view(), allowed: () => !vw.comparing() && !root.classList.contains('comparing') && !vw.aidState()?.scope && !root.classList.contains('bare') && !['crop', 'retouch'].includes(sheet.tab()) && !['curves', 'levels', 'closer', 'compare'].includes(sheet.alone()) });
  // one tap on the photo: the bar and the sheet go and the photo takes their room; another brings them back (F by key)
  const bare = (/** @type {boolean} */ on) => { closeMore(); settle(); root.classList.toggle('bare', on); corner?.place(); if (!on) sheet.relayout(); };
  const offTap = vw?.onTap ? vw.onTap(() => { if (corner?.shrink()) return; bare(!root.classList.contains('bare')); }) : () => {};
  const offAid = vw?.onAid ? vw.onAid((/** @type {any} */ st) => { bar.histogram(!!st?.scope); corner?.place(); }) : () => {};
  bar.histogram(!!vw?.aidState?.()?.scope);
  photo.append(status);   // (over the photo)
  const aimKey = () => aim.toggle();
  document.addEventListener('tools:aim', aimKey);

  /** @param {string} id */
  function show(id) { if (!TABS.includes(/** @type {any} */ (id))) return; closeMore(); stopPicking(); root.classList.remove('bare'); sheet.show(id); aim.sync(); corner?.place(); deps.setRoute?.({ tool: id }); syncDial(); }
  /** The scopes' panel (H). @param {boolean} [on] */
  const scopes = (on) => { vw?.toggleAid?.('scope', on); };

  // the dial input mode (Settings › Interface › Adjust with): the dial at the sheet's foot drives the active control
  const d = dial({ onInput: (v, g) => { const p = active(sheet.tab()); if (p) deps.doc().input(p, v, g); }, onCommit: (v, g) => { const p = active(sheet.tab()); if (p) deps.doc().commit(p, v, g); } });
  dialSlot.append(d.el);
  const syncDial = () => {
    const on = deps.setting('ui.input', 'sliders') === 'dial';
    dialSlot.hidden = !on; root.classList.toggle('dial-mode', on);
    const p = active(sheet.tab()), c = p ? deps.controlAt(p) : null;
    if (on) d.drive(c ? /** @type {any} */ (c) : null, Number(deps.doc().get(p)), Number(deps.doc().startOf(p)));
  };
  activeEvents.addEventListener('active', syncDial);
  deps.settingEvents.addEventListener('change', syncDial);

  // layout: docked right at ≥ 840 px wide, or landscape at ≥ 360 px tall (§4.5)
  const layout = () => {
    const w = root.clientWidth || innerWidth, hh = root.clientHeight || innerHeight, wide = w >= 840 || (w > hh && hh >= 360);
    const was = root.dataset.layout;
    root.dataset.layout = wide ? 'docked' : 'portrait';
    root.classList.toggle('narrow', w < 420);   // (§4.1 says 400; the title needs the room at 412 too)
    if (was !== root.dataset.layout) sheet.relayout();
  };
  const ro = new ResizeObserver(layout); ro.observe(root); layout();

  // the document changed (a drag, Undo, a paste, a photo opened): sliders, dots, title, undo keys, histogram
  let lastPhoto = '', dotsT = 0;
  const dots = () => {
    dotsT = 0; sheet.refresh();
    tabs.marks((id) => !!toolOf(id)?.sections.some((s) => { try { return !s.hidden?.() && s.edited() > 0; } catch { return false; } }));
  };
  let lastSig = '', lastEdit = /** @type {any} */ (null);
  const changed = () => {
    const p = deps.photo(), dd = deps.doc(), drafting = deps.drafting(), curEdit = dd.edit();
    const sig = `${p?.id || ''}|${p?.status || ''}|${p?.line || ''}|${dd.canUndo()}|${dd.canRedo()}|${drafting}|${deps.engine.stamp()}`;
    if (sig === lastSig && curEdit === lastEdit) return;
    lastSig = sig; lastEdit = curEdit;
    scheduleRefresh();
    bar.title(p?.name?.replace(/\.(RAF|JPE?G)$/i, '') || 'No photo open', root.classList.contains('narrow') ? p?.how || '' : p?.line || '');
    bar.can(dd.canUndo(), dd.canRedo()); sheet.can(dd.canUndo()); tabs.auto(isAuto());
    status.hidden = !p?.status; status.textContent = p?.status || '';
    if ((p?.id || '') !== lastPhoto) { lastPhoto = p?.id || ''; sheet.redraw(); refreshAll(); }
    // the sections' counts and the tabs' dots ask every control whether it has moved: with a finger down they follow a
    // moment behind (at most four times a second, and once more after the last change), so a slider's own frame is not spent on them
    if (drafting) { if (!dotsT) dotsT = window.setTimeout(dots, 250); } else { clearTimeout(dotsT); dotsT = 0; dots(); }
    corner?.refresh();
    syncDial();
  };
  let docOff = deps.doc().onChange(changed), wasDocs = deps.onDocs();
  const offs = [deps.onSession(() => {
    if (deps.onDocs() !== wasDocs) { wasDocs = deps.onDocs(); docOff?.(); docOff = deps.doc().onChange(changed); }
    changed();
  })];

  // another network compiled here than the one looked for: Enhance, or XD Detail under More
  // the tab is drawn afresh, once no finger is on a slider: dragging one at 100 % is what first compiles the network
  let netT = 0;
  const otherNet = () => {
    clearTimeout(netT); netT = 0;
    if (deps.drafting()) { netT = window.setTimeout(otherNet, 200); return; }
    toolEvents.dispatchEvent(new CustomEvent('registered', { detail: 'detail' })); refreshAll();
  };
  deps.networkEvents.addEventListener('change', otherNet); offs.push(() => { clearTimeout(netT); deps.networkEvents.removeEventListener('change', otherNet); });

  // keys (§4.5); a field, a sheet over it, or a key held by the shell keeps its own
  const keys = (/** @type {KeyboardEvent} */ e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (e.defaultPrevented || !root.isConnected || root.closest('[hidden]') || t.closest?.('input, textarea, select, [contenteditable]')) return;
    if (popOpen() || moreOpen()) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), done = () => { e.preventDefault(); e.stopPropagation(); };
    if (mod && k === 'z') { done(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'c' && !String(getSelection?.() || '')) { done(); void copy(false); return; }
    if (mod && k === 'v') { done(); void paste(e.shiftKey); return; }
    if (mod && e.shiftKey && k === 'e') { done(); deps.openExport(); return; }
    if (e.altKey && !mod && /^Digit[0-5]$/.test(e.code)) { const n = Number(e.code.slice(5)); done(); void deps.markPhoto({ rating: n }); deps.say(n ? `Rated ${'★'.repeat(n)}` : 'Rating cleared'); return; }
    if (mod || e.altKey) return;
    if (/^[1-9]$/.test(e.key)) { done(); show(TABS[Number(e.key) - 1]); return; }
    if (k === 'r' || k === 'm' || k === 'q') { done(); show(k === 'r' ? 'crop' : k === 'm' ? 'layers' : 'retouch'); return; }
    if (k === 'p' || k === 'x' || k === 'u') { done(); const flag = k === 'p' ? 'pick' : k === 'x' ? 'reject' : 'none'; void deps.markPhoto({ flag }); deps.say(flag === 'pick' ? 'Picked' : flag === 'reject' ? 'Rejected' : 'Unflagged'); return; }
    if (k === 'y' && vw?.toggleCompare) { done(); vw.toggleCompare(); return; }
    if (e.key === '\\') { done(); if (!e.repeat) peekKey(); return; }
    if (k === 'h') { done(); scopes(); return; }
    if (e.key === '/') { done(); find(); return; }
    if (k === 't') { done(); aim.toggle(); return; }
    if (k === 'f') { done(); bare(!root.classList.contains('bare')); return; }
    if ((k === 'z' || e.key === ' ') && !t.closest('button, [role=slider], [role=tab]')) { done(); void deps.zoomToggle(); return; }
  };
  /** The backslash key: the photo as it was, while it is down. */
  const peekKey = () => { const v = deps.viewer(), up = (/** @type {KeyboardEvent} */ e) => { if (e.key !== '\\') return; removeEventListener('keyup', up, true); v?.holdBefore?.(false); }; v?.holdBefore?.(true); addEventListener('keyup', up, true); };
  document.addEventListener('keydown', keys);
  const onZoom = () => void deps.zoomToggle(), onTab = (/** @type {Event} */ e) => show(/** @type {CustomEvent} */ (e).detail);
  document.addEventListener('tools:zoom', onZoom); document.addEventListener('tools:tab', onTab);

  // the tab the address names now: one asked for while the viewer mounted (a deep link, a test's `replace`) is not lost
  let first = deps.routeTool() || o.tool || ''; try { first ||= sessionStorage.getItem(TAB_KEY) || ''; } catch { /* none kept */ }
  show(TABS.includes(/** @type {any} */ (first)) ? first : 'light');
  changed();
  return {
    root,
    /** The router's place changed (the tool in the address). @param {{ tool?: string }} r */
    route: (r) => { if (r.tool && r.tool !== sheet.tab()) show(r.tool); },
    tab: () => sheet.tab(), height: () => sheet.height(), setHeight: sheet.setHeight, room: () => sheet.alone(),
    unmount: () => {
      closeAll(); closeMore(); settle(); stopPicking(); clearTimeout(dotsT); dotsT = 0; d.destroy(); aim.end(); offKeys.f(); corner?.remove(); corner = null; document.removeEventListener('tools:aim', aimKey);
      activeEvents.removeEventListener('active', syncDial);
      deps.settingEvents.removeEventListener('change', syncDial);
      document.removeEventListener('keydown', keys); document.removeEventListener('tools:zoom', onZoom); document.removeEventListener('tools:tab', onTab);
      ro.disconnect(); offTap(); offAid(); offs.forEach((f) => f()); docOff?.(); offViewer(); root.remove(); popRoot(null); photoArea(null);
    },
  };
}

/** The shell's `editor` screen (WP6's router). */
let handle = /** @type {Awaited<ReturnType<typeof mountEditor>> | null} */ (null);
export const screen = {
  keep: true, kind: 'rise',
  /** @param {HTMLElement} el @param {any} r */
  async mount(el, r) { handle = await mountEditor(el, { tool: r?.tool }); },
  unmount() { handle?.unmount(); handle = null; },
  /** @param {any} r */
  route(r) { handle?.route(r || {}); },
  save: () => (handle ? { tab: handle.tab() } : null),
};
void deps.ready.then(() => deps.registerScreen(screen));
/** For tests: the editor mounted now. */
export const editorNow = () => handle;
export const _setHandle = (/** @type {typeof handle} */ x) => { handle = x; };
