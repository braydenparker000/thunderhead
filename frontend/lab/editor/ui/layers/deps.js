// @ts-check
// The Layers, Retouch and Crop tabs' one door to the packages built beside them (EDITOR-ARCHITECTURE.md §7.2): WP7's
// sheet (`registerTool`) and slider, WP10's viewer (`overlay`, `transform`, `toPicture`), WP5's document (controls, the
// open doc), WP6's settings, WP11's segmentation. Each is looked for here, dynamically, with a working fallback to
// today's editor: the photo, its masks, spots and crop through app/session.js, app/masks.js, app/heal.js, and the photo's
// place on screen through app/zoom.js. So the tabs drive the real engine now and move onto the new modules when they
// land, with no edit anywhere else. Nothing else in ui/layers or ui/tools/{layers,retouch,crop}.js imports another package.
import { at } from '../../app/where.js';
// today's photo, masks, spots and zoom: loaded by a path the type checker does not follow (session.js and zoom.js are
// another package's, checked with their own), as `any`
const load = (/** @type {string} */ p) => import(p);
/** @type {any} */ const photo = await load(at('app/session.js'));
/** @type {any} */ const mk = await load(at('app/masks.js'));
/** @type {any} */ const heal = await load(at('app/heal.js'));
/** @type {any} */ const zoom = await load(at('app/zoom.js'));
import { TODAY } from './model.js';
import { space } from './coords.js';

/** A module, or null when it is not there (yet) or fails to load. @param {string} path */
const maybe = async (path) => { try { return await import(path); } catch { return null; } };
/** @template T @param {() => Promise<T>} f @returns {() => Promise<T>} */
const once = (f) => { let p = /** @type {Promise<T> | null} */ (null); return () => (p ||= f()); };

// ---- the photo and its edit, today: app/session.js (WP5's session on the document replaces this in wave 2) ----
/** @typedef {import('./model.js').Mask} Mask @typedef {import('./engine.js').Spot} Spot @typedef {import('./engine.js').Crop} Crop */
let held = /** @type {Record<string, number> | null} */ (null);
export const engine = {
  /** A photo is open and developed. */
  open: () => !!(photo.current() && photo.ready && photo.eng),
  id: () => photo.current()?.id || '',
  name: () => photo.current()?.name || '',
  /** @returns {Mask[]} */ masks: () => /** @type {any} */ (mk.list()),
  /** The whole mask list, one step of the history (`key`: a gesture that keeps moving stays one step). @param {Mask[]} m @param {string} key @param {string} name @param {string} [val] */
  putMasks: (m, key, name, val = '') => mk.put(/** @type {any} */ (m), key, name, val),
  /** Draws these masks for a moment, saving nothing; null puts the photo's own back. @param {Mask[] | null} m */
  previewMasks: (m) => mk.preview(/** @type {any} */ (m)),
  /** The engine's red over mask i while it is shown (−1: none). @param {number} i */
  showMask: (i) => mk.show(i),
  /** @returns {Spot[]} */ spots: () => heal.list(),
  /** @param {Spot[]} s @param {string} key @param {string} name @param {string} [val] */
  putSpots: (s, key, name, val = '') => heal.put(s, key, name, val),
  /** Draws these spots for a moment, saving nothing; null puts the photo's own back. @param {Spot[] | null} s */
  previewSpots: (s) => heal.preview(s),
  /** @returns {Crop | null} */ geo: () => photo.geo(),
  /** @param {Crop} g @param {string} val */ setGeo: (g, val) => photo.setGeo(g, val),
  /** The upright, uncropped picture's size in sensor pixels. */ uncropped: () => /** @type {[number, number]} */ (photo.uncropped()),
  /** Shown (0..1 across and down the picture as now drawn) → mask units: the engine's own when it is there. @param {number} u @param {number} v */
  toMask: (u, v) => (photo.eng ? /** @type {[number, number]} */ (photo.eng.maskPoint(u, v)) : here().toMask(u, v)),
  /** @param {number} x @param {number} y */
  toShown: (x, y) => (photo.eng ? /** @type {[number, number]} */ (photo.eng.shownPoint(x, y)) : here().toShown(x, y)),
  /** Lightness and colour under a place of the shown picture, as the range masks read them. @param {number} u @param {number} v */
  toneAt: (u, v) => (photo.eng && photo.current() ? photo.eng.toneAt(u, v, /** @type {any} */ (photo.current()).shotEv) : null),
  /** Where a spot's source is best taken from. @param {{ x: number, y: number, r: number }} s @param {boolean} wide */
  healSource: (s, wide) => (photo.eng ? photo.eng.healSource(s, wide) : [s.x + 2.4 * s.r, s.y]),
  /** How far the picture's lines lean (engine/level.js), degrees clockwise. */ level: () => photo.level(),
  undo: () => photo.undo(),
  redo: () => { const h = photo.history(); if (h.at < h.steps.length - 1) photo.goto(h.at + 1); },
  canUndo: () => photo.history().at > 0,
  canRedo: () => { const h = photo.history(); return h.at < h.steps.length - 1; },
  /** The last step's name, for Undo's line. */ step: () => { const h = photo.history(); return h.steps[h.at]?.name || ''; },
  /** Hears every change of the photo (an edit, a frame, another photo). @param {() => void} fn */
  onChange: (fn) => { photo.events.addEventListener('change', fn); return () => photo.events.removeEventListener('change', fn); },
  /** The photo's own adjustments (the Background layer), by today's names. @param {string} n */
  value: (n) => photo.value(n),
  /** @param {Record<string, number>} patch @param {string} key @param {string} name @param {string} [val] */
  setValues: (patch, key, name, val = '') => photo.setValues(patch, key, name, val),
  /** @param {string} n */ edited: (n) => photo.edited(n),
  /** The photo drawn with some of its own values changed for a moment, nothing saved (a section's before/after); null
   * puts them back. @param {Record<string, number> | null} patch */
  previewValues: (patch) => {
    const c = photo.current(); if (!c) return;
    if (patch) { held ||= { ...c.values }; Object.assign(c.values, patch); } else if (held) { Object.assign(c.values, held); held = null; } else return;
    void photo.draw();
  },
  /** @param {string[]} names @param {string} name */ resetValues: (names, name) => photo.resetAll(names, name),
  /** Two fingers are on the photo: a one-finger tool stands down. */ pinching: () => zoom.pinching(),
  /** The photo's element (canvas once developed). */ element: () => /** @type {HTMLElement} */ (photo.ready ? photo.canvas : photo.img),
  /** The export's size for a crop (app/shown.js `outSize` maths). */ cell: () => 3,
};
/** The coordinate space as the engine now lays the picture out (its crop, unless the Crop tab shows it whole). */
const here = () => { const [w, h] = engine.uncropped(); return space(photo.geo(), w, h); };

