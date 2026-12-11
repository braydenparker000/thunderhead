// @ts-check
// The document's side of process versions (docs/design/EDITOR-ARCHITECTURE.md §2.3): the number an Edit carries that
// names the engine behaviour it is rendered with. Since 2 Dec 2026 there is one (the owner chose one rendering over
// keeping older edits' looks): an edit stored under an older number is moved to it when it is read (schema.js
// `validateEdit`, history.js `sound`, migrate.js `fromLegacy`), every value kept and, where process 3 rescaled a
// control, set to the number that renders nearest to what it rendered before. It imports nothing from the engine (§9:
// the engine never imports the editor, and the doc stays plain data); tests/lab-doc-schema.test.mjs checks the two
// agree with engine/graph/process.js.

import { setAt } from './paths.js';

/** The process every edit renders with. */
export const LATEST = 5;
/** What the Info panel says of each process. */
export const PROCESSES = /** @type {Record<number, { label: string }>} */ ({ 5: { label: '11 Dec 2026' } });
/** Whether a number names a process this build can render. @param {unknown} v */
export const known = (v) => typeof v === 'number' && Object.hasOwn(PROCESSES, v);
/** Whether a number names a process an older build rendered (1 to 4: read, then moved up). @param {unknown} v */
export const older = (v) => Number.isInteger(v) && /** @type {number} */ (v) >= 1 && /** @type {number} */ (v) < LATEST;
/** The owner's words for a process. @param {number} v */
export const label = (v) => PROCESSES[v]?.label || `Process ${v}`;

/** x where x + k·x³ = y (each control process 3 widened keeps its slope at 0 and grows by a cube towards its ends). */
function uncube(/** @type {number} */ y, /** @type {number} */ k) {
  const t = Math.abs(y);
  let lo = 0, hi = t;
  for (let i = 0; i < 48; i++) { const m = (lo + hi) / 2; if (m + k * m * m * m < t) lo = m; else hi = m; }
  return Math.sign(y) * (lo + hi) / 2;
}
const whole = (/** @type {number} */ x) => Math.round(x) + 0;   // (+ 0: no −0)
/** What process 3 rescaled (engine graph/params.js, grade.js, deconv.js), each as the process-2 number → the process-3
 * number that renders nearest it, held to the control's range and step:
 * - Contrast: slope 2^(0.6·c) became 2^(0.6·c + 0.4·c³) (c = Contrast/100), so ±100 of process 2 is ±74;
 * - Sharpening Radius: σ above 1 spread over the whole slider (1 + (r − 1)·0.643), so 2 is 2.6 and 2.3 and up is 3;
 * - the mixer's Hue: the turn a·0.5 became a·(0.5 + 0.55·a²), so ±100 is ±67; its Luminance: 0.6 of a stop became 1, so ±100 is ±60;
 * - grading's Saturation: a chroma step 0.08·s became 0.08·s·(1 + 0.5·s²), so 100 is 77. */
const RESCALED_V3 = /** @type {[RegExp, (v: number) => number][]} */ ([
  [/^light\.contrast$/, (v) => whole(100 * uncube(v / 100, 2 / 3))],
  [/^detail\.sharpen\.radius$/, (v) => (v > 1 ? Math.min(3, Math.round(10 * (1 + (v - 1) * 2 / (1.6 / 0.7 - 1))) / 10) : v)],
  [/^color\.mixer\.[a-z]+\.h$/, (v) => whole(100 * uncube(v / 100, 1.1))],
  [/^color\.mixer\.[a-z]+\.l$/, (v) => whole(0.6 * v)],
  [/^color\.grading\.(shadows|midtones|highlights|global)\.s$/, (v) => whole(100 * uncube(v / 100, 0.5))],
]);
/** What process 4 rescaled (wgsl.js relight()): within ±50 matches process 3 bit-for-bit; above +50 Shadows (2s + (2s−1)²)
 * and below −50 Highlights (−2h − 0.8(2h−1)²) map back to their exact process-3 EV equivalent (+100 → +81, −100 → −83). */
const RESCALED_V4 = /** @type {[RegExp, (v: number) => number][]} */ ([
  [/^light\.shadows$/, (v) => (v > 50 ? whole(100 * (1 + Math.sqrt(Math.max(0, 8 * (v / 100) - 3))) / 4) : v)],
  [/^light\.highlights$/, (v) => (v < -50 ? -whole(100 * (1.2 + Math.sqrt(Math.max(0, 1.44 - 12.8 * (0.8 - 2 * (-v / 100))))) / 6.4) : v)],
]);
/** What process 5 rescaled (wgsl.js relight(): Highlights and Shadows became a hinge from middle grey): the process-4
 * number → the one that moves white (Highlights) or an area three stops under grey (Shadows) as far as it did
 * (Highlights −100 → −82, −50 → −41; Shadows +100 → +82, +50 → +35). */
