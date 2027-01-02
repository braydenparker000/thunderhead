// @ts-check
// The viewing aids (docs/design/EDITOR-ARCHITECTURE.md §4.10), each turned on from one View menu over the photo and
// shown as a small chip beside it while on, so nothing is ever on without the owner seeing it; their state is kept
// (`viewer.aids`, the editor's settings) and the catalogue's own keys are honoured (`ui.histogram`, `ui.clipping`,
// `ui.clipThreshold`, `ui.grid`):
//   Scopes       the histogram / waveform / parade / vectorscope panel (scopes.js);
//   Clipping     highlights red and shadows blue, blinking, within `ui.clipThreshold` levels; per channel as an option;
//   Gamut        pixels the screen's or an sRGB file's colours cannot hold (outside sRGB), magenta;
//   Soft proof   the photo as an sRGB file shows it (on a wide-gamut screen the difference is visible);
//   Focus mask   where the picture is sharp at the zoom shown (edge energy over a share of the strongest), green;
//   Grid         thirds, golden, diagonal, square, or n × m;
//   Probe        a long press shows the values under the finger (RGB, L*a*b*, the picture pixel).
// The marks are drawn from the pixels the screen shows (scopes.js `source`: the fitted frame, or the full-size region
// at the zoom), on a layer glued to the picture that moves with it by transform alone.
import * as deps from './deps.js';
import * as M from './view-math.js';
import { h, icon } from '../shell/dom.js';
import { pop } from '../motion/motion.js';
import { clipping, outOfSrgb, focus, falseColor, gridLines, lab } from './scope-math.js';
import { panel, need, onSource, source, stale } from './scopes.js';

/** @typedef {{ scope: boolean, kind: import('./scopes.js').Kind, log: boolean, at: [number, number] | null, clip: boolean, perChannel: boolean, gamut: boolean, proof: boolean, focus: boolean, falseColor: boolean, grid: string, gridN: number, gridM: number, probe: boolean }} Aids */
const NAMES = /** @type {Record<string, string>} */ ({ scope: 'Scopes', clip: 'Clipping', falseColor: 'False color', gamut: 'Gamut', proof: 'Proof sRGB', focus: 'Focus', grid: 'Grid', probe: 'Probe' });
const GRIDS = [['none', 'None'], ['thirds', 'Thirds'], ['golden', 'Golden'], ['diagonal', 'Diagonal'], ['square', 'Square'], ['grid', 'Cells']];
const SVGNS = 'http://www.w3.org/2000/svg';