// ---- what the engine can draw (WP3 raises it; tests may too) ----
let capsNow = { ...TODAY };
/** What the engine can draw now. */
export const caps = () => capsNow;
/** For tests and the engine's own announcement when WP3 lands: more the engine can draw. @param {Partial<typeof TODAY>} more */
export const setCaps = (more) => { capsNow = { ...capsNow, ...more }; };
/** Whether AI subject/sky masks can be made: the segmentation package (WP11) is on this site. */
export const seg = once(async () => !!(await maybe('/lab/engine/seg/index.js')));

// ---- WP5: the controls' table (ranges, labels) ----
/** The per-layer controls (doc/controls.js `LOCAL`) and the global ones by legacy name; null without the module. */
export const controls = once(async () => {
  const m = await maybe(at('app/doc/controls.js'));
  return m && Array.isArray(m.LOCAL) ? { LOCAL: /** @type {any[]} */ (m.LOCAL), legacy: /** @type {(n: string) => any} */ (m.legacyControl), ITEM: /** @type {any[]} */ (m.ITEM || []), LAYER: /** @type {any[]} */ (m.LAYER || []) } : null;
});

// ---- WP7: the sheet and the slider ----
/** @typedef {{ id: string, title: string, render: (el: HTMLElement) => void, edited: () => number, reset: () => void, beforeAfter: (on: boolean) => void, hidden?: () => boolean, open?: boolean }} Section */
/** @typedef {{ title: string, icon?: string, sections: Section[], mount?: (el: HTMLElement) => void, unmount?: () => void }} Tool */
const tools = /** @type {Map<string, Tool>} */ (new Map());
const sheet = once(async () => { const m = await maybe(at('ui/editor/sheet.js')); return m && typeof m.registerTool === 'function' ? m : null; });
/** Registers a tab's tool with WP7's sheet where it is, and with this package's own host always (`?layers=2`).
 * @param {string} tabId @param {Tool} def */
