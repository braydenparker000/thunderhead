// @ts-check
// Supercell's passes (net-super.js lays them out). Its layers are the ones the owner's phone was quickest at
// (self-test's speed run, 24 Dec 2026, Mali-G68: selftest/ways.js `f23`, N = 2): Winograd F(2×2, 3×3) in three passes, to
// the tiles, the multiply (4 tiles × 8 outputs an invocation, so a warp shares its weights), and back.
// Every picture in between is kept plane by plane: a vec4 of channels a pixel, rows of `w`, a plane for every four
// channels, no space between rows. Four neighbours are then one load.

/** The scale the network works on, when its file says so (`bend`): x / √(|x| + E), near the square root, so the sensor's
 * noise is about as large in the light as in the dark and half floats keep the shadows' steps. */
export const BEND = 1e-3;

const HDR = (/** @type {boolean} */ f16) => `${f16 ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
struct C { w: u32, h: u32, ci4: u32, co4: u32, tw: u32, ty0: u32, th: u32, nG: u32, oG: u32, skip: u32, vw: u32, vh: u32 }
`;
const r = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);
/** Off the bent scale again. */
const LIGHT = (/** @type {boolean} */ bend) => `fn light(y: vec4f) -> vec4f { return ${bend ? `0.5 * y * (abs(y) + sqrt(y * y + vec4f(${4 * BEND})))` : 'y'}; }`;
/** A site of the window, past its last row and column its last 6 again. */
const IN6 = (/** @type {number} */ win) => `fn in6(i: u32, n: u32) -> u32 { return select(n - 6u + ((i - n) % 6u), i, i < n); }
fn at(x: u32, y: u32) -> u32 { return in6(y, c.vh) * ${win}u + in6(x, c.vw); }`;
/** The colour of each site of the 6 × 6 pattern as a window begins it: red 0, green 1, blue 2. */
export const XTRANS = /** @type {const} */ ([1, 1, 0, 1, 1, 2,  1, 1, 2, 1, 1, 0,  2, 0, 1, 0, 2, 1,  1, 1, 2, 1, 1, 0,  1, 1, 0, 1, 1, 2,  0, 2, 1, 2, 0, 1]);
const LEAKY = 'fn lr(v: vec4<T>) -> vec4<T> { return max(v, v * T(0.1)); }';

/** The sensor's window to the network's 32 channels at a third of its size: the nine sites of a 3 × 3 cell, those that are
 * red in one cell and blue in the next on channels of their own; which kind of cell it is; each site's noise; whether it is
 * burnt out. The order is the training's (and Anvil's, net-wino-v4-wgsl.js `prepCode`). Past the window's last row and
 * column, its last 6 again. @param {boolean} f16 @param {number} win @param {boolean} bend */
export const prepCode = (f16, win, bend) => `${HDR(f16)}
@group(0) @binding(0) var<storage, read> mos: array<T>;
@group(0) @binding(1) var<storage, read> sig: array<T>;
@group(0) @binding(2) var<storage, read> clp: array<T>;
@group(0) @binding(3) var<storage, read_write> o: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: C;
${IN6(win)}
fn put(k: u32, g: vec3u, v: vec4<T>) { o[(k * c.h + g.y) * c.w + g.x] = v; }
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.w || g.y >= c.h) { return; }
  var m: array<T, 9>; var s: array<T, 9>; var b: array<T, 9>;
  for (var i = 0u; i < 9u; i++) {
    let p = at(g.x * 3u + i % 3u, g.y * 3u + i / 3u); b[i] = clp[p];
${bend ? `    let v = f32(mos[p]); let l = max(v, 0.0); let e = l + ${BEND};
    m[i] = T(v * inverseSqrt(abs(v) + ${BEND})); s[i] = T(f32(sig[p]) * (0.5 * l + ${BEND}) * inverseSqrt(e) / e);` : '    m[i] = mos[p]; s[i] = sig[p];'}
  }
  let odd = T(f32((g.x ^ g.y) & 1u)); let even = T(1.0) - odd;
  put(0u, g, vec4<T>(m[0], m[1], m[2] * even, m[2] * odd));
  put(1u, g, vec4<T>(m[3], m[4], m[5] * odd, m[5] * even));
  put(2u, g, vec4<T>(m[6] * odd, m[6] * even, m[7] * even, m[7] * odd));
  put(3u, g, vec4<T>(m[8], odd, s[0], s[1]));
  put(4u, g, vec4<T>(s[2], s[3], s[4], s[5]));
  put(5u, g, vec4<T>(s[6], s[7], s[8], b[0]));
  put(6u, g, vec4<T>(b[1], b[2], b[3], b[4]));
  put(7u, g, vec4<T>(b[5], b[6], b[7], b[8]));
}`;

