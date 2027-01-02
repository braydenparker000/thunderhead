// @ts-check
// A profile as the roll of film it is (docs/design/EDITOR.md "Photos' own drawings"; the owner, 2027-01-02: "the profiles a
// real 3d icon of the actual film roll"). The canister is modelled and lit once, with a blank label, at nine turns
// (roll.webp, made by scripts/photos-rolls/render.py); each profile's label is drawn here, flat, and printed round it column by
// column, then the shine laid over. So any profile has its roll, one brought in tomorrow too, and a roll turns as the
// shelf is pushed along. The labels are Photos' own: the film's name, in colours that say what it does.
import { h } from '../controls/h.js';

/** The canister's measures, as render.py's SHAPE has them (mm; `lift` the eye's height over it, degrees; `px` a mm). */
const S = { r: 12.5, top: 20.4, foot: -20.4, lift: 13, px: 5, w: 42, h: 56, x0: -14.6, y1: 30.6, turns: [-36, -27, -18, -9, 0, 9, 18, 27, 36] };
const RAD = Math.PI / 180, SIN = Math.sin(S.lift * RAD), COS = Math.cos(S.lift * RAD);
/** The label laid flat: this many mm round, seen to either side of its middle, and its height; drawn at `K` px a mm. */
const LW = 2 * Math.PI * S.r, LH = S.top - S.foot, K = 6;

/** What a film's label looks like: its ground, the band across it, its lettering and the small mark, and what the name is set as.
 * @typedef {{ ground: string, band: string, ink: string, mark: string, name: string, kind?: string, art?: 'bands' | 'block' | 'steps' | 'sun' | 'split' }} Label */
const FILMS = /** @type {[RegExp, Label][]} */ ([
  [/provia/i, { ground: '#1d3c8f', band: '#f4f1e6', ink: '#f4f1e6', mark: '#39b0e5', name: 'PROVIA', art: 'bands' }],
  [/velvia/i, { ground: '#c8102e', band: '#10794a', ink: '#fff6e0', mark: '#f7b500', name: 'VELVIA', art: 'bands' }],
  [/astia/i, { ground: '#8fc6e0', band: '#f6a9b4', ink: '#17324a', mark: '#fff', name: 'ASTIA', art: 'sun' }],
  [/classic\s*chrome/i, { ground: '#b9a98a', band: '#23211e', ink: '#1c1a17', mark: '#a4381c', name: 'CHROME', kind: 'CLASSIC', art: 'split' }],
  [/reala/i, { ground: '#f3f0e6', band: '#12945a', ink: '#12243d', mark: '#12243d', name: 'REALA', art: 'steps' }],
  [/neg.*hi/i, { ground: '#26394f', band: '#e56a2c', ink: '#f2ede1', mark: '#f2ede1', name: 'PRO NEG', kind: 'HI', art: 'block' }],
  [/pro\s*neg/i, { ground: '#4b6074', band: '#cfd6d8', ink: '#f2f2ee', mark: '#e9a13b', name: 'PRO NEG', kind: 'STD', art: 'block' }],
  [/classic\s*neg/i, { ground: '#0b7a4b', band: '#f2e9d2', ink: '#f2e9d2', mark: '#e4002b', name: 'NEG', kind: 'CLASSIC', art: 'split' }],
  [/nostalgic/i, { ground: '#e08a1e', band: '#7a2c12', ink: '#fff1d4', mark: '#ffd257', name: 'NOSTALGIC', art: 'sun' }],
  [/bleach/i, { ground: '#a9abaa', band: '#2b3230', ink: '#161a19', mark: '#f4f4f0', name: 'BYPASS', art: 'steps' }],
  [/eterna/i, { ground: '#0e3a40', band: '#c9b78f', ink: '#e9e2cd', mark: '#9a3b22', name: 'ETERNA', kind: 'CINEMA', art: 'block' }],
  [/acros/i, { ground: '#151515', band: '#f0f0ee', ink: '#f0f0ee', mark: '#8d8d8d', name: 'ACROS', art: 'steps' }],
  [/monochrome|b\s*&\s*w|black/i, { ground: '#e6e6e3', band: '#1a1a1a', ink: '#1a1a1a', mark: '#7c7c7c', name: 'MONO', kind: 'CHROME', art: 'split' }],
  [/sepia/i, { ground: '#8a5a33', band: '#e9d3ac', ink: '#f5e6c8', mark: '#4a2c14', name: 'SEPIA', art: 'bands' }],
]);
/** What each film does to a photo, in a few words (the shelf says it under the name). */
const WORDS = /** @type {[RegExp, string][]} */ ([[/provia/i, 'True and bright'], [/velvia/i, 'Deep, rich color'], [/astia/i, 'Soft skin, blue skies'], [/classic\s*chrome/i, 'Muted, like a magazine'], [/reala/i, 'Faithful, a little crisp'], [/neg.*hi/i, 'Portraits with snap'],
  [/pro\s*neg/i, 'Portraits, soft light'], [/classic\s*neg/i, 'Snapshot from a drawer'], [/nostalgic/i, 'Amber light'], [/bleach/i, 'Silver and hard'], [/eterna/i, 'Quiet, like cinema'], [/acros/i, 'Fine black and white'], [/monochrome/i, 'Plain black and white'], [/sepia/i, 'Old paper'],
  [/adobe\s*color/i, 'Neutral, a little lively'], [/adobe\s*standard/i, 'As it was shot'], [/vivid/i, 'Bright and lively'], [/portrait/i, 'Soft skin'], [/landscape/i, 'Skies and greens'], [/neutral/i, 'Flat, room to work']]);
