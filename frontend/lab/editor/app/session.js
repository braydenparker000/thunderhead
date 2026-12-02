// @ts-check
// The photo open in the editor (docs/design/EDITOR.md, docs/engineering/ENGINE-RESEARCH.md): the camera's JPEG
// shows at once, the RAF decodes on a worker (/lab/engine/'s), the GPU develops it through the camera profile
// matching the shot's film simulation. Its edit is the photo's edit document (app/doc/open.js, session/edit.js since the
// switch-over, 2026-12-02): every change is an op there, saved to this phone by the document; the picture is drawn from
// the document (`drawWith`, graph/params.js `frameArgs` on the classic engine). Boards read values through
// `value`/`text`/`toDial` (the session's view of the document) and listen for `change`.
import { engine, warm } from '../../engine/gpu.js';
import { full } from '../../engine/full.js';
import { isNone } from '../../engine/crop.js';
import { tilt } from '../../engine/level.js';
import { catalogue, storedSet, unzip } from '../../engine/profiles.js';
import { pref, prefOn } from '/th/pref.js';
import { auto, forget } from './session/adjust.js';
import { opening } from './shown.js';
import * as kept from './looks.js';
import * as doc from './doc/open.js';
import * as dstore from './doc/store.js';
import * as E from './session/edit.js';
import { graphPhoto, close as closeGraph } from './session/graph.js';
import { frameArgs } from '../../engine/graph/params.js';
import * as store from './store.js';
import { profileFor } from './recipe-map.js';
import { ask } from './decoder.js';
import { firstPicture, keepView, note, onScreen, tap } from './kept-view.js';
import { begin as job } from './timings.js';
import { loadCopy, loadKept, saveCopy } from './copy-kept.js';
import { hold as claim } from '../../engine/work.js';
import { inMB } from '../../engine/gpu-memory.js';
import { reset } from './reset.js';
import { count, fingers, onLift, runningOn } from './pace.js';

import { BASELINE_EV, STILL, ZERO } from './session/values.js';
export { LIVE, STILL, WB, ZERO, noiseStart } from './session/values.js';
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
export const hooks = { fill: /** @type {null | ((slot: HTMLElement, el: HTMLElement) => void)} */ (null), away: /** @type {null | (() => void)} */ (null) };
const fill = (/** @type {HTMLElement} */ s) => {
  const el = ready ? canvas : img, b = s.dataset.base !== undefined, mk = s.dataset.masks !== undefined;
  if (s.dataset.zoom !== undefined && hooks.fill) hooks.fill(s, el); else { hooks.away?.(); s.replaceChildren(el); }
  if (b !== base || mk !== masking) { base = b; masking = mk; if (ready) draw(); }   // the Crop board's slot (data-base) shows the picture before its crop; the Masks board's (data-masks) may show a mask in red
};
document.addEventListener('dc:keep', (e) => { const s = /** @type {HTMLElement} */ (/** @type {CustomEvent} */ (e).detail); if (s.dataset.keep === 'photo') fill(s); });

