// @ts-check
// Ways of making a network's layers, for the self-test's speed run (speed.js; docs/engineering/TRUTH.md, "The phone as
// the instrument"): the same residual layer, `out = in + b + conv(leaky(in))`, made several ways, so the phone says
// which is quickest before any network is trained for it. Weights are made up; nothing here is a network of ours.
//   now     what net-wino-v4 ships: Winograd F(2,3), the multiply and the way back in one pass, 2 tiles × 4 outputs
//   f23     Winograd F(2,3) in three passes (to the tiles, the multiply, back), 4 tiles × 4·N outputs at a time
//   f43     the same with F(4,3): 36 numbers for 16 pixels where F(2,3) keeps 64, so 1.78 times fewer multiplies
//           (points 0, ±1/√2, ±√2, ∞, the set that loses least in half floats; what it does lose is measured, `off`)
//   flat    no Winograd at all: nine taps, one pass (more sums, but nothing kept in between and nothing waited for)
//   pw, dw  a 1×1 layer and a 3×3 one that keeps its channels apart: the parts of the lighter kind of block
// `N` (1, 2, 4) is how many vec4s of outputs the multiply makes at once; `tex` reads the weights from a texture, which
// Mali's chips fetch by another road than buffers; `bake` writes the layer's own counts into the multiply, its arrays of
// known length, so the browser has fewer bounds to check. What Arm says of the chip (Valhall: 16 threads go together, 64
// half-float multiply-adds a clock a core, 64 registers a thread at most and 32 for all threads, a load of 16 bytes or
// more a thread to fill the road to memory) is why the shapes are these. Every way but `now` keeps a picture plane by plane (vec4s of
// channels, C4HW), so four neighbours are one load.

import { winoTransformCpu } from '/lab/engine/net-delta.js';
import { compileV4Shaders } from '/lab/engine/net-wino-v4-wgsl.js';

/** @typedef {{ way: 'now' | 'f23' | 'f43' | 'flat' | 'pw' | 'dw', w: number, h: number, ci: number, co: number, N?: 1 | 2 | 4, tex?: boolean, bake?: boolean, rows?: number, skip?: boolean }} Layer
 * @typedef {{ w: Float32Array, b: Float32Array }} Weights 3×3: [co][ci][9]; pw: [co][ci]; dw: [co][9]
 * @typedef {[GPUComputePipeline, GPUBindGroup, number, number, number]} Pass */

const S2 = Math.SQRT2;
/** F(4,3)'s way of a 3×3 kernel to its 36 points, one axis. */
const G43 = [[1, 0, 0], [-2 / 3, -S2 / 3, -1 / 3], [-2 / 3, S2 / 3, -1 / 3], [1 / 6, S2 / 6, 1 / 3], [1 / 6, -S2 / 6, 1 / 3], [0, 0, 1]];
/** Multiplies a layer takes (Winograd's own counted, its additions not). @param {Layer} l */
export const multiplies = (l) => l.w * l.h * (l.way === 'dw' ? 9 * l.co : l.ci * l.co * (l.way === 'pw' ? 1 : l.way === 'flat' ? 9 : l.way === 'f43' ? 2.25 : 4));

/** How busy a Winograd layer cut in strips of `rows` rows of tiles keeps the lanes of its groups, 0 to 1: the multiply's (16
 * across, four tiles each; what `layer` below asks for) and the ways' to the tiles and back (16 × 4 tiles). @param {Layer} l @param {number} rows */
export function lanes(l, rows) {
  const m = l.way === 'f43' ? 4 : 2, tw = Math.ceil(l.w / m), tall = Math.ceil(l.h / m);
  let mul = 0, side = 0;
  for (let y = 0; y < tall; y += rows) {
    const t = Math.min(rows, tall - y);
    mul += 16 * Math.ceil(Math.ceil((tw * t) / 4) / 16); side += 64 * Math.ceil(tw / 16) * Math.ceil(t / 4);
  }
  return { mul: (tw * tall) / 4 / mul, side: (tw * tall) / side };
}