export async function registerTool(tabId, def) {
  tools.set(tabId, def);
  const s = await sheet();
  if (s) s.registerTool(tabId, def);
}
/** A tool registered here. @param {string} tabId */
export const tool = (tabId) => tools.get(tabId) || null;
/** The slider factory: WP7's (`slider({ control, value, onInput, onCommit })`), else this package's own. */
export const sliderFn = once(async () => {
  const m = await maybe(at('ui/controls/slider.js'));
  // WP7's, once its styles are on the page too (a slider with no styles would be worse than this package's own)
  const styled = () => { try { return [...document.styleSheets].some((sh) => { try { return [...sh.cssRules].some((r) => /t2-sl/.test(r.cssText) || (r instanceof CSSImportRule && !!r.styleSheet && [...r.styleSheet.cssRules].some((q) => /t2-sl/.test(q.cssText)))); } catch { return false; } }); } catch { return false; } };
  const own = (await import('./slider.js')).slider;
  // (WP7's is being built beside this: one that fails to make itself gives way to this package's, row by row)
  if (m && typeof m.slider === 'function' && styled()) return /** @type {(o: any) => any} */ ((/** @type {any} */ o) => { try { return m.slider({ ...o, onCompare: o.onCompare || o.onHold }); } catch (e) { console.warn('slider', e); return own(o); } });
  return own;
});

// ---- WP10: the viewer, or a stand-in that hosts today's photo ----
/** @typedef {{ left: number, top: number, width: number, height: number, scale: number }} Transform */
/** The stand-in viewer: the photo is today's (zoom.js lays it in a window and moves it with two fingers); overlays are laid
 * over the window, unscaled, and draw in client pixels from `transform()`, so a handle keeps its size at any zoom. */
const mock = (() => {
  let win = /** @type {HTMLElement | null} */ (null);
  const layers = /** @type {Map<string, HTMLElement>} */ (new Map()), fns = /** @type {Set<() => void>} */ (new Set());
  let last = '', raf = 0;
  const transform = () => {
    const r = engine.element()?.getBoundingClientRect(), w = win?.getBoundingClientRect();
    const rr = r && r.width > 1 ? r : w || { left: 0, top: 0, width: 1, height: 1 };
    return /** @type {Transform} */ ({ left: rr.left, top: rr.top, width: rr.width, height: rr.height, scale: zoom.mag() });
  };
  // the photo moves under two fingers and glides (zoom.js, fling.js) without telling: watched once a frame while overlays are up
  const tick = () => { raf = 0; if (!layers.size) return; const t = transform(), k = `${t.left},${t.top},${t.width},${t.height}`; if (k !== last) { last = k; for (const f of fns) f(); } raf = requestAnimationFrame(tick); };
  return {
    /** The window the photo shows in (the host's). @param {HTMLElement | null} el */
    setWindow: (el) => { win = el; for (const [, o] of layers) if (el) el.append(o); },
    /** @param {string} name @param {HTMLElement} el @returns {() => void} */
    overlay(name, el) {
      layers.get(name)?.remove(); el.classList.add('ly-overlay'); el.dataset.overlay = name; layers.set(name, el); win?.append(el);
      if (!raf) raf = requestAnimationFrame(tick);
      return () => { el.remove(); if (layers.get(name) === el) layers.delete(name); };
    },
    transform,
    /** @param {number} x @param {number} y */
    toPicture(x, y) { const t = transform(); return { u: (x - t.left) / t.width, v: (y - t.top) / t.height }; },
    /** @param {() => void} fn */
    on(fn) { fns.add(fn); return () => fns.delete(fn); },
    /** The photo back in the window after a tab laid its own slot (Crop's uncropped picture). */
    reclaim() { if (!win) return; win.dataset.keep = 'photo'; document.dispatchEvent(new CustomEvent('dc:keep', { detail: win })); },
    /** The window lets the photo go to a tab's own slot: session.js puts the photo in the first [data-keep="photo"] it finds
     * when it lays it out again, and the window comes before anything laid inside it. */
    release() { if (win) win.dataset.keep = 'photo-away'; },
    /** A CSS filter on the photo (Retouch's dust view): zoom.js lays its window's filter on the photo. @param {string} css */
    filter(css) { if (win) win.style.filter = css; },
  };
})();
const real = once(async () => { const m = await maybe(at('ui/viewer/viewer.js')); return m && typeof m.overlay === 'function' && typeof m.toPicture === 'function' ? m : null; });
let V = /** @type {any} */ (null);
void real().then((m) => { V = m; });
/** The viewer: WP10's when it has landed, else the stand-in. */
export const viewer = {
  /** @param {HTMLElement | null} el */ setWindow: (el) => mock.setWindow(el),
  /** @param {string} name @param {HTMLElement} el @returns {() => void} */ overlay: (name, el) => (V ? V.overlay(name, el) : mock.overlay(name, el)),
  /** @returns {Transform} */ transform: () => (V ? { scale: 1, ...V.transform() } : mock.transform()),
  /** @param {number} x @param {number} y @returns {{ u: number, v: number }} */ toPicture: (x, y) => (V ? V.toPicture(x, y) : mock.toPicture(x, y)),
  reclaim: () => (V && typeof V.reclaim === 'function' ? V.reclaim() : mock.reclaim()),
  release: () => (V && typeof V.release === 'function' ? V.release() : mock.release()),
  /** @param {string} css */ filter: (css) => (V && typeof V.filter === 'function' ? V.filter(css) : mock.filter(css)),
  /** @param {() => void} fn */
  on: (fn) => { if (V && typeof V.on === 'function') return V.on(fn); const a = mock.on(fn); const z = () => fn(); addEventListener('viewer:zoom', z); return () => { a(); removeEventListener('viewer:zoom', z); }; },
};

