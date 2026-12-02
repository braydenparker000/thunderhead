// graph/params.js (WP3, docs/design/EDITOR-ARCHITECTURE.md §1.11, §9.1): `developParams(edit, ctx)` makes the frame's
// settings from an edit document, and must make exactly what today's session makes of the same edit (app/session.js
// `paint`: doc/legacy.js `toState`, then app/adjust.js `dials`, then gpu.js `render`'s block, now params.js `frameBlock`).
// `dials` is read from adjust.js's own text (it lives beside the running session, which Node cannot open), so this
// compares against the code the editor runs, not a copy. Every legacy-expressible edit: byte-identical blocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const FRONTEND = new URL('../frontend/', import.meta.url);
registerHooks({ resolve(spec, ctx, next) { return /^\/(lab|th)\//.test(spec) ? next(pathToFileURL(new URL(`.${spec}`, FRONTEND).pathname).href, ctx) : next(spec, ctx); } });
const P = await import('../frontend/lab/engine/graph/params.js'), G = await import('../frontend/lab/engine/grade.js'), W = await import('../frontend/lab/engine/warp.js');
const { USIZE } = await import('../frontend/lab/engine/wgsl.js'), { wbStops } = await import('../frontend/lab/engine/local.js');
const { emptyEdit } = await import('../frontend/lab/editor/app/doc/schema.js'), { toState, unheld } = await import('../frontend/lab/editor/app/doc/legacy.js');
const { setAt } = await import('../frontend/lab/editor/app/doc/paths.js');

// adjust.js `dials`, as the editor has it (its module imports the session, so its function is taken from its text)
const src = readFileSync(new URL('../frontend/lab/editor/app/session/adjust.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('export function dials'), src.indexOf('/** The controls that don'));
// eslint-disable-next-line no-new-func
const dials = new Function('curveRows', 'gradeRows', 'lumaRow', 'mixerRows', `${body.replace('export function', 'function')}; return dials;`)(G.curveRows, G.gradeRows, G.lumaRow, G.mixerRows);

const META = { fullWidth: 7725, fullHeight: 5151, width: 2575, height: 1717, orientation: 'Horizontal', lens: null };
const PROFILE = { cm1: [1.3426, -0.6334, -0.1177, -0.4244, 1.2136, 0.2371, -0.058, 0.1303, 0.598], cm2: null, t1: 6504, t2: 6504 };
const ctxOf = (crop) => {
  const geo = W.geometry(META, { crop, distortion: 0.1 });
  return { geo, ow: 2575, oh: 1717, picture: false, air: [0.9, 0.95, 1.02], shotEv: 0.25, stops: wbStops(/** @type {any} */ (PROFILE), 5036, 2),
    state: { m: [0.9, 0.08, 0.02, 0.05, 0.9, 0.05, 0.01, 0.1, 0.89], u: { flags: 1 | 4, cube: 0, hsm: [90, 30, 1, 0], look: [0, 0, 0, 0], look2: [0, 0, 0, 0], tab: [2700, 0, 0, 0], offset: 0.35 }, wb: [2.1, 1, 1.6], chroma: [0.01, 0, -0.02] } };
};
/** Today's path: the session's `paint` with the edit's legacy State. */
function session(e, ctx, req = {}) {
  const st = toState(e), v = st.values, h = (k) => v[k] / 100, u = new ArrayBuffer(USIZE);
  P.frameBlock(u, v.Exposure + ctx.shotEv, 2 ** (h('Contrast') * 0.6), { ...dials(v, st.curve), masks: st.masks, baseEv: ctx.shotEv, showMaskNo: -1, ...req }, ctx);
  return new Uint8Array(u);
}
const set = (e, o) => Object.entries(o).reduce((x, [p, v]) => setAt(x, p, v, () => ({})), e);
const layer = (id, item, adjust) => ({ id, name: 'Layer', on: true, opacity: 100, mask: { items: [{ id: 'I1', op: 'add', invert: false, amount: 100, feather: 50, range: 30, ...item }], invert: false, feather: 0, density: 100 }, adjust });
const FIXTURES = {
  rest: emptyEdit(),
  jpeg: emptyEdit('jpeg'),
  light: set(emptyEdit(), { 'light.exposure': 0.7, 'light.contrast': 35, 'light.highlights': -60, 'light.shadows': 45, 'light.whites': 12, 'light.blacks': -20, 'presence.texture': 20, 'presence.clarity': -15, 'presence.dehaze': 30, 'presence.vibrance': 25, 'presence.saturation': -10 }),
  colour: set(emptyEdit(), { 'color.mixer.red.h': 30, 'color.mixer.blue.s': -45, 'color.mixer.aqua.l': 20, 'color.grading.shadows.h': 210, 'color.grading.shadows.s': 30, 'color.grading.global.l': -10, 'color.grading.blending': 70, 'color.grading.balance': -25, 'color.chrome': 50, 'color.chromeBlue': 25 }),
  curves: set(emptyEdit(), { curves: { rgb: [[0, 0], [0.4, 0.3], [1, 1]], r: [[0, 0], [0.5, 0.6], [1, 1]], luma: [[0, 0], [0.5, 0.45], [1, 1]] } }),
  detail: set(emptyEdit(), { 'detail.sharpen.amount': 90, 'detail.sharpen.radius': 1.6, 'detail.sharpen.detail': 60, 'detail.noise.luma': 35, 'detail.noise.starfish': 35, 'detail.noise.color': 50, 'effects.vignette.amount': -40, 'effects.grain.amount': 30, 'effects.grain.size': 60, 'optics.defringe.amount': 40, 'optics.defringe.greenAmount': 40, 'look.amount': 120, 'look.lut': { id: 'x', amount: 70 } }),
  layers: set(emptyEdit(), { layers: [
    layer('L1', { kind: 'radial', a: [0.5, 0.4, 0.2, 0.15] }, { exposure: 0.5, temp: 30, tint: -10, hue: 15 }),
    layer('L2', { kind: 'linear', a: [0, 0, 0.6, 0.6], invert: true, amount: 60, feather: 80 }, { highlights: -40, clarity: 30 }),
    layer('L3', { kind: 'luma', pick: [0.7], range: 45 }, { whites: 20, texture: 10 }),
    layer('L4', { kind: 'color', pick: [0.1, -0.05] }, { saturation: 40, dehaze: 20 }),
    layer('L5', { kind: 'brush', strokes: [{ id: 1, r: 0.05, feather: 0.5, flow: 1, erase: false, pts: [0.1, 0.1, 0.4, 0.2] }] }, { sharpness: 30, contrast: 20, shadows: 10, blacks: -5 }),
  ] }),
};

test('developParams(edit) equals today\'s session path, byte for byte, on every legacy-expressible edit', () => {
  for (const [name, e] of Object.entries(FIXTURES)) {
    for (const crop of [null, { quarter: 1, flipH: true, flipV: false, angle: 3, vertical: 10, horizontal: -5, scale: 5, rect: { x: 0.1, y: 0.1, w: 0.7, h: 0.8 }, aspect: 'Free', portrait: false }]) {
      assert.deepEqual(unheld(e), [], `${name} is legacy-expressible`);
      const ctx = ctxOf(crop);
      for (const req of [{}, { exact: true }, { draft: true }, { thumbW: 480 }, { wide: true, dither: false }]) {
        const a = new Uint8Array(P.developParams(e, ctx, { showMaskNo: -1, ...req }).buffer), b = session(e, ctx, req);
        const at = a.findIndex((x, i) => x !== b[i]);
        assert.equal(at, -1, `${name} ${JSON.stringify(req)}: differs at byte ${at} (float ${at >> 2})`);
      }
    }
  }
});

test('colourKey follows the colour work and nothing else', () => {
  const ctx = ctxOf(null), k = (e) => P.colourKey(e, ctx), base = k(FIXTURES.rest);
  assert.equal(k(emptyEdit()), base, 'the same edit, the same key');
  for (const [p, v] of [['light.contrast', 10], ['presence.saturation', 5], ['color.mixer.red.h', 3], ['color.grading.midtones.s', 4], ['color.chrome', 10]]) assert.notEqual(k(set(emptyEdit(), { [p]: v })), base, p);
  for (const [p, v] of [['light.exposure', 1], ['effects.vignette.amount', 30], ['effects.grain.amount', 20], ['curves', { rgb: [[0, 0], [0.5, 0.6], [1, 1]] }], ['levels', { black: 10, white: 250, gamma: 1.2, outBlack: 0, outWhite: 255 }]])
    assert.equal(k(set(emptyEdit(), { [p]: v })), base, `${p} is per pixel, not in the table`);
  assert.equal(k(set(emptyEdit(), { 'color.ranges': [{ id: 'R1', center: [0.1, 0.05], width: 30, smooth: 50, h: 20, s: 0, l: 0 }] })), base, 'a colour range is per pixel, ahead of the table');
});

test('the block layout: every part where LAYOUT says, the new controls silent at their starts', () => {
  assert.equal(P.LAYOUT.end * 4, USIZE);
  const r = P.developParams(FIXTURES.rest, ctxOf(null)), f = new Float32Array(r.buffer);
  assert.ok(f.subarray(P.LAYOUT.xa, P.LAYOUT.luma).every((x) => x === 0), 'xa all zeros at rest');
  assert.ok(f.subarray(P.LAYOUT.ly, P.LAYOUT.end).every((x) => x === 0), 'no layer rows at rest');
  const shaped = P.developParams(set(emptyEdit(), { 'effects.vignette.midpoint': 30, levels: { black: 10, white: 240, gamma: 1.1, outBlack: 5, outWhite: 250 } }), ctxOf(null));
  assert.ok(shaped.flags & 536870912 && shaped.flags & 67108864, 'vignette shape and levels flagged');
});
