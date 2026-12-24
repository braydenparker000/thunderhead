// @ts-check
// The self-test's speed run (docs/engineering/TRUTH.md, "The phone as the instrument"): what a network costs on this
// phone's graphics chip, measured before one is trained. Three parts, each a stage in a page of its own, no photo:
//   anvil    the shipped network's window layer by layer, one heavy layer split into its passes, then the whole window
//            again and again for a while (a chip that warms slows down, and a photo is a minute of this)
//   ways     what the chip can do at most (sums, reads), then the same layers made several ways (ways.js), each timed
//            and each checked against plain sums, so what half floats lose is a number too
//   designs  untrained networks, shape by shape, each a chain of its real layers made the quickest ways found
// Times are the chip's own (timestamp queries) where the browser has them, else the page's clock. Made-up numbers in,
// numbers out: nothing of the owner's is read. The chip is never given more than about SUBMIT_MS of work at once (Android
// ends the browser's graphics process when it is held for seconds), what the chip refuses is an error and not a quick
// time (`sound`), and what is measured so far is handed on after every row (`keep`), so a page that dies tells the most.
import { bytesOf, kit, madeUp, multiplies, reference, unhalf } from './ways.js';
import { WAYS } from './plan.js';
import { snap } from './stages.js';

/** @typedef {import('./ways.js').Pass} Pass @typedef {import('./ways.js').Layer} Layer
 * @typedef {ReturnType<typeof stopwatch>} Watch @typedef {ReturnType<typeof kit>} Kit
 * @typedef {{ lost: string[], faults: any[] }} Heard stages.js's watch on the chip
 * @typedef {(s: string) => void} Say @typedef {(out: Record<string, any>) => void} Keep
 * @typedef {[number, number]} Cell a layer's side in pixels and its channels
 * @typedef {{ way: 'f23' | 'f43', N: 1 | 2 | 4, tex: boolean, rows: number, bake: boolean, flatN: 1 | 2, per?: [number, number, 'f23' | 'f43' | 'flat'][] }} Best
 *   how a layer is best made here: the quicker Winograd; the multiply's cut (outputs at once, weights in a texture, rows of
 *   tiles at a time, counts written in); no Winograd's own outputs at once; `per`: the quickest way of each timed layer, where they differ */

/** Shapes to time. `first`: how many times smaller than the picture the finest scale is; `c`: the channels at it and at each
 * half of it; `down`, `mid`, `up`: the layers on the way down, at the bottom, on the way up; `end`: the numbers the last layer
 * makes for a place. `anvil` is the shipped one, the yardstick. The rest move work off the finest scale, where a channel costs
 * four times what it does one step down and where the fewest weights are; `six` begins at the sensor's own 6 × 6 repeat.
 * @type {Record<string, { first: number, c: number[], down: number[], mid: number, up: number[], start: number, end: number }>} */
export const DESIGNS = {
  anvil: { first: 3, c: [64, 96, 160], down: [3, 2], mid: 4, up: [3, 2], start: 32, end: 56 },
  slim: { first: 3, c: [48, 96, 192], down: [1, 2], mid: 5, up: [1, 2], start: 32, end: 56 },
  half: { first: 3, c: [32, 96, 192], down: [1, 2], mid: 5, up: [1, 2], start: 32, end: 28 },
  six: { first: 6, c: [96, 192, 256], down: [2, 2], mid: 4, up: [2, 2], start: 128, end: 108 },
  full: { first: 3, c: [64, 128, 224], down: [1, 3], mid: 6, up: [2, 3], start: 32, end: 56 },
};

/** A shape's layers, in order, on a window `win` pixels wide (its glue left out: the small passes that fold the sensor's
 * pattern in and the picture out). @param {string} name @param {number} [win] @returns {(Layer & { name: string })[]} */
export function layersOf(name, win = 1056) {
  const d = DESIGNS[name], last = d.c.length - 1, out = /** @type {(Layer & { name: string })[]} */ ([]);
  /** @param {string} called @param {number} i the scale @param {number} ci @param {number} co @param {number} [times] @param {Layer['way']} [way] */
  const add = (called, i, ci, co, times = 1, way = 'f23') => {
    const side = win / d.first / 2 ** i;
    for (let k = 0; k < times; k++) out.push({ name: called, way, w: side, h: side, ci, co, skip: ci === co });
  };
  add('start', 0, d.start, d.c[0]);
  for (let i = 0; i < last; i++) {
    add(`down${i + 1}`, i, d.c[i], d.c[i], d.down[i]);
    add('fold', i + 1, d.c[i] * 4, d.c[i + 1], 1, 'pw');
  }
  add('mid', last, d.c[last], d.c[last], d.mid);
  for (let i = last - 1; i >= 0; i--) {
    add('unfold', i + 1, d.c[i + 1], d.c[i] * 4);
    add(`up${i + 1}`, i, d.c[i], d.c[i], d.up[i]);
  }
  add('end', 0, d.c[0], d.end);
  return out;
}