// ---- WP6: settings (the editor's own store), else this phone's localStorage ----
const S = once(async () => { const m = await maybe(at('app/settings.js')); if (m?.ready) await m.ready.catch(() => {}); return m && typeof m.setting === 'function' ? m : null; });
let settingsMod = /** @type {any} */ (null);
void S().then((m) => { settingsMod = m; });
/** A remembered choice of these tabs (the mask display, the crop's overlay): the editor's settings as a package's own
 * key (`layers.<name>`, app/settings.js PRIVATE), else kept on this phone. @template T @param {string} key @param {T} def @returns {T} */
export function setting(key, def) {
  try { const v = settingsMod ? settingsMod.setting(`layers.${key}`) : JSON.parse(localStorage.getItem(`th.layers.${key}`) ?? 'null'); return v ?? def; } catch { return def; }
}
/** @param {string} key @param {unknown} v */
export function setSetting(key, v) {
  try { if (settingsMod) void settingsMod.set(`layers.${key}`, v).catch(() => {}); else localStorage.setItem(`th.layers.${key}`, JSON.stringify(v)); } catch { /* a private window keeps nothing */ }
}

// ---- navigation back to the editor's main board (the old app's), for the stand-alone host ----
/** Leaves the tabs for the Edit board. */
export const leave = () => document.dispatchEvent(new CustomEvent('editor:open', { detail: 'Edit' }));

