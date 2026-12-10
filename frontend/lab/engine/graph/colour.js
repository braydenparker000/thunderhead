// @ts-check
// The photo's colour state, made in one place (docs/design/EDITOR-ARCHITECTURE.md §9.1): the camera profile (a DCP's
// matrices, HueSatMap, LookTable and tone curve), a look's own RGB table and a .cube on top, under a white balance →
// the colour matrix, the white's gains, the profile's tables in one buffer and the flags and places the frame reads
// (wgsl.js struct P), the haze's colour and a mask's white balance. gpu.js `setProfile`/`colour()` (the classic engine)
// and the graph's develop nodes (`meta.colour(edit)`, nodes/develop.js) both call these, so neither needs the other:
// `openPhoto` gives a photo `colourFor(img, pick)` without any classic engine existing.
import { airOf } from '../haze.js';
import { wbStops } from '../local.js';
import { cameraToProPhoto, neutralFor, whiteOf } from '../dcp.js';
import { spline } from '../look.js';
import { twistFor } from './twist.js';

/** @typedef {null | { profile?: import('../dcp.js').Profile, table?: any, cube?: import('../cube.js').Cube | null }} Pick   a profile, a look's RGB table, a .cube
 * @typedef {{ p: any, t: any, c: any, all: Float32Array, u: ReturnType<typeof tables>['u'], hsm: number }} Layout
 * @typedef {{ m: number[], u: Layout['u'], kelvin: number, wb: number[], chroma: number[] }} State
 * @typedef {{ pick: Pick, L: Layout, w: number, state: State }} Want */

/** The profile's tables in one buffer, and what the shader needs to find them. @param {Pick} pick @param {number} w the dual HueSatMap's weight */
export function tables(pick, w) {
  const parts = /** @type {Float32Array[]} */ ([]); let off = 0;
  const add = (/** @type {Float32Array} */ a) => { parts.push(a); const o = off; off += a.length; return o; };
  const p = pick?.profile, u = { hsm: [0, 0, 0, 0], look: [0, 0, 0, 0], look2: [0, 0, 0, 0], tab: [0, 0, 0, 0], cube: 0, flags: 0, offset: p?.expOffset || 0 };
  if (p?.hsm) {
    const d = p.hsm.d2 ? p.hsm.d1.map((x, k) => x * w + /** @type {Float32Array} */ (p.hsm?.d2)[k] * (1 - w)) : p.hsm.d1;
    u.hsm = [p.hsm.dims[0], p.hsm.dims[1], p.hsm.dims[2] || 1, add(d)]; u.flags |= 1 | (p.hsm.srgb ? 16 : 0);
  }
  if (p?.look) { u.look = [p.look.dims[0], p.look.dims[1], p.look.dims[2] || 1, add(p.look.d)]; u.flags |= 2 | (p.look.srgb ? 32 : 0); }
  if (p?.look2) { u.look2 = [p.look2.dims[0], p.look2.dims[1], p.look2.dims[2] || 1, add(p.look2.d)]; u.flags |= 128 | (p.look2.srgb ? 256 : 0); }
  if (p?.tone) {
    // DNG cubic spline (fixes up to 4.37/255 linear-interpolation error on sparse DCP ProfileToneCurve knots).
    const pts = p.tone, n = pts.length / 2, out = new Float32Array(1024);
    const X = Array.from({ length: n }, (_, i) => pts[i * 2]), Y = Array.from({ length: n }, (_, i) => pts[i * 2 + 1]);
    const fn = n >= 2 ? spline(X, Y) : null;
    for (let k = 0; k < 1024; k++) out[k] = fn ? Math.max(0, Math.min(1, fn(k / 1023))) : k / 1023;
    u.tab[0] = add(out); u.flags |= 4;
  }
  if (pick?.table) { u.tab[1] = pick.table.n; u.tab[2] = add(pick.table.d); u.flags |= 8; }
  if (pick?.cube) { u.cube = pick.cube.n; u.tab[3] = add(pick.cube.d); u.flags |= 262144; }   // a look's own table, on the finished picture
  const all = new Float32Array(Math.max(4, off)); let o = 0; for (const a of parts) { all.set(a, o); o += a.length; }
  return { all, u };
}

/** The profile a photo has with none chosen: its camera matrix and a filmic curve (a picture, picture.js, has its tones
 * already: its curve is straight). A RAW's camera with two calibrations (meta.xyzToCamA beside D65) has both, blended by
 * the shot's white as a DNG's are (dcp.js cameraToProPhoto), and its matrix's hue fix where one is fitted (twist.js).
 * @param {Record<string, any>} meta */
export const fallbackOf = (meta) => {
  const a = !meta.picture && meta.xyzToCamA?.length === 9 ? meta.xyzToCamA : null;
  return { cm1: a || meta.xyzToCamD65, cm2: a ? meta.xyzToCamD65 : null, fm1: null, fm2: null, t1: a ? 2856 : 6504, t2: 6504, hsm: meta.picture ? null : twistFor(meta.xyzToCamD65), look: null,
    tone: meta.picture ? new Float32Array([0, 0, 1, 1]) : null, expOffset: 0, name: 'Camera matrix', model: '' };
};
/** The camera's own white as the neutral (gains of green). @param {Record<string, any>} meta */
export const asShotOf = (meta) => { const wb0 = meta.wb; return wb0?.[0] > 0 && wb0?.[1] > 0 && wb0?.[2] > 0 ? [wb0[1] / wb0[0], 1, wb0[1] / wb0[2]] : [0.5, 1, 0.6]; };