const s01 = (/** @type {number} */ t) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };
const pm1 = (/** @type {number} */ x) => Math.min(1, Math.max(-1, x));
const RESCALED_V5 = /** @type {[RegExp, (v: number) => number][]} */ ([
  [/^light\.highlights$/, (v) => { const h = v / 100, e = Math.max(0, (-h - 0.5) * 2), f = (h > 0 ? h : h * 2 - 0.8 * e * e) * s01(2.474 / (3.5 + 1.1 * e)); return whole(100 * pm1(f / ((f > 0 ? 0.35 : 0.9) * 2.124))); }],
  [/^light\.shadows$/, (v) => { const s = v / 100, e = Math.max(0, (s - 0.5) * 2), f = (s > 0 ? s * 2 + e * e : s) * s01(3 / (4 + e)); return whole(100 * pm1(f / ((f > 0 ? 0.9 : 0.35) * 2.65))); }],
  // Sharpening's Amount ran 0 to 300 (40 where a photo starts) and now runs 0 to 100 (35): the same strength in the picture
  [/^detail\.sharpen\.amount$/, (v) => whole(v <= 40 ? Math.max(0, v) * 0.875 : Math.min(100, 35 + 65 * (v / 40 - 1) / 8.25))],
]);
/** Noise, process 4 → 5. It was a dial into the network that began at the photo's ISO start `s` (0 to 60): below the
 * start more grain was put back, at it three quarters, 25 past it none. It is now the share of the grain left out, 0 to
 * 100, starting between 25 and 63 by the ISO (engine sensor-photo.js `noiseStartAt`). The old start tells the ISO near
 * enough (20 a doubling from 400, 10 from 6400). @param {number} d the old dial @param {number} s the old start @returns {[number, number]} the new value, the new start */
function noiseV5(d, s) {
  // (the old start held at 40 from ISO 1600 to 6400: taken as 3200, the middle; a photo whose Noise was never moved is told its exact ISO when it next opens)
  const stops = s < 40 ? s / 20 : s === 40 ? 3 : 4 + (s - 40) / 10, share = Math.max(0.5, Math.min(1, 1 - (stops - 1) / 6));   // (grainShare at 400 · 2^stops)
  const rel = d < s && s > 0 ? 0.75 + 0.25 * (s - d) / s : 0.75 * Math.max(0, 1 - (d - s) / 25);
  return [whole(100 * (1 - rel * share)), whole(100 * (1 - 0.75 * share))];
}
/** An older process value at `path` (a control, or an object holding controls) as the latest process's nearest.
 * @param {string} path @param {any} v @param {number} [fromV] @returns {any} */
export function rescaled(path, v, fromV = 2) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return v;
    let out = v;
    if (fromV < 3) { const r3 = RESCALED_V3.find(([re]) => re.test(path)); if (r3) out = r3[1](out); }
    if (fromV < 4) { const r4 = RESCALED_V4.find(([re]) => re.test(path)); if (r4) out = r4[1](out); }
    if (fromV < 5) { const r5 = RESCALED_V5.find(([re]) => re.test(path)); if (r5) out = r5[1](out); }
    return out;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = rescaled(path ? `${path}.${k}` : k, x, fromV);
  return out;
}
/** An edit moved to the latest process (itself when it is there, or names a process no build made). Every value is kept
 * but those `rescaled` names; besides, for pre-3 edits: Starfish's own strength is Luminance's and Sharpening's Masking none.
 * Pure. @template {{ process: { v: number } }} E @param {E} edit @returns {E} */