/** A layer's weights as the multiply reads them: [p][⌈co4/N⌉][ci4][N][4 inputs][4 outputs] (`flat`: [⌈co4/N⌉][ci4][tap][N][4][4]). @param {Layer} l @param {Float32Array} w */
export function packWeights(l, w) {
  const { ci, co } = l, N = l.N || 1, ci4 = Math.ceil(ci / 4), oG = Math.ceil(Math.ceil(co / 4) / N), P = l.way === 'pw' ? 1 : l.way === 'flat' ? 9 : l.way === 'f43' ? 36 : 16;
  const U = new Float32Array(P * oG * ci4 * N * 16);
  const put = (/** @type {number} */ p, /** @type {number} */ o, /** @type {number} */ i, /** @type {number} */ v) => { const o4 = o >> 2, g = (o4 / N) | 0; U[(((p * oG + g) * ci4 + (i >> 2)) * N + (o4 - g * N)) * 16 + (i & 3) * 4 + (o & 3)] = v; };
  if (l.way === 'pw') { for (let o = 0; o < co; o++) for (let i = 0; i < ci; i++) put(0, o, i, w[o * ci + i]); return U; }
  if (l.way === 'flat') { for (let o = 0; o < co; o++) for (let i = 0; i < ci; i++) for (let t = 0; t < 9; t++) { const o4 = o >> 2, g = (o4 / N) | 0; U[(((g * ci4 + (i >> 2)) * 9 + t) * N + (o4 - g * N)) * 16 + (i & 3) * 4 + (o & 3)] = w[(o * ci + i) * 9 + t]; } return U; }
  const G = P === 36 ? G43 : [[1, 0, 0], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5], [0, 0, 1]], A = G.length, half = new Float64Array(A * 3);
  for (let o = 0; o < co; o++) for (let i = 0; i < ci; i++) {
    const at = (o * ci + i) * 9;
    for (let r = 0; r < A; r++) for (let c = 0; c < 3; c++) half[r * 3 + c] = G[r][0] * w[at + c] + G[r][1] * w[at + 3 + c] + G[r][2] * w[at + 6 + c];
    for (let r = 0; r < A; r++) for (let c = 0; c < A; c++) put(r * A + c, o, i, half[r * 3] * G[c][0] + half[r * 3 + 1] * G[c][1] + half[r * 3 + 2] * G[c][2]);
  }
  return U;
}

/** The same layer by plain sums, one patch of it (what the way must give). `x` is asked for a pixel's channel.
 * @param {Layer} l @param {Weights} k @param {(x: number, y: number, c: number) => number} x @param {number} x0 @param {number} y0 @param {number} n */
export function reference(l, k, x, x0, y0, n) {
  const { w, h, ci, co } = l, dw = l.way === 'dw', pw = l.way === 'pw', side = n + 2, plane = side * side;
  // the patch and a pixel around it, after the leaky step, channel by channel; nothing outside the picture
  const seen = new Float32Array(plane * ci), out = new Float32Array(n * n * co);
  for (let c = 0; c < ci; c++) {
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const X = x0 + i - 1, Y = y0 + j - 1;
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const v = x(X, Y, c);
        seen[(c * side + j) * side + i] = Math.max(v, v * 0.1);
      }
    }
  }
  const taps = pw ? [side + 1] : [0, 1, 2, side, side + 1, side + 2, 2 * side, 2 * side + 1, 2 * side + 2], T = taps.length;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const at = j * side + i;   // the patch's own top left tap for this pixel
      for (let o = 0; o < co; o++) {
        let s = k.b[o] + (l.skip ? x(x0 + i, y0 + j, o) : 0);
        for (let c = dw ? o : 0, end = dw ? o + 1 : ci; c < end; c++) {
          const from = (dw ? o : o * ci + c) * T;
          for (let t = 0; t < T; t++) s += k.w[from + t] * seen[c * plane + at + taps[t]];
        }
        out[(j * n + i) * co + o] = s;
      }
    }
  }
  return out;
}

// ── the shaders ──────────────────────────────────────────────────────────────────────────────────────────────────────

const HDR = (/** @type {boolean} */ f16) => `${f16 ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
struct C { w: u32, h: u32, ci4: u32, co4: u32, tw: u32, ty0: u32, th: u32, nG: u32, oG: u32, skip: u32, p0: u32, p1: u32 }
`;
const f = (/** @type {number} */ v) => `T(${v})`;
/** One axis of the way to the tiles: six (or four) names in, the asked outputs as expressions with their shared sums first. @param {boolean} big @param {string[]} x @param {number} part @param {string} id */
const toTile = (big, x, part, id) => (!big ? { pre: '', out: [`${x[0]} - ${x[2]}`, `${x[1]} + ${x[2]}`, `${x[2]} - ${x[1]}`, `${x[1]} - ${x[3]}`] }
  : part === 0 ? { pre: `let e${id} = ${x[4]} - ${f(2)} * ${x[2]}; let o${id} = ${f(S2 / 2)} * ${x[3]} - ${f(S2)} * ${x[1]};`, out: [`${x[0]} - ${f(2.5)} * ${x[2]} + ${x[4]}`, `e${id} + o${id}`, `e${id} - o${id}`] }
    : { pre: `let e${id} = ${x[4]} - ${f(0.5)} * ${x[2]}; let o${id} = ${f(S2)} * ${x[3]} - ${f(S2 / 2)} * ${x[1]};`, out: [`e${id} + o${id}`, `e${id} - o${id}`, `${x[1]} - ${f(2.5)} * ${x[3]} + ${x[5]}`] });