/** To the tiles: a tile and a vec4 of channels an invocation. Outside the picture there is nothing (as in training).
 * @param {boolean} f16 @param {boolean} leaky whether the layer bends its input first (all but the first and the last do) */
export const inCode = (f16, leaky) => {
  const axis = (/** @type {string[]} */ x) => [`${x[0]} - ${x[2]}`, `${x[1]} + ${x[2]}`, `${x[2]} - ${x[1]}`, `${x[1]} - ${x[3]}`];
  const v = (/** @type {number} */ y, /** @type {number} */ x) => `x[b${y} + ix[${x}]] * (my[${y}] * mx[${x}])`;
  return `${HDR(f16)}
@group(0) @binding(0) var<storage, read> x: array<vec4<T>>;
@group(0) @binding(1) var<storage, read_write> V: array<vec4<T>>;
@group(0) @binding(2) var<uniform> c: C;
${leaky ? LEAKY : 'fn lr(v: vec4<T>) -> vec4<T> { return v; }'}
fn inside(v: i32, n: u32) -> T { return T(select(0.0, 1.0, v >= 0 && v < i32(n))); }
fn hold(v: i32, n: u32) -> u32 { return u32(clamp(v, 0, i32(n) - 1)); }
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.tw || g.y >= c.th || g.z >= c.ci4) { return; }
  let x0 = i32(g.x * 2u) - 1; let y0 = i32((c.ty0 + g.y) * 2u) - 1;
  let at = g.z * c.nG * 4u + g.y * c.tw + g.x; let ps = c.ci4 * c.nG * 4u;
  let ix = array<u32, 4>(${r(4).map((i) => `hold(x0 + ${i}, c.w)`).join(', ')}); let mx = array<T, 4>(${r(4).map((i) => `inside(x0 + ${i}, c.w)`).join(', ')});
  let my = array<T, 4>(${r(4).map((i) => `inside(y0 + ${i}, c.h)`).join(', ')});
  ${r(4).map((y) => `let b${y} = (g.z * c.h + hold(y0 + ${y}, c.h)) * c.w;`).join(' ')}
${r(4).map((y) => `  var r${y}: array<vec4<T>, 4>; { ${r(4).map((i) => `let q${i} = lr(${v(y, i)});`).join(' ')} ${axis(['q0', 'q1', 'q2', 'q3']).map((e, j) => `r${y}[${j}] = ${e};`).join(' ')} }`).join('\n')}
${r(4).map((j) => `  ${axis(r(4).map((y) => `r${y}[${j}]`)).map((e, i) => `V[at + ${i * 4 + j}u * ps] = ${e};`).join(' ')}`).join('\n')}
}`;
};

/** The multiply: 4 tiles × 8 outputs an invocation, each of the 16 points by itself (`g.z`). @param {boolean} f16
 * @param {boolean} [full] whether its sums are kept as full floats (the last layer's: its rounding is seen in the picture) */