export function toLatest(edit) {
  if (!edit || typeof edit !== 'object' || !older(edit.process?.v)) return edit;
  const fromV = edit.process.v;
  const e = /** @type {any} */ (rescaled('', edit, fromV)), N = e.detail?.noise, S = e.detail?.sharpen, st = e.start?.values;
  if (st && typeof st === 'object') e.start = { ...e.start, values: Object.fromEntries(Object.entries(st).map(([p, x]) => [p, rescaled(p, x, fromV)])) };   // (a camera's start, by path)
  if (fromV < 3 && N && typeof N.luma === 'number') e.detail = { ...e.detail, noise: { ...N, starfish: N.luma } };
  if (fromV < 3 && S && typeof S.masking === 'number') e.detail = { ...e.detail, sharpen: { ...S, masking: 0 } };
  if (fromV < 5 && typeof e.detail?.noise?.starfish === 'number') {   // (Noise's new scale; a photo never touched takes its exact start from its ISO when it next opens: session/edit.js `begin`)
    const N4 = e.detail.noise, s0 = typeof e.start?.noise === 'number' ? e.start.noise : N4.starfish, [v5, s5] = noiseV5(N4.starfish, s0), untouched = typeof e.start?.noise === 'number' && N4.starfish === s0;   // (an edit that holds no start, a style's or an XMP's, is read as at its start and left as it is)
    e.detail = { ...e.detail, noise: { ...N4, starfish: v5, ...(typeof N4.luma === 'number' ? { luma: v5 } : {}) } };   // (Luminance, which nothing draws now, goes with it: doc/legacy.js holds the two as one Noise)
    if (e.start && typeof e.start === 'object') {
      const sv = e.start.values && typeof e.start.values === 'object' ? { ...e.start.values } : null, cam = sv ? sv['detail.noise.starfish'] ?? sv['detail.noise.luma'] : undefined;
      if (sv && typeof cam === 'number') { sv['detail.noise.starfish'] = noiseV5(cam, s0)[0]; delete sv['detail.noise.luma']; }   // (a camera's own start for Noise)
      e.start = { ...e.start, ...(sv ? { values: sv } : {}), noise: s5 };
    }
    if (untouched) e.process = { ...e.process, compat: { ...(e.process.compat || {}), noiseByIso: true } };
  }
  e.process = { ...e.process, v: LATEST };
  return e;
}
/** Applies an unmigrated op to a pre-migration edit snapshot so `historyToLatest` tracks exact older-process state across steps.
 * @param {any} e @param {any} o @returns {any} */
function stepRaw(e, o) {
  if (!e || typeof e !== 'object') return e;
  try {
    if (o.k === 'replace') return o.edit;
    if (o.k === 'set' && typeof o.p === 'string') return setAt(e, o.p, o.v);
    if (o.k === 'layer.add' && Array.isArray(e.layers)) { const a = e.layers.slice(); a.splice(Math.max(0, Math.min(a.length, o.at)), 0, o.layer); return { ...e, layers: a }; }
    if (o.k === 'layer.remove' && Array.isArray(e.layers)) return { ...e, layers: e.layers.filter((/** @type {any} */ l) => l.id !== o.id) };
    if (o.k === 'layer.move' && Array.isArray(e.layers)) { const i = e.layers.findIndex((/** @type {any} */ l) => l.id === o.id); if (i < 0) return e; const a = e.layers.filter((/** @type {any} */ _, /** @type {number} */ k) => k !== i); a.splice(Math.max(0, Math.min(a.length, o.to)), 0, e.layers[i]); return { ...e, layers: a }; }
    if (o.k === 'item.add' && Array.isArray(e.layers)) return { ...e, layers: e.layers.map((/** @type {any} */ l) => (l.id === o.layer ? { ...l, mask: { ...l.mask, items: (() => { const a = l.mask.items.slice(); a.splice(Math.max(0, Math.min(a.length, o.at ?? a.length)), 0, o.item); return a; })() } } : l)) };
    if (o.k === 'item.remove' && Array.isArray(e.layers)) return { ...e, layers: e.layers.map((/** @type {any} */ l) => (l.id === o.layer ? { ...l, mask: { ...l.mask, items: l.mask.items.filter((/** @type {any} */ m) => m.id !== o.id) } } : l)) };
    if (o.k === 'stroke' && Array.isArray(e.layers)) return { ...e, layers: e.layers.map((/** @type {any} */ l) => (l.id === o.layer ? { ...l, mask: { ...l.mask, items: l.mask.items.map((/** @type {any} */ m) => (m.id === o.item ? { ...m, strokes: [...(m.strokes || []), o.stroke] } : m)) } } : l)) };
    if (o.k === 'spot.add' && Array.isArray(e.retouch)) return { ...e, retouch: [...e.retouch, o.spot] };
    if (o.k === 'spot.remove' && Array.isArray(e.retouch)) return { ...e, retouch: e.retouch.filter((/** @type {any} */ _, /** @type {number} */ i) => i !== o.i) };
  } catch { /* corrupt op path: leave state as-is */ }
  return e;
}
/** Transforms a value at `path` for a `set` op recorded under an older process so replay matches `toLatest`. @param {string} path @param {any} val @param {number} fromV */
function migrateAt(path, val, fromV) {
  if (fromV < 3 && path === 'detail.noise' && val && typeof val === 'object') {
    const r = rescaled(path, val, fromV);
    return typeof r.luma === 'number' ? { ...r, starfish: r.luma } : r;
  }
  if (fromV < 3 && path === 'detail.sharpen' && val && typeof val === 'object') {
    const r = rescaled(path, val, fromV);
    return typeof r.masking === 'number' ? { ...r, masking: 0 } : r;
  }
  if (fromV < 3 && path === 'detail' && val && typeof val === 'object') {
    const r = rescaled(path, val, fromV);
    if (r.noise && typeof r.noise.luma === 'number') r.noise = { ...r.noise, starfish: r.noise.luma };
    if (r.sharpen && typeof r.sharpen.masking === 'number') r.sharpen = { ...r.sharpen, masking: 0 };
    return r;
  }
  if (path === 'start.values' && val && typeof val === 'object') return Object.fromEntries(Object.entries(val).map(([p, x]) => [p, rescaled(p, x, fromV)]));
  if (path.startsWith('start.values.')) return rescaled(path.slice(13), val, fromV);
  if (path === 'start' && val && typeof val === 'object' && val.values && typeof val.values === 'object') {
    return { ...val, values: Object.fromEntries(Object.entries(val.values).map(([p, x]) => [p, rescaled(p, x, fromV)])) };
  }
  return rescaled(path, val, fromV);
}
/** A history whose edits may be of an older process, moved to the latest: its base, checkpoints and whole-edit ops, and
 * each `set` made while the edit was older given its exact transition (so replay from base and jumps from
 * checkpoints produce the identical latest-process edit). Pure.
 * @template {{ base: any, ops: any[], checkpoints: Record<number, any> }} H @param {H} h @returns {H} */
