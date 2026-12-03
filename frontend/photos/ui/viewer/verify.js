// @ts-check
// Verify: is the 100 % view the export? (docs/design/EDITOR-ARCHITECTURE.md §1.10 I1, §5.2 `diag.zoomVerify`.) The place
// the window shows is taken as the screen shows it (the main view's own full-size pixels, or, where those cannot be read,
// the screen's path made again) and made once more by the export's path (a deep view: 32-bit, the exact colour maths,
// no dither), and the two are measured with the truth harness's own arithmetic (frontend/lab/selftest/metrics.js, the same
// module scripts/truth/compare.mjs uses, so the phone and the harness agree):
//   I1      mean and largest difference within dither (the self-test's limits: mean ≤ 1, max ≤ 12 levels);
//   seams   no step at the engine's tile periods (96, 32, 16) stronger in the view than in the export, nor in their difference;
//   true    averaged down, the view agrees with the fitted picture where it lies (a view reading a plane from the wrong place,
//           as the release that read the tone mask at the wrong scale did, shows a ghost of elsewhere: view and export are
//           both wrong alike there, so only this catches it; the limits are the last good release's numbers with room).
// `verify()` runs it on the open photo and gives the report; `showReport(report)` lays it out as a sheet with both
// crops and their difference ×8. Settings › Diagnostics and the self-test page call these (by import, as that page does).
import * as deps from './deps.js';
import { agreesWithFitted, amplified, blockiness, crop, diff } from '../../../lab/selftest/metrics.js';
import { h } from '../shell/dom.js';

/** The limits a pass is judged by (selftest/run.js PASS; `agree` from scripts/truth/golden-xe5-8509.json's release numbers
 * mean 2.13, p99 14.67, with the room tests/harness/truth-zoom-browser.test.mjs gives: +1.5, +6). */
export const LIMITS = { mean: 1.0, max: 12, seam: 0.15, diffSeam: 0.5, periods: ['96', '32', '16'], agreeMean: 3.63, agreeP99: 20.67 };

/** @typedef {import('../../../lab/selftest/metrics.js').Img} Img */
/** Judges a view against the export of the same sensor rectangle and the fitted picture (pure: Node runs it too).
 * @param {{ view: Img, exp: Img, fit: Img | null, X: number, Y: number, sensorW: number }} o */
export function judge(o) {
  const d = diff(o.view, o.exp), sv = blockiness(o.view, o.X, o.Y), se = blockiness(o.exp, o.X, o.Y), sd = blockiness(amplified(o.view, o.exp, 1), o.X, o.Y);
  const seam = Math.max(...LIMITS.periods.map((k) => (sv[k] ?? 0) - (se[k] ?? 0))), dseam = Math.max(...LIMITS.periods.map((k) => sd[k] ?? 0));
  const agree = o.fit ? agreesWithFitted(o.view, o.X, o.Y, o.fit, o.sensorW) : null;
  const fails = [];
  if (d.mean > LIMITS.mean || d.max > LIMITS.max) fails.push(`differs from the export (mean ${d.mean.toFixed(2)}, max ${d.max})`);
  if (seam > LIMITS.seam) fails.push(`seams ${seam.toFixed(2)} above the export's`);
  if (dseam > LIMITS.diffSeam) fails.push(`seams in view − export ${dseam.toFixed(2)}`);
  if (agree && agree.cells > 50 && (agree.mean > LIMITS.agreeMean || agree.p99 > LIMITS.agreeP99)) fails.push(`does not match the fitted picture (mean ${agree.mean}, p99 ${agree.p99})`);
  return { pass: !fails.length, why: fails.join('; '), mean: +d.mean.toFixed(3), max: d.max, psnr: +d.psnr.toFixed(2), seam: +seam.toFixed(3), diffSeam: +dseam.toFixed(3), seams: { view: sv, export: se }, agree };
}

/** Verifies the place the window shows now (or the sensor rectangle `at`, at most 512 square): the report, the two crops
 * and where they lie; null when there is no full-size photo. @param {{ at?: { X: number, Y: number, side?: number } }} [o] */