export const mulCode = (f16, full = false) => `${HDR(f16)}alias A = ${full ? 'f32' : 'T'};
@group(0) @binding(0) var<storage, read> V: array<mat4x4<T>>;
@group(0) @binding(1) var<storage, read> U: array<mat4x4<T>>;
@group(0) @binding(2) var<storage, read_write> M: array<mat4x4<T>>;
@group(0) @binding(3) var<uniform> c: C;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.nG || g.y >= c.oG) { return; }
  var vi = g.z * c.ci4 * c.nG + g.x; var ui = (g.z * c.oG + g.y) * c.ci4 * 2u;
  ${r(2).map((q) => r(4).map((k) => `var a${q}${k} = vec4<A>(A(0.0));`).join(' ')).join('\n  ')}
  for (var i = 0u; i < c.ci4; i++) {
    let v = V[vi]; ${r(4).map((k) => `let v${k} = vec4<A>(v[${k}]);`).join(' ')}
${r(2).map((q) => `    { let u = U[ui + ${q}u]; ${['x', 'y', 'z', 'w'].map((s, i) => `let u${i} = vec4<A>(u[${i}]); ` + r(4).map((k) => `a${q}${k} = fma(vec4<A>(v${k}.${s}), u${i}, a${q}${k});`).join(' ')).join('\n      ')} }`).join('\n')}
    vi += c.nG; ui += 2u;
  }
${r(2).map((q) => `  { let o4 = g.y * 2u + ${q}u; if (o4 < c.co4) { M[(g.z * c.co4 + o4) * c.nG + g.x] = mat4x4<T>(${r(4).map((k) => `vec4<T>(a${q}${k})`).join(', ')}); } }`).join('\n')}
}`;

/** One tile of one plane back from its 16 points, as four vec4s `p[0..3]` (left to right, top to bottom). @param {string} at @param {string} p @param {string} [n] the numbers it is reckoned in */
const back = (at, p, n = 'T') => `${r(16).map((i) => `let m${i} = vec4<${n}>(M[${at} + ${i}u * ps]);`).join(' ')}
    ${r(4).map((y) => `let r${y} = array<vec4<${n}>, 2>(m${y * 4} + m${y * 4 + 1} + m${y * 4 + 2}, m${y * 4 + 1} - m${y * 4 + 2} - m${y * 4 + 3});`).join(' ')}
    ${r(2).map((j) => `${p}[${j}] = r0[${j}] + r1[${j}] + r2[${j}]; ${p}[${2 + j}] = r1[${j}] - r2[${j}] - r3[${j}];`).join(' ')}`;

/** Back from the tiles to a picture of the same size, the layer's input added (`skip`): a tile and a vec4 an invocation. @param {boolean} f16 */
export const outCode = (f16) => `${HDR(f16)}
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> x: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> B: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> o: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: C;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.tw || g.y >= c.th || g.z >= c.co4) { return; }
  let at = g.z * c.nG * 4u + g.y * c.tw + g.x; let ps = c.co4 * c.nG * 4u;
  var p: array<vec4<T>, 4>;
  { ${back('at', 'p')} }
  let x0 = g.x * 2u; let y0 = (c.ty0 + g.y) * 2u; let b = B[g.z];
  for (var k = 0u; k < 4u; k++) {
    let xx = x0 + (k & 1u); let yy = y0 + (k >> 1u);
    if (xx < c.w && yy < c.h) { let i = (g.z * c.h + yy) * c.w + xx; if (c.skip != 0u) { o[i] = p[k] + b + x[i]; } else { o[i] = p[k] + b; } }
  }
}`;

/** Back from the tiles to a picture twice the size, the finer scale's own picture added: every four channels of the answer
 * are the four pixels of one (PixelShuffle), so four planes of it make one plane there. A tile and one of those an
 * invocation. @param {boolean} f16 */
export const shuffleCode = (f16) => `${HDR(f16)}
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> x: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> B: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> o: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: C;
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.tw || g.y >= c.th || g.z * 4u >= c.co4) { return; }
  let ps = c.co4 * c.nG * 4u; let tile = g.y * c.tw + g.x;
  ${r(4).map((k) => `var p${k}: array<vec4<T>, 4>; { let at = (g.z * 4u + ${k}u) * c.nG * 4u + tile; ${back('at', `p${k}`)} }`).join('\n  ')}
  let b = mat4x4<T>(${r(4).map((k) => `B[g.z * 4u + ${k}u]`).join(', ')});
  let x0 = g.x * 2u; let y0 = (c.ty0 + g.y) * 2u; let W = c.w * 2u; let H = c.h * 2u;
  for (var k = 0u; k < 4u; k++) {
    let xx = x0 + (k & 1u); let yy = y0 + (k >> 1u); if (xx >= c.w || yy >= c.h) { continue; }
    let v = transpose(mat4x4<T>(p0[k] + b[0], p1[k] + b[1], p2[k] + b[2], p3[k] + b[3]));
    for (var s = 0u; s < 4u; s++) { let i = (g.z * H + yy * 2u + (s >> 1u)) * W + xx * 2u + (s & 1u); o[i] = v[s] + x[i]; }
  }
}`;

