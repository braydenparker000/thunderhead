// @ts-check
// The photo open in the editor (docs/design/EDITOR.md, docs/engineering/ENGINE-RESEARCH.md): the camera's JPEG
// shows at once, the RAF decodes on a worker (/lab/engine/'s), the GPU develops it through the camera profile
// matching the shot's film simulation. Its edit is the photo's edit document (app/doc/open.js, session/edit.js since the
// switch-over, 2026-12-02): every change is an op there, saved to this phone by the document; the picture is drawn from
// the document: by the render graph (§9.1, the default: the viewer's graph viewport, `photo()`, session/graph.js and its
// safety net), else the classic engine (`drawWith`, graph/params.js `frameArgs`). Boards read values through
// `value`/`text`/`toDial` (the session's view of the document) and listen for `change`.
import { engine, warm } from '../../lab/engine/gpu.js';
import { acquire as graphDevice } from '../../lab/engine/graph/device.js';
import { full } from '../../lab/engine/full.js';
import { isNone } from '../../lab/engine/crop.js';
import { catalogue, storedSet, unzip } from '../../lab/engine/profiles.js';
import { pref, prefOn } from '/th/pref.js';
import { auto, forget } from './session/adjust.js';
import { opening } from './shown.js';
import * as kept from './looks.js';
import * as doc from './doc/open.js';
import * as dstore from './doc/store.js';
import * as E from './session/edit.js';
import * as GP from './session/graph.js';
import { graphEngine, fittedOf } from './session/graph-eng.js';
import { small } from './session/offscreen.js';
import { frameArgs } from '../../lab/engine/graph/params.js';
import * as store from './store.js';
import { profileFor } from './recipe-map.js';
import { ask } from './decoder.js';
import { firstPicture, keepView, markOf, note, onScreen, tap } from './kept-view.js';
import { begin as job, fault } from './timings.js';
import { loadCopy, loadKept, saveCopy } from './copy-kept.js';
import { hold as claim } from '../../lab/engine/work.js';
import { inMB } from '../../lab/engine/gpu-memory.js';
import { lost as lostNoted, reset } from './reset.js';
import { count, fingers, onLift, running, runningOn } from './pace.js';

import { BASELINE_EV, STILL, STILL_MS, ZERO } from './session/values.js';
export { LIVE, STILL, STILL_MS, WB, ZERO, noiseStart } from './session/values.js';
export { picture, render, pixels, level } from './session/offscreen.js';
export const wideScreen = matchMedia('(color-gamut: p3)').matches, space = /** @type {{ colorSpace: PredefinedColorSpace }} */ ({ colorSpace: wideScreen ? 'display-p3' : 'srgb' });   // a screen that shows Display P3 (a phone's does): the photo is drawn in its colours, stronger than sRGB's where the photo has them; a tile, the histogram, a kept picture and an export's frames stay as asked

export const events = new EventTarget();
const tell = () => { told = 0; events.dispatchEvent(new Event('change')); };
/** The boards hear that the photo changed: at once, or while a finger works a control once a display frame (pace.js). */
export const changed = () => { if (!drafting()) { if (told) { cancelAnimationFrame(told); } tell(); } else if (!told) told = requestAnimationFrame(tell); };
let told = 0;
export const canvas = document.createElement('canvas'), img = document.createElement('img');
canvas.setAttribute('aria-label', 'The photo being edited'); img.alt = 'The photo being edited';
for (const el of [canvas, img]) el.style.cssText = 'max-width: 100%; max-height: 100%; display: block';
// boards mark where the photo goes with data-keep="photo" (dc.js leaves its insides alone); a slot that is also
// data-zoom is filled by zoom.js, which puts itself here
export const hooks = { fill: /** @type {null | ((slot: HTMLElement, el: HTMLElement) => void)} */ (null), away: /** @type {null | (() => void)} */ (null), busy: /** @type {null | (() => boolean)} */ (null), pixels: /** @type {null | ((edit: any) => Promise<ImageData | null>)} */ (null) };   // busy/pixels: the graph's viewport state & settled L1 readback (graph-draw.js)
let baseSlot = /** @type {HTMLElement | null} */ (null), basePaintGen = 0, basePainted = /** @type {[any, any]} */ ([null, null]);
function paintBaseGraph() {
  if (!G || !base || !baseSlot?.isConnected || !cur) return;
  const me = cur, ph = G, s = baseSlot, se = shownEdit();
  if (basePainted[0] === ph && basePainted[1] === se && canvas.width > 0) {
    if (canvas.parentElement !== s) s.replaceChildren(canvas);
    return;
  }
  const myGen = ++basePaintGen, lv = (ph.meta?.fullWidth || 0) > 2400 ? 2 : 1;
  ph.cancel?.('crop-base', myGen);
  void fittedOf(ph, se, lv, { tier: 'preview', owner: 'crop-base', generation: myGen, light: true }).then((im) => {
    if (myGen !== basePaintGen || cur !== me || !base || G !== ph || !s.isConnected) return;
    canvas.width = im.width; canvas.height = im.height;
    /** @type {CanvasRenderingContext2D | null} */ (canvas.getContext('2d', space))?.putImageData(im, 0, 0);
    basePainted = [ph, se];
    if (canvas.parentElement !== s) s.replaceChildren(canvas);
  }).catch(() => {});
}
const fill = (/** @type {HTMLElement} */ s) => {
  const b = s.dataset.base !== undefined;
  const el = ready && (!G || (b && canvas.width > 0 && baseSlot === s)) ? canvas : img;
  baseSlot = b ? s : null;
  if (!b && base) G?.cancel?.('crop-base', ++basePaintGen);
  if (s.dataset.zoom !== undefined && hooks.fill) hooks.fill(s, el); else { hooks.away?.(); s.replaceChildren(el); }
  if (b !== base) { base = b; if (ready) draw(); }   // the Crop board's slot (data-base) shows the picture before its crop
  if (G && b && ready) paintBaseGraph();
};
document.addEventListener('dc:keep', (e) => { const s = /** @type {HTMLElement} */ (/** @type {CustomEvent} */ (e).detail); if (s.dataset.keep === 'photo') fill(s); });