/** One axis of the way back. @param {boolean} big @param {string[]} m @param {number} part @param {string} id */
const fromTile = (big, m, part, id) => (!big ? { pre: '', out: [`${m[0]} + ${m[1]} + ${m[2]}`, `${m[1]} - ${m[2]} - ${m[3]}`] }
  : part === 0 ? { pre: '', out: [`${m[0]} + ${m[1]} + ${m[2]} + ${m[3]} + ${m[4]}`, `${f(S2 / 2)} * (${m[1]} - ${m[2]}) + ${f(S2)} * (${m[3]} - ${m[4]})`] }
    : { pre: '', out: [`${f(0.5)} * (${m[1]} + ${m[2]}) + ${f(2)} * (${m[3]} + ${m[4]})`, `${f(S2 / 4)} * (${m[1]} - ${m[2]}) + ${f(2 * S2)} * (${m[3]} - ${m[4]}) + ${m[5]}`] });

/** To the tiles: a tile and a vec4 of channels an invocation. F(4,3)'s 36 numbers are made in two halves, so no more than 18 vec4s are held (Mali has 64 registers a thread). */
const inCode = (/** @type {boolean} */ f16, /** @type {boolean} */ big) => {
  const A = big ? 6 : 4, m = big ? 4 : 2, K = big ? 3 : 4, r = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);
  const half = (/** @type {number} */ part) => `{
${r(A).map((y) => { const t = toTile(big, r(A).map((x) => `q${x}`), part, ''); return `    var r${y}: array<vec4<T>, ${K}>; { ${r(A).map((x) => `let q${x} = lr(x[b${y} + ix[${x}]] * (my[${y}] * mx[${x}]));`).join(' ')} ${t.pre} ${t.out.map((e, j) => `r${y}[${j}] = ${e};`).join(' ')} }`; }).join('\n')}
${r(K).map((j) => r(big ? 2 : 1).map((q) => { const t = toTile(big, r(A).map((y) => `r${y}[${j}]`), q, `${j}${q}`); return `    ${t.pre} ${t.out.map((e, i) => `V[at + ${(q * 3 + i) * A + part * 3 + j}u * ps] = ${e};`).join(' ')}`; }).join('\n')).join('\n')}
  }`;
  return `${HDR(f16)}
@group(0) @binding(0) var<storage, read> x: array<vec4<T>>;
@group(0) @binding(1) var<storage, read_write> V: array<vec4<T>>;
@group(0) @binding(2) var<uniform> c: C;
fn lr(v: vec4<T>) -> vec4<T> { return max(v, v * T(0.1)); }
fn inside(v: i32, n: u32) -> T { return T(select(0.0, 1.0, v >= 0 && v < i32(n))); }
fn hold(v: i32, n: u32) -> u32 { return u32(clamp(v, 0, i32(n) - 1)); }
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.tw || g.y >= c.th || g.z >= c.ci4) { return; }
  let x0 = i32(g.x * ${m}u) - 1; let y0 = i32((c.ty0 + g.y) * ${m}u) - 1;
  let at = g.z * c.nG * 4u + g.y * c.tw + g.x; let ps = c.ci4 * c.nG * 4u;
  let ix = array<u32, ${A}>(${r(A).map((x) => `hold(x0 + ${x}, c.w)`).join(', ')}); let mx = array<T, ${A}>(${r(A).map((x) => `inside(x0 + ${x}, c.w)`).join(', ')});
  let my = array<T, ${A}>(${r(A).map((y) => `inside(y0 + ${y}, c.h)`).join(', ')});
  ${r(A).map((y) => `let b${y} = (g.z * c.h + hold(y0 + ${y}, c.h)) * c.w;`).join(' ')}
  ${half(0)}${big ? half(1) : ''}
}`;
};
/** Back from the tiles: a tile and a vec4 of channels an invocation. */
const outCode = (/** @type {boolean} */ f16, /** @type {boolean} */ big) => {
  const A = big ? 6 : 4, m = big ? 4 : 2, r = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);
  const half = (/** @type {number} */ part) => `{
${r(A).map((y) => { const t = fromTile(big, r(A).map((x) => `m${x}`), part, ''); return `    var r${y}: array<vec4<T>, 2>; { ${r(A).map((x) => `let m${x} = M[at + ${y * A + x}u * ps];`).join(' ')} ${t.out.map((e, j) => `r${y}[${j}] = ${e};`).join(' ')} }`; }).join('\n')}
${[0, 1].map((j) => r(big ? 2 : 1).map((q) => fromTile(big, r(A).map((y) => `r${y}[${j}]`), q, '').out.map((e, i) => `    wr(x0 + ${part * 2 + j}u, y0 + ${q * 2 + i}u, g.z, ${e});`).join('\n')).join('\n')).join('\n')}
  }`;
  return `${HDR(f16)}
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> x: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> B: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> o: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: C;
fn wr(xx: u32, y: u32, k: u32, v: vec4<T>) {
  if (xx >= c.w || y >= c.h) { return; }
  let i = (k * c.h + y) * c.w + xx; o[i] = v + B[k] + select(vec4<T>(T(0.0)), x[i], c.skip != 0u);
}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.tw || g.y >= c.th || g.z >= c.co4) { return; }
  let x0 = g.x * ${m}u; let y0 = (c.ty0 + g.y) * ${m}u;
  let at = g.z * c.nG * 4u + g.y * c.tw + g.x; let ps = c.co4 * c.nG * 4u;
  ${half(0)}${big ? half(1) : ''}
}`;
};
/** The multiply: 4 tiles (or, for `pw`, 4 pixels in a row) × 4·N outputs an invocation; a warp shares its weights. */
const mulCode = (/** @type {boolean} */ f16, /** @type {number} */ N, /** @type {boolean} */ tex, /** @type {boolean} */ pw, /** @type {Record<string, number> | null} */ bake = null) => {
  const n = Array.from({ length: N }, (_, i) => i), t = [0, 1, 2, 3], ii = ['x', 'y', 'z', 'w'];
  const step = n.map((q) => `    { ${tex ? '' : `let u = U[ui + ${q}u]; `}${ii.map((s, i) => `${tex ? `let u${i} = vec4<T>(textureLoad(U, vec2u(ui + ${i}u, uy + ${q}u), 0)); ` : ''}${t.map((k) => `a${q}${k} = fma(vec4<T>(v${k}.${s}), ${tex ? `u${i}` : `u[${i}]`}, a${q}${k});`).join(' ')}`).join('\n      ')} }`).join('\n');
  const code = `${HDR(f16)}
@group(0) @binding(0) var<storage, read> V: array<mat4x4<T>>;
@group(0) @binding(1) var${tex ? ' U: texture_2d<f32>' : '<storage, read> U: array<mat4x4<T>>'};
@group(0) @binding(2) var<storage, read_write> M: array<mat4x4<T>>;
${pw ? '@group(0) @binding(3) var<storage, read> B: array<vec4<T>>;\n' : ''}@group(0) @binding(4) var<uniform> c: C;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  ${pw ? 'let gw = c.w >> 2u; if (g.x >= gw || g.y >= c.h || g.z >= c.oG) { return; }\n  let og = g.z; let p = 0u; let vs = gw * c.h; var vi = g.y * gw + g.x;' : 'if (g.x >= c.nG || g.y >= c.oG) { return; }\n  let og = g.y; let p = g.z; let vs = c.nG; var vi = p * c.ci4 * c.nG + g.x;'}
  ${n.map((q) => t.map((k) => `var a${q}${k} = ${pw ? `B[min(og * ${N}u + ${q}u, c.co4 - 1u)]` : 'vec4<T>(T(0.0))'};`).join(' ')).join('\n  ')}
  ${tex ? `var ui = 0u; let uy = (p * c.oG + og) * ${N}u;` : `var ui = (p * c.oG + og) * c.ci4 * ${N}u;`}
  for (var i = 0u; i < c.ci4; i++) {
    let v = V[vi]; ${t.map((k) => (pw ? `let v${k} = max(v[${k}], v[${k}] * T(0.1));` : `let v${k} = v[${k}];`)).join(' ')}
${step}
    vi += vs; ui += ${tex ? 4 : N}u;
  }
${n.map((q) => `  { let o4 = og * ${N}u + ${q}u; if (o4 < c.co4) { ${pw
    ? `let i = (o4 * c.h + g.y) * gw + g.x; let r = mat4x4<T>(${t.map((k) => `a${q}${k}`).join(', ')}); if (c.skip != 0u) { M[i] = r + V[i]; } else { M[i] = r; }`
    : `M[(p * c.co4 + o4) * c.nG + g.x] = mat4x4<T>(${t.map((k) => `a${q}${k}`).join(', ')});`} } }`).join('\n')}
}`;
  if (!bake) return code;
  const size = /** @type {Record<string, number>} */ ({ V: bake.vn, U: bake.un, M: bake.mn });
  return code.replace(/\bc\.(ci4|co4|oG|w|h)\b/g, (_, k) => `${bake[k]}u`).replace(/\b([VUM]): array<mat4x4<T>>/g, (_, k) => `${k}: array<mat4x4<T>, ${size[k]}>`);
};
/** Nine taps and no tiles: 4 pixels in a row × 4·N outputs an invocation. The four are one load; the two at their sides one each. */
const flatCode = (/** @type {boolean} */ f16, /** @type {number} */ N) => {
  const n = Array.from({ length: N }, (_, i) => i), t = [0, 1, 2, 3], ii = ['x', 'y', 'z', 'w'];
  return `${HDR(f16)}
@group(0) @binding(0) var<storage, read> x: array<mat4x4<T>>;
@group(0) @binding(1) var<storage, read> U: array<mat4x4<T>>;
@group(0) @binding(2) var<storage, read_write> o: array<mat4x4<T>>;
@group(0) @binding(3) var<storage, read> B: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: C;
fn lr(v: vec4<T>) -> vec4<T> { return max(v, v * T(0.1)); }
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let gw = c.w >> 2u; if (g.x >= gw || g.y >= c.h || g.z >= c.oG) { return; }
  let left = select(0u, 1u, g.x > 0u); let right = select(0u, 1u, g.x + 1u < gw); let ml = T(left); let mr = T(right);
  ${n.map((q) => t.map((k) => `var a${q}${k} = B[min(g.z * ${N}u + ${q}u, c.co4 - 1u)];`).join(' ')).join('\n  ')}
  var ui = g.z * c.ci4 * ${9 * N}u;
  for (var i = 0u; i < c.ci4; i++) {
    for (var r = 0u; r < 3u; r++) {
      let y = i32(g.y + r) - 1; let my = T(select(0.0, 1.0, y >= 0 && y < i32(c.h))); let at = (i * c.h + u32(clamp(y, 0, i32(c.h) - 1))) * gw + g.x;
      let v = x[at]; let p0 = lr(x[at - left][3] * (my * ml)); let p1 = lr(v[0] * my); let p2 = lr(v[1] * my); let p3 = lr(v[2] * my); let p4 = lr(v[3] * my); let p5 = lr(x[at + right][0] * (my * mr));
${[0, 1, 2].map((tap) => n.map((q) => `      { let u = U[ui + ${tap * N + q}u]; ${ii.map((s, i) => t.map((k) => `a${q}${k} = fma(vec4<T>(p${k + tap}.${s}), u[${i}], a${q}${k});`).join(' ')).join(' ')} }`).join('\n')).join('\n')}
      ui += ${3 * N}u;
    }
  }
${n.map((q) => `  { let o4 = g.z * ${N}u + ${q}u; if (o4 < c.co4) { let i = (o4 * c.h + g.y) * gw + g.x; let r = mat4x4<T>(${t.map((k) => `a${q}${k}`).join(', ')}); if (c.skip != 0u) { o[i] = r + x[i]; } else { o[i] = r; } } }`).join('\n')}
}`;
};
/** 3×3, each channel by itself: 4 pixels in a row and a vec4 of channels an invocation (three loads a row). */
const dwCode = (/** @type {boolean} */ f16) => `${HDR(f16)}
@group(0) @binding(0) var<storage, read> x: array<mat4x4<T>>;
@group(0) @binding(1) var<storage, read> U: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> o: array<mat4x4<T>>;
@group(0) @binding(3) var<storage, read> B: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: C;
fn lr(v: vec4<T>) -> vec4<T> { return max(v, v * T(0.1)); }
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let gw = c.w >> 2u; if (g.x >= gw || g.y >= c.h || g.z >= c.co4) { return; }
  let left = select(0u, 1u, g.x > 0u); let right = select(0u, 1u, g.x + 1u < gw); let ml = T(left); let mr = T(right);
  let b = B[g.z]; var a0 = b; var a1 = b; var a2 = b; var a3 = b;
  for (var r = 0u; r < 3u; r++) {
    let k = g.z * 9u + r * 3u; let u0 = U[k]; let u1 = U[k + 1u]; let u2 = U[k + 2u];
    let y = i32(g.y + r) - 1; let my = T(select(0.0, 1.0, y >= 0 && y < i32(c.h))); let at = (g.z * c.h + u32(clamp(y, 0, i32(c.h) - 1))) * gw + g.x;
    let v = x[at]; let p0 = lr(x[at - left][3] * (my * ml)); let p1 = lr(v[0] * my); let p2 = lr(v[1] * my); let p3 = lr(v[2] * my); let p4 = lr(v[3] * my); let p5 = lr(x[at + right][0] * (my * mr));
    a0 = fma(p0, u0, a0); a0 = fma(p1, u1, a0); a0 = fma(p2, u2, a0); a1 = fma(p1, u0, a1); a1 = fma(p2, u1, a1); a1 = fma(p3, u2, a1);
    a2 = fma(p2, u0, a2); a2 = fma(p3, u1, a2); a2 = fma(p4, u2, a2); a3 = fma(p3, u0, a3); a3 = fma(p4, u1, a3); a3 = fma(p5, u2, a3);
  }
  let i = (g.z * c.h + g.y) * gw + g.x; let r = mat4x4<T>(a0, a1, a2, a3);
  if (c.skip != 0u) { o[i] = r + x[i]; } else { o[i] = r; }
}`;

