// @ts-check
// The self-test's speed run (docs/engineering/TRUTH.md, "The phone as the instrument"): what a network costs on this
// phone's graphics chip, measured before one is trained. Three parts, each a stage in a page of its own, no photo:
//   anvil    the shipped network's window layer by layer, one heavy layer split into its passes, then the whole window
//            again and again for a while (a chip that warms slows down, and a photo is a minute of this)
//   ways     what the chip can do at most (sums, reads), then the same layers made several ways (ways.js), each timed
//            and each checked against plain sums, so what half floats lose is a number too
//   designs  untrained networks (shapes.js), each a chain of its real layers made the quickest ways found, against the
//            shipped shape read again and again as the chip warms
// Made-up numbers in, numbers out: nothing of the owner's is read. How work is timed, and never too much of it at once, is
// clock.js's. What is measured so far is handed on after every row (`keep`), so a page that dies tells the most.
import { mid, round, sound, spread, stopwatch, sum, together } from './clock.js';
import { WAYS } from './plan.js';
import { ALL, DESIGNS, dress, headOf, isYard, layerNames, layersOf, PLAIN, shares } from './shapes.js';
import { snap } from './stages.js';
import { bytesOf, kit, madeUp, multiplies, reference, unhalf } from './ways.js';

/** @typedef {import('./ways.js').Pass} Pass @typedef {import('./ways.js').Layer} Layer @typedef {import('./shapes.js').Best} Best
 * @typedef {ReturnType<typeof stopwatch>} Watch @typedef {ReturnType<typeof kit>} Kit
 * @typedef {{ lost: string[], faults: any[] }} Heard stages.js's watch on the chip
 * @typedef {(s: string) => void} Say @typedef {(out: Record<string, any>) => void} Keep
 * @typedef {[number, number]} Cell a layer's side in pixels and its channels */