export let eng = /** @type {null | Awaited<ReturnType<typeof engine>>} */ (null), ready = false;
/** @type {{ id: string, name: string, values: Record<string, number>, wb: string, profile: string, geo: import('../../lab/engine/crop.js').Crop | null, curve: import('../../lab/engine/grade.js').Curves | null, cube: string, masks: import('../../lab/engine/local.js').Mask[], spots: import('../../lab/engine/heal.js').Spot[], plain: boolean, start?: Record<string, number>, noise0?: number, push: number, shotEv: number, shotK: number, shotTint: number, oldTint: boolean, status: string, shot: string, fuji?: any, count: string } | null} */
export let cur = null;
/** How long the open photo's last waits were, in seconds (0: not yet): to open, for 100 % to turn sharp, to save. The boards say them, so the phone's own speed can be read off the screen. */
export const took = { open: 0, detail: 0, save: 0 };
/** Mask/range GPU display aids: chosen layer index (−1: none), display mode ('red'|'grey'|'edges'), and viewed ColorRange index (−1: none). */
export const view = { mask: -1, mode: /** @type {'red' | 'grey' | 'edges'} */ ('red'), range: -1 };
/** The layer mask shown on the GPU (−1: none). */
export const maskShown = () => view.mask;
/** The GPU mask display mode ('red' | 'grey' | 'edges' | 'range'). */
export const maskView = () => (view.range >= 0 ? 'range' : view.mode);
/** The color range index shown on the GPU (−1: none). */
export const rangeShown = () => view.range;
/** Shows a ColorRange reach mask on the GPU (−1: off). @param {number} i */
export function showRange(i) { const n = i >= 0 ? i : -1; if (view.range === n) return; view.range = n; draw(); }
// the open photo on the render graph when it draws it (null: the classic engine does; `eng` is then graph-eng.js's services)
let G = /** @type {any} */ (null), watchKept = false;
let bent = '', base = false, whole0 = [7725, 5151], opened = 0;   // what the engine's geometry was last made with; whether the picture shows uncropped (the Crop board); its uncropped size; when the photo open was asked for
let list = /** @type {Awaited<ReturnType<typeof catalogue>>} */ ([]), drawing = false, again = false, film = '';
// The open photo as saving knows it: opened whole (only an edit of a photo developed is ever written: the document's
// sink holds till then), failed to open (tapped again, it opens anew), its full-size pixels not to be had.
const was = { live: /** @type {WeakSet<object>} */ (new WeakSet()), failed: false, lost: false };
// the sensor's own pixels, for 100 % and export (they follow the editing copy); a count that moves whenever the fitted photo is drawn anew
let big = /** @type {Awaited<ReturnType<typeof full>>} */ (null), asked = 0, gen = 0, covered = () => false, behind = false, rest = 0, fitNow = true;
// Where the document is written: doc/store.js, held while the photo is not opened whole or a finger is down (written as it lifts)
let forcing = 0;
const sink = { saveDoc: dstore.saveDoc, saveHistory: dstore.saveHistory, dropHistory: dstore.dropHistory,
  hold: () => !(cur && ready && eng && was.live.has(cur) && E.live() && (forcing > 0 || !drafting())) };
/** Writes what the document owes now, a finger down or not (still only for a photo opened whole). */
const flushNow = async () => { forcing++; try { return await doc.flush(); } finally { forcing--; } };
let opens = /** @type {Promise<unknown>} */ (Promise.resolve());
/** Opens a photo's document, one after another in the order asked (the last asked is the one left open). @param {string} id */
const openDoc = (id) => /** @type {Promise<{ fresh: boolean }>} */ (opens = opens.then(() => doc.open(id, { sink }), () => doc.open(id, { sink })));
// The document changed: the boards' view of it made again, the photo drawn, its tile due (not for what opening did)
doc.events.addEventListener('change', (ev) => {
  if (!cur || !E.live() || doc.current()?.photo !== cur.id) return;
  E.project(); changed(); if (eng) draw();
  if (/** @type {CustomEvent} */ (ev).detail?.source !== 'open') tileSoon();
});
doc.events.addEventListener('unsaved', (ev) => { const me = cur; if (me) unsaved(me, /** @type {CustomEvent} */ (ev).detail); });
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
// the slow parts made once, while the Library is up: the GPU the photos will be drawn on and the profiles read from the zip.
// The render graph draws a RAF or .stk stack (session/graph.js `pipelineFor`); classic waits for a JPEG or fallback.
if (GP.asked() === 'classic') warm();
else void graphDevice().then((g) => { dispatchEvent(new CustomEvent('th-gpu', { detail: { vendor: g.vendor, arch: g.arch } })); }, () => {});
const sets = /** @type {Map<string, ReturnType<typeof catalogue>>} */ (new Map());
const profilesFor = (/** @type {string} */ model) => {
  if (!sets.has(model)) sets.set(model, storedSet().then(async (z) => (z ? catalogue(await unzip(z), model) : []), () => []));
  return /** @type {ReturnType<typeof catalogue>} */ (sets.get(model));
};
profilesFor('Fujifilm X-E5');
/** A new profile set was kept (ui/looks/import.js): the next photo opened reads it. */
export const forgetProfiles = () => sets.clear();

const place = () => { const s = /** @type {HTMLElement | null} */ (document.querySelector('[data-keep="photo"]')); if (s) fill(s); };
/** @param {string} status */
export const say = (status) => { if (cur) { cur.status = status; changed(); } };

/** Opens a photo from the Library. @param {string} id @param {boolean} [quick] without its full-size pixels (work that only passes through: clip.js)
 * @param {boolean} [again] the photo that is open already, anew (its GPU device was lost) */
