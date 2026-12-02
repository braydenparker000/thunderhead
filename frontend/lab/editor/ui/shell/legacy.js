// @ts-check
// Wave 1's bridge (docs/design/EDITOR-ARCHITECTURE.md §7.3): with ?shell=2 the new frame shows the old boards where no
// new screen exists yet. The Library, the editor and Export are the boards' own contents (LibraryPlate, Edit/Crop/
// Masks/Heal/Looks, ExportPlate) inside the new chrome: the shell's top bar stands over each board's own header
// (hidden: its keys are pressed from the bar), the tab row stands in for the corner dial (hidden), and every move
// between them goes through the router and ui/motion. The boards share one #frame (the 412 × 915 design, scaled), so it
// moves into whichever screen shows. Each package replaces its stub here by registering its real screen.
//
// Wired: Back/Home, title and line from the board, Undo/Redo, Export, Import, the Library's line (delete rejects,
// carry on an export), tabs → boards (Light/Color/Detail/Effects/Optics pick the Edit board's section), History and
// versions as a sheet, the zoom as a rung (app/zoom.js, read only), the Library's scroll kept, the photo flying from
// its tile and back. Stubs: compare and survey modes (WP10), a tool's sub-panel (WP7).
import { h, icon, toast } from './dom.js';
import { topbar } from './topbar.js';
import { openSheet } from './sheet.js';
import { shareNext } from './host.js';
import { registerScreen, screenOf, go, back, home, replace, overlay, current, TABS } from '../../app/router.js';
import { undo, redo } from '../../app/told.js';
import { openId } from '../../app/shown.js';
import { info as zoomInfo, toggle as zoomToggle } from '../../app/zoom.js';
import { urlNow } from '../../app/store.js';

/** Each tab's board, and the Edit board's section for the five it shares (boards/Barrel.js labels). */
const TAB = /** @type {Record<string, [string, string?]>} */ ({ light: ['Edit', 'LIGHT'], color: ['Edit', 'COLOR'], detail: ['Edit', 'DETAIL'], effects: ['Edit', 'EFFECTS'], optics: ['Edit', 'OPTICS'], crop: ['Crop'], layers: ['Masks'], retouch: ['Heal'], looks: ['Looks'] });
const TAB_NAME = /** @type {Record<string, [string, string]>} */ ({ light: ['Light', 'sun'], color: ['Color', 'palette'], detail: ['Detail', 'triangle'], effects: ['Effects', 'sparkle'], optics: ['Optics', 'aperture'], crop: ['Crop', 'crop'], layers: ['Layers', 'stack'], retouch: ['Retouch', 'magic-wand'], looks: ['Looks', 'circle-half'] });
const deferred = () => { const d = { p: /** @type {Promise<any>} */ (Promise.resolve()), res: /** @type {(v: any) => void} */ (() => {}), done: false }; d.p = new Promise((r) => { d.res = (v) => { d.done = true; r(v); }; }); return d; };
const until = (/** @type {() => any} */ test, ms = 1200) => new Promise((res) => { const t0 = performance.now(); const tick = () => { const v = test(); if (v || performance.now() - t0 > ms) res(v); else setTimeout(tick, 40); }; tick(); });