export let eng = /** @type {null | Awaited<ReturnType<typeof engine>>} */ (null), ready = false;
/** @type {{ id: string, name: string, values: Record<string, number>, wb: string, profile: string, geo: import('../../engine/crop.js').Crop | null, curve: import('../../engine/grade.js').Curves | null, cube: string, masks: import('../../engine/local.js').Mask[], spots: import('../../engine/heal.js').Spot[], plain: boolean, start?: Record<string, number>, noise0?: number, push: number, shotEv: number, shotK: number, shotTint: number, oldTint: boolean, status: string, shot: string, count: string } | null} */
export let cur = null;
/** How long the open photo's last waits were, in seconds (0: not yet): to open, for 100 % to turn sharp, to save. The boards say them, so the phone's own speed can be read off the screen. */
export const took = { open: 0, detail: 0, save: 0 };
export const view = { mask: -1 };   // the mask laid over the picture in red while the Masks board is up (masks.js)
let masking = false;
let bent = '', base = false, whole0 = [7725, 5151], opened = 0;   // what the engine's geometry was last made with; whether the picture shows uncropped (the Crop board); its uncropped size; when the photo open was asked for
let list = /** @type {Awaited<ReturnType<typeof catalogue>>} */ ([]), drawing = false, again = false, film = '';
// The open photo as saving knows it: opened whole (only an edit of a photo developed is ever written: the document's
// sink holds till then), failed to open (tapped again, it opens anew), its full-size pixels not to be had.
const was = { live: /** @type {WeakSet<object>} */ (new WeakSet()), failed: false, lost: false };
// the sensor's own pixels, for 100 % and export (they follow the editing copy); a count that moves whenever the fitted photo is drawn anew
let big = /** @type {Awaited<ReturnType<typeof full>>} */ (null), asked = 0, gen = 0, covered = () => false, behind = false, rest = 0, fitNow = true;
// Where the document is written: doc/store.js, held while the photo is not opened whole or a finger is down (written as it lifts)
let forcing = false;
const sink = { saveDoc: dstore.saveDoc, saveHistory: dstore.saveHistory, dropHistory: dstore.dropHistory,
  hold: () => !(cur && ready && eng && was.live.has(cur) && E.live() && (forcing || !drafting())) };