export async function open(id, quick = false, again = false) {
  const p = store.photos().find((x) => x.id === id);
  const here = () => cur?.id === id && !again && !was.failed;   // the photo open already, or opening (one that failed to open opens anew)
  if (!p || here()) return;
  Object.assign(opening, { id, name: p.name }); tap(); changed();   // the boards name it at once (shown.js)
  const turn = ++asked, began = performance.now(), opened1 = job('open'), plain = p.kind === 'jpeg', zero = { ...ZERO, ...(plain ? STILL : {}) };   // a JPEG: a picture already (engine/picture.js)
  // a frame of the photo before may be in flight (its tile, a dial's last turn, a redraw for the screen's size): waited for, and its tile, due
  // shortly, made now from its own engine and edit (a quick switch left it as it was); what its document owes written, before the next opens
  for (;;) { while (drawing) await sleep(8); if (turn !== asked || here()) { if (turn === asked) { opening.id = ''; changed(); } return; } if (!(await tileDue())) break; }
  await flushNow().catch((err) => { const me = cur; if (me) unsaved(me, err); });
  let [r0, url, unread] = /** @type {[{ fresh: boolean } | null, string, string]} */ ([null, '', '']);
  try { [r0, url] = await firstPicture(id, () => openDoc(id)); } catch (err) { console.warn('edit not read', err); url = store.urlNow(id); unread = 'Its edit could not be read on this phone. Open it again.'; }   // (nothing is written for it: it is not opened whole)
  for (;;) { while (drawing) await sleep(8); if (turn !== asked || here()) { if (turn === asked) { opening.id = ''; changed(); } return; } if (!(await tileDue())) break; }
  const fresh0 = !!r0?.fresh;
  took.open = took.detail = took.save = 0; again = againWhole = drafted = false; opened = began; was.failed = was.lost = false;
  view.mask = -1; view.range = -1;
  E.opened(unread ? null : doc.current()?.edit || null); GP.close(); void rasters().then((m) => m?.forPhoto?.(id) ?? m?.forget?.()); void segObj().then((m) => m?.forget?.()); made = lit = ''; holding = false;
  const me = { id, name: p.name, plain, values: { ...zero }, wb: 'As shot', profile: '', geo: null, curve: null, cube: '', masks: [], spots: [], shotEv: plain ? 0 : BASELINE_EV, shotK: 5500, shotTint: 0, oldTint: false, push: unread ? 1 : E.pushOf(), status: 'Opening…', shot: '', fuji: null, count: `${store.photos().indexOf(p) + 1} / ${store.photos().length}` };
  cur = me;
  ready = false; bent = ''; forget(); big?.dispose(); big = null; eng?.dispose(); eng = null; G = null; film = ''; gen++; E.project(); if (url) img.src = url; else img.removeAttribute('src'); opening.id = ''; place(); onScreen(); changed();   // (no picture kept yet: no source, never '' — that is the page's own address, fetched and failed as an image on every open)
  const stack = p.kind === 'stack', fail = (/** @type {string} */ s) => { if (cur === me) { was.failed = true; say(s); } };
  if (unread) { fail(unread); return; }
  if (!quick && GP.pipelineFor(id, p.kind || 'raf') === 'graph' && (await viaGraph(me, p, began, fresh0, opened1) || cur !== me)) return;   // (failed: the classic way, below)
  // Opened before, with its better copy kept (copy-kept.js): developed from that at once; the RAF is read and decoded
  // meanwhile only for the sensor's own pixels (100 % and export wait on those, not the photo on screen).
  const keptR = !plain && !stack && !quick ? await loadKept(id) : null, preview = /** @type {Record<string, any>} */ (keptR?.preview || {});
  if (cur !== me) return;
  const shot = (/** @type {any} */ d) => shotFrom(me, d);
  if (keptR) { shot(preview); changed(); }
  let sensor = (/** @type {Uint16Array | ImageBitmap} */ m) => {}, lose = (/** @type {Error} */ e) => {}, copied = false;
  const mosaic = /** @type {Promise<Uint16Array | ImageBitmap>} */ (new Promise((res, rej) => { sensor = res; lose = rej; }));
  mosaic.catch(() => {});   // (heard below, once the engine is made)
  const answer = /** @type {Promise<any>} */ ((async () => {
    let buf = /** @type {ArrayBuffer | null} */ (null), file = /** @type {File | null} */ (null);
    try { if (plain || stack) file = await store.rawFile(id); else buf = await store.raw(id); }   // a stack: frames averaged into one (stack.js), kept as sensor data
    catch (err) { console.warn('original not read', err); if (keptR) lose(/** @type {Error} */ (err)); else fail("Couldn't open it: its original is not on this phone, or could not be read."); return null; }
    if (cur !== me) return null;
    return new Promise((res) => ask(buf ? { buf, full: !quick } : plain ? { picture: file } : { stack: file, full: !quick }, buf ? [buf] : [], (d) => {
      if (cur !== me) { d.picture?.close(); res(d); return true; }   // a photo left behind, still answering (or passed over before it was decoded)
      if (d.mosaic) { sensor(d.mosaic); return true; }
      if (d.preview) { Object.assign(preview, { dr: d.dr, dr0: d.dr0, settings: d.settings, fuji: d.fuji || null }); if (!keptR) { shot(d); changed(); } return false; }
      // the decoder failed after the editing copy (the sensor's pixels out of memory, its thread stopped): what waits on them is told now
      if (copied) { if (d.error) lose(new Error(d.error)); return true; }
      copied = true; res(d); if (keptR && d.error) lose(new Error(d.error));   // (opened from the kept copy: its own copy is not wanted)
      return !!d.error || plain || quick || d.meta.cfaWidth !== 6;   // else the sensor's own pixels follow
    }, 'open'));
  })());
  const r = keptR || (await answer);
  if (!r) return;
  const heard = performance.now(); if (cur !== me) { r.picture?.close(); return; }
  if (r.picture) { if (quick) r.picture.close(); else sensor(r.picture); }
  if (r.error) { fail(`Couldn't open it: ${r.error}`); return; }
  try {
    // what the decoder said of it, kept beside the copy (before the engine adds its own to the metadata); none where it would not read back the same
    const { copyKept: _k, ...meta0 } = r.meta, said = plain || stack ? '' : (() => { try { return JSON.stringify({ meta: meta0, width: r.width, height: r.height, preview }, (_, v) => { if (ArrayBuffer.isView(v)) throw new Error('not JSON'); return v; }); } catch { return ''; } })();
    const keptCopy = r.proxy && !keptR ? await loadCopy(id, r.proxy.length) : null; if (keptCopy) { r.proxy = keptCopy; r.meta.copyKept = true; }   // the better copy made before for this photo (copy-kept.js), from the first frame
    const [e, l] = await Promise.all([engine(canvas, r, new URLSearchParams(location.search).has('readback'), wideScreen), plain ? [] : profilesFor(`${r.meta.make} ${r.meta.model}`), kept.ready]);
    if (cur !== me) { e.dispose(); return; }
    eng = e; list = l; whole0 = /Rotate(90|270)/.test(r.meta.orientation) ? [r.meta.fullHeight, r.meta.fullWidth] : [r.meta.fullWidth, r.meta.fullHeight];
    // The shot's white is known once its profile is on; then a photo not opened before is given where it starts (the owner's
    // defaults: its look, its ISO's noise, its camera and lens start, session/edit.js `begin`), and a record's quirks are resolved.
    const fresh = fresh0; look(/** @type {any} */ (E.edit()));
    E.begin({ fresh, kind: p.kind || 'raf', iso: r.meta.iso || 0, shot: fresh ? p.shot || {} : null, looks: l, shotTint: me.shotTint }); E.project();
    r.meta.quick = pref('photos.demosaic') === 'faster'; r.meta.net = prefOn('photos.neural', true);   // Full-size detail: Faster (engine/demosaic.js)
    r.meta.onCopy = (/** @type {Uint16Array} */ copy) => { saveCopy(id, copy, said); if (cur === me) draw(); };   // the copy made again later, a while after a reset (engine/full.js)
    await draw(); opened1(cur === me ? 'done' : 'left'); if (cur === me) { ready = true; was.live.add(me); place(); say(doc.readOnly() ? doc.READ_ONLY_NOTE : ''); if (doc.owed()) flushNow().catch((err) => unsaved(me, err)); if (E.edited() && store.photos().find((x) => x.id === id)?.view !== markOf(E.markEdit())) tileSoon(); took.open = (performance.now() - began) / 1000; note('open', took.open * 1000, { file: p.kind || 'raf', quick, heard: Math.round(heard - began), decode: Math.round(r.decodeMs || 0), ...(keptR ? { fromCopy: 1 } : {}), threads: r.threads || 0, ...(r.boot || {}), px: whole0[0] * whole0[1] }); }
    if (cur === me && fresh && prefOn('photos.new_auto', false)) auto();   // (above: a change made while it opened is written now it is whole; a tile not of this edit made again: a paste on many)
    mosaic.then(async (m) => {
      const fulled = job('full'), b = cur === me ? await full(e, r, m).finally(() => fulled(cur === me ? 'done' : 'left')) : (fulled('left'), null);
      if (m instanceof Uint16Array) /** @type {any} */ (m.buffer).transfer?.(0); else m.close();   // its 80 MB given back now: the GPU has its own copy
      if (r.meta.copyMade) { saveCopy(id, r.meta.copyMade, said); delete r.meta.copyMade; }   // kept for the next open
      if (cur === me) { big = b; changed(); draw(); note('full', performance.now() - began, { ...inMB(), ...(b ? {} : { left: 1 }) }); } else b?.dispose();   // (drawn: the editing copy was made again from the sensor; left: none made)
    }).catch((err) => { console.warn('full size', err); note('full', performance.now() - began, { ...inMB(), left: 1 }); if (cur === me) { was.lost = was.failed = true; say(LOST); } });
  } catch (err) { fail(String(/** @type {any} */ (err)?.message || err)); }
}