/** @param {string} name the profile's, as it is listed @returns {string} '' for one that says nothing of itself */
export const wordsOf = (name) => { const f = /acros|monochrome/i.test(name) ? FILTER.find(([re]) => re.test(name)) : null, w = WORDS.find(([re]) => re.test(name))?.[1] || ''; return f ? `Black and white, ${{ Y: 'yellow', R: 'red', G: 'green' }[f[2]]} filter` : w; };
/** The filter a black and white film was set with: its name's + part, as the stripe's colour. */
const FILTER = /** @type {[RegExp, string, string][]} */ ([[/\+\s*ye?/i, '#f5c400', 'Y'], [/\+\s*r/i, '#e4321b', 'R'], [/\+\s*g/i, '#1f9a51', 'G']]);
/** The label a profile gets: its film's, or, for one this has no film for, a plain one of its own, in a colour its name gives it.
 * @param {string} name the profile's, as it is listed @returns {Label} */
export function labelOf(name) {
  const hit = FILMS.find(([re]) => re.test(name));
  if (hit) { const f = /acros|monochrome/i.test(name) ? FILTER.find(([re]) => re.test(name)) : null; return f ? { ...hit[1], band: f[1], ink: hit[1].name === 'ACROS' ? '#f0f0ee' : '#1a1a1a', mark: '#f0f0ee', kind: f[2], name: hit[1].name, art: 'block' } : hit[1]; }
  const words = name.replace(/^camera\s+/i, '').trim(), tone = [...words].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 6, p = [['#ece8dc', '#3a3a3a'], ['#d9dfe2', '#2c4a63'], ['#e5ddd2', '#7b3f24'], ['#dde2d6', '#3f5c36'], ['#e3dde4', '#54406b'], ['#e9e1cb', '#8a6b12']][tone];
  const parts = words.split(/\s+/), first = parts.length > 1 ? parts.slice(1).join(' ') : parts[0], maker = parts.length > 1 ? parts[0] : '';   // (Adobe Color is the Color of Adobe's)
  return { ground: p[0], band: p[1], ink: '#1b1b1b', mark: p[1], name: first.toUpperCase().slice(0, 12), kind: maker.toUpperCase().slice(0, 12), art: 'block' };
}

/** Whether a colour is light enough for dark letters. @param {string} c */
const light = (c) => { const n = parseInt(c.slice(1).length === 3 ? [...c.slice(1)].map((x) => x + x).join('') : c.slice(1), 16); return (n >> 16) * 0.3 + ((n >> 8) & 255) * 0.6 + (n & 255) * 0.1 > 120; };

