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
/** @type {any} */ const tiles = await load(at('app/tiles.js'));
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
  previewMasks: (m) => { if (!m) { photo.preview(null); void photo.draw(); return; } photo.preview((/** @type {any} */ e) => ({ ...e, layers: M0.decode(/** @type {any} */ (m)) })); void photo.draw(); },
  /** Draws full document Layer[] for a moment (non-lossy before/after preserving AI rasters, multi-item masks, noise, grade). @param {import('./model.js').Layer[] | null} ls */
  previewLayers: (ls) => { photo.preview(ls ? (/** @type {any} */ e) => ({ ...e, layers: ls }) : null); void photo.draw(); },
  /** The engine's mask overlay on layer i (−1: none) in mode 'red' | 'grey' | 'edges'. @param {number} i @param {'red' | 'grey' | 'edges'} [mode] */
  showMask: (i, mode = 'red') => mk.show(i, mode),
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
  /** Where a spot's source is best taken from. @param {{ x: number, y: number, r: number, path?: number[] }} s @param {boolean} wide */
  healSource: (s, wide) => (photo.eng ? photo.eng.healSource(s, wide) : [s.x + 2.4 * s.r, s.y]),
  /** Remove's region on the editing copy (engine/patch.js `cropFor`), or null where the engine has none. @param {any} reg */
  removeCrop: (reg) => (photo.eng?.removeCrop ? photo.eng.removeCrop(reg, photo.whole?.()?.crop) : null),
  /** How far the picture's lines lean (engine/level.js), degrees clockwise. */ level: () => photo.level(),
  /** Two lines that should stand upright (engine/level.js `uprights`), in shares of the upright picture; null where there are none. */ uprights: () => photo.uprightLines(),
  undo: () => { D?.open.undo(); },
  redo: () => { D?.open.redo(); },
  canUndo: () => !!D?.open.canUndo(),
  canRedo: () => !!D?.open.canRedo(),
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
    if (!photo.current()) return;
    if (patch) { held = patch; photo.preview((/** @type {any} */ e) => { let x = e; for (const [n, v] of Object.entries(/** @type {Record<string, number>} */ (patch))) for (const p of D?.legacy.pathsOf(n) || []) x = setPath(x, p, v); return x; }); }
    else if (held) { held = null; photo.preview(null); } else return;
    void photo.draw();
  },
  /** @param {string[]} names @param {string} name */ resetValues: (names, name) => photo.resetAll(names, name),
  /** Two fingers are on the photo: a one-finger tool stands down. */ pinching: () => zoom.pinching(),
  /** The photo's element (canvas once developed). */ element: () => /** @type {HTMLElement} */ (photo.ready ? photo.canvas : photo.img),
  /** The export's size for a crop (app/shown.js `outSize` maths). */ cell: () => 3,
};
/** The coordinate space as the engine now lays the picture out (its crop, unless the Crop tab shows it whole). */
const here = () => { const [w, h] = engine.uncropped(); return space(photo.geo(), w, h); };

// ---- a mask's own small picture: this photo in greys, what it takes in red ----
const seen = /** @type {WeakMap<object, number>} */ (new WeakMap());
let seenN = 0;
/** A mask's picture: '' until it is made (`onPicture` says when). @param {import('./model.js').Layer} l @param {number} [w] */
export function maskPicture(l, w = 176) {
  const e = D?.open.current()?.edit;
  if (!e || !engine.open()) return '';
  if (!seen.has(l.mask)) seen.set(l.mask, ++seenN);   // (an edit's parts are never changed in place: another mask is another object)
  const g = e.geometry || {}, key = `mask:${l.id}:${seen.get(l.mask)}:${JSON.stringify([g.quarter, g.flipH, g.flipV, g.angle, g.vertical, g.horizontal, g.scale, g.keystoneAspect, g.rect])}`;
  return tiles.tile(key, () => setPath({ ...e, retouch: [], layers: [{ ...l, on: true, opacity: 100, adjust: {} }] }, 'color.bw.on', true), w, /** @type {any} */ ({ aids: { mask: { layer: 0, view: 'red' } } }));
}
/** Hears a small picture as it is made. @param {(key: string, url: string) => void} fn */
export function onPicture(fn) { const hear = (/** @type {any} */ e) => fn(e.detail.key, e.detail.url); tiles.tileEvents.addEventListener('tile', hear); return () => tiles.tileEvents.removeEventListener('tile', hear); }