/** The shot's brightness, film and recipe from what the camera's JPEG said (its DR push). @param {NonNullable<typeof cur>} me @param {any} d */
function shotFrom(me, d) { me.shotEv = BASELINE_EV + Math.log2(((!me.push ? d.dr0 ?? d.dr : d.dr) || 100) / 100); film = filmOf(d.settings); me.shot = d.settings || ''; if (d.fuji) me.fuji = d.fuji; }
/** Opens the photo on the render graph (session/graph.js). True when it opened (or another photo was asked meanwhile);
 * false when the graph failed: the photo is then on the classic pipeline, noted and said, and `open` goes on that way.
 * @param {NonNullable<typeof cur>} me @param {any} p @param {number} began @param {boolean} fresh @param {(o: 'done' | 'failed' | 'left') => void} done */
async function viaGraph(me, p, began, fresh, done) {
  let fromCopy = false;
  const kind = p.kind || 'raf', rawFn = () => (kind === 'stack' || kind === 'jpeg' ? store.rawFile(me.id) : store.raw(me.id));
  const heard = (/** @type {any} */ said, /** @type {boolean} */ k) => { fromCopy = k; if (cur === me && !me.plain) { shotFrom(me, { ...(said.preview || {}), fuji: said.preview?.fuji || said.meta?.fuji || null }); changed(); } };
  try {
    const ph = await GP.openGraph(me.id, rawFn, { kind, pick: pickOf, heard, shotEv: () => me.shotEv, copied: () => { if (cur === me) { watchKept = true; changed(); } } });
    const m = ph.meta, l = cur === me ? (await Promise.all([me.plain ? Promise.resolve([]) : profilesFor(`${m.make} ${m.model}`), kept.ready]))[0] : [];
    if (cur !== me) { ph.close(); return true; }
    G = ph; list = l; eng = /** @type {any} */ (graphEngine(ph, () => shownEdit(), pickOf)); watchKept = fromCopy || me.plain; whole0 = /Rotate(90|270)/.test(m.orientation) ? [m.fullHeight, m.fullWidth] : [m.fullWidth, m.fullHeight];
    if (m.fuji && !me.fuji) me.fuji = m.fuji;
    look(/** @type {any} */ (E.edit())); E.begin({ fresh, kind, iso: m.iso || 0, shot: fresh ? p.shot || {} : null, looks: l, shotTint: me.shotTint }); E.project();
    done('done'); ready = true; was.live.add(me); place(); say(doc.readOnly() ? doc.READ_ONLY_NOTE : ''); if (doc.owed()) flushNow().catch((err) => unsaved(me, err));
    if (E.edited() && store.photos().find((x) => x.id === me.id)?.view !== markOf(E.markEdit())) tileSoon();
    took.open = (performance.now() - began) / 1000; note('open', took.open * 1000, { file: kind, quick: false, graph: 1, ...(fromCopy ? { fromCopy: 1 } : {}), px: whole0[0] * whole0[1] });
    if (fresh && prefOn('photos.new_auto', false)) auto();
    return true;
  } catch (err) {
    if (cur !== me || /** @type {any} */ (err)?.name === 'AbortError') return true;
    console.warn('the graph did not open the photo: the classic way', err); GP.fellBack(me.id, GP.codeOf(err), err); G = null; eng = null; changed(); return false;
  }
}
/** The graph could not draw the open photo (ui/viewer/graph-draw.js: a node's error, the device lost for good, nothing shown
 * in time): the photo goes to the classic pipeline and opens again that way, its picture up meanwhile. @param {string} code
 * @param {any} [err] the node's error, where there was one @param {Record<string, number | string>} [more] what the drawer knew (the report's) */