// ── a kit: the programs made so far, and the layers made from them ───────────────────────────────────────────────────

const F1 = new Float32Array(1), U1 = new Uint32Array(F1.buffer);   // (one pair for all: a check turns millions of numbers)
/** A number as a half float's bits, to the nearest. @param {number} v */
export function half(v) {
  F1[0] = v;
  const x = U1[0], sign = (x >>> 16) & 32768, e = ((x >> 23) & 255) - 112, m = x & 0x7fffff;
  if (e <= 0) return sign | (e < -10 ? 0 : (m | 0x800000) >> (14 - e));
  const r = (e << 10) + ((m + 0x1000) >> 13);
  return sign | (r >= 31744 ? 31744 : r);
}
export const unhalf = (/** @type {number} */ h) => { const e = (h >> 10) & 31, m = h & 1023, v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15); return h & 32768 ? -v : v; };
/** Numbers as the chip keeps them. @param {ArrayLike<number>} a @param {boolean} f16 */
export const bytesOf = (a, f16) => { if (!f16) return Float32Array.from(a); const o = new Uint16Array(Math.ceil(a.length / 2) * 2); for (let i = 0; i < a.length; i++) o[i] = half(a[i]); return o; };

/** Made-up numbers as the chip keeps them, `size` from end to end: a short run of them over and over, for only their count
 * matters to a time. @param {number} n @param {number} size @param {boolean} f16 */