/** What a profile and white give (gpu.js `setProfile`'s maths): the neutral, the tables' layout (the one given kept where
 * the profile, table and cube are the same, so its tables are not made again) and the state the frame reads.
 * @param {Record<string, any>} meta @param {Pick} pick @param {null | { kelvin: number, tint: number }} white
 * @param {Layout | null} layout @param {number[]} asShot @param {any} fallback @returns {{ neutral: number[], want: Want }} */
export function wantOf(meta, pick, white, layout, asShot, fallback) {
  const prof = /** @type {any} */ (pick?.profile || fallback);
  const neutral = white ? neutralFor(prof, white.kelvin, white.tint) : asShot;
  const conv = cameraToProPhoto(prof, neutral), from = !pick?.profile && (meta.picture || prof.hsm) ? { ...pick, profile: prof } : pick;   // (the fallback's own tables: a picture's straight curve, a camera matrix's hue fix)
  let L = layout;
  if (!L || L.p !== from?.profile || L.t !== from?.table || L.c !== (from?.cube || null)) {
    const t = tables(from, conv.weight); L = { p: from?.profile, t: from?.table, c: from?.cube || null, all: t.all, u: t.u, hsm: t.u.hsm[3] };
  }
  const wb = [neutral[1] / neutral[0], 1, neutral[1] / neutral[2]];
  return { neutral, want: { pick, L, w: conv.weight, state: { m: conv.matrix, u: L.u, kelvin: Math.round(conv.kelvin), wb, chroma: (meta.chroma ?? [0, 0, 0]).map((/** @type {number} */ c, /** @type {number} */ k) => c * wb[k]) } } };
}
/** The tables as the frame reads them for a white: a dual HueSatMap's two blended at its weight (at offset 0). @param {Want} wt */
export function blended(wt) {
  const L = wt.L, d2 = L.p?.hsm?.d2; let all = L.all;
  if (d2) { all = L.all.slice(); const d1 = L.p.hsm.d1; for (let k = 0; k < d1.length; k++) all[k] = d1[k] * wt.w + d2[k] * (1 - wt.w); }
  return all;
}
/** What a mask's Temp and Tint do under a profile and white (local.js `wbStops`); none for a profile with no camera matrix. @param {any} prof @param {number[]} neutral */
export function stopsOf(prof, neutral) {
  if (!prof?.cm1) return undefined;
  const w = whiteOf(prof, neutral);
  return wbStops(prof, w.kelvin, w.tint);
}

/** Numbers every set of tables made here, across photos (a colour table baked from one is never taken for another's). */
let versions = 0;
/** A photo's colour for an edit (`meta.colour`, nodes/develop.js), with no engine: the profile `pick(edit)` resolves (the
 * editor's loaded DCPs and .cube files: `edit.look.profile`, `edit.look.lut.id`; null: the camera matrix) under the edit's
 * white (`edit.wb`: 'shot' the camera's, else Temp and Tint). Each distinct profile and white is worked out once
 * (`tabV` numbers its tables, what a colour table is baked from), the haze's colour once per colour matrix.
 * @param {{ proxy: Uint16Array | null, width: number, height: number, meta: Record<string, any> }} img the editing copy (the haze reads it) and the decoder's meta
 * @param {(edit: any) => Pick} [pick] */
export function colourFor(img, pick = () => null) {
  const meta = img.meta, fallback = fallbackOf(meta), asShot = asShotOf(meta);
  const layouts = /** @type {Layout[]} */ ([]), done = /** @type {Map<string, any>} */ (new Map()), airs = /** @type {Map<string, number[]>} */ (new Map()), ids = /** @type {WeakMap<object, number>} */ (new WeakMap());
  let n = 0;
  const id = (/** @type {any} */ o) => { if (!o) return 0; let k = ids.get(o); if (!k) ids.set(o, (k = ++n)); return k; };
  return (/** @type {any} */ edit) => {
    const p = pick(edit) || null, wb = edit?.wb, white = !wb || wb.mode === 'shot' ? null : { kelvin: wb.temp, tint: wb.tint };
    const prof = /** @type {any} */ (p?.profile || fallback), from = !p?.profile && (meta.picture || prof.hsm) ? prof : p?.profile;
    const key = JSON.stringify([id(from), id(p?.table), id(p?.cube), white]);
    let c = done.get(key);
    if (c) return c;
    const had = layouts.find((L) => L.p === from && L.t === p?.table && L.c === (p?.cube || null)) || null;
    const { neutral, want } = wantOf(meta, p, white, had, asShot, fallback);
    if (!had) { layouts.push(want.L); if (layouts.length > 4) layouts.shift(); }
    const mk = want.state.m.join();
    let air = airs.get(mk);
    if (!air) { air = img.proxy ? airOf({ proxy: img.proxy, width: img.width, height: img.height }, want.state.m) : [1, 1, 1]; airs.set(mk, air); if (airs.size > 8) airs.delete(/** @type {string} */ (airs.keys().next().value)); }
    c = { state: want.state, tables: blended(want), air: air.slice(), stops: stopsOf(prof, neutral), picture: !!meta.picture, tabV: ++versions };
    done.set(key, c); if (done.size > 32) done.delete(/** @type {string} */ (done.keys().next().value));
    return c;
  };
}