export async function verify(o = {}) {
  await deps.ready; await deps.drawReady;
  if (!deps.photo()?.whole) return null;
  const v = deps.Z.state(), SIDE = Math.min(o.at?.side || 512, 512);
  let X = 0, Y = 0, view = /** @type {Img | null} */ (null), from = 'screen';
  const shown = o.at ? null : await deps.shownRegion();
  if (shown && shown.w >= 64 && shown.h >= 64 && Math.abs(shown.im.width - shown.w) < 2) {
    const s = Math.min(SIDE, shown.im.width - 2, shown.im.height - 2), x = (shown.im.width - s) >> 1, y = (shown.im.height - s) >> 1;
    view = crop(shown.im, x, y, s, s); X = shown.X + x; Y = shown.Y + y;
  } else {
    // nothing readable on screen at 100 %: the screen's path made for the place (the same pixels the view would show)
    const c = o.at || (() => { const q = v.f.fw / (v.f.w * v.z); return { X: Math.round((v.f.W / 2 - v.f.ox - v.tx) * q - SIDE / 2), Y: Math.round((v.f.H / 2 - v.f.oy - v.ty) * q - SIDE / 2) }; })();
    X = Math.max(0, Math.min(v.f.fw - SIDE, c.X)); Y = Math.max(0, Math.min(v.f.fh - SIDE, c.Y));
    const r = await deps.altRegion(null, X, Y, SIDE, SIDE);
    if (!r) return null;
    view = crop(r.im, X - r.X, Y - r.Y, SIDE, SIDE); from = 'screen path';
  }
  const side = view.width, exp = await deps.exportRegion(X, Y, side, side), fit = await deps.pixels();
  if (!exp) return null;
  const report = judge({ view, exp, fit, X, Y, sensorW: v.f.fw });
  return { ...report, X, Y, side, from, pipeline: deps.drawer().kind, view, exp };
}

/** The report as a sheet: pass or fail in a line, the numbers, the two crops and their difference ×8.
 * @param {NonNullable<Awaited<ReturnType<typeof verify>>>} r */
export function showReport(r) {
  const canvasOf = (/** @type {Img} */ im, /** @type {string} */ label) => {
    const c = h('canvas', { class: 'vw-vf-crop', width: String(im.width), height: String(im.height), role: 'img', 'aria-label': label });
    /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0);
    return h('figure', { class: 'vw-vf-fig' }, c, h('figcaption', {}, label));
  };
  const row = (/** @type {string} */ k, /** @type {string} */ v) => h('div', { class: 'vw-vf-row' }, h('span', {}, k), h('b', {}, v));
  const body = h('div', { class: 'vw-vf' },
    h('p', { class: `vw-vf-verdict ${r.pass ? 'pass' : 'fail'}` }, r.pass ? '100 % matches the export' : `Does not match: ${r.why}`),
    h('div', { class: 'vw-vf-figs' }, canvasOf(r.view, 'On screen'), canvasOf(r.exp, 'Export'), canvasOf(amplified(r.view, r.exp, 8), 'Difference ×8')),
    row('Mean difference', `${r.mean} (≤ ${LIMITS.mean})`), row('Largest difference', `${r.max} (≤ ${LIMITS.max})`), row('PSNR', `${r.psnr} dB`),
    row('Seams over the export', `${Math.max(0, r.seam)} (≤ ${LIMITS.seam})`), row('Seams in the difference', `${r.diffSeam} (≤ ${LIMITS.diffSeam})`),
    ...(r.agree ? [row('Against the fitted picture', `mean ${r.agree.mean} (≤ ${LIMITS.agreeMean}), p99 ${r.agree.p99} (≤ ${LIMITS.agreeP99})`)] : []),
    row('Where', `${r.side} px square at ${r.X}, ${r.Y}; ${r.from}; ${r.pipeline}`));
  const close = h('button', { type: 'button', class: 'vw-vf-close', 'aria-label': 'Close' }, 'Done');
  const layer = h('div', { class: 'vw-vf-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Check 100 % against export' }, h('div', { class: 'vw-vf-sheet' }, h('h2', {}, 'Check 100 % against export'), body, close));
  const shut = deps.overlay('sheet', 'verify', () => layer.remove());
  close.addEventListener('click', () => { if (shut) shut(); else layer.remove(); });
  layer.addEventListener('click', (e) => { if (e.target === layer) close.click(); });
  (document.getElementById('ed-layers') || document.body).append(layer);
  requestAnimationFrame(() => close.focus());
  return layer;
}
/** Runs it and shows the sheet (Settings › Diagnostics, the self-test page, the badge's mark). */
export async function verifyAndShow() { const r = await verify(); if (r) showReport(r); return r; }