export function madeUp(n, size, f16) {
  const out = f16 ? new Uint16Array(Math.ceil(n / 2) * 2) : new Float32Array(n), run = Math.min(out.length, 65536);
  let s = 1234567 + n;
  for (let i = 0; i < run; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const v = (s / 4294967296 - 0.5) * size;
    out[i] = f16 ? half(v) : v;
  }
  for (let have = run; have < out.length; have *= 2) out.copyWithin(have, 0, Math.min(have, out.length - have));
  return out;
}

/** @param {GPUDevice} device @param {boolean} f16 */
export function kit(device, f16) {
  const wide = f16 ? 2 : 4, made = /** @type {Map<string, Promise<GPUComputePipeline>>} */ (new Map()), mine = /** @type {{ destroy: () => void }[]} */ ([]);
  const pipe = (/** @type {string} */ key, /** @type {() => string} */ code) => { let p = made.get(key); if (!p) { p = device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: code() }), entryPoint: 'main' } }); made.set(key, p); } return p; };
  let old = /** @type {ReturnType<typeof compileV4Shaders> | null} */ (null);
  const buf = (/** @type {number} */ size, /** @type {ArrayBufferView | null} */ data = null, /** @type {number} */ usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC) => { const b = device.createBuffer({ size: Math.max(32, Math.ceil(size / 16) * 16), usage }); if (data) device.queue.writeBuffer(b, 0, /** @type {any} */ (data)); mine.push(b); return b; };
  /** What a layer's tiles are kept in between its passes: one pair for the kit, as large as the largest asks. */
  let V = /** @type {GPUBuffer | null} */ (null), M = /** @type {GPUBuffer | null} */ (null), vSize = 0, mSize = 0;
  const reserve = (/** @type {number} */ v, /** @type {number} */ m) => { if (v > vSize) V = buf(vSize = v); if (m > mSize) M = buf(mSize = m); };
  const group = (/** @type {GPUComputePipeline} */ p, /** @type {(GPUBindingResource | null)[]} */ r) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: r.flatMap((resource, binding) => (resource ? [{ binding, resource }] : [])) });

  /** How much a layer's tiles ask for, bytes. @param {Layer} l */
  const room = (l) => { if (l.way === 'pw' || l.way === 'dw' || l.way === 'flat') return [0, 0]; const m = l.way === 'f43' ? 4 : 2, P = l.way === 'f43' ? 36 : 16, nG = Math.ceil((Math.ceil(l.w / m) * Math.min(l.rows || 4, Math.ceil(l.h / m))) / 4); return [P * Math.ceil(l.ci / 4) * nG * 16 * wide, l.way === 'now' ? 0 : P * Math.ceil(l.co / 4) * nG * 16 * wide]; };
  /** A layer's passes from `src` to `dst` (each w × h × channels, in the way's own order). `k` null: made-up numbers straight in the packed weights (for time only).
   * @param {Layer} l @param {Weights | null} k @param {GPUBuffer} src @param {GPUBuffer} dst @returns {Promise<Pass[]>} */
  async function layer(l, k, src, dst) {
    const { w, h, ci, co } = l, N = l.N || 1, ci4 = Math.ceil(ci / 4), co4 = Math.ceil(co / 4), oG = Math.ceil(co4 / N), big = l.way === 'f43', P = big ? 36 : 16, m = big ? 4 : 2;
    const tw = Math.ceil(w / m), tall = Math.ceil(h / m), rows = Math.min(l.rows || 4, tall), skip = l.skip ? 1 : 0, passes = /** @type {Pass[]} */ ([]);
    const [v, mm] = room(l); reserve(v, mm);
    const random = (/** @type {number} */ n) => madeUp(n, 0.1 / Math.sqrt(ci * 9), f16);
    const uni = (/** @type {number[][]} */ all) => { const a = 256, u = new Uint32Array(all.length * (a >> 2)); all.forEach((r, i) => u.set(r, i * (a >> 2))); const b = buf(u.byteLength, u, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST); return (/** @type {number} */ i) => ({ buffer: b, offset: i * a, size: 48 }); };
    const bias = k ? bytesOf(Float32Array.from({ length: co4 * 4 }, (_, i) => k.b[i] || 0), f16) : madeUp(co4 * 4, 1, f16), B = buf(co4 * 4 * wide, bias);
    if (l.way === 'dw') {
      const n = co4 * 9 * 4, u = k ? new Float32Array(n) : null;
      if (u && k) for (let o = 0; o < co; o++) for (let q = 0; q < 9; q++) u[((o >> 2) * 9 + q) * 4 + (o & 3)] = k.w[o * 9 + q];
      const p = await pipe('dw', () => dwCode(f16)), U = buf(n * wide, u ? bytesOf(u, f16) : random(n));
      return [[p, group(p, [{ buffer: src }, { buffer: U }, { buffer: dst }, { buffer: B }, uni([[w, h, ci4, co4, 0, 0, 0, 0, 0, skip, 0, 0]])(0)]), Math.ceil(w / 64), Math.ceil(h / 4), co4]];
    }
    if (l.way === 'now') {
      old ||= compileV4Shaders(device, f16, 1056, 48, { archVersion: 2, lumEdge: true });
      const S = await old, n = P * co4 * ci4 * 16, u = k ? bytesOf(winoTransformCpu(k.w, co, ci), f16) : random(n), all = f16 ? new Uint16Array(n + Math.ceil(co4 / 2) * 8) : new Float32Array(n + co4 * 4);
      all.set(/** @type {any} */ (u).subarray(0, n)); all.set(/** @type {any} */ (bias), n);
      const U = buf(all.byteLength, all), valid = buf(16, new Uint32Array([h, w, 0, 0]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), cfg = /** @type {number[][]} */ ([]), per = f16 ? 8 : 4;
      for (let y = 0; y < tall; y += rows) { const t = Math.min(rows, tall - y), nT = tw * t, nU = f16 ? (nT + 1) >> 1 : nT; cfg.push([w, h, ci4, 1, tw, t, y, w, f16 ? nU * 2 : nT, 0, 0, 0], [w, h, ci4, co4, 0, n / per, skip, tw, t, y, w, nU]); }
      const at = uni(cfg), a = /** @type {GPUComputePipeline} */ (S.wIn), b = /** @type {GPUComputePipeline} */ (S.wFusedHwc);
      for (let i = 0; i < cfg.length; i += 2) {
        passes.push([a, group(a, [{ buffer: src }, { buffer: /** @type {GPUBuffer} */ (V) }, at(i)]), Math.ceil(tw / 16), Math.ceil(cfg[i][5] / 4), ci4]);
        passes.push([b, group(b, [{ buffer: /** @type {GPUBuffer} */ (V) }, { buffer: U }, { buffer: src }, { buffer: dst }, at(i + 1), { buffer: valid }]), Math.ceil(cfg[i + 1][11] / 8), 1, Math.ceil(co4 / 8)]);
      }
      return passes;
    }
    const pw = l.way === 'pw', flat = l.way === 'flat', n = (pw ? 1 : flat ? 9 : P) * oG * ci4 * N * 16, data = k ? bytesOf(packWeights(l, k.w), f16) : random(n);
    let U = /** @type {GPUBindingResource} */ ({ buffer: /** @type {any} */ (null) });
    if (l.tex && !flat) {   // [i4 · 4 + ii] across, [(p · oG + og) · N + n] down
      const W = ci4 * 4, H = (pw ? 1 : P) * oG * N, t = device.createTexture({ size: [W, H], format: f16 ? 'rgba16float' : 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }), px = f16 ? new Uint16Array(W * H * 4) : new Float32Array(W * H * 4);
      for (let y = 0; y < H; y++) { const g = (y / N) | 0, q = y - g * N; for (let i = 0; i < ci4; i++) px.set(data.subarray(((g * ci4 + i) * N + q) * 16, ((g * ci4 + i) * N + q) * 16 + 16), (y * W + i * 4) * 4); }
      device.queue.writeTexture({ texture: t }, px, { bytesPerRow: W * 4 * wide }, [W, H]); mine.push(t); U = t.createView();
    } else U = { buffer: buf(n * wide, data) };
    const bake = l.bake && !flat ? { ci4, co4, oG, w, h, vn: pw ? ci4 * h * (w >> 2) : v / (16 * wide), un: n / 16, mn: pw ? co4 * h * (w >> 2) : mm / (16 * wide) } : null;
    const mul = flat ? await pipe(`flat${N}`, () => flatCode(f16, N)) : await pipe(`mul${N}${l.tex ? 't' : ''}${pw ? 'p' : ''}${bake ? Object.values(bake).join('-') : ''}`, () => mulCode(f16, N, !!l.tex, pw, bake));
    if (pw || flat) return [[mul, group(mul, [{ buffer: src }, U, { buffer: dst }, { buffer: B }, uni([[w, h, ci4, co4, 0, 0, 0, 0, oG, skip, 0, 0]])(0)]), Math.ceil(w / 64), Math.ceil(h / 4), oG]];
    const [a, z] = await Promise.all([pipe(`in${P}`, () => inCode(f16, big)), pipe(`out${P}`, () => outCode(f16, big))]), cfg = /** @type {number[][]} */ ([]);
    for (let y = 0; y < tall; y += rows) { const t = Math.min(rows, tall - y); cfg.push([w, h, ci4, co4, tw, y, t, Math.ceil((tw * t) / 4), oG, skip, 0, 0]); }
    const at = uni(cfg), vb = { buffer: /** @type {GPUBuffer} */ (V) }, mb = { buffer: /** @type {GPUBuffer} */ (M) };
    cfg.forEach((c, i) => {
      passes.push([a, group(a, [{ buffer: src }, vb, at(i)]), Math.ceil(tw / 16), Math.ceil(c[6] / 4), ci4]);
      passes.push([mul, group(mul, [vb, U, mb, null, at(i)]), Math.ceil(c[7] / 16), Math.ceil(oG / 4), P]);
      passes.push([z, group(z, [mb, { buffer: src }, { buffer: B }, { buffer: dst }, at(i)]), Math.ceil(tw / 16), Math.ceil(c[6] / 4), co4]);
    });
    return passes;
  }
  /** Lets go of everything made since the last time (the programs stay). */
  const clear = () => { for (const b of mine.splice(0)) b.destroy(); V = M = null; vSize = mSize = 0; };
  return { layer, buf, clear, room, reserve, pipe, wide, f16 };
}