// ---- what the engine can draw (WP3 raises it; tests may too) ----
let capsNow = { ...TODAY };
// What the engine draws: 16 layers, combined items in every mode, opacity, layer feather/density/invert, turned radial,
// Fill, every layer adjustment including Noise and Color Grade, and a brush's Auto mask (engine/brush-auto.js).
void import(at('app/doc/controls.js')).then((m) => { capsNow = { ...capsNow, layers: 16, brushes: 8, combine: true, modes: ['add', 'subtract', 'intersect'], radialAngle: true, layerFeather: true, brushOpacity: true, autoMask: true,
  kinds: [...new Set([...capsNow.kinds, 'all'])], adjust: m.LOCAL.map((/** @type {any} */ d) => d.path.slice('adjust.'.length)) }; }, () => {});
/** What the engine can draw now. */
export const caps = () => capsNow;
/** For tests and the engine's own announcement when WP3 lands: more the engine can draw. @param {Partial<typeof TODAY>} more */
export const setCaps = (more) => { capsNow = { ...capsNow, ...more }; };
/** Whether AI subject/sky masks can be made: the segmentation package (WP11) is on this site. */
export const seg = once(async () => !!(await maybe('/lab/engine/seg/index.js')));
/** The picture AI masks are made from: as developed, upright and uncropped (the engine's mask units: no crop, turn or
 * straightening, no layers). */
async function aiPicture() {
  const e = D?.open.current()?.edit;
  if (!e || !engine.open()) return null;
  const im = await photo.render({ ...e, layers: [], geometry: { quarter: 0, flipH: false, flipV: false, angle: 0, vertical: 0, horizontal: 0, scale: 0, rect: null, aspect: 'Original', portrait: false } }, { fit: true });
  void photo.draw();
  return im;
}
/** An AI layer (WP11, engine/seg/layer.js: Subject, Background, Sky, People and their parts): its mask made from
 * `aiPicture` and frozen into the layer `add` makes. Its id, or ''. @param {string} kind @param {(o: any) => string} add
 * @param {(words: string) => void} say @param {(id: string, name: string) => void} [rename] */
export async function addAi(kind, add, say, rename, more = /** @type {{ taps?: any[], box?: number[] | null, picture?: any }} */ ({})) {
  const m = await maybe('/lab/engine/seg/layer.js');
  if (!m || !D) { say('AI masks need the edit document'); return ''; }
  const pic = more.picture;
  return m.addAi(kind, { photo: engine.id(), picture: pic ? async () => pic : aiPicture, add, say, rename, taps: more.taps, box: more.box });
}
/** Tap to select (ui/layers/pick.js): SAM 2.1 here (offered for download in place when not), and the picture it reads
 * (as `aiPicture`); null when it cannot be (no SAM, or no photo). */
export async function objectStart() {
  const [idx, ob] = await Promise.all([maybe('/lab/engine/seg/index.js'), maybe('/lab/engine/seg/object.js')]);
  if (!idx || !ob || !engine.open()) return null;
  const sam = idx.BEST.find((/** @type {any} */ n) => n.id === 'sam2.1-small');
  if (!(await idx.hasNet(sam)) && (!(await idx.prepare({ nets: [sam] })) || !(await idx.hasNet(sam)))) return null;
  const pic = await aiPicture();
  if (!pic) return null;
  const photo = engine.id();
  return {
    pic,
    /** Warms the encoding (made once a photo, kept). */ warm: () => ob.embedding(photo, pic),
    /** The object under taps and in a box, as a small preview mask. @param {any[]} taps @param {number[] | null} box @param {AbortSignal} [signal] */
    preview: (taps, box, signal) => ob.objectMask(photo, pic, taps, box, { long: 640, signal }),
  };
}
/** Remove's content-aware fill of a region (mask units: a circle, a brushed path, or a lasso): engine/seg/remove.js,
 * LaMa asked to download in place the first time. The patch for the spot, or null (not here, or declined). @param {any} reg */