export function graphFailed(code, err, more) {
  const me = cur; if (!me || !G) return;
  console.warn(`the graph could not draw the photo (${code}): the classic way`); GP.fellBack(me.id, code, err, more); G = null; eng = null; ready = false; GP.close(); place(); changed(); void open(me.id, false, true);
}
export const graphShown = () => GP.drewOk();   // a complete picture of the open photo came from the graph (the run of failures is over)
/** The pipeline drawing the open photo ('graph' | 'classic'): Settings', the session's, or this photo's after a fallback. */
/** The open photo on the render graph, opened or not (session/offscreen.js). */
export const graphNow = () => G;
export const pipeline = () => (G ? 'graph' : cur ? GP.pipelineFor(cur.id, cur.plain ? 'jpeg' : store.photos().find((x) => x.id === cur?.id)?.kind || 'raf') : GP.asked());   // (a JPEG or a stack: classic)
/** The stage badge's line when the open photo fell back ('' otherwise). */
export const pipelineNote = () => { const w = cur ? GP.fallbackWhy(cur.id) : ''; return w ? `Standard pipeline: ${w}` : ''; };
/** How long the graph viewport may show nothing before it counts as a failure (session/graph.js `WATCH`). */
export const copyComing = () => !!G && !watchKept;   // a first open: the better copy is being made (the badge says so)
export const watchMs = () => (GP.flags.stall ? 1500 : GP.flags.watch || (watchKept ? GP.WATCH.kept : GP.WATCH.first));
/** The camera profile, look table and .cube an edit names, as loaded here (graph/colour.js `Pick`). @param {any} e */
function pickOf(e) { const l = list.find((x) => x.id === e?.look?.profile) || asShot(); return { .../** @type {any} */ (l || {}), cube: kept.get(e?.look?.lut?.id || '')?.cube || null }; }
/** The edit as the photo shows now (the graph draws this): uncropped on the Crop board, its camera's look while "as shot" is held. @param {any} [e] */
export function shownEdit(e = E.edit()) {
  if (!e || (!base && !holding)) return e;
  if (shownFor[0] === e && shownFor[1] === base && shownFor[2] === holding) return shownFor[3];
  const s = { ...e, ...(base ? { geometry: null } : {}), ...(holding ? { look: { ...e.look, profile: asShot()?.id || '', lut: null } } : {}) };
  shownFor = [e, base, holding, s]; return s;
}
let shownFor = /** @type {any[]} */ ([]);

/** Said when the photo's full-size pixels cannot be had (export and 100 % wait on them: save.js `lost`). */
export const LOST = 'The full-size photo could not be made, so 100 % and export are not there. Open the photo again.';
/** Whether the open photo's full-size pixels will not come. */
export const lost = () => was.lost;
/** The shot's film simulation as a profile label to look for, from the camera's settings line. @param {string} [s] */
const filmOf = (s) => (s || '').split(' · ')[0] || '';
/** The profile the camera's film simulation stands for (Adobe Color when none matches, else Adobe Standard). */
function asShot() {   // (by family, recipe-map.js: a simulation whose profile is a look's table, as CLASSIC Neg's is, was passed over for CLASSIC CHROME until 2026-11-13)
  return list[profileFor(film, list.map((e) => e.label))] || list.find((e) => e.label === 'Adobe Color') || list.find((e) => /Adobe Standard/.test(e.label)) || null;
}
const chosen = () => list.find((e) => e.id === cur?.profile) || asShot();
/** The shot's own white as the plate shows it: Temp to 50 K, Tint whole. */
export const shotWb = () => [Math.round((cur?.shotK || 5500) / 50) * 50, Math.round(cur?.shotTint || 0)];
let made = '', lit = '', holding = false;   // the profile and .cube the engine was last given; the white; "as shot" held
/** The camera profile (and a .cube look on top) into the engine, and the shot's white it gives. @param {any} pick @param {boolean} bare @param {string} cube */
function applyProfile(pick, bare, cube) {
  if (!eng || !cur) return;
  eng.setProfile({ .../** @type {any} */ (pick || {}), cube: bare ? null : kept.get(cube)?.cube || null });
  const w = eng.shotWhite(), moved = cur.shotK !== w.kelvin || cur.shotTint !== w.tint; cur.shotK = w.kelvin; cur.shotTint = w.tint; lit = '';
  if (moved) E.project();   // ("As shot" reads the shot's white)
}
/** The engine given an edit's look and white, where they changed since it was last given them. @param {import('./doc/types.js').Edit} e */
function look(e) {
  if (!eng || !cur || !e) return;
  if (G) { const w = /** @type {any} */ (eng).shotWhite(); if (cur.shotK !== w.kelvin || cur.shotTint !== w.tint) { cur.shotK = w.kelvin; cur.shotTint = w.tint; E.project(); } return; }   // (the graph's colour is the edit's own: only the shot's white is the session's to know)
  const k = `${e.look.profile}|${e.look.lut?.id || ''}`;
  if (!holding && k !== made) { made = k; applyProfile(list.find((x) => x.id === e.look.profile) || asShot(), false, e.look.lut?.id || ''); }
  const w = e.wb.mode === 'shot' ? null : { kelvin: e.wb.temp, tint: e.wb.tint }, wk = JSON.stringify(w);
  if (wk !== lit) { lit = wk; eng.setWhite(w); }
}
/** The engine's white made again from the edit drawn now (ui/viewer/classic-draw.js lays another edit on `cur` and calls this). */
export function white() { lit = ''; look(/** @type {any} */ (E.edit())); }
/** (The document decides "As shot" itself now: session/edit.js `setNames`.) */
export function custom() { white(); }