const plain = (/** @type {unknown} */ e) => String(/** @type {any} */ (e)?.message || e).replace(/[^A-Za-z0-9 .,:;()\[\]\/_=+#<>~-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
const mid = (/** @type {number[]} */ a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const sum = (/** @type {number[]} */ a) => a.reduce((t, v) => t + v, 0);
const round = (/** @type {number} */ v, /** @type {number} */ places) => +v.toFixed(places);

// ── the stopwatch ────────────────────────────────────────────────────────────────────────────────────────────────────

/** About the most work the chip is given in one submission, ms. */
export const SUBMIT_MS = 400;

/** A stopwatch on the chip: groups of passes, each group's own ms. @param {GPUDevice} device */
export function stopwatch(device) {
  const MOST = 64, S = GPUBufferUsage, d = /** @type {any} */ (device), has = device.features.has('timestamp-query');
  const set = has ? d.createQuerySet({ type: 'timestamp', count: MOST * 2 }) : null;
  const raw = has ? device.createBuffer({ size: MOST * 16, usage: S.QUERY_RESOLVE | S.COPY_SRC }) : null;
  let chip = has;   // (whether the chip's own clock is believed)

  /** Runs the groups in order, each a submission of its own, one queued behind the one running: the chip never waits on the
   * page and never has more than two to do. By the page's clock each has the chip to itself.
   * @param {Pass[][]} groups at most 64 @returns {Promise<{ each: number[], all: number }>} each group's ms, and from the first's beginning to the last's end */
  async function run(groups) {
    const n = groups.length, t0 = performance.now(), done = /** @type {Promise<void>[]} */ ([]), clock = /** @type {number[]} */ ([]);
    if (n < 1 || n > MOST) throw new Error(`${n} groups cannot be timed at once`);
    let back = /** @type {GPUBuffer | null} */ (null);
    for (let i = 0; i < n; i++) {
      const enc = /** @type {any} */ (device.createCommandEncoder());
      const pass = enc.beginComputePass(chip ? { timestampWrites: { querySet: set, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 } } : {});
      for (const [pipe, bind, x, y, z] of groups[i]) { pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(x, y, z); }
      pass.end();
      if (chip && i === n - 1) {
        back = device.createBuffer({ size: MOST * 16, usage: S.COPY_DST | S.MAP_READ });
        enc.resolveQuerySet(set, 0, n * 2, raw, 0);
        enc.copyBufferToBuffer(raw, 0, back, 0, n * 16);
      }
      const t = performance.now();
      device.queue.submit([enc.finish()]);
      done.push(device.queue.onSubmittedWorkDone());
      if (!chip) { await done[i]; clock.push(performance.now() - t); } else if (i) await done[i - 1];
    }
    await done[n - 1];
    const wall = performance.now() - t0;
    if (!back) return { each: clock, all: sum(clock) };
    await back.mapAsync(GPUMapMode.READ);
    const at = [...new BigUint64Array(back.getMappedRange(), 0, n * 2)];
    back.destroy();
    const all = Number(at[n * 2 - 1] - at[0]) / 1e6;
    if (!(all > 0) && wall > 100) { chip = false; return run(groups); }   // (a chip whose clock stands still: the page's, from here on)
    return { each: groups.map((_, i) => Math.max(0, Number(at[i * 2 + 1] - at[i * 2]) / 1e6)), all: all > 0 ? all : wall };
  }

  /** One list of passes, repeated until it is long enough to time well (the browser tells the chip's clock in steps of
   * 0.1 ms): the best and the middle of a few goes, ms. @param {Pass[]} passes @param {{ goes?: number, aim?: number }} [o] */
  async function time(passes, o = {}) {
    const { goes = 4, aim = 30 } = o, many = (/** @type {number} */ n) => Array.from({ length: n }, () => passes).flat();
    let one = (await run([passes])).each[0];
    if (one < 3) one = (await run([many(16)])).each[0] / 16;
    const n = Math.max(1, Math.min(256, Math.round(aim / Math.max(one, 0.01)))), list = many(n);
    const got = (await run(Array.from({ length: goes }, () => list))).each.map((v) => v / n);
    return { ms: round(Math.min(...got), 3), mid: round(mid(got), 3) };
  }

  /** The chip kept busy for a moment before anything is timed: an idle one runs slowly, and takes a while to wake. @param {Pass[]} passes @param {number} ms */
  async function wake(passes, ms) { const t = performance.now(); while (performance.now() - t < ms) await run([passes, passes, passes]); }

  return { run, time, wake, how: () => (chip ? 'chip' : 'clock'), destroy: () => { set?.destroy(); raw?.destroy(); } };
}

/** Does `f`, and throws what the chip refused meanwhile (a buffer too large, a pass that is not valid): work refused takes
 * no time at all, which must not read as a quick way. @template T @param {GPUDevice} device @param {() => Promise<T>} f @returns {Promise<T>} */
export async function sound(device, f) {
  const kinds = /** @type {const} */ (['validation', 'out-of-memory', 'internal']);
  let out = /** @type {T | undefined} */ (undefined), err = /** @type {unknown} */ (null);
  for (const k of kinds) device.pushErrorScope(k);
  try { out = await f(); } catch (e) { err = e; }
  for (const k of [...kinds].reverse()) {
    const e = await device.popErrorScope().catch(() => null);
    if (e) err ||= new Error(`${k}: ${e.message}`);
  }
  if (err) throw err;
  return /** @type {T} */ (out);
}

/** Layers in order, put together into submissions of no more than about SUBMIT_MS (a longer layer goes alone).
 * @param {Pass[][]} layers @param {number[]} ms what each took @param {number} [most] */
export function together(layers, ms, most = SUBMIT_MS) {
  const out = /** @type {Pass[][]} */ ([]);
  let held = Infinity;
  layers.forEach((passes, i) => {
    if (held + ms[i] > most) { out.push([]); held = 0; }
    out[out.length - 1].push(...passes);
    held += ms[i];
  });
  return out;
}

// ── the shipped network, layer by layer ──────────────────────────────────────────────────────────────────────────────

/** The names of its layers in the order net-wino-v4.js numbers them. @param {any} a inspectV4Arch's answer */
export const layerNames = (a) => ['prep', 'stem', ...Array(a.enc1N).fill('enc1'), 'down1', ...Array(a.enc2N).fill('enc2'), 'down2', ...Array(a.mid3N).fill('mid3'), 'sca', 'sca', 'up2', ...Array(a.dec2N).fill('dec2'), 'up1', ...Array(a.dec1N).fill('dec1'), 'to_up', 'prepSafe', 'head'];

/** @param {{ budgetMs: number, soakMs: number, win?: number, wakeMs?: number }} cfg `budgetMs`: the whole part's; the soak ends with it
 * @param {any} g graph/device.js's @param {Heard} gpu @param {Say} say @param {Keep} keep */
async function anvilPart(cfg, g, gpu, say, keep) {
  const { fetchApexV4 } = await import('/lab/engine/net-v4-bridge.js'), { createApexV4Runner } = await import('/lab/engine/net-wino-v4.js'), { inspectV4Arch } = await import('/lab/engine/net-delta.js');
  const device = /** @type {GPUDevice} */ (g.device), t0 = performance.now(), W = cfg.win || 1056, px = W * W, out = /** @type {Record<string, any>} */ ({ win: W });
  say('Loading the shipped network…');
  const net = await fetchApexV4(g.f16 ? 'f16' : 'f32');
  if (!net) throw new Error('the weights did not load');
  const sw = stopwatch(device), K = kit(device, g.f16);
  let runner = /** @type {Awaited<ReturnType<typeof createApexV4Runner>> | null} */ (null), built = /** @type {ReturnType<NonNullable<typeof runner>['buildPasses']> | null} */ (null);
  try {
    await sound(device, async () => {
      runner = await createApexV4Runner(device, net.manifest, net.weightsBin, { win: W, f16: g.f16 });
      const plane = (/** @type {(i: number) => number} */ of) => K.buf(px * K.wide, bytesOf(Float32Array.from({ length: px }, (_, i) => of(i)), g.f16));
      const io = { mos: plane((i) => 0.2 + 0.1 * Math.sin((i % W) / 31) * Math.cos(i / W / 47)), sig: plane(() => 0.01), clp: plane(() => 0), out: K.buf(3 * px * K.wide), valid: K.buf(16, new Uint32Array([W, W, 0, 0]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) };
      built = runner.buildPasses(io, W, W);
      const all = /** @type {any[]} */ (built.passes), keys = [...new Set(all.map((p) => p[6]))], label = layerNames(inspectV4Arch(net.manifest));
      const layers = keys.map((k) => /** @type {Pass[]} */ (all.filter((p) => p[6] === k).map((p) => p.slice(0, 5))));
      say('Timing the shipped network, layer by layer…');
      await sw.wake(layers[1], cfg.wakeMs ?? 1200);
      const goes = /** @type {number[][]} */ ([]);
      for (let i = 0; i < 4; i++) goes.push((await sw.run(layers)).each);
      const least = layers.map((_, i) => Math.min(...goes.map((x) => x[i])));
      out.layers = layers.map((_, i) => [label[i] || `layer ${i}`, round(least[i], 2), round(mid(goes.map((x) => x[i])), 2)]);
      const pieces = together(layers, least), whole = async () => Math.round((await sw.run(pieces)).all), first = [];
      out.pieces = pieces.length;
      for (let i = 0; i < 5; i++) first.push(await whole());
      out.windowMs = Math.min(...first); out.firstMs = mid(first); keep(out);
      // one fine layer and one coarse one, their two kinds of pass apart (the sums are not a picture's: only the work is the same)
      out.split = [];
      for (const nm of ['enc1', 'mid3']) {
        const p = layers[label.indexOf(nm)], to = p.filter((q) => q[0] === p[0][0]), mul = p.filter((q) => q[0] !== p[0][0]);
        out.split.push([nm, (await sw.time(to)).ms, (await sw.time(mul)).ms, p.length]);
      }
      keep(out);
      // over and over, as an export does it
      const from = performance.now(), soak = /** @type {number[]} */ ([]);
      do {
        soak.push(await whole());
        say(`The shipped network over and over, ${Math.round((performance.now() - from) / 1000)} s of ${Math.round(cfg.soakMs / 1000)}: ${soak[soak.length - 1]} ms a window…`);
        out.lastMs = mid(soak.slice(-5)); out.soakS = Math.round((performance.now() - from) / 1000);
        if (soak.length % 10 === 0) keep(out);
      } while (performance.now() - from < cfg.soakMs && performance.now() - t0 < cfg.budgetMs && !gpu.lost.length);
      const step = Math.ceil(soak.length / 120);
      out.windows = soak.length; out.soak = soak.filter((_, i) => i % step === 0);
    });
  } catch (e) { out.err = plain(e); } finally {
    /** @type {any} */ (built)?.destroy(); /** @type {any} */ (runner)?.destroy();
    out.timed = sw.how(); K.clear(); sw.destroy();
  }
  return out;
}

// ── what the chip can do ─────────────────────────────────────────────────────────────────────────────────────────────

const peakCode = (/** @type {boolean} */ f16, /** @type {'sum' | 'buf' | 'tex'} */ kind) => {
  const r = [0, 1, 2, 3, 4, 5, 6, 7], head = f16 ? 'enable f16;\nalias T = f16;' : 'alias T = f32;';
  if (kind === 'sum') return `${head}
@group(0) @binding(0) var<storage, read_write> o: array<vec4<T>>; @group(0) @binding(1) var<uniform> u: vec4f;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = vec4<T>(u); ${r.map((i) => `var a${i} = k * T(${i + 1});`).join(' ')}
  for (var i = 0u; i < 256u; i++) { ${r.map((i) => `a${i} = fma(a${i}, k, k.wxyz);`).join(' ')} }
  o[g.x & 1023u] = ${r.map((i) => `a${i}`).join(' + ')};
}`;
  return `${head}
@group(0) @binding(0) var<storage, read_write> o: array<vec4<T>>; @group(0) @binding(1) var<uniform> u: vec4u;
@group(0) @binding(2) var${kind === 'buf' ? '<storage, read> s: array<mat4x4<T>>' : ' s: texture_2d<f32>'};
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) {
  var a = vec4<T>(T(0.0)); var i = g.x * 256u;
  for (var n = 0u; n < 256u; n++) { let j = i & u.x; ${kind === 'buf' ? 'let v = s[j]; a += v[0] + v[1] + v[2] + v[3];' : 'let x = (j & 255u) * 4u; let y = j >> 8u; a += vec4<T>(textureLoad(s, vec2u(x, y), 0) + textureLoad(s, vec2u(x + 1u, y), 0) + textureLoad(s, vec2u(x + 2u, y), 0) + textureLoad(s, vec2u(x + 3u, y), 0));'} i++; }
  o[g.x & 1023u] = a;
}`;
};
/** The most the chip does: sums (G multiply-adds a second) and reads (GB a second, from a set of 16 KB, 256 KB and 8 MB, buffer and texture).
 * @param {GPUDevice} device @param {Kit} K @param {Watch} sw @param {number} wakeMs @param {number} [groups] workgroups a go (fewer in a test) */
async function peaks(device, K, sw, wakeMs, groups = 1024) {
  const out = /** @type {Record<string, any>} */ ({}), o = K.buf(1024 * 4 * K.wide), U = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
  const group = (/** @type {GPUComputePipeline} */ p, /** @type {GPUBindingResource[]} */ r) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: r.map((resource, binding) => ({ binding, resource })) });
  const s = await K.pipe('peak-sum', () => peakCode(K.f16, 'sum')), n = groups * 2, sums = /** @type {Pass} */ ([s, group(s, [{ buffer: o }, { buffer: K.buf(16, new Float32Array([0.5, 0.25, 0.125, 0.0625]), U) }]), n, 1, 1]);
  await sw.wake([sums], wakeMs);
  const rate = (/** @type {number} */ of, /** @type {number} */ ms) => (ms > 0 ? round(of / 1e6 / ms, 1) : null);
  out.gmacs = rate(n * 64 * 256 * 8 * 4, (await sw.time([sums])).ms);
  const most = 8 * 1048576, one = 16 * K.wide, src = K.buf(most, new Uint32Array(most / 4));
  const tex = device.createTexture({ size: [1024, most / one / 256], format: K.f16 ? 'rgba16float' : 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  try {
    for (const kind of /** @type {const} */ (['buf', 'tex'])) {
      const p = await K.pipe(`peak-${kind}`, () => peakCode(K.f16, kind));
      out[kind] = [];
      for (const size of [16384, 262144, most]) {
        const set = { buffer: K.buf(16, new Uint32Array([size / one - 1, 0, 0, 0]), U) };
        const ms = (await sw.time([[p, group(p, [{ buffer: o }, set, kind === 'buf' ? { buffer: src } : tex.createView()]), groups, 1, 1]])).ms;
        out[kind].push(rate(groups * 64 * 256 * one, ms));
      }
    }
  } finally { tex.destroy(); }
  return out;
}

// ── the ways of a layer ──────────────────────────────────────────────────────────────────────────────────────────────

/** A made-up picture's number at a pixel's channel, 0 to 4095, no two neighbours alike. */
const dust = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ c) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(c, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 20;
};
/** Those numbers as the layer sees them, -1 to 1 (each exact as a half float, so what a way loses is its own doing). */
const LEVELS = Float32Array.from({ length: 4096 }, (_, i) => i / 2048 - 1);

/** A layer made once with real weights and held against plain sums at two corners: the most it is off by, and the middle size of what it gives.
 * @param {GPUDevice} device @param {Kit} K @param {Layer} l */
export async function check(device, K, l) {
  let s = 20261224;
  const rnd = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  const n = l.co * (l.way === 'dw' ? 9 : l.way === 'pw' ? l.ci : l.ci * 9), gain = 2.4 / Math.sqrt(n / l.co), ci4 = Math.ceil(l.ci / 4), co4 = Math.ceil(l.co / 4);
  const w = { w: Float32Array.from({ length: n }, () => rnd() * gain), b: Float32Array.from({ length: l.co }, () => rnd() * 0.1) };
  // where a pixel's channel lies: `now` keeps a pixel's channels together, the rest a picture for every four channels
  const across = l.way === 'now' ? (/** @type {number} */ c4) => c4 * 4 : () => 4, down = (/** @type {number} */ c4) => across(c4) * l.w, deep = l.way === 'now' ? 4 : l.w * l.h * 4;
  const levels = bytesOf(LEVELS, K.f16), all = K.f16 ? new Uint16Array(l.w * l.h * ci4 * 4) : new Float32Array(l.w * l.h * ci4 * 4);
  for (let c = 0; c < l.ci; c++) {
    const step = across(ci4), from = (c >> 2) * deep + (c & 3);
    for (let y = 0; y < l.h; y++) for (let x = 0, i = from + y * down(ci4); x < l.w; x++, i += step) all[i] = levels[dust(x, y, c)];
  }
  const src = K.buf(all.byteLength, all), dst = K.buf(l.w * l.h * co4 * 4 * K.wide), passes = await K.layer(l, w, src, dst);
  const back = device.createBuffer({ size: dst.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = device.createCommandEncoder(), pass = enc.beginComputePass();
  for (const [pipe, bind, x, y, z] of passes) { pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(x, y, z); }
  pass.end();
  enc.copyBufferToBuffer(dst, 0, back, 0, dst.size);
  device.queue.submit([enc.finish()]);
  await back.mapAsync(GPUMapMode.READ);
  const raw = back.getMappedRange(), got = K.f16 ? new Uint16Array(raw) : new Float32Array(raw), P = 8, X = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ c) => LEVELS[dust(x, y, c)];
  let off = 0, sq = 0, m = 0;
  for (const [x0, y0] of [[0, 0], [l.w - P, l.h - P]]) {
    const ref = reference(l, w, X, x0, y0, P);
    for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) for (let c = 0; c < l.co; c++) {
      const r = ref[(y * P + x) * l.co + c], v = got[(c >> 2) * deep + (c & 3) + (y0 + y) * down(co4) + (x0 + x) * across(co4)], d = Math.abs((K.f16 ? unhalf(v) : v) - r);
      off = Math.max(off, Number.isFinite(d) ? d : Infinity); sq += r * r; m++;
    }
  }
  back.destroy();
  return { off, size: Math.sqrt(sq / m), passes };
}

/** The layers each way is timed on: a fine one, two in the middle, two coarse. @type {Cell[]} */
const CELLS = [[352, 64], [176, 96], [176, 128], [88, 160], [88, 256]];
/** How a layer is made until something quicker is found. @type {Best} */
const PLAIN = { way: 'f23', N: 2, tex: false, rows: 4, bake: false, flatN: 2 };

/** A layer made one way (`best`: a 3×3 one the way that was quickest on the timed layer most like it), as the multiply is
 * best cut here. @param {Layer} l @param {'now' | 'f23' | 'f43' | 'flat' | 'pw' | 'dw' | 'best'} way @param {Best} best @returns {Layer} */
export function dress(l, way, best) {
  if (way === 'best') {
    const far = (/** @type {[number, number, any]} */ [s, c]) => Math.abs(Math.log(l.w / s)) + Math.abs(Math.log(Math.sqrt(l.ci * l.co) / c));
    way = best.per?.length ? [...best.per].sort((a, b) => far(a) - far(b))[0][2] : best.way;
  }
  if (way === 'now' || way === 'dw') return { ...l, way };
  if (way === 'flat') return { ...l, way, N: best.flatN };
  const cut = { N: best.N, tex: best.tex, bake: best.bake };
  return way === 'pw' ? { ...l, way, ...cut } : { ...l, way, ...cut, rows: way === 'f43' ? Math.max(2, best.rows >> 1) : best.rows };
}

/** @param {{ budgetMs: number, cells?: Cell[], wakeMs?: number, aimMs?: number, peakGroups?: number }} cfg
 * @param {any} g @param {Heard} gpu @param {Say} say @param {Keep} keep */
async function waysPart(cfg, g, gpu, say, keep) {
  const device = /** @type {GPUDevice} */ (g.device), sw = stopwatch(device), K = kit(device, g.f16), t0 = performance.now(), cells = cfg.cells || CELLS, wakeMs = cfg.wakeMs ?? 1200, aim = cfg.aimMs || 30;
  const best = /** @type {Best} */ ({ ...PLAIN }), out = /** @type {Record<string, any>} */ ({ best, ways: [] }), made = /** @type {Map<string, any>} */ (new Map());

  /** One layer made one way: checked, timed, a row of the report. Null: it failed, it is wrong, or the time is up. @param {Cell} cell @param {Layer['way']} way @param {Partial<Best>} [cut] @param {boolean} [again] */
  const one = async ([s, c], way, cut = {}, again = false) => {
    const l = dress({ way, w: s, h: s, ci: c, co: c, skip: true }, way, { ...best, ...cut }), key = JSON.stringify(l);
    if (!again && made.has(key)) return made.get(key);
    if (performance.now() - t0 > cfg.budgetMs || gpu.lost.length) { out.cut = 1; return null; }
    const row = /** @type {Record<string, any>} */ ({ way, s, c, ...(l.N ? { N: l.N } : {}), ...(l.tex ? { tex: 1 } : {}), ...(l.rows ? { rows: l.rows } : {}), ...(l.bake ? { bake: 1 } : {}) });
    say(`Way ${out.ways.length + 1}: ${c} channels at ${s} px, ${WAYS[way]}${l.N ? `, ${l.N * 4} outputs at once` : ''}${l.tex ? ', weights in a texture' : ''}…`);
    try {
      await sound(device, async () => {
        const { off, size, passes } = await check(device, K, l);
        row.off = round(off / size, 5);
        await sw.wake(passes, wakeMs / 5);
        const t = await sw.time(passes, { aim });
        row.ms = t.ms; row.mid = t.mid; row.gmacs = t.ms > 0 ? round(multiplies(l) / 1e6 / t.ms, 1) : null;
        if (way === 'f23' || way === 'f43') {   // to the tiles, the multiply, back
          row.parts = [];
          for (const k of [0, 1, 2]) row.parts.push((await sw.time(passes.filter((_, i) => i % 3 === k), { goes: 2, aim: aim / 2 })).ms);
        }
      });
    } catch (e) { row.err = plain(e); }
    if (!row.err && !(row.off < 0.1)) row.wrong = 1;
    const good = row.err || row.wrong ? null : row;
    K.clear(); out.ways.push(row); keep(out);
    if (!again) made.set(key, good);
    return good;
  };
  const fine = cells[0], coarse = cells[Math.min(3, cells.length - 1)], ends = [...new Set([fine, coarse])], base = /** @type {Map<Cell, number>} */ (new Map());
  /** A way on the fine layer and the coarse one, each by its share of `now`. @param {Layer['way']} way @param {Partial<Best>} [cut] */
  const both = async (way, cut) => { let t = 0; for (const c of ends) { const r = await one(c, way, cut); t += r ? r.ms / (base.get(c) || 1) : Infinity; } return t; };

  try {
    say('What the chip can do at most…');
    out.peak = await sound(device, () => peaks(device, K, sw, wakeMs, cfg.peakGroups)).catch((e) => ({ err: plain(e) }));
    K.clear(); keep(out);
    // what tells the most comes first, for a run cut short: the shipped way, both Winograds in three passes, no Winograd
    for (const c of ends) { const r = await one(c, 'now'); if (r) base.set(c, r.ms); }
    const first = base.get(fine);
    let quick = await both('f23');
    await both('f43');
    const flat2 = await both('flat', { flatN: 2 });
    if (await both('flat', { flatN: 1 }) < flat2) best.flatN = 1;
    // how the multiply is best cut (outputs at once, where the weights lie), then how many rows of tiles go through at a
    // time, then with the layer's own counts written in (a program a layer: it must be worth it)
    const better = async (/** @type {Partial<Best>} */ cut, /** @type {number} */ by) => { const t = await both('f23', cut); if (t < quick * by) { quick = t; Object.assign(best, cut); } };
    for (const N of /** @type {const} */ ([2, 1, 4])) for (const tex of [false, true]) if (N !== PLAIN.N || tex !== PLAIN.tex) await better({ N, tex }, 1);
    for (const rows of [8, 2, 16]) await better({ rows }, 0.98);
    await better({ bake: true }, 0.98);
    const big = await both('f43');
    if (big < quick) best.way = 'f43';
    // every layer, each way as it is best cut; no Winograd where it was the quickest on one of the two
    const least = (/** @type {Cell} */ c, /** @type {string[]} */ of) => out.ways.filter((/** @type {any} */ r) => r.s === c[0] && r.c === c[1] && !r.err && !r.wrong && of.includes(r.way)).sort((/** @type {any} */ a, /** @type {any} */ b) => a.ms - b.ms)[0];
    const ours = ['f23', 'f43', 'flat'], flat = ends.some((c) => least(c, ours)?.way === 'flat');
    for (const c of cells) for (const way of /** @type {Layer['way'][]} */ (['now', 'f43', 'f23', ...(flat ? ['flat'] : [])])) await one(c, way);
    const per = /** @type {NonNullable<Best['per']>} */ (cells.flatMap((c) => { const r = least(c, ours); return r ? [[c[0], c[1], r.way]] : []; }));
    if (new Set(per.map((p) => p[2])).size > 1 || per.some((p) => p[2] === 'flat')) best.per = per;
    for (const c of cells) for (const way of /** @type {const} */ (['pw', 'dw'])) await one(c, way);
    const again = await one(fine, 'now', {}, true);   // the first one again: how much the chip slowed as it warmed
    if (first && again) out.drift = round(again.ms / first, 2);
  } finally { out.timed = sw.how(); K.clear(); sw.destroy(); }
  return out;
}

// ── shapes of a network ──────────────────────────────────────────────────────────────────────────────────────────────

/** @param {{ budgetMs: number, best?: Partial<Best> | null, win?: number, only?: string[], wakeMs?: number }} cfg `best`: what `ways` found
 * @param {any} g @param {Heard} gpu @param {Say} say @param {Keep} keep */
async function designsPart(cfg, g, gpu, say, keep) {
  const device = /** @type {GPUDevice} */ (g.device), sw = stopwatch(device), K = kit(device, g.f16), t0 = performance.now(), names = cfg.only || Object.keys(DESIGNS);
  const best = /** @type {Best} */ ({ ...PLAIN, ...(cfg.best || {}) }), out = /** @type {Record<string, any>} */ ({ best, designs: [] });
  /** @param {string} name @param {'now' | 'f23' | 'f43' | 'best'} way */
  const one = async (name, way) => {
    const row = /** @type {Record<string, any>} */ ({ name, way });
    say(`${name === 'anvil' ? 'The shipped shape' : `Shape "${name}"`}, ${WAYS[way]}…`);
    try {
      await sound(device, async () => {
        const shape = layersOf(name, cfg.win), list = shape.map((l) => dress(l, l.way === 'pw' ? 'pw' : way, best)), need = list.map(K.room);
        const most = Math.max(...list.map((l) => l.w * l.h * Math.ceil(Math.max(l.ci, l.co) / 4) * 4)), a = K.buf(most * K.wide, madeUp(most, 1, K.f16)), b = K.buf(most * K.wide);
        K.reserve(Math.max(...need.map((n) => n[0])), Math.max(...need.map((n) => n[1])));
        const layers = await Promise.all(list.map((l, i) => K.layer(l, null, i % 2 ? b : a, i % 2 ? a : b)));   // (their programs compile side by side)
        await sw.wake(layers[1], cfg.wakeMs ?? 400);
        const x = (await sw.run(layers)).each, y = (await sw.run(layers)).each, least = x.map((v, i) => Math.min(v, y[i]));
        const pieces = together(layers, least), ms = [];
        for (let i = 0; i < 4; i++) ms.push((await sw.run(pieces)).all);
        row.ms = round(Math.min(...ms), 1); row.mid = round(mid(ms), 1); row.gmul = round(sum(list.map(multiplies)) / 1e9, 2);
        row.by = /** @type {Record<string, number>} */ ({});
        shape.forEach((l, i) => { row.by[l.name] = round((row.by[l.name] || 0) + least[i], 1); });
      });
    } catch (e) { row.err = plain(e); }
    K.clear();
    return row;
  };
  try {
    const ways = /** @type {('f23' | 'f43' | 'best')[]} */ ([...(best.per?.length ? ['best'] : []), ...(best.way === 'f43' ? ['f43', 'f23'] : ['f23', 'f43'])]);
    // the yardstick, then every shape the likeliest way, then the others, then the yardstick again (the chip warms)
    const todo = /** @type {[string, 'now' | 'f23' | 'f43' | 'best'][]} */ ([...(names.includes('anvil') ? [['anvil', 'now']] : []), ...ways.flatMap((w) => names.map((n) => [n, w]))]);
    for (const [name, way] of todo) {
      if (performance.now() - t0 > cfg.budgetMs || gpu.lost.length) { out.cut = 1; break; }
      out.designs.push(await one(name, way)); keep(out);
    }
    const first = out.designs[0];
    if (first?.way === 'now' && first.ms && !out.cut) { const last = await one('anvil', 'now'); if (last.ms) out.drift = round(last.ms / first.ms, 2); }
  } finally { out.timed = sw.how(); K.clear(); sw.destroy(); }
  return out;
}

/** One part of the speed run. @param {{ part: 'anvil' | 'ways' | 'designs', budgetMs: number, soakMs?: number } & Record<string, any>} cfg
 * @param {ReturnType<typeof import('./stages.js').watchGpu>} gpu stages.js's watch @param {Say} say
 * @param {Keep} [keep] told what is measured so far, after every row */
export async function speedStage(cfg, gpu, say, keep = () => {}) {
  const D = await import('/lab/engine/graph/device.js'), t0 = performance.now(), g = await D.acquire(), out = /** @type {Record<string, any>} */ ({ f16: g.f16 ? 1 : 0 });
  const part = cfg.part === 'anvil' ? anvilPart : cfg.part === 'ways' ? waysPart : designsPart, page = globalThis.document;
  const away = () => { if (page?.hidden) out.hidden = 1; };   // (a page behind another is slowed by the browser: its times say little)
  page?.addEventListener('visibilitychange', away); away();
  const told = (/** @type {Record<string, any>} */ more) => Object.assign(out, more, { lost: gpu.lost, faults: gpu.faults.slice(0, 8), all: round((performance.now() - t0) / 1000, 1) });
  try { told(await part(/** @type {any} */ (cfg), g, gpu, say, (more) => keep(told(more)))); }
  catch (e) { told({ err: plain(e) }); } finally { page?.removeEventListener('visibilitychange', away); }
  out.shaders = snap(gpu);
  return { out, crops: [] };
}