export async function removeFill(reg) {
  const [r, idx] = await Promise.all([maybe('/lab/engine/seg/remove.js'), maybe('/lab/engine/seg/index.js')]);
  if (!r || !idx || !engine.open()) return null;
  const lama = idx.BEST.find((/** @type {any} */ n) => n.id === 'lama');
  if (!(await idx.hasNet(lama)) && (!(await idx.prepare({ nets: [lama] })) || !(await idx.hasNet(lama)))) return null;
  return r.removeRegion(reg, { photo: engine.id(), crop: (/** @type {any} */ g) => engine.removeCrop(g) });
}
// A Remove spot whose patch is not on this phone is filled again from what it recorded (engine/seg/remove.js `remake`).
void (async () => {
  const [p, r] = await Promise.all([maybe('/lab/engine/patch.js'), maybe('/lab/engine/seg/remove.js')]);
  p?.onMissing?.((/** @type {any} */ spot) => { if (engine.open()) void r?.remake(spot, { photo: engine.id(), crop: (/** @type {any} */ g) => engine.removeCrop(g) }); });
})();
// A mask whose pixels are not on this phone (a document restored without its masks folder) is made again from what its
// item recorded, by the network it names (engine/seg/layer.js `remake`), for the photo open now.
void (async () => {
  const [r, m] = await Promise.all([maybe('/lab/engine/seg/rasters.js'), maybe('/lab/engine/seg/layer.js')]);
  r?.onMissing?.((/** @type {any} */ raster) => { if (engine.open()) void m?.remake(raster, { photo: engine.id(), picture: aiPicture }); });
})();

// ---- WP5: the controls' table (ranges, labels) ----
/** The per-layer controls (doc/controls.js `LOCAL`) and the global ones by legacy name; null without the module. */
export const controls = once(async () => {
  const m = await maybe(at('app/doc/controls.js'));
  return m && Array.isArray(m.LOCAL) ? { LOCAL: /** @type {any[]} */ (m.LOCAL), legacy: /** @type {(n: string) => any} */ (m.legacyControl), ITEM: /** @type {any[]} */ (m.ITEM || []), LAYER: /** @type {any[]} */ (m.LAYER || []) } : null;
});

// ---- WP7: the sheet and the slider ----
/** @typedef {{ id: string, title: string, render: (el: HTMLElement) => void, edited: () => number, reset: () => void, beforeAfter: (on: boolean) => void, hidden?: () => boolean, open?: boolean, bare?: boolean }} Section */
/** @typedef {{ title: string, icon?: string, sections: Section[], mount?: (el: HTMLElement) => void, unmount?: () => void, peek?: (el: HTMLElement) => (() => void) | void, opens?: 'peek' | 'half' }} Tool */
const tools = /** @type {Map<string, Tool>} */ (new Map());
const sheet = once(async () => { const m = await maybe(at('ui/editor/sheet.js')); return m && typeof m.registerTool === 'function' ? m : null; });
/** Registers a tab's tool with WP7's sheet, and keeps it here (`tool`).
 * @param {string} tabId @param {Tool} def */