/** The aids over the viewer. @param {{ root: HTMLElement, layer: HTMLElement, chrome: HTMLElement, view: () => M.View, transform: () => any, toPicture: (x: number, y: number) => { u: number, v: number }, onAid?: (a: Aids) => void }} o */
export function aids(o) {
  const kept = deps.setting('viewer.aids', null);
  /** @type {Aids} */
  const a = { scope: false, kind: /** @type {any} */ (deps.setting('ui.histogram', 'rgb')), log: false, at: null, clip: deps.setting('ui.clipping', 'off') === 'on', perChannel: false, gamut: false, proof: false, focus: false, falseColor: false,
    grid: String(deps.setting('ui.grid', 'none')), gridN: 4, gridM: 4, probe: false, ...(kept && typeof kept === 'object' ? kept : {}) };
  const keep = () => deps.setSetting('viewer.aids', a);
  // the layer glued to the picture: the zoom's own transform; canvases inside laid as its detail is
  const marks = h('canvas', { class: 'vw-aid-marks', 'aria-hidden': 'true', hidden: true }), proofC = h('canvas', { class: 'vw-aid-proof', 'aria-hidden': 'true', hidden: true });
  const svg = document.createElementNS(SVGNS, 'svg'); svg.setAttribute('class', 'vw-aid-grid'); svg.setAttribute('viewBox', '0 0 1 1'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  const glue = h('div', { class: 'vw-aid-glue' }, proofC, marks); glue.append(svg);
  o.layer.prepend(glue);
  const probeTip = h('div', { class: 'vw-probe', role: 'status', hidden: true });
  const viewKey = h('button', { type: 'button', class: 'vw-view-key', 'aria-haspopup': 'menu', 'aria-label': 'View: aids over the photo' }, icon('chart-bar', 20), h('span', {}, 'View'));
  const chips = h('div', { class: 'vw-chips', role: 'list', 'aria-label': 'Aids on' });
  const head = h('div', { class: 'vw-aids-head' }, viewKey, chips);
  o.chrome.append(head, probeTip);
  let scopeP = /** @type {ReturnType<typeof panel> | null} */ (null), needOff = /** @type {null | (() => void)} */ (null), menuEl = /** @type {HTMLElement | null} */ (null);

  const follow = () => { const v = o.view(); Object.assign(glue.style, { left: `${v.f.ox}px`, top: `${v.f.oy}px`, width: `${v.f.w}px`, height: `${v.f.h}px`, transform: `translate(${v.tx}px, ${v.ty}px) scale(${v.z})` }); };
  const pixelAid = () => a.clip || a.gamut || a.focus || a.falseColor || a.probe;
  /** Turns things on and off as the state says. */
  const apply = () => {
    if (a.scope && !scopeP) scopeP = panel(o.chrome, { kind: a.kind, log: a.log, at: a.at, changed: (k, l, at) => { a.kind = k; a.log = l; a.at = at; keep(); } });
    if (!a.scope && scopeP) { scopeP.remove(); scopeP = null; }
    if (pixelAid() && !needOff) needOff = need(); else if (!pixelAid() && needOff) { needOff(); needOff = null; }
    o.root.classList.toggle('vw-blink', a.clip && !a.falseColor);
    drawGrid(); drawMarks(); void drawProof(); drawChips();
    o.onAid?.({ ...a });
  };
  const drawChips = () => {
    const on = Object.keys(NAMES).filter((k) => (k === 'grid' ? a.grid !== 'none' : /** @type {any} */ (a)[k]));
    chips.replaceChildren(...on.map((k) => { const c = h('button', { type: 'button', role: 'listitem', class: 'vw-chip', 'aria-label': `${NAMES[k]} on: turn off` }, k === 'grid' ? GRIDS.find((g) => g[0] === a.grid)?.[1] || 'Grid' : NAMES[k], icon('x', 12)); c.addEventListener('click', () => toggle(k, false)); return c; }));
  };
  /** Turns an aid on or off (`on` omitted: the other way). @param {string} k @param {boolean} [on] */
  function toggle(k, on) {
    if (k === 'grid') a.grid = on === false || (on === undefined && a.grid !== 'none') ? 'none' : a.grid === 'none' ? 'thirds' : a.grid;
    else /** @type {any} */ (a)[k] = on ?? !/** @type {any} */ (a)[k];
    keep(); apply(); stale();
  }

  // ---- marks: false color, clipping, gamut, focus, drawn from the pixels shown -------------------------------------------
  function drawMarks() {
    const s = source();
    if (!(a.clip || a.gamut || a.focus || a.falseColor) || !s) { marks.hidden = true; return; }
    const { im } = s, out = new ImageData(im.width, im.height), d = out.data;
    if (a.falseColor) d.set(falseColor(im).rgba);
    if (a.focus) { const f = focus(im); for (let p = 0; p < f.mask.length; p++) if (f.mask[p]) { d[p * 4] = 60; d[p * 4 + 1] = 235; d[p * 4 + 2] = 90; d[p * 4 + 3] = Math.min(230, 90 + f.mask[p]); } }
    const wide = im.colorSpace === 'display-p3';
    if (a.gamut) { const g = outOfSrgb(im, 0.004, wide); for (let p = 0; p < g.mask.length; p++) if (g.mask[p]) d.set([230, 40, 230, 200], p * 4); }
    if (a.clip) {
      const c = clipping(im, Number(deps.setting('ui.clipThreshold', 0)) || 0, a.perChannel);
      for (let p = 0; p < c.mask.length; p++) {
        const m = c.mask[p]; if (!m) continue;
        if (a.perChannel) d.set([m & 1 ? 255 : 0, m & 2 ? 255 : 0, m & 4 ? 255 : 0, 235], p * 4);
        else d.set(m & 8 ? [255, 30, 40, 235] : [40, 90, 255, 235], p * 4);
      }
    }
    marks.width = im.width; marks.height = im.height;
    /** @type {CanvasRenderingContext2D} */ (marks.getContext('2d')).putImageData(out, 0, 0);
    const v = o.view();
    marks.style.transform = s.at === 'region' ? M.placed(v.f, im.width, im.height, s.X, s.Y, im.width * (s.scale || 1), im.height * (s.scale || 1)) : `scale(${v.f.w / im.width}, ${v.f.h / im.height})`;
    marks.hidden = false;
  }
  // ---- soft proof: the photo as an sRGB file shows it (the fitted frame drawn in sRGB, shown as sRGB) -----------------
  let proofFor = -1;
  async function drawProof() {
    if (!a.proof) { proofC.hidden = true; return; }
    const st = deps.S?.stamp?.() ?? 0;
    if (st === proofFor && !proofC.hidden) return;
    const im = await deps.pixels();   // (the classic engine's frame off screen is sRGB's; the graph's view output is sRGB)
    if (!im || !a.proof) return;
    proofFor = st; proofC.width = im.width; proofC.height = im.height;
    /** @type {CanvasRenderingContext2D} */ (proofC.getContext('2d', { colorSpace: 'srgb' })).putImageData(new ImageData(im.data, im.width, im.height, { colorSpace: 'srgb' }), 0, 0);
    proofC.style.transform = `scale(${o.view().f.w / im.width}, ${o.view().f.h / im.height})`;
    proofC.hidden = false;
  }
  // ---- the grid: lines in shares of the picture, a hair wide at any zoom ------------------------------------------------
  function drawGrid() {
    svg.replaceChildren();
    if (a.grid === 'none') return;
    const v = o.view();
    for (const [x1, y1, x2, y2] of gridLines(a.grid, a.grid === 'square' ? a.gridN : a.gridN, a.gridM, v.f.fw / v.f.fh)) {
      for (const cls of ['under', 'over']) { const l = document.createElementNS(SVGNS, 'line'); Object.entries({ x1, y1, x2, y2 }).forEach(([k, n]) => l.setAttribute(k, String(n))); l.setAttribute('class', `vw-grid-${cls}`); l.setAttribute('vector-effect', 'non-scaling-stroke'); svg.append(l); }
    }
  }

  // ---- the probe: a long press shows the values under the finger ---------------------------------------------------------
  /** @param {PointerEvent | null} e */
  function probe(e) {
    if (!e) { probeTip.hidden = true; return; }
    const s = source(), p = o.toPicture(e.clientX, e.clientY), v = o.view();
    if (!s || p.u < 0 || p.u > 1 || p.v < 0 || p.v > 1) { probeTip.hidden = true; if (!s) stale(); return; }
    const X = p.u * v.f.fw, Y = p.v * v.f.fh, ix = Math.floor(s.at === 'region' ? X - s.X : X / s.scale), iy = Math.floor(s.at === 'region' ? Y - s.Y : Y / s.scale);
    if (ix < 0 || iy < 0 || ix >= s.im.width || iy >= s.im.height) { probeTip.hidden = true; return; }
    const i = (iy * s.im.width + ix) * 4, [r, g, b] = [s.im.data[i], s.im.data[i + 1], s.im.data[i + 2]], L = lab(r, g, b, s.im.colorSpace === 'display-p3');
    probeTip.replaceChildren(h('i', { class: 'vw-probe-swatch' }), h('span', {}, `R ${r}  G ${g}  B ${b}`), h('span', {}, `L ${L.L.toFixed(0)}  a ${L.a.toFixed(0)}  b ${L.b.toFixed(0)}`), h('span', { class: 'vw-probe-at' }, `${Math.floor(X)}, ${Math.floor(Y)} px${s.at === 'region' ? '' : ' (preview)'}`));
    /** @type {HTMLElement} */ (probeTip.firstChild).style.background = `rgb(${r} ${g} ${b})`;
    const r0 = o.chrome.getBoundingClientRect();
    probeTip.style.transform = `translate(${Math.min(r0.width - 170, Math.max(4, e.clientX - r0.left - 80))}px, ${Math.max(4, e.clientY - r0.top - 110)}px)`;
    probeTip.hidden = false;
  }

  // ---- the View menu ---------------------------------------------------------------------------------------------------
  // (Escape closes the menu wherever the focus is: just after a row is pressed it is not in the menu yet)
  const esc = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape' && menuEl) { e.preventDefault(); e.stopPropagation(); closeMenu(); viewKey.focus(); } };
  const closeMenu = () => { menuEl?.remove(); menuEl = null; removeEventListener('pointerdown', away, { capture: true }); removeEventListener('keydown', esc, { capture: true }); };
  const away = (/** @type {Event} */ e) => { if (menuEl && !menuEl.contains(/** @type {Node} */ (e.target)) && !viewKey.contains(/** @type {Node} */ (e.target))) closeMenu(); };
  /** What the View menu holds: each switch, and the grid's choices. */
  const rows = () => {
    const sw = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ key = '') => ({ id, label, key, on: () => !!(/** @type {any} */ (a)[id]), flip: () => toggle(id) });
    const choose = (/** @type {() => void} */ f) => { f(); keep(); apply(); stale(); };
    return {
      switches: [sw('scope', 'Scopes', 'H'), sw('clip', 'Clipping', 'J'), ...(a.clip ? [{ id: 'perChannel', label: 'Clipping by channel', key: '', on: () => a.perChannel, flip: () => choose(() => { a.perChannel = !a.perChannel; }) }] : []),
        sw('falseColor', 'False color'), sw('gamut', 'Gamut warning'), sw('proof', 'Soft proof, sRGB'), sw('focus', 'Focus mask'), sw('probe', 'Probe on hold')],
      grid: { label: 'Grid', options: GRIDS, now: a.grid, set: (/** @type {string} */ v) => choose(() => { a.grid = v; }) },
      cells: a.grid === 'grid' || a.grid === 'square' ? { label: 'Cells', options: [['2', '2'], ['3', '3'], ['4', '4'], ['6', '6'], ['8', '8']], now: String(a.gridN), set: (/** @type {string} */ v) => choose(() => { a.gridN = a.gridM = Number(v); }) } : null,
    };
  };
  function openMenu() {
    closeMenu();
    const m = h('div', { class: 'vw-menu vw-view-menu', role: 'menu', 'aria-label': 'View' }), r = rows(), keys = !matchMedia('(pointer: coarse)').matches;   // (a key's letter is named only where there are keys)
    for (const s of r.switches) { const b = h('button', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(s.on()), class: 'vw-menu-row' }, h('span', {}, s.label), keys && s.key ? h('small', {}, s.key) : null); b.addEventListener('click', () => { s.flip(); openMenu(); }); m.append(b); }
    for (const s of [r.grid, r.cells]) {
      if (!s) continue;
      const g = h('div', { class: 'vw-seg', role: 'radiogroup', 'aria-label': s.label });
      for (const [id, name] of s.options) { const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === s.now) }, name); b.addEventListener('click', () => { s.set(id); openMenu(); }); g.append(b); }
      m.append(h('div', { class: 'vw-menu-sub' }, s.label), g);
    }
    o.chrome.append(m); menuEl = m; pop(m);
    setTimeout(() => addEventListener('pointerdown', away, { capture: true }), 0);
    addEventListener('keydown', esc, { capture: true });
    requestAnimationFrame(() => /** @type {HTMLElement | null} */ (m.querySelector('button'))?.focus({ preventScroll: true }));
  }
  viewKey.addEventListener('click', () => (menuEl ? closeMenu() : openMenu()));
  const offSrc = onSource(() => { drawMarks(); });
  const offStamp = (() => { const f = () => { if (a.proof) void drawProof(); stale(); }; deps.S?.events?.addEventListener('change', f); return () => deps.S?.events?.removeEventListener('change', f); })();
  follow(); apply();
  return {
    /** The photo moved: the layer follows (transform only), the marks are read again once it rests. */
    moved() { follow(); if (pixelAid()) stale(); },
    /** A setting changed (Settings › Interface): re-reads live ui.* keys without looping on viewer.aids. @param {string} [key] */
    settings(key) {
      if (key === 'viewer.aids') return;
      let sync = false;
      if (key === 'ui.clipping') { a.clip = deps.setting('ui.clipping', 'off') === 'on'; sync = true; }
      if (key === 'ui.grid') { a.grid = String(deps.setting('ui.grid', 'none')); sync = true; }
      if (key === 'ui.histogram') {
        const k = String(deps.setting('ui.histogram', 'rgb'));
        if (['rgb', 'luma', 'waveform', 'parade', 'vector'].includes(k) && a.kind !== k) { a.kind = /** @type {any} */ (k); if (scopeP) { scopeP.remove(); scopeP = null; } sync = true; }
      }
      if (sync) keep();
      apply();
      if (sync || key === 'ui.clipThreshold') stale();
    },
    toggle, rows, probe, probing: () => a.probe,
    state: () => ({ ...a }),
    remove() { closeMenu(); offSrc(); offStamp(); needOff?.(); scopeP?.remove(); glue.remove(); head.remove(); probeTip.remove(); },
  };
}
