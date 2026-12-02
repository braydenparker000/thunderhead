// @ts-check
// The loupe (docs/design/EDITOR-ARCHITECTURE.md §4.6 "Loupe", §7.2 `viewer.loupe(host, id, { zoom })`): the Library's cull
// view asks to see a photo at 100 % without opening the editor. It shows at once the best picture kept on the phone (the
// kept view of its edit, else the camera's JPEG) at one of its pixels a screen pixel, dragged to look round; and when
// that photo is the one open in the editor, the full-size detail of the place shown is drawn by the viewer's own path
// (deps.js `altRegion`: the 100 % view's) once it rests and laid over it whole, with a badge naming which it is.
import * as deps from './deps.js';
import { h } from '../shell/dom.js';

/** Shows photo `id` at `zoom` (1: 100 %) in `host`; returns what closes it. @param {HTMLElement} host @param {string} id @param {{ zoom?: number }} [o] */
export function loupe(host, id, o = {}) {
  const zoom = o.zoom || 1, img = h('img', { class: 'vw-lp-img', alt: deps.record(id)?.name || '', draggable: 'false' }), fine = h('canvas', { class: 'vw-lp-fine', hidden: true });
  const tag = h('span', { class: 'vw-lp-tag' }, 'Preview'), inner = h('div', { class: 'vw-lp-inner' }, img, fine);
  const el = h('div', { class: 'vw-loupe', role: 'img', 'aria-label': `${deps.record(id)?.name || 'Photo'} at 100 %` }, inner, tag);
  host.append(el);
  let x = 0, y = 0, iw = 0, ih = 0, W = 1, H = 1, job = 0, timer = 0, closed = false, url = '';
  const k = () => devicePixelRatio || 1;
  const place = () => {
    const w = (iw * zoom) / k(), hh = (ih * zoom) / k();
    x = w <= W ? (W - w) / 2 : Math.max(W - w, Math.min(0, x)); y = hh <= H ? (H - hh) / 2 : Math.max(H - hh, Math.min(0, y));
    inner.style.transform = `translate(${x}px, ${y}px)`; inner.style.width = `${w}px`; inner.style.height = `${hh}px`;
  };
  const measure = () => { W = el.clientWidth || 1; H = el.clientHeight || 1; place(); };
  void (async () => {
    url = await deps.pictureOf(id).catch(() => '');
    if (closed || !url) return;
    img.src = url; await img.decode().catch(() => {});
    // a picture smaller than the sensor (a kept view, a camera JPEG) is shown at the sensor's 100 %, so it lines up with the detail
    const sensor = deps.record(id)?.meta?.w || 0, s = sensor && img.naturalWidth && sensor > img.naturalWidth ? sensor / img.naturalWidth : 1;
    iw = img.naturalWidth * s; ih = img.naturalHeight * s;
    x = (W - (iw * zoom) / k()) / 2; y = (H - (ih * zoom) / k()) / 2; measure(); rest();
  })();
  /** At rest, the full-size detail of the place shown, when this photo is the one open. */
  const rest = () => {
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const p = deps.photo();
      if (closed || !p || p.id !== id || !p.whole || zoom < 0.99) return;
      const mine = ++job, X = Math.max(0, Math.floor((-x * k()) / zoom)), Y = Math.max(0, Math.floor((-y * k()) / zoom)), w = Math.min(iw - X, Math.ceil((W * k()) / zoom)), hh = Math.min(ih - Y, Math.ceil((H * k()) / zoom));
      tag.textContent = 'Making full detail…';
      const got = await deps.altRegion(null, X, Y, w, hh, () => mine !== job || closed);
      if (mine !== job || closed || !got) { if (!got && mine === job) tag.textContent = 'Preview'; return; }
      fine.width = got.im.width; fine.height = got.im.height;
      /** @type {CanvasRenderingContext2D} */ (fine.getContext('2d')).putImageData(got.im, 0, 0);
      Object.assign(fine.style, { left: `${(got.X * zoom) / k()}px`, top: `${(got.Y * zoom) / k()}px`, width: `${(got.w * zoom) / k()}px`, height: `${(got.h * zoom) / k()}px` });
      fine.hidden = false; tag.textContent = 'Full';
    }, 200);
  };
  let g = /** @type {null | { id: number, x: number, y: number, x0: number, y0: number }} */ (null);
  el.addEventListener('pointerdown', (e) => { e.stopPropagation(); g = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: x, y0: y }; try { el.setPointerCapture(e.pointerId); } catch { /* fine */ } });
  el.addEventListener('pointermove', (e) => { if (!g || e.pointerId !== g.id) return; e.stopPropagation(); x = g.x0 + e.clientX - g.x; y = g.y0 + e.clientY - g.y; place(); });
  const up = (/** @type {PointerEvent} */ e) => { if (g && e.pointerId === g.id) { g = null; rest(); } };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  const ro = new ResizeObserver(measure); ro.observe(el);
  return () => { closed = true; job++; clearTimeout(timer); ro.disconnect(); el.remove(); deps.dropPicture(url); };
}