/** Back from the tiles to the picture itself: 27 channels are the 3 × 3 sites of red, of green and of blue, written where
 * the window keeps them (a whole window a colour), off the bent scale. With `gates` (up to 4) they are only the network's
 * own word: they stay on its scale, in full floats, the gates' planes after the colours', the empty edge of the window
 * too, for the two passes below. @param {boolean} f16 @param {number} win @param {boolean} bend @param {number} [gates] */
export const endCode = (f16, win, bend, gates = 0) => `${HDR(f16)}
@group(0) @binding(0) var<storage, read> M: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> B: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> o: array<${gates ? 'f32' : 'T'}>;
@group(0) @binding(3) var<uniform> c: C;
${gates ? '' : LIGHT(bend)}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.tw || g.y >= c.th || g.z >= c.co4) { return; }
  let at = g.z * c.nG * 4u + g.y * c.tw + g.x; let ps = c.co4 * c.nG * 4u;
  var p: array<vec4f, 4>;
  { ${back('at', 'p', 'f32')} }
  let x0 = g.x * 2u; let y0 = (c.ty0 + g.y) * 2u; let b = vec4f(B[g.z]);
  for (var k = 0u; k < 4u; k++) {
    let v = ${gates ? 'p[k] + b' : 'vec4<T>(light(p[k] + b))'}; let X = (x0 + (k & 1u)) * 3u; let Y = (y0 + (k >> 1u)) * 3u;
    for (var s = 0u; s < 4u; s++) {
      let ch = g.z * 4u + s; let q = ch % 9u; let xx = X + q % 3u; let yy = Y + q / 3u;
      if (ch < ${(3 + gates) * 9}u && ${gates ? 'xx < c.w * 3u && yy < c.h * 3u' : 'xx < c.vw && yy < c.vh'}) { o[(ch / 9u * ${win}u + yy) * ${win}u + xx] = v[s]; }
    }
  }
}`;

/** The measured numbers' own way to the picture, first half: at each site what was measured less what the network says of
 * the colour measured there (nothing where it is burnt out), let through by each of the network's gates.
 * @param {boolean} f16 @param {number} win @param {boolean} bend @param {number} gates */
export const restCode = (f16, win, bend, gates) => `${HDR(f16)}
@group(0) @binding(0) var<storage, read> mos: array<T>;
@group(0) @binding(1) var<storage, read> clp: array<T>;
@group(0) @binding(2) var<storage, read> y: array<f32>;
@group(0) @binding(3) var<storage, read> K: array<mat4x4<T>>;
@group(0) @binding(4) var<storage, read_write> R: array<vec4<T>>;
@group(0) @binding(5) var<uniform> c: C;
const colour = array<u32, 36>(${XTRANS.join(', ')});
${IN6(win)}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.w * 3u || g.y >= c.h * 3u) { return; }
  let p = at(g.x, g.y); let v = f32(mos[p]); let i = g.y * ${win}u + g.x; let one = ${win * win}u;
  let r = (${bend ? `v * inverseSqrt(abs(v) + ${BEND})` : 'v'} - y[colour[(g.y % 6u) * 6u + g.x % 6u] * one + i]) * (1.0 - f32(clp[p]));
  let gate = vec4f(${[0, 1, 2, 3].map((k) => (k < gates ? `y[${3 + k}u * one + i]` : '0.0')).join(', ')}) + vec4f(K[${36 * 25}u][0]);
  R[i] = vec4<T>(r / (1.0 + exp(-gate)));
}`;

/** The second half: that, from the 5 × 5 sites round about (nothing past the window), by a fixed kernel for each of the 36
 * places of the sensor's pattern, added to the network's word; then off the bent scale.
 * @param {boolean} f16 @param {number} win @param {boolean} bend */
