// @ts-check
// Swipe to the next or previous photo while editing (docs/design/EDITOR-ARCHITECTURE.md §9.2, 2026-12-02; Lightroom's and
// Photos' filmstrip swipe): one finger across the photo at fit, left for the next photo of the Library's order (its filter
// and sort, as the grid shows them), right for the one before. The photo follows the finger; let go past a quarter of the
// window, or flicked, it goes: the photo's edit is written first (doc/open.js `flush`), then the next one opens, which
// shows its kept view at once (session.js `open`). Not a swipe: a gesture that starts within EDGE of the screen's side
// (the phone's own Back), two fingers, a zoomed photo (a pan), a drag that is more down than across, a touch on the
// viewer's chrome or a layer glued to the picture (crop handles, mask pins, spots), the Crop, Layers and Retouch tabs
// (their one finger is theirs: a brush, a handle, a spot), compare and survey, the eyedropper, and while a control is
// being moved. Nothing here reads the layout while the finger moves.
import * as deps from './deps.js';

/** From the screen's side, CSS pixels: the phone's edge swipe (Back) starts here. */
export const EDGE = 24;
/** Tabs whose one finger on the photo is theirs. */
const OWN = new Set(['crop', 'layers', 'retouch']);
const at = (/** @type {string} */ p) => new URL(p, import.meta.url).href;
const load = (/** @type {string} */ p) => import(/* @vite-ignore */ at(p)).catch(() => null);

/** The photos in the Library's order (its filter and sort; every photo in the store's order when the Library has none). */
export async function order() {
  const lib = await load('../library/screen.js'), rows = lib?.ui?.view?.rows;
  if (Array.isArray(rows) && rows.length) return rows.map((/** @type {{ id: string }} */ r) => r.id);
  const store = await load('../../app/store.js');
  return (store?.photos?.() || []).map((/** @type {{ id: string }} */ p) => p.id);
}
/** The photo `step` (+1 next, −1 before) from the open one, or ''. @param {number} step */
export async function neighbour(step) {
  const id = deps.S?.current?.()?.id, list = await order(), i = list.indexOf(id);
  return i < 0 ? '' : list[i + step] || '';
}
/** Goes to the photo `step` from the open one: its edit written first, then the next opened in its place (the address
 * names it; Back still leaves the editor). Resolves to its id, or '' when there is none. @param {number} step */
export async function go(step) {
  const id = await neighbour(step);
  if (!id) return '';
  const [doc, router] = await Promise.all([load('../../app/doc/open.js'), load('../../app/router.js')]);
  try { await doc?.flush?.(); } catch (e) { console.warn('edit not written before the swipe', e); }
  try { if (router?.current?.().screen === 'editor') router.replace({ photo: id }); } catch { /* no router: the session alone */ }
  void deps.S?.open?.(id);
  return id;
}

/** Whether a gesture starting at `e` may be a swipe (see the header). @param {PointerEvent} e @param {() => { z: number }} view */
function may(e, view) {
  if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return false;
  if (e.clientX < EDGE || e.clientX > innerWidth - EDGE) return false;
  if (view().z > 1.02 || deps.fingers() > 1) return false;
  const t = /** @type {Element | null} */ (e.target instanceof Element ? e.target : null);
  if (t?.closest('.vw-chrome, .vw-overlay, .vw-divider, .ly-touch, button, input')) return false;
  const r = deps.route();
  if (r?.screen === 'editor' && ((r.mode || 'edit') !== 'edit' || OWN.has(r.tool))) return false;
  if (deps.S?.armed?.() || deps.S?.dialing?.() || document.querySelector('.t2-pick-layer, .t2-pop, .ly-pop, .vw-menu, .ed-layer, .t2-sheet[data-height="full"]')) return false;
  return true;
}

/** Listens on the viewer's element for the swipe; `slot` is what moves with the finger. Returns what stops it.
 * @param {HTMLElement} root @param {HTMLElement} slot @param {() => { z: number }} view */
export function swipe(root, slot, view) {
  let id = -1, x0 = 0, y0 = 0, t0 = 0, dx = 0, on = false, dead = false, width = 1, busy = false;
  const reset = (/** @type {boolean} */ glide) => {
    slot.style.transition = glide ? 'transform 180ms cubic-bezier(0.2, 0.85, 0.2, 1)' : ''; slot.style.transform = '';
    if (glide) setTimeout(() => { slot.style.transition = ''; }, 200);
  };
  const down = (/** @type {PointerEvent} */ e) => {
    if (id !== -1) { dead = true; if (on) reset(true); on = false; return; }   // a second finger: a pinch, never a swipe
    if (busy || !may(e, view)) return;
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY; t0 = e.timeStamp; dx = 0; on = false; dead = false; width = root.clientWidth || innerWidth;
  };
  const move = (/** @type {PointerEvent} */ e) => {
    if (e.pointerId !== id || dead) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!on) {
      if (Math.hypot(mx, my) < 10) return;
      if (Math.abs(mx) < 1.5 * Math.abs(my) || view().z > 1.02) { dead = true; return; }   // down, or a pan after all
      on = true; try { root.setPointerCapture(id); } catch { /* gone */ }
    }
    dx = mx; slot.style.transform = `translateX(${dx}px)`;
  };
  const up = (/** @type {PointerEvent} */ e) => {
    if (e.type === 'lostpointercapture' && e.target !== root) return;
    if (e.pointerId !== id) return;
    id = -1;
    if (!on || dead) { on = false; return; }
    on = false;
    const fast = Math.abs(dx) / Math.max(1, e.timeStamp - t0) > 0.5 && Math.abs(dx) > 48;
    if (e.type === 'pointercancel' || e.type === 'lostpointercapture' || (Math.abs(dx) < width / 4 && !fast)) { reset(true); return; }
    const step = dx < 0 ? 1 : -1;
    busy = true;
    void neighbour(step).then(async (next) => {
      if (!next) { reset(true); return; }   // the first or last photo: it springs back
      slot.style.transition = 'transform 160ms ease-in'; slot.style.transform = `translateX(${-step * width}px)`;
      await new Promise((r) => setTimeout(r, 160));
      await go(step);
      slot.style.transition = ''; slot.style.transform = `translateX(${step * width * 0.25}px)`;
      requestAnimationFrame(() => reset(true));
      deps.emit?.('viewer:swipe', { id: next, step });
    }).finally(() => { busy = false; });
  };
  root.addEventListener('pointerdown', down, { passive: true }); root.addEventListener('pointermove', move, { passive: true });
  root.addEventListener('pointerup', up); root.addEventListener('pointercancel', up); root.addEventListener('lostpointercapture', up);
  return () => { root.removeEventListener('pointerdown', down); root.removeEventListener('pointermove', move); root.removeEventListener('pointerup', up); root.removeEventListener('pointercancel', up); root.removeEventListener('lostpointercapture', up); reset(false); };
}