// While a finger is on the page, or the tone dial runs on after it (DialPlate.js), the photo is drawn as a draft once a display
// frame (pace.js): the 33-point colour table, the quick optics, no fitted sharpening, never waiting on the GPU. Let go, it is
// drawn whole once; held still a moment, too (a finger resting on a control sees the photo as it will be).
let bentFine = true, drafted = false, againWhole = false, raf = 0, still = 0, graphSz = '';
/** Interactive dial drag state: uses 33^3 draft LUT + fast present + draft optics while turning, snapping crisp on release. @param {boolean} on */
export function setDraft(on) { if (on === running()) return; runningOn(on); if (G) events.dispatchEvent(new Event('draw')); if (!on) lifted(); }   // (the graph's viewport hears it: drafts, or the climb on lift)
/** Whether a dial is currently held or coasting. */
export const dialing = () => running();
/** Whether frames are drafts now: a finger is down, or the dial runs on. */
export const drafting = () => running() || fingers() > 0;
/** The finger has lifted and the dial is still: the frame whole, and the edit noted and saved (`save` held them meanwhile). */
function lifted() {
  if (drafting()) return;
  clearTimeout(still); still = 0;
  if (doc.owed()) { const me = cur; doc.flush().catch((err) => { if (me) unsaved(me, err); }); }   // what the drag changed, written now it lifted
  if (raf) { cancelAnimationFrame(raf); raf = 0; drafted = true; }   // (a frame asked for and not yet drawn: drawn whole now)
  const was = drafted;
  if (drafted && ready && eng && cur) void now(true, false, false);
  if (told || was) { cancelAnimationFrame(told); tell(); }   // the boards hear it once more (what they held back while it moved: the histogram, the tiles)
}
onLift(lifted);
/** One render of an edit (the photo's own by default): graph/params.js `frameArgs` makes the frame's settings from the
 * document, the one way the edit reaches either pipeline (§9.1). @param {Parameters<NonNullable<typeof eng>['render']>[2]} [more] @param {any} [edit] */
function paint(more, edit = E.edit()) {
  performance.mark('th:frame'); const e = /** @type {NonNullable<typeof eng>} */ (eng), c = /** @type {NonNullable<typeof cur>} */ (cur);
  const draft = !!more?.draft;
  look(edit);
  const a = frameArgs(edit, { shotEv: c.shotEv }), crop = base || isNone(edit.geometry) ? null : edit.geometry, key = `${a.geometry.distortion},${a.geometry.vignetting},${JSON.stringify(crop)},${JSON.stringify(edit.retouch)}`;
  if (bent !== key || (!draft && !bentFine)) { bent = key; bentFine = !draft; e.setGeometry({ distortion: a.geometry.distortion, vignetting: a.geometry.vignetting, crop, spots: edit.retouch, draft }); }   // Optics by hand, or the crop: the picture is laid out again
  const show = more?.screen !== false;
  return e.render(a.ev, a.contrast, { ...a.more, showMaskNo: show ? view.mask : -1, maskView: show ? (view.range >= 0 ? 'range' : view.mask >= 0 ? view.mode : undefined) : undefined, rangeShown: show && view.range >= 0 ? view.range : undefined, wide: wideScreen && show, fitSharpen: true, draft, fast: draft && show, ...more });   // (the fitted sharpening, a draft's too: the picture keeps its crispness while a control moves, as the graph's output node does)
}
/** The one place the picture is drawn from an edit: the classic engine here. `render.pipeline` = 'graph' switches this to
 * the render graph (`photo().viewport(canvas)` / `photo().render(req)`, docs/design/EDITOR-ARCHITECTURE.md §9.1). */
export const drawWith = (/** @type {Parameters<typeof paint>[0]} */ more, /** @type {any} */ edit) => (G ? fittedOf(G, edit || shownEdit()) : paint(more, edit));
export const cover = (/** @type {() => boolean} */ f) => { covered = f; }, atFit = (/** @type {boolean} */ yes) => { if (yes !== fitNow) { fitNow = yes; if (ready) draw(true, true); } };   // atFit: zoom.js, zoomed in or out: drawn once, so the 100 % view's layer shows before the first edit there   // zoom.js: the 100 % view covers the window, so an edit draws it alone and the fitted photo under it once edits rest (AUDIT.md P.1)
/** @param {boolean} [fit] false: only the 100 % view is drawn again, the fitted photo left as it is @param {boolean} [all] the fitted photo too, covered or not */
export async function draw(fit = true, all = false) {
  if (!eng || !cur) return;
  if (G) {
    gen++;
    look(/** @type {any} */ (E.edit()));
    const sz = `${eng.size()}`;
    if (graphSz && sz !== graphSz) { graphSz = sz; place(); changed(); } else graphSz = sz;
    if (base) paintBaseGraph();
    events.dispatchEvent(new Event('draw'));
    return;
  }   // the graph's viewport draws (ui/viewer/graph-draw.js hears this and the document)
  if (fit && drafting()) {   // a finger works a control: one frame when the display's next comes, of the values as they are then
    count.asked++; gen++; clearTimeout(still); still = 0;   // (what was made of the photo as it was is old from now: zoom.js hears it with the change)
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; void now(true, all, true); });
    return;
  }
  return now(fit, all, false);
}
/** Draws a frame now (or as soon as the one being drawn is done). @param {boolean} fit @param {boolean} all @param {boolean} draft */
async function now(fit, all, draft) {
  if (!eng || !cur || G) return;
  if (drawing) { again = true; againWhole ||= !draft && fit; return; }
  drawing = true; if (fit) gen++;
  const e = eng, mine = claim(), t0 = performance.now(); clearTimeout(rest);
  let was = '';
  try {
    await e.idle();   // the frame before is done on the GPU: the values are read now, not when this one was asked for
    if (draft) count.worstWait = Math.max(count.worstWait, performance.now() - t0);
    if (e !== eng || !cur) return;
    was = `${e.size()}`; const hid = fit && !all && covered(); behind = hid || (behind && !fit);
    const shown = fit && !hid; if (shown) { drafted = draft; if (draft) count.drawn++; }
    await paint({ fit: shown, draft: draft && shown });
  } finally { drawing = false; mine(); }   // a frame that fails must not hold every later one; work that can wait waits for it (engine/work.js)
  if (was && was !== `${eng?.size()}`) { place(); changed(); }   // a crop changed the picture's size: its slot lays it out again
  if (drafted && draft) { clearTimeout(still); still = window.setTimeout(() => { still = 0; if (drafted && !raf && !drawing) void now(true, false, false); }, STILL_MS); }   // a finger held still: the frame whole
  if (again) { again = false; const whole = againWhole; againWhole = false; if (whole) void now(true, false, false); else draw(); } else if (behind) rest = window.setTimeout(function due() { if (!behind) return; if (drawing) rest = window.setTimeout(due, 100); else draw(true, true); }, 300);   // (busy then: tried again, never drawn the covered way)
}
/** Whether a frame is being drawn or waiting to be, a draft's whole frame included (check scripts wait on this, not on a clock). */
export const busy = () => (G ? !!hooks.busy?.() : drawing || again || !!raf || (drafted && !!eng));
/** Whether a frame is waiting on a job that has the engine to itself (zoom.js leaves a full-size view it is making). */
export const wanted = () => again;
/** Runs a job that needs the engine to itself, between the dial's frames. @param {() => Promise<void>} job */
export async function alone(job) {
  if (G) { await job(); return; }   // (the graph shares its device itself)
  while (drawing) await sleep(30);
  drawing = true;
  const mine = claim(); try { await job(); } finally { drawing = false; mine(); }
  if (again) { again = false; const whole = againWhole; againWhole = false; await (whole ? now(true, false, false) : draw()); }
}
/** The edit as it stands, as today's State. */
export const state = E.state;
/** One frame off screen, of the edit `st` (an Edit or a legacy State laid over the photo's own; null: the photo's own),
 * always as cropped whatever board is up, a different look or .cube included. The frame is sent to the GPU and the
 * photo's own look put back in the same breath, before anything else can run: a tap that lands while a tile is being
 * drawn must find the photo's edit, not the tile's. @param {any} st @param {Parameters<typeof paint>[0]} [more] */