/** Writes what the document owes now, a finger down or not (still only for a photo opened whole). */
const flushNow = () => { forcing = true; const p = doc.flush(); forcing = false; return p; };
let opens = /** @type {Promise<unknown>} */ (Promise.resolve());
/** Opens a photo's document, one after another in the order asked (the last asked is the one left open). @param {string} id */
const openDoc = (id) => /** @type {Promise<{ fresh: boolean }>} */ (opens = opens.then(() => doc.open(id, { sink }), () => doc.open(id, { sink })));
// The document changed: the boards' view of it made again, the photo drawn, its tile due (not for what opening did)
doc.events.addEventListener('change', (ev) => {
  if (!cur || !E.live()) return;
  E.project(); changed(); if (eng) draw();
  if (/** @type {CustomEvent} */ (ev).detail?.source !== 'open') tileSoon();
});
doc.events.addEventListener('unsaved', (ev) => { const me = cur; if (me) unsaved(me, /** @type {CustomEvent} */ (ev).detail); });
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
// the slow parts made once, while the Library is up: the GPU's pipelines and the profiles read from the zip
warm();
const sets = /** @type {Map<string, ReturnType<typeof catalogue>>} */ (new Map());
const profilesFor = (/** @type {string} */ model) => {
  if (!sets.has(model)) sets.set(model, storedSet().then(async (z) => (z ? catalogue(await unzip(z), model) : []), () => []));
  return /** @type {ReturnType<typeof catalogue>} */ (sets.get(model));
};
profilesFor('Fujifilm X-E5');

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
  E.opened(unread ? null : doc.current()?.edit || null); closeGraph(); made = lit = ''; holding = false;
  cur = { id, name: p.name, plain, values: { ...zero }, wb: 'As shot', profile: '', geo: null, curve: null, cube: '', masks: [], spots: [], shotEv: plain ? 0 : BASELINE_EV, shotK: 5500, shotTint: 0, push: unread ? 1 : E.pushOf(), status: 'Opening…', shot: '', count: `${store.photos().indexOf(p) + 1} / ${store.photos().length}` };
  ready = false; bent = ''; forget(); big?.dispose(); big = null; eng?.dispose(); eng = null; film = ''; gen++; E.project(); img.src = url; opening.id = ''; place(); onScreen(); changed();
  const me = cur, stack = p.kind === 'stack', fail = (/** @type {string} */ s) => { if (cur === me) { was.failed = true; say(s); } };
  if (unread) { fail(unread); return; }
  // Opened before, with its better copy kept (copy-kept.js): developed from that at once; the RAF is read and decoded
  // meanwhile only for the sensor's own pixels (100 % and export wait on those, not the photo on screen).
  const keptR = !plain && !stack && !quick ? await loadKept(id) : null, preview = /** @type {Record<string, any>} */ (keptR?.preview || {});
  if (cur !== me) return;
  const shot = (/** @type {any} */ d) => { me.shotEv = BASELINE_EV + Math.log2(((!me.push ? d.dr0 ?? d.dr : d.dr) || 100) / 100); film = filmOf(d.settings); me.shot = d.settings || ''; };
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
      if (d.preview) { Object.assign(preview, { dr: d.dr, dr0: d.dr0, settings: d.settings }); if (!keptR) { shot(d); changed(); } return false; }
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
    await draw(); opened1(cur === me ? 'done' : 'left'); if (cur === me) { ready = true; was.live.add(me); place(); say(''); if (doc.owed()) flushNow().catch((err) => unsaved(me, err)); if (E.edited() && store.photos().find((x) => x.id === id)?.view !== markOf(E.markEdit())) tileSoon(); took.open = (performance.now() - began) / 1000; note('open', took.open * 1000, { file: p.kind || 'raf', quick, heard: Math.round(heard - began), decode: Math.round(r.decodeMs || 0), ...(keptR ? { fromCopy: 1 } : {}), threads: r.threads || 0, ...(r.boot || {}), px: whole0[0] * whole0[1] }); }
    if (cur === me && fresh && prefOn('photos.new_auto', false)) auto();   // (above: a change made while it opened is written now it is whole; a tile not of this edit made again: a paste on many)
    mosaic.then(async (m) => {
      const fulled = job('full'), b = cur === me ? await full(e, r, m).finally(() => fulled(cur === me ? 'done' : 'left')) : (fulled('left'), null);
      if (m instanceof Uint16Array) /** @type {any} */ (m.buffer).transfer?.(0); else m.close();   // its 80 MB given back now: the GPU has its own copy
      if (r.meta.copyMade) { saveCopy(id, r.meta.copyMade, said); delete r.meta.copyMade; }   // kept for the next open
      if (cur === me) { big = b; changed(); draw(); note('full', performance.now() - began, { ...inMB(), ...(b ? {} : { left: 1 }) }); } else b?.dispose();   // (drawn: the editing copy was made again from the sensor; left: none made)
    }).catch((err) => { console.warn('full size', err); note('full', performance.now() - began, { ...inMB(), left: 1 }); if (cur === me) { was.lost = was.failed = true; say(LOST); } });
  } catch (err) { fail(String(/** @type {any} */ (err)?.message || err)); }
}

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
function applyProfile(pick = chosen(), bare = false) {
  if (!eng || !cur) return;
  eng.setProfile({ .../** @type {any} */ (pick || {}), cube: bare ? null : kept.get(cur.cube)?.cube || null });   // the profile, and a .cube look on top
  const w = eng.shotWhite(); cur.shotK = w.kelvin; cur.shotTint = w.tint;
  // edits saved before Tint became the photo's own number kept it as a distance from the shot's
  if (cur.oldTint) { cur.values.Tint += Math.round(w.tint); cur.oldTint = false; }
  if (cur.wb === 'As shot') [cur.values.Temp, cur.values.Tint] = shotWb();
  else if (WB[cur.wb]) [cur.values.Temp, cur.values.Tint] = /** @type {[number, number]} */ (WB[cur.wb]);
  white();
}
/** Temp and Tint are the photo's own (as Lightroom shows them); "As shot" is the camera's white exactly. */
export function white() {
  if (eng && cur) eng.setWhite(cur.wb === 'As shot' ? null : { kelvin: cur.values.Temp, tint: cur.values.Tint });
}
/** After Temp or Tint moved by hand: back on the shot's own values is "As shot" again. */
export function custom() {
  if (!cur) return;
  const [k, t] = shotWb();
  cur.wb = cur.values.Temp === k && cur.values.Tint === t ? 'As shot' : 'Custom'; white();
}