/** @param {{ frame: HTMLElement, stage: HTMLElement, board: (name: string) => Promise<void>, now: () => string }} o */
export function legacyScreens(o) {
  const { frame, stage } = o;
  let slot = /** @type {HTMLElement | null} */ (null), headerH = 52, bars = /** @type {Record<string, ReturnType<typeof topbar>>} */ ({});
  let versions = /** @type {null | (() => void)} */ (null), zoomClose = /** @type {null | (() => void)} */ (null);
  let lastPhoto = '', tile = /** @type {null | { src: string, rect: DOMRect, aspect: number }} */ (null), landing = deferred();

  // ---- fitting the 412-wide design into a slot: full width; the photo gives up the height the slot lacks (--cut, as
  // boot.js does for the screen), the board's own header tucked under the bar; too short a slot (landscape) scales by height
  const fit = () => {
    if (!slot || !slot.clientWidth) return;
    const W = slot.clientWidth, H = slot.clientHeight, bar = 52;
    let s = W / 412, lift = bar - headerH * s, cut = 915 - (H - lift) / s;
    // too short: the board at its shortest (cut 260), scaled so it and its tucked header fill the height (s·655 + 52 − hh·s = H)
    if (cut > 260) { cut = 260; s = Math.min(W / 412, (H - bar) / (915 - cut - headerH)); lift = bar - headerH * s; }
    cut = Math.max(0, cut);
    const x = Math.max(0, (W - 412 * s) / 2);
    frame.style.setProperty('--cut', `${cut}px`);
    frame.style.height = `${915 - cut}px`;
    frame.style.transform = `translate(${x}px, ${lift}px) scale(${s})`;
  };
  const ro = new ResizeObserver(fit);
  /** The board in this screen's slot: #frame moves in, fitted. @param {HTMLElement} into @param {number} hh the board's own header height */
  const take = (into, hh) => { headerH = hh; if (slot !== into) { if (slot) ro.unobserve(slot); slot = into; ro.observe(into); } if (frame.parentElement !== into) into.append(frame); fit(); };

  // ---- the board's header, read for the bar (its keys pressed from the bar) ----
  const header = () => /** @type {HTMLElement | null} */ (stage.querySelector(':scope > div > header'));
  const key = (/** @type {(b: HTMLButtonElement) => boolean} */ test) => /** @type {HTMLButtonElement | undefined} */ ([...(header()?.querySelectorAll('button') || [])].find((b) => test(/** @type {HTMLButtonElement} */ (b))));
  const titles = () => { const t = header()?.querySelector(':scope > div'); return { title: t?.children[0]?.textContent?.trim() || '', sub: t?.children[1]?.textContent?.trim() || '', subKey: /** @type {HTMLElement | null} */ (t?.children[1]?.getAttribute('role') === 'button' ? t.children[1] : null) }; };
  let queued = 0;
  const mirror = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; drawBars(); }); };
  new MutationObserver(mirror).observe(stage, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-pressed', 'role'] });

  const drawBars = () => {
    const r = current(), t = titles();
    if (r.screen === 'library' && bars.library) {
      const grid = t.title === 'Library' || !t.title;
      bars.library.set({ title: grid ? 'Photos' : t.title, sub: t.sub, subRun: t.subKey ? () => t.subKey?.click() : null });
    } else if (r.screen === 'editor' && bars.editor) {
      if (versions) bars.editor.set({ title: 'History and versions', sub: t.title, actions: [
        { id: 'hist', label: 'Histogram', icon: 'waveform', pressed: key((b) => b.getAttribute('aria-label') === 'Histogram')?.getAttribute('aria-pressed') === 'true', run: () => key((b) => b.getAttribute('aria-label') === 'Histogram')?.click() },
        { id: 'history', label: 'History', icon: 'clock', pressed: key((b) => b.getAttribute('aria-label') === 'History')?.getAttribute('aria-pressed') === 'true', run: () => key((b) => b.getAttribute('aria-label') === 'History')?.click() },
      ] });
      else bars.editor.set({ title: t.title, sub: t.sub, actions: editorActions() });
    } else if (r.screen === 'export' && bars.export) {
      const cancel = key((b) => b.getAttribute('aria-label') === 'Cancel the export'), save = [...(header()?.querySelectorAll(':scope > button') || [])].pop();
      bars.export.set({ title: t.title || 'Export', sub: t.sub, actions: [
        { id: 'cancel', label: 'Cancel the export', text: 'Cancel', hidden: !cancel, run: () => cancel?.click() },
        { id: 'save', label: save?.textContent?.trim() || 'Export', text: save?.textContent?.trim() || 'Export', primary: true, hidden: !save || save === cancel, run: () => /** @type {HTMLElement} */ (save)?.click() },
      ] });
    }
  };
  const editorActions = () => [
    { id: 'undo', label: 'Undo', icon: 'arrow-counter-clockwise', run: () => undo() },
    { id: 'redo', label: 'Redo', icon: 'arrow-clockwise', hidden: innerWidth < 400, run: () => redo() },
    { id: 'hist', label: 'History and versions', icon: 'clock', hidden: innerWidth < 400, run: openVersions },
    { id: 'more', label: 'More', icon: 'dots-three', run: editorMenu },
    { id: 'export', label: 'Export', text: 'Export', primary: true, run: () => go({ screen: 'export', photos: 'open', from: 'editor' }) },
  ];
  const editorMenu = () => openSheet({ id: 'menu', title: 'Photo', height: 'auto', items: [
    ...(innerWidth < 400 ? [{ label: 'Redo', icon: 'arrow-clockwise', run: () => redo() }, { label: 'History and versions', icon: 'clock', run: openVersions }] : []),
    { label: 'Compare', icon: 'columns', hint: 'Y', run: () => { const r = current(); if (r.screen === 'editor') go({ ...r, mode: 'compare', compare: { a: { kind: 'original', id: 'original' }, b: { kind: 'variant', id: r.variant || 'current' }, layout: 'split-v' } }); } },
    { label: 'Settings', icon: 'gear-six', run: () => go({ screen: 'settings', from: 'editor' }) },
  ] });

  // ---- History and versions: the View board as a sheet over the tool (Back puts the tool back) ----
  const openVersions = () => {
    if (versions) return;
    versions = overlay('sheet', 'versions', { onClose: () => { versions = null; const r = current(); if (r.screen === 'editor') void showTool(r); drawBars(); } });
    void o.board('Versions').then(drawBars);
  };

  // ---- the zoom as a rung (§3.3): past fit after a gesture, Back brings it to fit ----
  const zoomCheck = () => setTimeout(() => {
    const r = current();
    if (r.screen !== 'editor') return;
    const on = zoomInfo().on;
    if (on && !zoomClose) zoomClose = overlay('zoom', 'photo', { onClose: (why) => { zoomClose = null; if (why !== 'fit' && zoomInfo().on) zoomToggle(); } });
    else if (!on && zoomClose) { const c = zoomClose; zoomClose = null; c(); }
  }, 380);
  for (const t of ['pointerup', 'dblclick', 'wheel', 'keyup']) stage.addEventListener(t, (e) => { if (/** @type {HTMLElement} */ (e.target).closest?.('[data-keep]') || t === 'keyup') zoomCheck(); }, { passive: true });

  // ---- the editor's tab row (stands in for WP7's ui/editor/tabs.js); a tab is not a place: replace ----
  const tabs = h('div', { class: 'ed-tabs', role: 'tablist', 'aria-label': 'Tools' });
  for (const id of TABS) {
    const [name, ic] = TAB_NAME[id];
    const b = h('button', { type: 'button', role: 'tab', class: 'ed-tab', dataset: { tab: id }, 'aria-selected': 'false' }, icon(ic, 22), h('span', {}, name));
    b.addEventListener('click', () => { const r = current(); if (r.screen === 'editor' && r.tool !== id) replace({ tool: id }); });
    tabs.append(b);
  }
  tabs.addEventListener('keydown', (e) => {
    const i = TABS.indexOf(/** @type {any} */ (/** @type {HTMLElement} */ (e.target).dataset?.tab)), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (i < 0 || !d) return; e.preventDefault(); const n = TABS[(i + d + TABS.length) % TABS.length]; replace({ tool: n }); /** @type {HTMLElement} */ (tabs.querySelector(`[data-tab="${n}"]`))?.focus();
  });
  const markTab = (/** @type {string} */ id) => { for (const b of tabs.children) { const on = /** @type {HTMLElement} */ (b).dataset.tab === id; b.setAttribute('aria-selected', String(on)); /** @type {HTMLElement} */ (b).tabIndex = on ? 0 : -1; } };
  /** The tool's board; the Edit board's section picked as its hidden list would (boards/Barrel.js). @param {any} r */
  const showTool = async (r) => {
    const [b, sec] = TAB[r.tool] || TAB.light;
    markTab(r.tool || 'light');
    if (o.now() !== b) await o.board(b);
    if (sec) {
      const list = stage.querySelector('[role=listbox][aria-label^="Sections"]');
      const opt = /** @type {HTMLElement | undefined} */ ([...(list?.querySelectorAll('[role=option]') || [])].find((x) => x.firstChild?.textContent === sec));
      if (opt && opt.getAttribute('aria-selected') !== 'true') opt.click();
    }
  };

  // ---- the modes not built yet: compare and survey (WP10), over the photo ----
  const modeStub = h('div', { class: 'ed-mode', hidden: true });
  const drawMode = (/** @type {any} */ r) => {
    modeStub.hidden = r.mode === 'edit' || !r.mode;
    if (modeStub.hidden) return;
    const done = h('button', { type: 'button', class: 'ed-btn ed-primary' }, 'Done');
    done.addEventListener('click', back);
    modeStub.replaceChildren(h('div', { class: 'ed-mode-bar' },
      h('div', {}, h('div', { class: 'ed-mode-title' }, r.mode === 'compare' ? 'Compare' : 'Survey'),
        h('div', { class: 'ed-mode-line' }, r.mode === 'compare' ? `A ${r.compare?.a?.kind || 'original'} · B ${r.compare?.b?.id === 'current' ? 'current' : r.compare?.b?.id || 'current'} · comes with the new viewer` : 'Comes with the new viewer and the Library’s select mode')),
      done));
  };

  // ---- the screens ----
  /** @param {string} name @param {number} hh @param {(el: HTMLElement) => ReturnType<typeof topbar>} makeBar @param {Partial<import('../../app/router.js').Screen>} more */
  const screen = (name, hh, makeBar, more) => {
    /** @type {HTMLElement | null} */
    let mine = null;
    const spec = /** @type {import('../../app/router.js').Screen} */ ({
      keep: true,
      mount(el) {
        const bar = makeBar(el); bars[name] = bar;
        mine = h('div', { class: 'ed-legacy' });
        el.classList.add('ed-legacy-screen');
        el.append(bar.el, mine);
        if (name === 'editor') { mine.append(modeStub); el.append(tabs); el.classList.add('has-tabs'); }
      },
      ...more,
      route(r, how) { if (mine) take(mine, hh); more.route?.(r, how); drawBars(); },
    });
    registerScreen(name, spec);
    return spec;
  };
  const libSpec = screen('library', 56, () => topbar({ back: { label: 'Home', text: 'Home', run: home }, title: 'Photos', actions: [
    { id: 'import', label: 'Import photos', text: 'Import', primary: true, run: () => key((b) => b.textContent?.trim() === 'Import')?.click() },
    { id: 'more', label: 'More', icon: 'dots-three', run: () => openSheet({ id: 'library-menu', title: 'Photos', height: 'auto', items: [
      { label: 'Settings', icon: 'gear-six', run: () => go({ screen: 'settings', from: 'library' }) },
      { label: 'Storage', icon: 'device-mobile', run: () => go({ screen: 'settings', page: 'storage', from: 'library' }) },
    ] }) },
  ] }), {
    kind: 'fade',
    route() { if (o.now() !== 'Library') void o.board('Library').then(() => landing.res(null)); },
    save() { return { scroll: /** @type {HTMLElement | null} */ (stage.querySelector('.vscroll'))?.scrollTop || 0, photo: lastPhoto }; },
    restore(s) {
      if (!s) return;
      void until(() => stage.querySelector('.vscroll')).then((sc) => { if (sc) /** @type {HTMLElement} */ (sc).scrollTop = s.scroll || 0; });
    },
  });
  screen('editor', 52, () => topbar({ back: { label: 'Back to the Library', run: back }, title: '' }), {
    kind: 'rise',
    route(r) {
      if (r.screen !== 'editor') return;
      lastPhoto = r.photo;
      drawMode(r);
      if (landing.done) landing = deferred();
      const l = landing;
      if (!versions) void showTool(r).then(() => l.res(stage.querySelector('[data-keep]')));
    },
    // where a photo flying in lands: the board's photo, once it is drawn
    target() { return landing.p.then((k) => (k ? /** @type {Element} */ (k).getBoundingClientRect() : null)); },
    save() { return { tool: /** @type {any} */ (current()).tool }; },
    // Back to the Library: the photo flies back into its tile, once the Library has drawn it
    shared(f, t, dir) {
      const k = stage.querySelector('[data-keep]'), src = lastPhoto ? urlNow(lastPhoto) : '';
      if (dir !== 'back' || t.screen !== 'library' || !k || !src) return null;
      const from = k.getBoundingClientRect(), lib = screenOf('library');
      // the new Library says where its tile is (`target`); the old one is found on the stage once it is drawn
      if (lib !== libSpec) { const to = lib?.target?.(t); return to ? { src, from, aspect: from.width / (from.height || 1), to: Promise.resolve(to).then((b) => b || from) } : null; }
      landing = deferred();
      return { src, from, aspect: from.width / (from.height || 1), to: landing.p.then(() => until(() => stage.querySelector(`img[src="${CSS.escape(src)}"]`))).then((im) => /** @type {Element | null} */ (im)?.getBoundingClientRect() || from) };
    },
  });
  screen('export', 52, () => topbar({ back: { label: 'Back', run: back }, title: 'Export' }), {
    kind: 'page',
    route() { if (o.now() !== 'Export') void o.board('Export'); },
  });

  // ---- the old boards' own asks, now places on the ladder ----
  stage.addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (!b) return;
    if (o.now() === 'Library') { const img = b.querySelector('img'); if (img) tile = { src: img.currentSrc || img.src, rect: img.getBoundingClientRect(), aspect: img.naturalWidth / (img.naturalHeight || 1) || 1.5 }; }
    if (o.now() === 'Versions' && b.textContent?.includes('Compare') && !b.closest('header')) {   // the compare page was a reload: now the mode
      e.stopPropagation(); e.preventDefault();
      const r = current(); if (r.screen === 'editor') go({ ...r, mode: 'compare', compare: { a: { kind: 'original', id: 'original' }, b: { kind: 'variant', id: 'current' }, layout: 'split-v' } });
    }
  }, true);
  document.addEventListener('editor:open', (e) => {
    const what = /** @type {CustomEvent} */ (e).detail || 'Edit', id = openId();
    if (what === 'Export') { go({ screen: 'export', photos: id ? [id] : 'open', from: 'library' }); return; }
    if (what !== 'Edit' || !id) return;
    const prev = /** @type {any} */ (current());
    landing = deferred();
    const t = tile; tile = null;
    if (t) shareNext(() => ({ src: t.src, from: t.rect, to: landing.p.then((k) => (k ? k.getBoundingClientRect() : t.rect)), aspect: t.aspect, until: until(() => stage.querySelector('[data-keep] canvas, [data-keep] img')) }));
    go({ screen: 'editor', photo: id, tool: prev.screen === 'editor' ? prev.tool : 'light', mode: 'edit' });
  });
  return {
    fit,
    toastMissing: () => toast('That photo is not on this phone'),
  };
}