export const keepCode = (f16, win, bend) => `${HDR(f16)}
@group(0) @binding(0) var<storage, read> y: array<f32>;
@group(0) @binding(1) var<storage, read> R: array<vec4<T>>;
@group(0) @binding(2) var<storage, read> K: array<mat4x4<T>>;
@group(0) @binding(3) var<storage, read_write> o: array<T>;
@group(0) @binding(4) var<uniform> c: C;
${LIGHT(bend)}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= c.vw || g.y >= c.vh) { return; }
  let W = i32(c.w) * 3; let H = i32(c.h) * 3; let x = i32(g.x); let n = i32(g.y); let one = ${win * win}u; let i = g.y * ${win}u + g.x;
  var k = ((g.y % 6u) * 6u + g.x % 6u) * 25u; var s = vec4<T>(T(0.0));
  for (var a = n - 2; a <= n + 2; a++) {
    if (a >= 0 && a < H) {
      let row = a * ${win};
${r(5).map((q) => `      { let b = x + ${q - 2}; if (b >= 0 && b < W) { s += K[k + ${q}u] * R[row + b]; } }`).join('\n')}
    }
    k += 5u;
  }
  let v = vec4<T>(light(vec4f(y[i], y[i + one], y[i + 2u * one], 0.0) + vec4f(s)));
  o[i] = v.x; o[i + one] = v.y; o[i + 2u * one] = v.z;
}`;

/** To the next scale: the four pixels of each 2 × 2, all their channels, to one of the scale below by a 1 × 1 layer
 * (PixelUnshuffle and a convolution at once, so the unfolded picture is never written). Two pixels of the answer × 8
 * outputs an invocation: four neighbours above, two rows. @param {boolean} f16 */
export const foldCode = (f16) => {
  const sub = [['a[0]', 'a[1]', 'b[0]', 'b[1]'], ['a[2]', 'a[3]', 'b[2]', 'b[3]']];
  return `${HDR(f16)}
@group(0) @binding(0) var<storage, read> x: array<mat4x4<T>>;
@group(0) @binding(1) var<storage, read> U: array<mat4x4<T>>;
@group(0) @binding(2) var<storage, read> B: array<vec4<T>>;
@group(0) @binding(3) var<storage, read_write> o: array<vec4<T>>;
@group(0) @binding(4) var<uniform> c: C;
${LEAKY}
@compute @workgroup_size(16, 4, 1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let y = c.ty0 + g.y; if (g.x * 2u >= c.w || g.y >= c.th || y >= c.h || g.z >= c.oG) { return; }
  let row = c.w >> 1u; let H = c.h * 2u; var ui = g.z * c.ci4 * 8u;
  ${r(2).map((q) => `let b${q} = B[min(g.z * 2u + ${q}u, c.co4 - 1u)]; ${r(2).map((t) => `var s${q}${t} = b${q};`).join(' ')}`).join('\n  ')}
  for (var i = 0u; i < c.ci4; i++) {
    let at = (i * H + y * 2u) * row + g.x; let a = x[at]; let b = x[at + row];
${r(4).map((k) => `    { ${r(2).map((t) => `let v${t} = lr(${sub[t][k]});`).join(' ')} ${r(2).map((q) => `{ let u = U[ui + ${k * 2 + q}u]; ${['x', 'y', 'z', 'w'].map((s, j) => r(2).map((t) => `s${q}${t} = fma(vec4<T>(v${t}.${s}), u[${j}], s${q}${t});`).join(' ')).join(' ')} }`).join(' ')} }`).join('\n')}
    ui += 8u;
  }
${r(2).map((q) => `  { let o4 = g.z * 2u + ${q}u; if (o4 < c.co4) { let i = (o4 * c.h + y) * c.w + g.x * 2u; o[i] = s${q}0; if (g.x * 2u + 1u < c.w) { o[i + 1u] = s${q}1; } } }`).join('\n')}
}`;
};

/** Weights between a network's two ends, a strength of the way from the first to the second. @param {boolean} f16 */
export const blendCode = (f16) => `${f16 ? 'enable f16;\nalias T = f16;' : 'alias T = f32;'}
@group(0) @binding(0) var<storage, read> a: array<vec4<T>>;
@group(0) @binding(1) var<storage, read> b: array<vec4<T>>;
@group(0) @binding(2) var<storage, read_write> o: array<vec4<T>>;
@group(0) @binding(3) var<uniform> k: vec4f;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3u, @builtin(num_workgroups) n: vec3u) {
  let i = g.y * n.x * 64u + g.x;
  if (i < arrayLength(&o)) { o[i] = vec4<T>(mix(vec4f(a[i]), vec4f(b[i]), k.x)); }
}`;