// ---- WP5's edit document, wave 1 (orchestrator, 2026-11-30): the legacy record session.js writes stays the one truth.
// The open photo's document is made from it in memory (bridge.js `adoptLegacy`, nothing written to the `docs` or
// `history` stores); the tabs change the document (app/doc/layers.js, open.js `set`), and each change is put back on
// the session (bridge.js `mirror`, with session's functions passed from here). The session's `lay` is wrapped so that
// the masks it is given are this package's encoding of every layer (model.js `encode`: opacity and on/off through
// Amount, names and ids kept on the mask), and a drag stays one step there too (the op's gesture is its key). A change
// made outside the document (an old board, its Undo) is seen on the session and the document is made from it again.
import * as M0 from './model.js';
/** @typedef {{ open: any, layers: any, bridge: any, legacy: any }} DocMods */
let D = /** @type {DocMods | null} */ (null), mirrored = '', lastOp = /** @type {any} */ (null), sig = '', adopting = false;
const docMods = once(async () => {
  const [open, layers, bridge, legacy] = await Promise.all(['app/doc/open.js', 'app/doc/layers.js', 'app/doc/bridge.js', 'app/doc/legacy.js'].map((p) => maybe(at(p))));
  return open && layers && bridge && legacy && typeof bridge.adoptLegacy === 'function' ? { open, layers, bridge, legacy } : null;
});
/** The session's step count and place: moves when anything is noted on the photo's history. */
const stepSig = () => { const h = photo.history(); return `${engine.id()}|${h.steps.length}|${h.at}|${h.steps[h.at]?.name || ''}`; };
/** The masks the session should hold for the document's layers (keeping a mask the document did not change). */
const masksFor = (/** @type {any[]} */ layers) => M0.encode(layers, capsNow, { masks: /** @type {any} */ (mk.list()), layers: M0.decode(/** @type {any} */ (mk.list())) });
/** The session's edit, made again from the document: masks in this package's encoding; the rest as bridge.js gives it. */
const session = {
  state: () => photo.state(),
  /** @param {any} st @param {string} name */
  lay(st, name) {
    const c = D?.open.current(); if (!c) return;
    const now = photo.state(), masks = masksFor(c.edit.layers), key = lastOp?.g ? `doc:${lastOp.g}` : '';   // a drag one step; anything else its own
    const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const others = same({ ...st, masks: 0, spots: 0, geo: 0 }, { ...now, masks: 0, spots: 0, geo: 0, cube: now.cube || '', curve: now.curve || null });
    if (others && same(st.spots, now.spots) && same(st.geo, now.geo)) { if (!same(masks, now.masks)) mk.put(/** @type {any} */ (masks), key, name); }
    else if (others && same(masks, now.masks) && same(st.geo, now.geo)) heal.put(st.spots || [], key, name);
    else if (others && same(masks, now.masks) && same(st.spots, now.spots)) photo.setGeo(st.geo || /** @type {any} */ ({ quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, rect: null }), name.replace(/^Crop · /, ''));   // (the session names the step Crop itself)
    else photo.lay({ ...st, masks }, name);
    sig = stepSig();
  },
  /** @param {Record<string, number>} patch @param {string} key @param {string} name @param {string} [val] */
  setValues: (patch, key, name, val) => { photo.setValues(patch, key, name, val); sig = stepSig(); },
};
/** Makes the open photo's document from the session's edit as it stands (names and hidden layers from the masks). */
function adoptNow() {
  if (!D || !engine.open()) return;
  adopting = true;
  try {
    const st = photo.state(), c = /** @type {any} */ (photo.current());
    D.bridge.adoptLegacy(c.id, { ...st.values, wb: st.wb, profile: st.profile, geo: st.geo, curve: st.curve, cube: st.cube, masks: st.masks, spots: st.spots, v: 2, push: c.push, noise0: c.noise0 || 0 }, c.plain ? 'jpeg' : 'raf');
    // the layers as this package reads the masks (ids, names, on/off, opacity where they carry them), so the document's
    // layers encode back to the very masks the session holds
    const doc = D.open.doc(), layers = M0.decode(/** @type {any} */ (st.masks || []));
    if (doc) D.open.adopt({ ...doc, variants: doc.variants.map((/** @type {any} */ v) => (v.id === doc.current ? { ...v, edit: { ...v.edit, layers } } : v)) }, {}, { kind: D.open.kind(), sink: null });
  } finally { adopting = false; }
  sig = stepSig(); mirrored = engine.id();
}
/** Whether the session's edit is no longer what the document makes (an old board or its Undo changed it). */
function differs() {
  const c = D?.open.current(); if (!c) return true;
  const want = D?.legacy.toState(c.edit), now = photo.state(), j = (/** @type {any} */ x) => JSON.stringify(x ?? null);
  if (j(masksFor(c.edit.layers)) !== j(now.masks) || j(want.spots) !== j(now.spots) || j(want.geo) !== j(now.geo) || want.wb !== now.wb || want.profile !== now.profile) return true;
  return Object.entries(want.values).some(([k, v]) => typeof now.values[k] === 'number' && k !== 'Temp' && k !== 'Tint' && Math.abs(now.values[k] - /** @type {number} */ (v)) > 1e-9);
}
let stopMirror = () => {};
/** Starts the wave-1 document over the session where WP5's modules are here; resolves true when it is on. */
export const docReady = once(async () => {
  D = await docMods();
  if (!D) return false;
  D.open.events.addEventListener('change', (/** @type {any} */ e) => { lastOp = e.detail?.op || null; });   // (heard before the mirror: the op's gesture is the session's key)
  stopMirror = D.bridge.mirror(session);
  // the document's layer changes that the mirror passes over (a rename: the old engine's State is the same) still reach the record
  D.open.events.addEventListener('change', (/** @type {any} */ e) => {
    if (adopting || e.detail?.source === 'open' || !engine.open()) return;
    const c = D?.open.current(); if (!c) return;
    const m = masksFor(c.edit.layers);
    if (JSON.stringify(m) !== JSON.stringify(mk.list())) { mk.put(/** @type {any} */ (m), lastOp?.g ? `doc:${lastOp.g}` : '', lastOp?.label || 'Layers'); sig = stepSig(); }
  });
  // another photo, or a change made outside the document: the document is made again from the session
  let due = 0;
  engine.onChange(() => { if (!due) due = requestAnimationFrame(() => { due = 0; if (engine.open() && (mirrored !== engine.id() || D?.open.current()?.photo !== engine.id() || (stepSig() !== sig && differs()))) adoptNow(); sig = stepSig(); }); });
  adoptNow();
  return true;
});
let acts = 0;
/** A gesture id for a change that is one step on its own (open.js merges changes of one path that come within 1.5 s of
 * each other unless each names its gesture: two spots placed, two crops turned, are two steps). */
export const act = () => `act:${Date.now()}:${++acts}`;
/** The wave-1 document, when it is on: open.js and layers.js. */
export const doc = () => (D && D.open.current() && D.open.current().photo === engine.id() ? D : null);
/** Stops the mirror (tests). */
export const stopDoc = () => stopMirror();