/** The label drawn flat, K px a mm: its middle at the canvas's middle. @param {Label} L */
function flat(L) {
  const c = document.createElement('canvas'), W = Math.round(LW * K), H = Math.round(LH * K), g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')), m = W / 2;
  c.width = W; c.height = H;
  const at = (/** @type {number} */ x) => m + x * K, box = (/** @type {string} */ col, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ hh) => { g.fillStyle = col; g.fillRect(at(x), y * K, w * K, hh * K); };
  box(L.ground, -LW / 2, 0, LW, LH);
  if (L.art === 'bands') { box(L.band, 4.6, 0, 3.1, LH); box(L.mark, 8.5, 0, 1.3, LH); }
  if (L.art === 'block') { box(L.band, 4.8, 0, LW / 2 - 4.8, LH); box(L.mark, 4.8, 0, 7.4, 7.4); }
  if (L.art === 'split') { box(L.band, -LW / 2, 29.6, LW, LH - 29.6); box(L.mark, -LW / 2, 28.2, LW, 1.4); }
  if (L.art === 'steps') for (let i = 0; i < 5; i++) { g.globalAlpha = 1 - i * 0.19; box(L.band, 5 + i * 2.3, 0, 2.3, LH); g.globalAlpha = 1; }
  if (L.art === 'sun') { g.fillStyle = L.band; g.beginPath(); g.arc(at(9.2), 11 * K, 8.2 * K, 0, 7); g.fill(); box(L.mark, 4.4, 30.5, 14, 1.1); box(L.mark, 4.4, 32.9, 14, 1.1); box(L.mark, 4.4, 35.3, 14, 1.1); }
  // the back of it, seen as the roll turns: the camera's contact squares, and the bars a lab reads
  for (let i = 0; i < 12; i++) box('50a5'.includes((i * 7 % 11).toString(16)) || i % 3 === 0 ? '#1c1c1c' : '#c9c9c6', -25 + (i % 2) * 4.2, 4 + Math.floor(i / 2) * 5.6, 4, 5.2);
  for (let i = 0, y = 4; y < LH - 4; i++) { const w = 0.5 + ((i * 37) % 5) * 0.32; box(L.ink, 21.5, y, 5, w); y += w + 0.6 + ((i * 53) % 4) * 0.28; }
  // its name, read up the roll as a film's is, as tall as it goes
  const split = L.art === 'split', long = (split ? 26.4 : LH - 4.4) * K;
  g.save(); g.translate(at(split ? 0 : -1.4), (split ? 27 : LH - 2.4) * K); g.rotate(-Math.PI / 2);
  g.textBaseline = 'alphabetic'; g.fillStyle = L.ink;
  const set = (/** @type {string} */ t, /** @type {number} */ mm, /** @type {number} */ w) => { g.font = `${w} ${mm * K}px Photos, Satoshi, sans-serif`; return g.measureText(t).width; };
  let size = 15; while (size > 5 && set(L.name, size, 700) > long) size -= 0.5;
  const stretch = Math.min(1.22, long / set(L.name, size, 700));
  const cap = size * 0.7;
  g.save(); g.translate(0, (split ? cap / 2 - 1 : 2.2) * K); g.scale(stretch, 1); set(L.name, size, 700); g.fillText(L.name, 0, 0); g.restore();
  g.restore();
  if (split) { g.textAlign = 'center'; g.fillStyle = L.ground; let s = 4.6; const t = L.kind || ''; while (s > 2 && set(t, s, 700) > 21 * K) s -= 0.2; g.fillText(t, m, 36.6 * K); }
  else if (L.kind) { g.save(); g.translate(at(9.9), (LH - 2.4) * K); g.rotate(-Math.PI / 2); let s = 5.6; while (s > 2 && set(L.kind, s, 700) > 27 * K) s -= 0.2; g.fillStyle = light(L.band) ? '#1a1a1a' : '#f4f1e6'; g.fillText(L.kind, 0, 0); g.restore(); }
  return c;
}

let sheet = /** @type {HTMLImageElement | null} */ (null), ready = /** @type {Promise<unknown> | null} */ (null);
/** The canister's pictures and the app's lettering, once: a label drawn before its letters are there would be set in another's. */
const load = () => (ready ||= Promise.all([
  (() => { sheet = new Image(); sheet.src = new URL('roll.webp', import.meta.url).href; return sheet.decode(); })(),
  document.fonts?.load('700 20px Photos').catch(() => []),
]).catch(() => { ready = null; }));
const labels = /** @type {Map<string, HTMLCanvasElement>} */ (new Map());

/** A profile's roll: an element as tall as `tall` px, and `turn(a)`, which turns it (−36..36 degrees; its label's middle goes right).
 * @param {string} name @param {number} tall */
export function roll(name, tall) {
  const dpr = Math.min(3, globalThis.devicePixelRatio || 1), k = (tall * dpr) / S.h, wide = (S.w * tall) / S.h;
  const c = h('canvas', { class: 't2-roll', 'aria-hidden': 'true', width: String(Math.round(S.w * k)), height: String(Math.round(S.h * k)) });
  c.style.width = `${wide.toFixed(1)}px`; c.style.height = `${tall}px`;
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  let a = 0, drawn = NaN;
  const draw = () => {
    if (!sheet?.naturalWidth || a === drawn) return;
    drawn = a;
    let L = labels.get(name); if (!L) { L = flat(labelOf(name)); labels.set(name, L); }
    const i = S.turns.reduce((b, t, n) => (Math.abs(t - a) < Math.abs(S.turns[b] - a) ? n : b), 0), fw = S.w * S.px, fh = S.h * S.px, W = c.width, H = c.height;
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);
    g.drawImage(sheet, i * fw, 0, fw, fh, 0, 0, W, H);
    // the label, a column at a time: each stands where the cylinder's side is, and as much lower as it is nearer
    g.globalCompositeOperation = 'multiply';
    const R = S.r * k, cx = -S.x0 * k, high = LH * COS * k, from = Math.ceil(cx - R), to = Math.floor(cx + R);
    for (let x = from; x < to; x++) {
      const p = Math.asin(Math.max(-1, Math.min(1, (x + 0.5 - cx) / R))), u = L.width / 2 + (p - a * RAD) * S.r * K, y = (S.y1 - S.top * COS + Math.cos(p) * S.r * SIN) * k;
      const w = Math.max(1, K / k / Math.max(0.12, Math.cos(p)));
      if (u >= 0 && u + w < L.width) g.drawImage(L, u - w / 2, 0, w, L.height, x, y, 1, high);
    }
    g.globalCompositeOperation = 'source-over';
    g.drawImage(sheet, i * fw, fh, fw, fh, 0, 0, W, H);
  };
  void load().then(draw);
  return { el: c, turn(/** @type {number} */ t) { a = Math.round(Math.max(-36, Math.min(36, t)) * 2) / 2; draw(); } };
}