export async function registerTool(tabId, def) {
  tools.set(tabId, def);
  const s = await sheet();
  if (s) s.registerTool(tabId, def);
}
/** Tells the sheet that what a tab's sections show changed (another mask chosen). */
export const refreshSheet = () => void sheet().then((s) => s?.toolEvents?.dispatchEvent(new Event('refresh')));
/** A tool registered here. @param {string} tabId */
export const tool = (tabId) => tools.get(tabId) || null;
/** The slider factory: shared ui/controls/slider.js. */
export const sliderFn = once(async () => {
  const m = await load(at('ui/controls/slider.js'));
  return /** @type {(o: any) => any} */ ((/** @type {any} */ o) => m.slider({ ...o, onCompare: o.onCompare || o.onHold }));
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
let V = /** @type {any} */ (null), releasedWant = false;
void real().then((m) => { V = m; });
/** The viewer: WP10's while it is mounted (the editor screen hosts it), else the stand-in. */
const Vm = () => (V && (typeof V.elements !== 'function' || V.elements().layer) ? V : null);
export const viewer = {
  /** @param {HTMLElement | null} el */ setWindow: (el) => mock.setWindow(el),
  /** An overlay goes to WP10's viewer as soon as its module is here, mounted or not (it lays the overlays it holds when it
   * mounts: a tab opened by the address mounts before the viewer's own async mount has made its layer); one asked before the
   * module has loaded moves to it when it does. (Until 2026-12-02 an overlay asked in that gap went to the stand-in, whose
   * window nothing sets any more, and was never seen: the Layers tab's handles and brush were dead on a cold open.)
   * @param {string} name @param {HTMLElement} el @returns {() => void} */
  overlay: (name, el) => {
    if (V) return V.overlay(name, el);
    let off = mock.overlay(name, el), gone = false;
    void real().then((m) => { if (gone || !m) return; off(); off = m.overlay(name, el); });
    return () => { gone = true; off(); };
  },
  /** @returns {Transform} */ transform: () => (Vm() ? { scale: 1, ...V.transform() } : mock.transform()),
  /** @param {number} x @param {number} y @returns {{ u: number, v: number }} */ toPicture: (x, y) => (Vm() ? V.toPicture(x, y) : mock.toPicture(x, y)),
  reclaim: () => {
    releasedWant = false;
    if (V && typeof V.reclaim === 'function') V.reclaim();
    else { mock.reclaim(); void real().then((m) => { if (!releasedWant && typeof m?.reclaim === 'function') m.reclaim(); }); }
  },
  release: () => {
    releasedWant = true;
    if (V && typeof V.release === 'function') V.release();
    else { mock.release(); void real().then((m) => { if (releasedWant && typeof m?.release === 'function') m.release(); }); }
  },
  /** @param {string} css */ filter: (css) => (Vm() && typeof V.filter === 'function' ? V.filter(css) : mock.filter(css)),
  /** @param {() => void} fn */
  on: (fn) => { const off = V?.onShown?.(fn), on = viewer.moves(fn); return () => { off?.(); on(); }; },
  /** The edit the shown picture was made from, where the viewer knows. */ shownEdit: () => Vm()?.shownEdit?.() || null,
  /** @param {() => void} fn */
  moves: (fn) => { if (V && typeof V.on === 'function') return V.on(fn); const a = mock.on(fn); const z = () => fn(); addEventListener('viewer:zoom', z); return () => { a(); removeEventListener('viewer:zoom', z); }; },
};

// ---- WP6: settings (the editor's own store), else this phone's localStorage ----
const S = once(async () => { const m = await maybe(at('app/settings.js')); if (m?.ready) await m.ready.catch(() => {}); return m && typeof m.setting === 'function' ? m : null; });
let settingsMod = /** @type {any} */ (null);
/** Resolves once app/settings.js IndexedDB settings have loaded. */
export const settingsReady = S().then((m) => { settingsMod = m; return !!m; });
/** A remembered choice of these tabs (the mask display, the crop's overlay): the editor's settings as a package's own
 * key (`layers.<name>`, app/settings.js PRIVATE), else kept on this phone. @template T @param {string} key @param {T} def @returns {T} */
export function setting(key, def) {
  try { const v = settingsMod ? settingsMod.setting(`layers.${key}`) : JSON.parse(localStorage.getItem(`th.layers.${key}`) ?? 'null'); return v ?? def; } catch { return def; }
}
/** @param {string} key @param {unknown} v */
export function setSetting(key, v) {
  try { if (settingsMod) void settingsMod.set(`layers.${key}`, v).catch(() => {}); else localStorage.setItem(`th.layers.${key}`, JSON.stringify(v)); } catch { /* a private window keeps nothing */ }
}

// ---- WP5's edit document: since the switch-over (2026-12-02) the session opens the photo's document and draws from it,
// so the tabs change it directly (app/doc/layers.js, open.js `set`; one op each, a drag one op by its gesture): its layers
// go to the engine whole (graph/params.js `frameArgs`), with no encoding onto today's masks.
import * as M0 from './model.js';
/** @typedef {{ open: any, layers: any, legacy: any }} DocMods */
let D = /** @type {DocMods | null} */ (null);
/** @param {any} e @param {string} p @param {any} v */
const setPath = (e, p, v) => { const k = p.split('.'), out = { ...e }; let o = out; for (let i = 0; i < k.length - 1; i++) { o[k[i]] = { ...(o[k[i]] || {}) }; o = o[k[i]]; } o[k[k.length - 1]] = v; return out; };
/** The document's modules; resolves true when they are here. */
export const docReady = once(async () => {
  const [open, layers, legacy] = await Promise.all(['app/doc/open.js', 'app/doc/layers.js', 'app/doc/legacy.js'].map((p) => maybe(at(p))));
  D = open && layers && legacy ? { open, layers, legacy } : null;
  return !!D;
});
void docReady();
let acts = 0;
/** A gesture id for a change that is one op on its own (open.js joins changes only of one named gesture). */
export const act = () => `act:${Date.now()}:${++acts}`;
/** The open photo's document: open.js and layers.js. */
export const doc = () => (D && D.open.current() && D.open.current().photo === engine.id() ? D : null);
/** (The wave-1 mirror is gone: nothing to stop. Kept for tests.) */
export const stopDoc = () => {};