export function unseen(st, more) {
  const shown = base, own = E.edit(), e = st ? E.asEdit(st) || own : own;
  base = false;
  try { return paint({ screen: false, ...more }, e); } finally { base = shown; if (e !== own) look(/** @type {any} */ (own)); }
}
/** The open photo on the render graph (the viewer's graph drawer draws through it); null until opened. */
export const photo = () => {
  if (G) return ready ? G : null;
  if (!cur || !ready) return null;
  const id = cur.id, kind = cur.plain ? 'jpeg' : store.photos().find((x) => x.id === id)?.kind || 'raf';
  return GP.graphPhoto(id, kind, () => (kind === 'stack' || kind === 'jpeg' ? store.rawFile(id) : store.raw(id)), () => changed(), { pick: pickOf, shotEv: () => cur?.shotEv ?? 0 });
};
/** 3 KB GPU compute histogram of the photo as it is now (replaces 17.7 MB readback in scope.js). */
export async function histogram() {
  const me = cur; let h = /** @type {Awaited<ReturnType<NonNullable<typeof eng>['histogram']>> | null} */ (null);
  if (G) return /** @type {any} */ (eng).histogram();
  await alone(async () => { if (cur === me && eng && me) { if (behind) await unseen(null); h = await eng.histogram(); } });
  return h;
}
/** The crop (engine/crop.js; null for none), and the upright picture's size before it. */
export const geo = () => cur?.geo || null;
export const uncropped = () => (ready ? whole0 : shape());
/** Sets the crop, one op (`val` says what changed). While the Crop board is up the picture stays uncropped under its frame. */
export const setGeo = E.setGeo;
/** The point curve (engine/grade.js): each channel's points, or null while all are straight. */
export const curve = () => cur?.curve || null;
/** Sets one channel's points (RGB, R, G or B); none, with no channel, straightens them all. */
export const setCurve = E.setCurve;
/** Moves whenever the fitted photo is drawn anew or another photo opens: what was made from it is then old. */
export const stamp = () => gen;

/* 100 % (zoom.js): the sensor's pixels once they are on the GPU, and what the view needs of the photo. */
export const whole = () => big;
/** Brings the engine's colour table and tone mask back to the photo as it is on screen: a look's tile or the
 * 100 % view's map may have drawn it another way since. For work that draws without a frame of its own (export). */
export const settle = (/** @type {{ wide?: boolean }} */ more = {}) => (G ? Promise.resolve(0) : paint({ fit: false, views: false, ...more }));   // wide: for a Display P3 file's pieces (save.js): never left so for the screen; views: no full-size view drawn by it (one shown would be put away by the zoom, and the next made unpaced)
export { jpegBand } from './decoder.js';
/** The upright photo's size in sensor pixels. */
export const shape = () => (ready && eng ? eng.size().map((v) => v * 3) : img.naturalWidth ? [img.naturalWidth, img.naturalHeight] : [7725, 5151]);
/** Draws the 100 % view where it now looks. */
export async function frame() { if (G) return; while (drawing) await sleep(8); await draw(false); }
/** (Saving is the document's since the switch-over: every op is written on idle by doc/open.js. Kept for callers.) */
export function save() {}
/** An edit the phone would not keep (its storage full, most often): said on the photo, since nothing else would show it. */
const unsaved = (/** @type {NonNullable<typeof cur>} */ me, /** @type {unknown} */ err) => { console.warn('edit not saved', err); fault('save', err); if (cur === me) say('This edit could not be saved on this phone. Free some space, then change something to try again.'); };
/** Writes now what the document owes, the tile too: for work that goes straight on to another photo, and as the page is
 * hidden (boot.js). Nothing is written for a photo not opened whole (still opening, or failed to), or not changed. */