const plain = (/** @type {unknown} */ e) => String(/** @type {any} */ (e)?.message || e).replace(/[^A-Za-z0-9 .,:;()\[\]\/_=+#<>~-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
/** What the parts measure with (a test gives its own, whose times it knows). */
export const TOOLS = { stopwatch, kit, check, now: () => performance.now() };

// ── the shipped network, layer by layer ──────────────────────────────────────────────────────────────────────────────

/** @param {{ budgetMs: number, soakMs: number, win?: number, wakeMs?: number }} cfg `budgetMs`: the whole part's; the soak ends with it
 * @param {any} g graph/device.js's @param {Heard} gpu @param {Say} say @param {Keep} keep @param {typeof TOOLS} tools */
async function anvilPart(cfg, g, gpu, say, keep, tools) {
  const { fetchApexV4 } = await import('/lab/engine/net-v4-bridge.js'), { createApexV4Runner } = await import('/lab/engine/net-wino-v4.js'), { inspectV4Arch } = await import('/lab/engine/net-delta.js');
  const device = /** @type {GPUDevice} */ (g.device), t0 = performance.now(), W = cfg.win || 1056, px = W * W, out = /** @type {Record<string, any>} */ ({ win: W });
  say('Loading the shipped network…');
  const net = await fetchApexV4(g.f16 ? 'f16' : 'f32');
  if (!net) throw new Error('the weights did not load');
  const sw = tools.stopwatch(device), K = kit(device, g.f16);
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
      const goes = /** @type {import('./clock.js').Told[]} */ ([]);
      for (let i = 0; i < 4; i++) goes.push(await sw.run(layers));
      const least = layers.map((_, i) => Math.min(...goes.map((x) => x.each[i])));
      out.layers = layers.map((_, i) => [label[i] || `layer ${i}`, round(least[i], 2), round(mid(goes.map((x) => x.each[i])), 2)]);
      const pieces = together(layers, spread(least, Math.min(...goes.map((x) => x.all)))), whole = async () => Math.round((await sw.run(pieces)).all), first = [];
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
      let kept = from;
      do {
        soak.push(await whole());
        say(`The shipped network over and over, ${Math.round((performance.now() - from) / 1000)} s of ${Math.round(cfg.soakMs / 1000)}: ${soak[soak.length - 1]} ms a window…`);
        out.lastMs = mid(soak.slice(-5)); out.soakS = Math.round((performance.now() - from) / 1000);
        const step = Math.ceil(soak.length / 120);
        out.windows = soak.length; out.soak = soak.filter((_, i) => i % step === 0);   // (the curve as it goes: a page that dies tells it too)
        if (performance.now() - kept > 3000) { keep(out); kept = performance.now(); }
      } while (performance.now() - from < cfg.soakMs && performance.now() - t0 < cfg.budgetMs && !gpu.lost.length);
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
  let k = vec4<T>(u); let mine = vec4<T>(vec4f((vec4u(g.x) >> vec4u(0u, 3u, 6u, 9u)) & vec4u(63u)) / 64.0);
  ${r.map((i) => `var a${i} = k * T(${i + 1}) + mine;`).join(' ')}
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
/** The most the chip does: sums (G multiply-adds a second) and reads (GB a second, from a set of 16 KB, 256 KB and 8 MB, buffer and
 * texture). Each invocation begins from numbers of its own, and what is read is noise: a chip or its driver may do the same sum once
 * for all, and keeps a texture of zeros in no room at all.
 * @param {GPUDevice} device @param {Kit} K @param {Watch} sw @param {number} wakeMs @param {number} [groups] workgroups a go (fewer in a test) */
async function peaks(device, K, sw, wakeMs, groups = 1024) {
  const out = /** @type {Record<string, any>} */ ({}), o = K.buf(1024 * 4 * K.wide), U = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
  const group = (/** @type {GPUComputePipeline} */ p, /** @type {GPUBindingResource[]} */ r) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: r.map((resource, binding) => ({ binding, resource })) });
  const s = await K.pipe('peak-sum', () => peakCode(K.f16, 'sum')), n = groups * 2, sums = /** @type {Pass} */ ([s, group(s, [{ buffer: o }, { buffer: K.buf(16, new Float32Array([0.5, 0.25, 0.125, 0.0625]), U) }]), n, 1, 1]);
  await sw.wake([sums], wakeMs);
  const rate = (/** @type {number} */ of, /** @type {number} */ ms) => (ms > 0 ? round(of / 1e6 / ms, 1) : null);
  out.gmacs = rate(n * 64 * 256 * 8 * 4, (await sw.time([sums])).ms);
  const most = 8 * 1048576, one = 16 * K.wide, noise = /** @type {any} */ (madeUp(most / K.wide, 1, K.f16)), src = K.buf(most, noise);
  const tex = device.createTexture({ size: [1024, most / one / 256], format: K.f16 ? 'rgba16float' : 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: tex }, noise, { bytesPerRow: 1024 * 4 * K.wide }, [1024, most / one / 256]);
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
/** The ways of a residual layer, that a shape may be made of. */
const OURS = /** @type {const} */ (['f43', 'f23', 'flat']);

/** @param {{ budgetMs: number, cells?: Cell[], wakeMs?: number, aimMs?: number, peakGroups?: number }} cfg
 * @param {any} g @param {Heard} gpu @param {Say} say @param {Keep} keep @param {typeof TOOLS} [tools] */
export async function waysPart(cfg, g, gpu, say, keep, tools = TOOLS) {
  const device = /** @type {GPUDevice} */ (g.device), sw = tools.stopwatch(device), K = tools.kit(device, g.f16), t0 = tools.now(), cells = cfg.cells || CELLS, wakeMs = cfg.wakeMs ?? 1200, aim = cfg.aimMs || 30;
  const best = /** @type {Best} */ ({ ...PLAIN, rows: { ...PLAIN.rows } }), out = /** @type {Record<string, any>} */ ({ best, ways: [] }), made = /** @type {Map<string, any>} */ (new Map());

  /** One layer made one way: checked, timed, a row of the report. Null: it failed, it is wrong, or the time is up.
   * @param {Cell} cell @param {Layer['way']} way @param {Partial<Best>} [cut] @param {boolean} [again] timed anew (what it is off by is known) */
  const one = async ([s, c], way, cut = {}, again = false) => {
    const l = dress({ way, w: s, h: s, ci: c, co: c, skip: true }, way, { ...best, ...cut }), key = JSON.stringify(l), had = made.get(key);
    if (made.has(key) && !(again && had)) return had;
    if (tools.now() - t0 > cfg.budgetMs || gpu.lost.length) { out.cut = 1; return null; }
    const row = /** @type {Record<string, any>} */ ({ way, s, c, ...(l.N ? { N: l.N } : {}), ...(l.tex ? { tex: 1 } : {}), ...(l.rows ? { rows: l.rows } : {}), ...(l.bake ? { bake: 1 } : {}) });
    say(`Way ${out.ways.length + 1}: ${c} channels at ${s} px, ${WAYS[way]}${l.N ? `, ${l.N * 4} outputs at once` : ''}${l.tex ? ', weights in a texture' : ''}…`);
    try {
      await sound(device, async () => {
        const seen = had ? { off: had.off, size: 1, passes: await bare(l) } : await tools.check(device, K, l), passes = seen.passes, from = tools.now();
        row.off = round(seen.off / seen.size, 5);
        const t = await sw.time(passes, { aim, wake: wakeMs / 5 });
        if (!(t.ms > 0)) throw new Error('the clock told no time');
        row.at = round((from + tools.now()) / 2000 - t0 / 1000, 1); row.ms = t.ms; row.mid = t.mid; row.gmacs = round(multiplies(l) / 1e6 / t.ms, 1);
        if ((way === 'f23' || way === 'f43') && !had) {   // to the tiles, the multiply, back
          row.parts = [];
          for (const k of [0, 1, 2]) row.parts.push((await sw.time(passes.filter((_, i) => i % 3 === k), { goes: 2, aim: aim / 2 })).ms);
        }
      });
    } catch (e) { row.err = plain(e); }
    if (!row.err && !(row.off < 0.1)) row.wrong = 1;
    const good = row.err || row.wrong ? null : row;
    K.clear(); out.ways.push(row); keep(out);
    if (!had) made.set(key, good);
    return good;
  };
  /** The layer from made-up numbers to nowhere: only its time is wanted. @param {Layer} l */
  const bare = (l) => { const n = l.w * l.h * Math.ceil(l.ci / 4) * 4; return K.layer(l, null, K.buf(n * K.wide, madeUp(n, 1, K.f16)), K.buf(n * K.wide)); };
  const fine = cells[0], ends = [...new Set([fine, cells[Math.min(3, cells.length - 1)]])], base = /** @type {Map<Cell, number>} */ (new Map());
  /** A way on the fine layer and the coarse one, each by its share of `now`. @param {Layer['way']} way @param {Partial<Best>} [cut] */
  const both = async (way, cut) => { let t = 0; for (const c of ends) { const r = await one(c, way, cut); t += r ? r.ms / (base.get(c) || 1) : Infinity; } return t; };
  const quicker = async () => { best.way = (await both('f43')) < (await both('f23')) ? 'f43' : 'f23'; };   // (as each is cut by now)

  try {
    say('What the chip can do at most…');
    out.peak = await sound(device, () => peaks(device, K, sw, wakeMs, cfg.peakGroups)).catch((e) => ({ err: plain(e) }));
    K.clear(); keep(out);
    // what tells the most comes first, for a run cut short: the shipped way, both Winograds in three passes, no Winograd
    for (const c of ends) { const r = await one(c, 'now'); if (r) base.set(c, r.ms); }
    const first = base.get(fine);
    await quicker();
    const flat2 = await both('flat', { flatN: 2 });
    if (await both('flat', { flatN: 1 }) < flat2) best.flatN = 1;
    // how the multiply is best cut (outputs at once, where the weights lie): one program for both Winograds, tried on the one ahead
    const ahead = best.way;
    let quick = await both(ahead);
    const better = async (/** @type {Partial<Best>} */ cut, /** @type {number} */ by) => { const t = await both(ahead, cut); if (t < quick * by) { quick = t; Object.assign(best, cut); } };
    for (const [N, tex] of /** @type {[1 | 2 | 4, boolean][]} */ ([[2, true], [1, false], [1, true], [4, false]])) await better({ N, tex }, 1);
    // how many rows of tiles go through at a time: each Winograd its own, on each of the two layers (large tiles are few in a
    // row, and what they keep in between is not the size of the small ones'; small ones go on only while more rows help)
    for (const way of /** @type {const} */ (['f43', 'f23'])) {
      const found = /** @type {Best['rows']['f23']} */ ([]);
      for (const c of ends) {
        let ms = (await one(c, way))?.ms ?? Infinity, rows = PLAIN.rows[way][0][2];
        for (const asked of way === 'f43' ? [8, 16, ALL] : [8, 16]) {
          const r = await one(c, way, { rows: { ...best.rows, [way]: [[...c, asked]] } });
          if (r && r.ms < ms * 0.98) { ms = r.ms; rows = asked; } else if (way === 'f23') break;
        }
        found.push([...c, rows]);
      }
      best.rows = { ...best.rows, [way]: found };
    }
    // then the layer's own counts written in (a program a layer: it must be worth it)
    quick = await both(ahead);
    await better({ bake: true }, 0.98);
    await quicker();
    // every layer, each way as it is best cut, one after the other: only these say which way is quickest (`last`), for a row
    // made with another cut is not what a shape would get, and one from minutes ago was made by a cooler chip. No Winograd is
    // tried on the fine layer and the coarse one, and on the rest only if it was the quickest on either
    const per = /** @type {NonNullable<Best['per']>} */ ([]), last = /** @type {Map<Cell, Record<string, any>>} */ (new Map());
    let flat = true;
    for (const c of [...ends, ...cells.filter((x) => !ends.includes(x))]) {
      const got = /** @type {Record<string, any>} */ ({});
      for (const way of /** @type {const} */ (['now', ...OURS])) if (way !== 'flat' || flat) { const r = await one(c, way, {}, true); if (r) got[way] = r; }
      if (out.cut) break;
      for (const r of Object.values(got)) r.last = 1;
      last.set(c, got);
      const least = OURS.filter((w) => got[w]).sort((a, b) => got[a].ms - got[b].ms)[0];
      if (least) per.push([...c, least]);
      if (last.size === ends.length) {
        flat = per.some((p) => p[2] === 'flat');
        const t = (/** @type {'f23' | 'f43'} */ w) => sum(ends.map((e) => { const o = last.get(e) || {}; return o[w] ? o[w].ms / (o.now?.ms || 1) : Infinity; }));
        best.way = t('f43') < t('f23') ? 'f43' : 'f23';
      }
      if (last.size >= ends.length && (new Set(per.map((p) => p[2])).size > 1 || flat)) best.per = [...per];
    }
    for (const c of cells) await one(c, 'pw');
    await one(cells[Math.min(2, cells.length - 1)], 'dw');
    const again = out.cut ? null : await one(fine, 'now', {}, true);   // the first one again: how much the chip slowed as it warmed
    if (first && again) out.drift = round(again.ms / first, 2);
  } finally { out.timed = sw.how(); K.clear(); sw.destroy(); }
  return out;
}

// ── shapes of a network ──────────────────────────────────────────────────────────────────────────────────────────────

/** @param {{ budgetMs: number, best?: Partial<Best> | null, layers?: [string, number, number][], win?: number, only?: string[], wakeMs?: number }} cfg `best`:
 * what `ways` found; `layers`: the shipped network's times from `anvil`, for its head's
 * @param {any} g @param {Heard} gpu @param {Say} say @param {Keep} keep @param {typeof TOOLS} [tools] */
export async function designsPart(cfg, g, gpu, say, keep, tools = TOOLS) {
  const device = /** @type {GPUDevice} */ (g.device), sw = tools.stopwatch(device), K = tools.kit(device, g.f16), t0 = tools.now(), names = cfg.only || Object.keys(DESIGNS);
  const best = /** @type {Best} */ ({ ...PLAIN, ...(cfg.best || {}) }), head = headOf(cfg.layers), rows = /** @type {import('./shapes.js').Row[]} */ ([]), out = /** @type {Record<string, any>} */ ({ best, head, designs: rows });
  /** @param {string} name @param {'now' | 'f23' | 'f43' | 'best'} way */
  const one = async (name, way) => {
    const row = /** @type {import('./shapes.js').Row} */ ({ name, way, at: 0, head: DESIGNS[name].head });
    say(`${name === 'anvil' ? 'The shipped shape' : `Shape "${name}"`}, ${WAYS[way]}…`);
    try {
      await sound(device, async () => {
        const shape = layersOf(name, cfg.win), list = shape.map((l) => dress(l, l.way === 'pw' ? 'pw' : way, best)), need = list.map(K.room);
        const most = Math.max(...list.map((l) => l.w * l.h * Math.ceil(Math.max(l.ci, l.co) / 4) * 4)), a = K.buf(most * K.wide, madeUp(most, 1, K.f16)), b = K.buf(most * K.wide);
        K.reserve(Math.max(...need.map((n) => n[0])), Math.max(...need.map((n) => n[1])));
        const layers = await Promise.all(list.map((l, i) => K.layer(l, null, i % 2 ? b : a, i % 2 ? a : b)));   // (their programs compile side by side)
        await sw.wake(layers[1], cfg.wakeMs ?? 400);
        const from = tools.now(), x = await sw.run(layers), y = await sw.run(layers), least = x.each.map((v, i) => Math.min(v, y.each[i]));
        const pieces = together(layers, spread(least, Math.min(x.all, y.all))), ms = [];
        for (let i = 0; i < 3; i++) ms.push((await sw.run(pieces)).all);
        if (!(Math.min(...ms) > 0)) throw new Error('the clock told no time');
        row.at = round((from + tools.now()) / 2000 - t0 / 1000, 1); row.ms = round(Math.min(...ms), 1); row.mid = round(mid(ms), 1); row.gmul = round(sum(list.map(multiplies)) / 1e9, 2);
        row.by = /** @type {Record<string, number>} */ ({});
        shape.forEach((l, i) => { row.by[l.name] = round((row.by[l.name] || 0) + least[i], 1); });
      });
    } catch (e) { row.err = plain(e); }
    K.clear(); rows.push(row); shares(rows, head); keep(out);
  };
  const up = () => tools.now() - t0 > cfg.budgetMs || gpu.lost.length > 0;
  try {
    const ways = /** @type {('f23' | 'f43' | 'best')[]} */ ([...(best.per?.length ? ['best'] : []), ...(best.way === 'f43' ? ['f43', 'f23'] : ['f23', 'f43'])]), yard = names.includes('anvil');
    // the yardstick, every shape the likeliest way, the yardstick again, then the other ways the same: the chip warms, and a
    // shape is held against what the yardstick took at that moment. Out of time, the yardstick closes what was begun
    if (yard && !up()) await one('anvil', 'now');
    for (const way of ways) {
      for (const name of names) { if (up()) { out.cut = 1; break; } await one(name, way); }
      if (yard && rows.length && !isYard(rows[rows.length - 1]) && !gpu.lost.length) await one('anvil', 'now');
      if (out.cut) break;
    }
    const read = rows.filter((r) => isYard(r) && r.ms);
    if (read.length > 1) out.drift = round(Number(read[read.length - 1].ms) / Number(read[0].ms), 2);
  } finally { out.timed = sw.how(); K.clear(); sw.destroy(); }
  return out;
}

/** One part of the speed run. @param {{ part: 'anvil' | 'ways' | 'designs', budgetMs: number, soakMs?: number } & Record<string, any>} cfg
 * @param {ReturnType<typeof import('./stages.js').watchGpu>} gpu stages.js's watch @param {Say} say
 * @param {Keep} [keep] told what is measured so far, after every row @param {typeof TOOLS} [tools] */
export async function speedStage(cfg, gpu, say, keep = () => {}, tools = TOOLS) {
  const D = await import('/lab/engine/graph/device.js'), t0 = performance.now(), g = await D.acquire(), out = /** @type {Record<string, any>} */ ({ f16: g.f16 ? 1 : 0 });
  const part = cfg.part === 'anvil' ? anvilPart : cfg.part === 'ways' ? waysPart : designsPart, page = globalThis.document;
  const away = () => { if (page?.hidden) out.hidden = 1; };   // (a page behind another is slowed by the browser: its times say little)
  page?.addEventListener('visibilitychange', away); away();
  const told = (/** @type {Record<string, any>} */ more) => Object.assign(out, more, { lost: gpu.lost, faults: gpu.faults.slice(0, 8), all: round((performance.now() - t0) / 1000, 1) });
  try { told(await part(/** @type {any} */ (cfg), g, gpu, say, (more) => keep(told(more)), tools)); }
  catch (e) { told({ err: plain(e) }); } finally { page?.removeEventListener('visibilitychange', away); }
  out.shaders = snap(gpu);
  return { out, crops: [] };
}