export function historyToLatest(h) {
  const hasOlder = older(h.base?.process?.v)
    || h.ops.some((o) => (o.k === 'replace' && (older(o.edit?.process?.v) || older(o.was?.process?.v)))
      || (o.k === 'set' && (o.p === 'process.v' ? older(o.v) || older(o.was) : o.p === 'process' ? older(o.v?.v) || older(o.was?.v) : false)))
    || Object.values(h.checkpoints || {}).some((e) => older(e?.process?.v));
  if (!hasOlder) return h;
  let cur = h.base, v = cur?.process?.v;
  const ops = h.ops.map((o) => {
    const before = cur, after = stepRaw(cur, o);
    if (o.k === 'replace') {
      cur = after; v = cur?.process?.v;
      return { ...o, edit: toLatest(o.edit), was: toLatest(o.was) };
    }
    if (o.k === 'set' && typeof o.p === 'string') {
      if (o.p === 'process.v' || o.p === 'process') {
        const wasV = v, nextV = o.p === 'process.v' ? o.v : o.v?.v;
        cur = after; v = nextV;
        if (wasV !== nextV && (older(wasV) || older(nextV))) {
          const { p: _p, v: _v, was: _w, ...meta } = o;
          return { ...meta, k: 'replace', edit: toLatest(after), was: toLatest(before) };
        }
        if (older(wasV)) {
          if (o.p === 'process.v') return { ...o, v: LATEST, was: LATEST };
          return { ...o, v: o.v && typeof o.v === 'object' ? { ...o.v, v: LATEST } : o.v, was: o.was && typeof o.was === 'object' ? { ...o.was, v: LATEST } : o.was };
        }
        return o;
      }
      cur = after;
      if (!older(v)) return o;
      // Noise's scale (process 5) is read against the photo's start, which one value cannot say: the step as the whole edit before and after
      if (v < 5 && /^(detail(\.noise(\.(starfish|luma))?)?|start(\..*)?)$/.test(o.p)) {
        const { p: _p, v: _v, was: _w, ...meta } = o;
        return { ...meta, k: 'replace', edit: toLatest(after), was: toLatest(before) };
      }
      if (v < 3 && o.p === 'detail.noise.luma' && before?.detail?.noise && after?.detail?.noise) {
        return { ...o, p: 'detail.noise', v: toLatest(after).detail.noise, was: toLatest(before).detail.noise };
      }
      if (v < 3 && o.p === 'detail.noise.starfish' && typeof before?.detail?.noise?.luma === 'number') {
        const luma = before.detail.noise.luma;
        return { ...o, v: luma, was: luma };
      }
      if (v < 3 && o.p === 'detail.sharpen.masking') {
        return { ...o, v: typeof o.v === 'number' ? 0 : o.v, was: typeof o.was === 'number' ? 0 : o.was };
      }
      return { ...o, v: migrateAt(o.p, o.v, v), was: migrateAt(o.p, o.was, v) };
    }
    cur = after;
    return o;
  });
  const cps = Object.fromEntries(Object.entries(h.checkpoints || {}).map(([k, e]) => [k, toLatest(e)]));
  return { ...h, base: toLatest(h.base), ops, checkpoints: cps };
}