export async function saveNow() {
  const me = cur;
  if (!me || !ready || !eng || !was.live.has(me) || (!doc.owed() && !tileT)) return;
  clearTimeout(tileT); tileT = 0;
  await flushNow(); await keepTile(me);
}
let tileT = 0;
/** The tile follows the edit, shortly after it changed (never while a finger works a control). */
function tileSoon() { const me = cur; clearTimeout(tileT); tileT = window.setTimeout(function due() { if (drafting() || drawing) { tileT = window.setTimeout(due, 500); return; } tileT = 0; keepTile(me)?.catch?.((err) => console.warn('tile not kept', err)); }, 1500); }
/** The open photo's tile, when one is due shortly: made now (another photo is opening). Whether one was. */
async function tileDue() {
  const me = cur; if (!tileT || !me) return false;
  clearTimeout(tileT); tileT = 0;
  await keepTile(me).catch((err) => console.warn('tile not kept', err));
  return true;
}
/** The photo's Library tile follows its edit: a small picture of it as it now looks, or none once it is back where it started; the picture kept to show while it opens again (kept-view.js) is made from the same frame, marked with the edit's hash. */
async function keepTile(/** @type {typeof cur} */ me) {
  if (!me || cur !== me || !ready || !eng || !was.live.has(me) || !E.live()) return;   // (its engine gone or not yet made, a tile would read as "back as imported")
  let blob = /** @type {Blob | null} */ (null), im = /** @type {ImageData | null} */ (null), at = '';
  if (E.edited()) await alone(async () => { if (cur === me && eng) { at = markOf(E.markEdit()); if (G) im = await fittedOf(G, E.edit()); else { await unseen(null); im = await eng.snapshot(); } } });   // the mark read before its frame is drawn: a change in between leaves a mark that matches no saved edit
  const got = /** @type {ImageData | null} */ (im); if (got) { keepView(me.id, at, got); blob = await small(got, 480); }
  if (cur === me) { await store.saveTile(me.id, blob); changed(); }
}
/** Closes the open photo (it was deleted). */
const rasters = () => import(['/lab/engine/seg', 'rasters.js'].join('/')).catch(() => null);   // (AI masks: the pixels of a mask loaded draw the photo again; the photo's own let go when it closes)
const segObj = () => import(['/lab/engine/seg', 'object.js'].join('/')).catch(() => null);
void rasters().then((m) => m?.onLoaded?.(() => void draw()));
export function shut() { view.mask = -1; view.range = -1; graphSz = ''; void rasters().then((m) => m?.forget?.()); void segObj().then((m) => m?.forget?.()); big?.dispose(); big = null; eng?.dispose(); eng = null; G = null; GP.close(); cur = null; ready = false; opening.id = ''; img.removeAttribute('src'); place(); changed(); }
// The graphics chip was reset under the photo: the edit kept and the photo opened again, gentler (reset.js, engine/gentle.js)
const onGpuLost = () => { const me = cur; if (me) reset({ id: me.id, began: opened, keep: async () => { if (was.live.has(me)) await flushNow(); }, open: () => open(me.id, false, true), say: (s) => { if (cur === me) say(s); }, still: () => cur === me }); };
addEventListener('th-gpu-lost', onGpuLost);
// The graph's device reset: nothing is opened again for it. The graph makes a new device at its next request, its
// viewport asks again in its own time (graph/present.js AGAIN_MS) and the engine has blamed what was being made
// (graph/index.js); opening the photo again from here as well was a second blame and a second restart in the instant
// of every reset (2026-12: a fresh RAF's resets came in a loop). Here it goes in the timings, once, and the edit is kept.
let graphWait = /** @type {{ losses: number, wait: number, quiet: boolean, hidden: boolean } | null} */ (null);
/** The open photo's viewport says how it waits after a reset (ui/viewer/graph-draw.js: it hears first). @param {NonNullable<typeof graphWait>} r */
export const graphReset = (r) => { graphWait = r; };
addEventListener('th-graph-lost', () => {
  const me = cur, w = graphWait; graphWait = null;
  if (!me) return;
  lostNoted({ began: opened, wait: w?.wait || 0, losses: w?.losses || 0, hidden: !!w?.hidden });
  if (was.live.has(me)) flushNow().catch(() => {});
});
/** The photo's history and versions: the document's own (session/edit.js). */
export { history, goto, undo, versions, keep, version, lay, put, edit as currentEdit, preview } from './session/edit.js';

/** The open photo's camera JPEG (for a tile still being drawn), its Fujifilm MakerNote recipe, and the open photo. */
export const jpeg = () => img.src, current = () => cur, fuji = () => cur?.fuji || null;
export * from './session/adjust.js';

/* Looks: the camera profiles on this phone, each drawn small from this photo for its tile. */
/** The looks for the open photo, with the one it was shot with first marked. */
export const looks = () => { const shot = asShot(); return list.map((e) => ({ id: e.id, label: e.label, table: !!e.table, mono: /ACROS|Monochrome|Sepia/i.test(e.label), asShot: e === shot })); };
/** @param {string} id */
export function pickLook(id) { const l = list.find((e) => e.id === id); if (cur && l) E.setLook(id, l.label); }
/** A look's strength, 0..150 %: the profile's RGB table (a profile alone is all or nothing), or as `Cube` the .cube look's. @param {number} pct @param {string} [name] */
export function setAmount(pct, name = 'Amount') { if (!cur) return; const v = Math.max(0, Math.min(150, Math.round(pct))); E.setNames({ [name]: v }, name, `Look amount ${v}%`); }
/** The look in use; and the `.cube` look on the photo (looks.js), '' for none. */
export const look0 = () => chosen()?.id || '', cubeOn = () => cur?.cube || '';
export { look0 as look };
/** Puts a `.cube` look on; the one that is on comes off. @param {string} id */
export function pickCube(id) { if (!cur) return; const on = cur.cube !== id; E.setCube(on ? id : '', on ? `Look · ${kept.get(id)?.name || ''}` : 'Look off'); }
/** The edit as it would be wearing a saved look: everything the look holds but what is the photo's own (its exposure,
 * white balance, lens corrections and crop). @param {import('./doc/legacy.js').State} st @returns {import('./doc/legacy.js').State} */
export function worn(st) { const now = state(), v = { ...st.values }; for (const k of ['Exposure', 'Temp', 'Tint', 'Distortion', 'Vignetting']) delete v[k]; return { ...now, values: { ...now.values, ...v }, profile: st.profile ?? now.profile, curve: st.curve || null, cube: st.cube || '' }; }   // a look with no profile of its own (a preset brought in: xmp.js) keeps the photo's
/** Puts a saved look on. @param {import('./doc/legacy.js').State} st @param {string} name */
export const wear = (st, name) => E.lay(worn(st), `Look · ${name}`);
/** Press and hold: the photo as shot, without the chosen look. @param {boolean} on */
export function hold(on) { if (!eng || !cur) return; holding = on; made = ''; if (G) { events.dispatchEvent(new Event('draw')); return; } if (on) applyProfile(asShot(), true, ''); void now(true, false, false); }   // (whole at once: a still view to look at, finger down or not)