// While a finger is on the page, or the tone dial runs on after it (DialPlate.js), the photo is drawn as a draft once a display
// frame (pace.js): the 33-point colour table, the quick optics, no fitted sharpening, never waiting on the GPU. Let go, it is
// drawn whole once; held still a moment, too (a finger resting on a control sees the photo as it will be).
let draftOn = false, bentFine = true, drafted = false, againWhole = false, raf = 0, still = 0, owed = /** @type {null | [string | undefined, string | undefined, string | undefined]} */ (null);
const STILL_MS = 350;
/** Interactive dial drag state: uses 33^3 draft LUT + fast present + draft optics while turning, snapping crisp on release. @param {boolean} on */
export function setDraft(on) { if (on === draftOn) return; draftOn = on; runningOn(on); if (!on) lifted(); }
/** Whether a dial is currently held or coasting. */
export const dialing = () => draftOn;
/** Whether frames are drafts now: a finger is down, or the dial runs on. */
export const drafting = () => draftOn || fingers() > 0;
/** The finger has lifted and the dial is still: the frame whole, and the edit noted and saved (`save` held them meanwhile). */
function lifted() {
  if (drafting()) return;
  clearTimeout(still); still = 0;
  settleOwed();
  if (raf) { cancelAnimationFrame(raf); raf = 0; drafted = true; }   // (a frame asked for and not yet drawn: drawn whole now)
  const was = drafted;
  if (drafted && ready && eng && cur) void now(true, false, false);
  if (told || was) { cancelAnimationFrame(told); tell(); }   // the boards hear it once more (what they held back while it moved: the histogram, the tiles)
}
onLift(lifted);
/** The step and the save a drag held back, made now (it ended, or the photo goes). */
const settleOwed = () => { if (owed) { const o = owed; owed = null; save(...o); } };
/** One render with the photo's values. @param {Parameters<NonNullable<typeof eng>['render']>[2]} [more] */
function paint(more) {
  performance.mark('th:frame'); const e = /** @type {NonNullable<typeof eng>} */ (eng), c = /** @type {NonNullable<typeof cur>} */ (cur), v = c.values, h = (/** @type {string} */ k) => v[k] / 100;
  const draft = !!more?.draft;
  const crop = base ? null : c.geo, key = `${v.Distortion},${v.Vignetting},${JSON.stringify(crop)},${JSON.stringify(c.spots)}`;
  if (bent !== key || (!draft && !bentFine)) { bent = key; bentFine = !draft; e.setGeometry({ distortion: h('Distortion'), vignetting: h('Vignetting'), crop, spots: c.spots, draft }); }   // Optics by hand, or the crop: the picture is laid out again
  return e.render(v.Exposure + c.shotEv, 2 ** (h('Contrast') * 0.6), { ...dials(v, c.curve), masks: c.masks, baseEv: c.shotEv, showMaskNo: masking && more?.screen !== false ? view.mask : -1, wide: wideScreen && more?.screen !== false, fitSharpen: !draft, draft, fast: draft && more?.screen !== false, ...more });   // (fitted sharpening is a whole pass of its own: the settled frame has it)
}
export const cover = (/** @type {() => boolean} */ f) => { covered = f; }, atFit = (/** @type {boolean} */ yes) => { if (yes !== fitNow) { fitNow = yes; if (ready) draw(true, true); } };   // atFit: zoom.js, zoomed in or out: drawn once, so the 100 % view's layer shows before the first edit there   // zoom.js: the 100 % view covers the window, so an edit draws it alone and the fitted photo under it once edits rest (AUDIT.md P.1)
/** @param {boolean} [fit] false: only the 100 % view is drawn again, the fitted photo left as it is @param {boolean} [all] the fitted photo too, covered or not */
export async function draw(fit = true, all = false) {
  if (!eng || !cur) return;
  if (fit && drafting()) {   // a finger works a control: one frame when the display's next comes, of the values as they are then
    count.asked++; gen++; clearTimeout(still); still = 0;   // (what was made of the photo as it was is old from now: zoom.js hears it with the change)
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; void now(true, all, true); });
    return;
  }
  return now(fit, all, false);
}
/** Draws a frame now (or as soon as the one being drawn is done). @param {boolean} fit @param {boolean} all @param {boolean} draft */
async function now(fit, all, draft) {
  if (!eng || !cur) return;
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
export const busy = () => drawing || again || !!raf || (drafted && !!eng);
/** Whether a frame is waiting on a job that has the engine to itself (zoom.js leaves a full-size view it is making). */
export const wanted = () => again;
/** Runs a job that needs the engine to itself, between the dial's frames. @param {() => Promise<void>} job */
export async function alone(job) {
  while (drawing) await sleep(30);
  drawing = true;
  const mine = claim(); try { await job(); } finally { drawing = false; mine(); }
  if (again) { again = false; const whole = againWhole; againWhole = false; await (whole ? now(true, false, false) : draw()); }
}
/** A frame read from the GPU (`eng.snapshot`), `w` pixels wide (0: its own size), as a JPEG: the browser's own work, off the
 * engine (it is not held meanwhile). @param {ImageData} im @param {number} w */
async function small(im, w) {
  const bm = await createImageBitmap(im, w ? { resizeWidth: w, resizeHeight: Math.round((w * im.height) / im.width), resizeQuality: 'medium' } : {});
  try {
    const c = new OffscreenCanvas(bm.width, bm.height); /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')).drawImage(bm, 0, 0);
    return await c.convertToBlob({ type: 'image/jpeg', quality: w ? 0.8 : 0.92 });
  } finally { bm.close(); }
}
/** Encodes an already-sized ImageData (from GPU `thumbW` fast path) straight to a JPEG Blob. @param {ImageData} im */
async function smallDirect(im) {
  const c = new OffscreenCanvas(im.width, im.height);
  /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')).putImageData(im, 0, 0);
  return await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
}
/** The edit as it stands. @returns {hist.State} */
export const state = () => hist.copy({ values: cur?.values || {}, wb: cur?.wb || 'As shot', profile: cur?.profile || '', geo: cur?.geo, curve: cur?.curve, cube: cur?.cube, masks: cur?.masks, spots: cur?.spots });
const put = (/** @type {hist.State} */ st) => { if (cur) Object.assign(cur, { values: { ...ZERO, ...st.values }, wb: st.wb, profile: st.profile, geo: st.geo || null, curve: st.curve || null, cube: st.cube || '', masks: st.masks || [], spots: st.spots || [] }); };
/** The photo developed off screen (tiles.js): as it is now, or as the edit `st` would have it. A JPEG's URL, `w`
 * pixels wide; '' if the photo closes first. @param {hist.State | null} st @param {number} w @param {Parameters<typeof paint>[0]} [more] */
export async function picture(st, w, more) {
  const me = cur; let im = /** @type {ImageData | null} */ (null), thumb = false;
  await alone(async () => {
    if (cur !== me || !eng || !me) return;
    thumb = w > 0 && w <= 320 && eng.size()[0] > w;
    await unseen(st, thumb ? { ...more, thumbW: w, draft: true } : more);
    im = await (thumb ? eng.readThumb() : eng.snapshot());
  });
  const got = /** @type {ImageData | null} */ (im);
  return got && cur === me ? URL.createObjectURL(await (thumb ? smallDirect(got) : small(got, w))) : '';
}
/** One frame off screen, of the edit `st` (null: the photo's own), always as cropped whatever board is up. The frame is
 * sent to the GPU and the photo's own edit put back in the same breath, before anything else can run: a tap that
 * lands while a tile is being drawn must find the photo's edit, not the tile's. @param {hist.State | null} st @param {Parameters<typeof paint>[0]} [more] */
function unseen(st, more) {
  const was = state(), shown = base;
  base = false;
  try { if (st) { put(st); applyProfile(); } return paint({ screen: false, ...more }); } finally { base = shown; if (st) { put(was); applyProfile(); } }
}
/** The fitted photo's pixels as it is now (for clipping overlay); null if the photo closes first. */
export async function pixels() {
  const me = cur; let im = /** @type {ImageData | null} */ (null);
  await alone(async () => { if (cur === me && eng && me) { await unseen(null); im = await eng.snapshot(); } });
  return im;
}
/** 3 KB GPU compute histogram of the photo as it is now (replaces 17.7 MB readback in scope.js). */
export async function histogram() {
  const me = cur; let h = /** @type {Awaited<ReturnType<NonNullable<typeof eng>['histogram']>> | null} */ (null);
  await alone(async () => { if (cur === me && eng && me) { if (behind) await unseen(null); h = await eng.histogram(); } });
  return h;
}
/** The crop (engine/crop.js; null for none), and the upright picture's size before it. */
export const geo = () => cur?.geo || null;
export const uncropped = () => (ready ? whole0 : shape());
/** Sets the crop, a step of the history (`val` says what changed). While the Crop board is up the picture stays uncropped under its frame. @param {import('../../engine/crop.js').Crop} g @param {string} [val] */
export function setGeo(g, val = '') { if (!cur) return; cur.geo = isNone(g) ? null : g; changed(); if (!base) draw(); save('crop', 'Crop', val); }
/** The point curve (engine/grade.js): each channel's points, or null while all are straight. */
export const curve = () => cur?.curve || null;
/** Sets one channel's points (RGB, R, G or B); none, with no channel, straightens them all. @param {string} [ch] @param {number[][]} [pts] */
export function setCurve(ch, pts) { if (!cur) return; cur.curve = ch && pts ? { ...cur.curve, [ch]: pts } : null; changed(); draw(); save('curve', ch ? `Curve · ${ch}` : 'Curve reset', ''); }
/** How far the picture's lines lean, in degrees clockwise (engine/level.js), read from it as cropped and turned but not straightened. */
export async function level() { const me = cur, st = state(); let im = /** @type {ImageData | null} */ (null); if (st.geo) st.geo = { ...st.geo, angle: 0 }; await alone(async () => { if (cur === me && eng && me) { await unseen(st); im = await eng.snapshot(); } }); return im ? tilt(im) : 0; }   // read with no straightening, so pressing Auto again gives the same angle (AUDIT.md 4.1)
/** Moves whenever the fitted photo is drawn anew or another photo opens: what was made from it is then old. */
export const stamp = () => gen;

/* 100 % (zoom.js): the sensor's pixels once they are on the GPU, and what the view needs of the photo. */
export const whole = () => big;
/** Brings the engine's colour table and tone mask back to the photo as it is on screen: a look's tile or the
 * 100 % view's map may have drawn it another way since. For work that draws without a frame of its own (export). */
export const settle = (/** @type {{ wide?: boolean }} */ more = {}) => paint({ fit: false, views: false, ...more });   // wide: for a Display P3 file's pieces (save.js): never left so for the screen; views: no full-size view drawn by it (one shown would be put away by the zoom, and the next made unpaced)
export { jpegBand } from './decoder.js';
/** The upright photo's size in sensor pixels. */
export const shape = () => (ready && eng ? eng.size().map((v) => v * 3) : img.naturalWidth ? [img.naturalWidth, img.naturalHeight] : [7725, 5151]);
/** Draws the 100 % view where it now looks. */
export async function frame() { while (drawing) await sleep(8); await draw(false); }
/** Saves the edit to this phone, shortly. Given a name, the change is first noted as a step of the photo's history
 * (past.js): `key` is the control, so one that keeps moving stays one step. @param {string} [key] @param {string} [name] @param {string} [val] */
export function save(key, name, val) {
  const me = cur, p = past;
  if (me) { was.dirty = true; edits++; }
  if (me && drafting()) { if (name !== undefined || !owed) owed = [key, name, val]; return; }   // a finger still works it: noted and saved once it lifts (pace.js)
  clearTimeout(saveT); cancelSave();
  if (me && p && name !== undefined) hist.note(p, key || '', name, val || '', { values: me.values, wb: me.wb, profile: me.profile, geo: me.geo, curve: me.curve, cube: me.cube, masks: me.masks, spots: me.spots });
  clearTimeout(tileT); tileT = setTimeout(function due() { if (drafting() || drawing) { tileT = setTimeout(due, 500); return; } tileT = 0; keepTile(me)?.catch?.((err) => console.warn('tile not kept', err)); }, 1500);   // (never while a finger works a control)
  // written when the page is idle (the record holds the history: up to 60 whole edits), and only an edit not written yet
  saveT = setTimeout(() => { saveT = 0; cancelSave = idle(() => { cancelSave = () => {}; if (me && was.live.has(me) && wrote.get(me) !== edits) { const n = edits; store.saveEdit(me.id, record(me, p)).then(() => { if (!wrote.has(me) || /** @type {number} */ (wrote.get(me)) < n) wrote.set(me, n); }, (err) => unsaved(me, err)); } }); }, 400);   // (one not opened whole is not written: what it holds is not its edit yet)
}
let edits = 0, cancelSave = () => {};
const wrote = /** @type {WeakMap<object, number>} */ (new WeakMap());   // the count of edits each photo's record was last written at
/** An edit the phone would not keep (its storage full, most often): said on the photo, since nothing else would show it. */
const unsaved = (/** @type {NonNullable<typeof cur>} */ me, /** @type {unknown} */ err) => { console.warn('edit not saved', err); if (cur === me) say('This edit could not be saved on this phone. Free some space, then change something to try again.'); };
const record = (/** @type {NonNullable<typeof cur>} */ me, /** @type {hist.Past | null} */ p) => ({ ...me.values, noise0: me.noise0 || 0, ...(me.start ? { start0: me.start } : {}), wb: me.wb, profile: me.profile, geo: me.geo, curve: me.curve, cube: me.cube, masks: me.masks, spots: me.spots, v: 2, push: me.push, ...(p ? hist.dump(p) : {}) });
/** Saves now what `save` would shortly, the tile too: for work that goes straight on to another photo (clip.js), and
 * as the page is hidden (boot.js). Nothing is written for a photo not opened whole (still opening, or failed to), or
 * not changed since it was read: what is saved for it then would not be its edit. */
export async function saveNow() {
  const me = cur;
  settleOwed();
  if (!me || !ready || !eng || !was.live.has(me) || !was.dirty) return;
  clearTimeout(saveT); cancelSave(); clearTimeout(tileT); tileT = 0;
  const n = edits; await store.saveEdit(me.id, record(me, past)); wrote.set(me, n); await keepTile(me);
}
let tileT = 0;
/** The open photo's tile, when one is due shortly: made now (another photo is opening). Whether one was. */
async function tileDue() {
  const me = cur; if (!tileT || !me) return false;
  clearTimeout(tileT); tileT = 0;
  await keepTile(me).catch((err) => console.warn('tile not kept', err));
  return true;
}
/** The photo's Library tile follows its edit: a small picture of it as it now looks, or none once it is back as imported; the picture kept to show while it opens again (kept-view.js) is made from the same frame. */
async function keepTile(/** @type {typeof cur} */ me) {
  if (!me || cur !== me || !past || !ready || !eng || !was.live.has(me)) return;   // (its engine gone or not yet made, a tile would read as "back as imported")
  let blob = /** @type {Blob | null} */ (null);
  let im = /** @type {ImageData | null} */ (null), rec = /** @type {any} */ (null);
  if (!hist.same(state(), past.steps[0].st)) await alone(async () => { if (cur === me && eng) { rec = record(me, past); await unseen(null); im = await eng.snapshot(); } });   // the edit read before its frame is drawn: a change in between leaves a mark that matches no saved edit
  const got = /** @type {ImageData | null} */ (im); if (got) { keepView(me.id, rec, got); blob = await small(got, 480); }
  if (cur === me) { await store.saveTile(me.id, blob); changed(); }
}
/** Closes the open photo (it was deleted). */
export function shut() { big?.dispose(); big = null; eng?.dispose(); eng = null; cur = null; past = null; ready = false; opening.id = ''; img.removeAttribute('src'); place(); changed(); }
// The graphics chip was reset under the photo: the edit kept and the photo opened again, gentler (reset.js, engine/gentle.js)
addEventListener('th-gpu-lost', () => { const me = cur; if (me) reset({ id: me.id, began: opened, keep: async () => { if (was.live.has(me) && was.dirty) await store.saveEdit(me.id, record(me, past)); }, open: () => open(me.id, false, true), say: (s) => { if (cur === me) say(s); }, still: () => cur === me }); });
/** The photo's history: each step's name and value, and the step it is at. */
export const history = () => ({ steps: past ? past.steps.map(({ name, val }) => ({ name, val })) : [], at: past ? past.at : 0 });
/** Back, or forward again, to a step: the edit as it stood then. @param {number} i */
export function goto(i) { if (!cur || !past?.steps[i]) return; past.at = i; put(past.steps[i].st); applyProfile(); changed(); draw(); save(); }
export const undo = () => { if (past && past.at > 0) goto(past.at - 1); };
/** The photo's versions: as imported, then the edits kept by name. `on` marks the one the edit now equals. */
export const versions = () => (past ? [{ name: 'Original', st: past.steps[0].st }, ...past.versions].map((v) => ({ ...v, on: hist.same(v.st, state()) })) : []);
/** Keeps the edit as it stands as a new version. */
export function keep() { if (!cur || !past) return; past.versions.push({ name: `Version ${past.versions.length + 1}`, st: state() }); changed(); save(); }
/** Puts a version on: a step of the history like any other. @param {number} i */
export function version(i) { const v = versions()[i]; if (!cur || !v) return; put(v.st); applyProfile(); changed(); draw(); save('', `Version · ${v.name}`, ''); }

/** The open photo's camera JPEG (for a tile still being drawn); and the open photo, if one is. */
export const jpeg = () => img.src, current = () => cur;
export * from './adjust.js';

/* Looks: the camera profiles on this phone, each drawn small from this photo for its tile. */
/** The looks for the open photo, with the one it was shot with first marked. */
export const looks = () => { const shot = asShot(); return list.map((e) => ({ id: e.id, label: e.label, table: !!e.table, mono: /ACROS|Monochrome|Sepia/i.test(e.label), asShot: e === shot })); };
/** @param {string} id */
export function pickLook(id) { if (!cur || !list.some((e) => e.id === id)) return; cur.profile = id; applyProfile(); changed(); draw(); save('look', `Look · ${chosen()?.label || ''}`, ''); }
/** A look's strength, 0..150 %: the profile's RGB table (a profile alone is all or nothing), or as `Cube` the .cube look's. @param {number} pct @param {string} [name] */
export function setAmount(pct, name = 'Amount') { if (!cur) return; cur.values[name] = Math.max(0, Math.min(150, Math.round(pct))); changed(); draw(); save(name, 'Look amount', `${cur.values[name]}%`); }
/** The look in use; and the `.cube` look on the photo (looks.js), '' for none. */
export const look = () => chosen()?.id || '', cubeOn = () => cur?.cube || '';
/** Puts a `.cube` look on; the one that is on comes off. @param {string} id */
export function pickCube(id) { if (!cur) return; cur.cube = cur.cube === id ? '' : id; applyProfile(); changed(); draw(); save('look', cur.cube ? `Look · ${kept.get(id)?.name || ''}` : 'Look off', ''); }
/** The edit as it would be wearing a saved look: everything the look holds but what is the photo's own (its exposure,
 * white balance, lens corrections and crop). @param {hist.State} st @returns {hist.State} */
export function worn(st) { const now = state(), v = { ...st.values }; for (const k of ['Exposure', 'Temp', 'Tint', 'Distortion', 'Vignetting']) delete v[k]; return { ...now, values: { ...now.values, ...v }, profile: st.profile ?? now.profile, curve: st.curve || null, cube: st.cube || '' }; }   // a look with no profile of its own (a preset brought in: xmp.js) keeps the photo's
/** Puts a whole edit on, a step of the history. @param {hist.State} st @param {string} name the step's */
export function lay(st, name) { if (!cur) return; put(st); applyProfile(); changed(); draw(); save('', name, ''); }
/** Puts a saved look on. @param {hist.State} st @param {string} name */
export const wear = (st, name) => lay(worn(st), `Look · ${name}`);
/** Press and hold: the photo as shot, without the chosen look. @param {boolean} on */
export function hold(on) { if (!eng || !cur) return; applyProfile(on ? asShot() : chosen(), on); void now(true, false, false); }   // (whole at once: a still view to look at, finger down or not)
