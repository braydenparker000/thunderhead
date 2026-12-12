// @ts-check
// A second view of the photo over the viewer's window, kept in step with the zoom (docs/design/EDITOR-ARCHITECTURE.md
// §4.7): compare's other side, and before/after's "before". It shows the photo as another edit (or another photo) at the
// same per cent of its own pixels and the same centre in shares (view-math.js `synced`), so a pan or pinch moves both as
// one, by transform alone. Once the zoom rests it is drawn through the very paths the main view uses (deps.js): fitted,
// the fitted frame's own pass; from 100 %, the screen's full-size path (engine/full.js `region`) on the one extra view
// the package keeps. Like the main view it changes only whole: the detail canvas is replaced once its region is made,
// and its stage ("preview", "full") is said for the badge.
import * as deps from './deps.js';
import * as M from './view-math.js';
import { h } from '../shell/dom.js';

/** @typedef {import('./deps.js').Source} Source */
/** @typedef {{ stage: string, progress: number, why: string }} Stage */

/** A pane in `parent`, named for CSS (`vw-pane-<name>`). @param {HTMLElement} parent @param {string} name */
export function pane(parent, name) {
  const fitC = h('canvas', { class: 'vw-pane-fit' }), detail = h('canvas', { class: 'vw-pane-detail', hidden: true }), img = h('img', { class: 'vw-pane-img', alt: '', hidden: true });
  const wrap = h('div', { class: 'vw-pane-wrap' }, fitC, img, detail), tag = h('div', { class: 'vw-pane-tag' });
  const el = h('div', { class: `vw-pane vw-pane-${name}`, hidden: true, 'aria-hidden': 'true' }, wrap, tag);
  parent.insertBefore(el, parent.children[1] || null);   // over the photo's window, under the overlays and the chrome
  let src = /** @type {Source | null} */ (null), st = /** @type {any} */ (null), key = '', fitFor = '', detailFor = '';
  let size = { W: 0, H: 0, left: 0, top: 0 }, f = /** @type {M.Fit | null} */ (null), job = 0, timer = 0, ratio = 3;
  /** @type {Stage} */ let stage = { stage: 'preview', progress: 1, why: '' };
  let mainView = /** @type {M.View | null} */ (null);
  const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(), s = r.width / (el.offsetWidth || 1) || 1; size = { W: el.offsetWidth, H: el.offsetHeight, left: r.left, top: r.top }; void s; refit(); if (mainView) sync(mainView); });
  ro.observe(el);

  /** The pane's picture fitted in its own box (its picture: the other edit's size, a crop of its own; another photo's). */
  const isBefore = name === 'before';
  const refit = () => {
    if (!size.W && el.offsetWidth) { const r = el.getBoundingClientRect(); size = { W: el.offsetWidth, H: el.offsetHeight, left: r.left, top: r.top }; }
    const pw = src?.kind === 'photo' ? img.naturalWidth * pScale : fitC.width * ratio, ph = src?.kind === 'photo' ? img.naturalHeight * pScale : fitC.height * ratio;
    f = size.W && pw && ph ? M.fit(size.W, size.H, pw, ph) : null;
    if (f) Object.assign(wrap.style, { left: `${f.ox}px`, top: `${f.oy}px`, width: `${f.w}px`, height: `${f.h}px` });
  };
  let pScale = 1;   // another photo: its JPEG's pixels in sensor pixels (its own size, when its record says it)

  /** Keeps the pane in step with the main view `v` (every move: transform only). @param {M.View} v */
  function sync(v) {
    mainView = v;
    if (!f || el.hidden) return;
    const k = deps.Z.state().k, full = f.fw / (f.w * k), t = M.synced(v, f, full);
    let { tx, ty } = t;
    // at 100 % on whole screen pixels, as the main view is (else its pixels would be resampled half a pixel off)
    if (Math.abs(M.percent(v) - 1) < 0.001) { const dx = (size.left + f.ox + tx) * k, dy = (size.top + f.oy + ty) * k; tx += (Math.round(dx) - dx) / k; ty += (Math.round(dy) - dy) / k; }
    wrap.style.transform = `translate(${tx}px, ${ty}px) scale(${t.z})`;
    wrap.toggleAttribute('data-px', t.z / full > 1.001);
    cur = { z: t.z, tx, ty, f, full };
    clearTimeout(timer);
    if (isBefore) void draw(); else timer = window.setTimeout(draw, 220);
  }
  let cur = /** @type {M.View | null} */ (null);

  /** Draws what the pane's place now needs, once nothing moves: the fitted picture, then from 100 % the region. */
  async function draw() {
    const mine = ++job;
    if (!src || (!isBefore && el.hidden)) return;
    if (!isBefore && deps.fingers() > 0) { timer = window.setTimeout(draw, 160); return; }
    if (src.kind === 'photo') { say('preview', 1, 'Another photo shows its kept picture'); return; }
    if (!st) return;
    if (fitFor !== key) {
      say('preview', 0);
      const im = await deps.altFit(st, isBefore ? { light: true } : undefined);
      if (mine !== job || !im) return;
      fitC.width = im.width; fitC.height = im.height;
      /** @type {CanvasRenderingContext2D} */ (fitC.getContext('2d', { colorSpace: im.colorSpace })).putImageData(im, 0, 0);
      ratio = deps.Z.state().f.fw / im.width;   // (the picture's pixels a pixel of what was drawn: a third for the classic copy)
      fitFor = key; refit(); if (mainView && !el.hidden) sync(mainView);
      say('preview', 1, deps.lookDiffers(st) ? 'Its look is shown as the photo’s own' : '');
      return;   // (sync drew it again: the region, if wanted, follows)
    }
    if (el.hidden) return;
    const v = cur;
    if (!v || M.percent(v) < 0.999 || !deps.photo()?.whole) { detail.hidden = true; say('preview', 1, stage.why); return; }
    const r = M.region(v), want = `${key}|${r.X},${r.Y},${r.w},${r.h}`;
    if (detailFor === want && !detail.hidden) { say('full', 1, stage.why); return; }
    say(stage.stage, 0);
    const got = await deps.altRegion(src.kind === 'current' ? null : st, r.X - 1, r.Y - 1, r.w + 2, r.h + 2, () => mine !== job || (!isBefore && deps.fingers() > 0), isBefore ? { light: true } : undefined);
    if (mine !== job || !f) return;   // (its place can go while the detail is made: the pane laid out again, or closed)
    if (!got) { say('preview', 1, 'Full detail: not enough memory now'); return; }
    detail.width = got.im.width; detail.height = got.im.height;
    /** @type {CanvasRenderingContext2D} */ (detail.getContext('2d', { colorSpace: got.im.colorSpace })).putImageData(got.im, 0, 0);
    detail.style.transform = M.placed(/** @type {M.Fit} */ (f), detail.width, detail.height, got.X, got.Y, got.w, got.h);
    detail.hidden = false; detailFor = want; last = got;
    say('full', 1, deps.lookDiffers(st) ? 'Its look is shown as the photo’s own' : '');
  }
  let last = /** @type {{ im: ImageData, X: number, Y: number, w: number, h: number } | null} */ (null);
  const said = /** @type {Set<() => void>} */ (new Set());
  /** @param {string} s @param {number} p @param {string} [why] */
  const say = (s, p, why = '') => { stage = { stage: s, progress: p, why }; for (const fn of said) fn(); };

  return {
    el,
    /** Shows `source`, whose edit is `state` (a State, or `{ photo }` for another photo). @param {Source} source @param {any} state */
    async set(source, state) {
      const k = source.kind === 'photo' ? `photo:${source.photo || source.id}` : JSON.stringify(state);
      src = source; st = state;
      if (k === key) return;
      key = k; detail.hidden = true; detailFor = ''; job++;
      if (source.kind === 'photo') {
        const id = source.photo || source.id, url = await deps.pictureOf(id), rec = deps.record(id);
        if (url) { img.src = url; await img.decode().catch(() => {}); } else img.removeAttribute('src');   // (no picture kept: no source, never '')
        pScale = rec?.meta?.w && img.naturalWidth ? rec.meta.w / img.naturalWidth : 1;
        img.hidden = false; fitC.hidden = true; refit(); if (mainView) sync(mainView);
        say('preview', 1, 'Another photo shows its kept picture');
        return;
      }
      img.hidden = true; fitC.hidden = false; fitFor = '';
      if (!fitC.width) { const c = /** @type {HTMLCanvasElement} */ (deps.S.canvas); fitC.width = c.width || 1; fitC.height = c.height || 1; refit(); }
      if (isBefore) await draw();
      else if (mainView) sync(mainView); else void draw();
    },
    /** @param {M.View} v */ sync,
    /** Shows or hides it. @param {boolean} on */
    show(on) { if (el.hidden !== on) return; el.hidden = !on; if (on) { refit(); sync(mainView || deps.Z.state()); } },
    /** Its label in the corner ('' for none). @param {string} text */
    label(text) { tag.textContent = text; tag.hidden = !text; },
    /** Clips it to a part of the window (compare's split): a CSS clip-path, or '' for all. @param {string} css */
    clip(css) { el.style.clipPath = css; },
    stage: () => (el.hidden ? null : stage),
    /** @param {() => void} fn */ onStage: (fn) => { said.add(fn); return () => said.delete(fn); },
    /** Its pixels as shown: the region from 100 %, else the fitted picture. */
    pixels: () => (!detail.hidden && last ? last.im : fitC.width > 1 && !fitC.hidden ? /** @type {CanvasRenderingContext2D} */ (fitC.getContext('2d')).getImageData(0, 0, fitC.width, fitC.height) : null),
    /** The region it shows now and where it lies (tests: the gate's bit-exact check). */
    region: () => (!detail.hidden && last ? { X: last.X, Y: last.Y, w: last.w, h: last.h } : null),
    /** Draws it again (an edit of the photo changed what "current" is). */
    again() { fitFor = ''; detailFor = ''; key = src?.kind === 'photo' ? key : JSON.stringify(st); void draw(); },
    remove() { job++; clearTimeout(timer); ro.disconnect(); el.remove(); said.clear(); },
  };
}
