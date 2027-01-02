// @ts-check
// The small live pictures in a tab's menu (editor/more.js): the curve as it is bent, the levels' points over the photo's
// histogram, where the white balance stands, the mixer's eight colours, the grading wheel's three points.
import { LINEAR, tangents, through } from '../controls/curve.js';
import { placeOf } from '../controls/wheel.js';
import { mapping } from '../controls/slider.js';
import { BAND_HUE } from './part.js';
import * as deps from './deps.js';

const W = 40, H = 26, INK = '#f4f3f0';
/** @param {HTMLCanvasElement} c @param {string} kind */
export async function drawMini(c, kind) {
  const q = Math.min(3, devicePixelRatio || 1), x = c.getContext('2d'), d = deps.doc();
  c.width = W * q; c.height = H * q;
  if (!x) return;
  const num = (/** @type {string} */ p) => Number(d.get(p)) || 0;
  const paint = (/** @type {number[] | null} */ lum) => {
    x.setTransform(q, 0, 0, q, 0, 0); x.clearRect(0, 0, W, H); x.lineWidth = 1.2; x.lineCap = x.lineJoin = 'round';
    const frame = () => { x.strokeStyle = 'rgba(255,255,255,.22)'; x.lineWidth = 1; x.beginPath(); x.roundRect(0.5, 0.5, W - 1, H - 1, 4); x.stroke(); x.lineWidth = 1.2; };
    const hill = (/** @type {string} */ fill) => { if (!lum) return; x.beginPath(); x.moveTo(2, H - 2); lum.forEach((v, i) => x.lineTo(2 + (i / (lum.length - 1)) * (W - 4), H - 2 - v * (H - 7))); x.lineTo(W - 2, H - 2); x.fillStyle = fill; x.fill(); };
    if (kind === 'curve') {
      frame(); hill('rgba(255,255,255,.13)');
      for (const [ch, color] of [['r', '#ff5c4e'], ['g', '#58d680'], ['b', '#5c96ff'], ['rgb', INK]]) {
        const pts = d.get(`curves.${ch}`);
        if (!pts && ch !== 'rgb') continue;
        const p = pts || LINEAR, m = tangents(p); x.beginPath();
        for (let i = 0; i <= 24; i++) x.lineTo(3 + (i / 24) * (W - 6), H - 3 - Math.max(0, Math.min(1, through(p, i / 24, m))) * (H - 6));
        x.strokeStyle = color; x.stroke();
      }
    } else if (kind === 'levels') {
      frame(); hill('rgba(255,255,255,.3)');
      const b = num('levels.black') / 255, w = Number(d.get('levels.white') ?? 255) / 255, g = Number(d.get('levels.gamma') ?? 1) || 1;
      x.strokeStyle = INK;
      for (const at of [b, b + (w - b) * Math.pow(0.5, 1 / g), w]) { x.beginPath(); x.moveTo(3 + at * (W - 6), 4); x.lineTo(3 + at * (W - 6), H - 3); x.stroke(); }
    } else if (kind === 'wb') {
      const g = x.createLinearGradient(1, 0, W - 1, 0); g.addColorStop(0, '#4f8dff'); g.addColorStop(0.5, '#eee'); g.addColorStop(1, '#ff9a33');
      x.fillStyle = g; x.fillRect(1, H / 2 - 1, W - 2, 2);
      const t = deps.controlAt('wb.temp'), at = t ? mapping(/** @type {any} */ (t), /** @type {any} */ (t).unit === 'K' ? 'log' : 'linear').pos(num('wb.temp')) : 0.5;
      x.strokeStyle = INK; x.fillStyle = '#000'; x.beginPath(); x.arc(5 + Math.max(0, Math.min(1, at)) * (W - 10), H / 2, 4, 0, 7); x.fill(); x.stroke();
    } else if (kind === 'mixer' || kind === 'bw') {
      Object.entries(BAND_HUE).forEach(([b, hue], i) => {
        const v = kind === 'bw' ? num(`color.bw.mix.${b}`) : num(`color.mixer.${b}.s`) * 0.5 + num(`color.mixer.${b}.l`) * 0.3 + num(`color.mixer.${b}.h`) * 0.2, X = 3.5 + i * 4.7;
        x.strokeStyle = x.fillStyle = `hsl(${hue} 82% 60%)`; x.globalAlpha = 0.4; x.beginPath(); x.moveTo(X, 3); x.lineTo(X, H - 3); x.stroke();
        x.globalAlpha = 1; x.beginPath(); x.arc(X, H / 2 - (v / 100) * 9, 1.9, 0, 7); x.fill();
      });
    } else if (kind === 'grading') {
      const g = x.createConicGradient(0, W / 2, H / 2); for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsl(${360 - i * 60} 80% 58%)`);
      x.strokeStyle = g; x.lineWidth = 1.6; x.beginPath(); x.arc(W / 2, H / 2, 11, 0, 7); x.stroke();
      for (const [z, color] of [['shadows', '#6b6a66'], ['midtones', '#b5b4b0'], ['highlights', '#fff']]) { const p = placeOf(num(`color.grading.${z}.h`), num(`color.grading.${z}.s`), 9); x.fillStyle = color; x.beginPath(); x.arc(W / 2 + p.x, H / 2 - p.y, 1.7, 0, 7); x.fill(); }
    }
  };
  paint(null);
  if (kind !== 'curve' && kind !== 'levels') return;
  const hg = await deps.engine.histogram().catch(() => null);
  if (!hg || !c.isConnected) return;
  const n = 40, lum = Array.from({ length: n }, (_, i) => { let s = 0; for (let k = 0; k < 6; k++) { const j = Math.min(255, Math.floor((i / n) * 256) + k); s += hg.r[j] + hg.g[j] + hg.b[j]; } return s; }), top = [...lum].sort((a, b) => b - a)[2] || 1;
  paint(lum.map((v) => Math.min(1, Math.pow(v / top, 0.62))));
}
