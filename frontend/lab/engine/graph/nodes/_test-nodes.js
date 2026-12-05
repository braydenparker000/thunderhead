// @ts-check
// Synthetic nodes shaped like the real ones (§1.2), for the graph's own tests and the self-test page: a resident mosaic
// (t.raw, like R1), a node anchored on the CFA's global phase (t.cfa, like R4: made a union of missing tiles at once),
// a neighbourhood of known radius (t.blur, like R5/R6: halo), a block-wise node on globally anchored 960-pixel cells
// made 4 × 4 tiles at a time with a reservation and a fallback tier (t.block, like Starfish), coarser levels (t.proxy,
// resident like L1–L4, each from the one below), the geometry hand-over (t.warp), a pointwise develop whose table depends on the tier (t.develop), a
// picture neighbourhood (t.finish, like D2) and an encoder with a dither hashed on global coordinates (t.output, like
// O1). `wrong` registers deliberate mistakes that seamCheck and the invariants must catch.
import { registerNode } from '../node.js';
import { cpuRun, gpuRun, fmod, fdiv, hash } from './_test-kit.js';
import { sensorOrigin, SCALE, STARFISH_CORE } from '../grid.js';
import { fnv64 } from '../keys.js';

/** @typedef {import('./_test-kit.js').Kernel} Kernel @typedef {import('../node.js').Job} Job */

/** Both implementations of a kernel. @param {string} name @param {Kernel | ((job: Job) => Kernel)} k */
const impl = (name, k) => ({
  cpu: (/** @type {Job} */ job) => cpuRun(job, typeof k === 'function' ? k(job) : k),
  run: (/** @type {Job} */ job) => { const kk = typeof k === 'function' ? k(job) : k; return gpuRun(job, kk, `${name}/${fnv64(kk.wgsl)}`); },
});

/** Registers the chain. @param {{ wrong?: { anchor?: boolean, halo?: boolean, block?: boolean }, cheat?: boolean, reserve?: number, blur?: number, group?: number, producers?: boolean }} [o]
 *  `wrong.anchor`: t.cfa's pattern anchored on the rectangle asked for; `wrong.halo`: t.blur declares one pixel less than it reads;
 *  `wrong.block`: t.block's cells anchored on the rectangle; `cheat`: t.develop takes the table for views (breaks I1);
 *  `reserve`: bytes t.block reserves at `best`; `blur`: t.blur's radius; `producers`: t.block names a producer a tier, as the scene does
 *  (classic1 at preview, classic2 at full: the same pixels here, but keys of their own, so each tier makes its own tiles) */
export function registerTestNodes(o = {}) {
  const R = o.blur ?? 2, w = o.wrong || {};
  registerNode({ id: 't.raw', domain: 'sensor', cache: 'resident', cost: 'C', words: 1, precision: 'u32', held: () => true,
    keyFields: () => ({ decoder: 1 }),
    open: async (source) => ({ width: source.w, height: source.h, phase: source.phase || [0, 0] }),
    ...impl('raw', { wgsl: `fn px(q: vec2i) -> vec4u { return vec4u(u32((q.x * 3 + q.y * 2) & 1023) + (hash(q.x, q.y) & 255u) + 1000u, 0u, 0u, 0u); }`,
      js: ({ x, y }) => ((x * 3 + y * 2) & 1023) + (hash(x, y) & 255) + 1000 }) });
  registerNode({ id: 't.cfa', domain: 'sensor', cache: 'n1', group: o.group ?? 8, cost: 'C', words: 1, precision: 'u32', inputs: () => ['t.raw'],
    keyFields: () => ({ wrong: !!w.anchor }),
    ...impl('cfa', w.anchor
      ? { inputs: ['t.raw'], wgsl: `fn px(q: vec2i) -> vec4u { let a = fmod(q.x - u.rect.x, 6); let b = fmod(q.y - u.rect.y, 6); return vec4u(rd0(q) + u32(fmod(a * 5 + b * 3, 6) * 37), 0u, 0u, 0u); }`,
        js: ({ x, y, job, read }) => read('t.raw', x, y) + fmod(fmod(x - job.rect.x, 6) * 5 + fmod(y - job.rect.y, 6) * 3, 6) * 37 }
      : { inputs: ['t.raw'], wgsl: `fn px(q: vec2i) -> vec4u { let a = fmod(q.x + u.phase.x, 6); let b = fmod(q.y + u.phase.y, 6); return vec4u(rd0(q) + u32(fmod(a * 5 + b * 3, 6) * 37), 0u, 0u, 0u); }`,
        js: ({ x, y, job, read }) => read('t.raw', x, y) + fmod(fmod(x + job.phase[0], 6) * 5 + fmod(y + job.phase[1], 6) * 3, 6) * 37 }) });
  const n = (2 * R + 1) ** 2;
  registerNode({ id: 't.blur', domain: 'sensor', cache: 'n2', halo: w.halo ? R - 1 : R, cost: 'C', words: 1, precision: 'u32', inputs: () => ['t.cfa'],
    keyFields: () => ({ r: R }),
    ...impl('blur', { inputs: ['t.cfa'], params: () => [R, 0, 0, 0],
      wgsl: `fn px(q: vec2i) -> vec4u { var s = 0u; for (var dy = -u.p.x; dy <= u.p.x; dy++) { for (var dx = -u.p.x; dx <= u.p.x; dx++) { s += rd0(q + vec2i(dx, dy)); } } return vec4u(s / ${n}u, 0u, 0u, 0u); }`,
      js: ({ x, y, read }) => { let s = 0; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) s += read('t.cfa', x + dx, y + dy); return Math.floor(s / n); } }) });
  // Starfish's shape: cells of a block's core on the sensor grid, each lifted by the mean of 64 samples in it
  const cellsOf = (/** @type {Job} */ job) => { const [ox, oy] = w.block ? [job.rect.x, job.rect.y] : sensorOrigin(job.phase); return { ox, oy }; };
  registerNode({ id: 't.block', domain: 'sensor', cache: 'n1', group: 4, cost: 'D', words: 1, precision: 'u32', inputs: () => ['t.blur'],
    producer: (tier) => (tier === 'best' ? 'net' : !o.producers ? 'classic' : tier === 'full' ? 'classic2' : 'classic1'), note: 'Loading Starfish', fallback: 'full',
    reserve: (_r, ctx) => (ctx.tier === 'best' ? o.reserve || 0 : 0),
    need: (rect, ctx) => {
      if (ctx.tier !== 'best') return { 't.blur': rect };
      if (w.block) return { 't.blur': rect };   // (the mistake: what the rectangle's own cells read)
      const [ox, oy] = sensorOrigin(/** @type {any} */ (ctx.photo.meta.phase)), c = STARFISH_CORE;
      const x0 = ox + fdiv(rect.x - ox, c) * c, y0 = oy + fdiv(rect.y - oy, c) * c;
      const x1 = ox + (fdiv(rect.x + rect.w - 1 - ox, c) + 1) * c, y1 = oy + (fdiv(rect.y + rect.h - 1 - oy, c) + 1) * c;
      return { 't.blur': { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
    },
    keyFields: () => ({ wrong: !!w.block }),
    ...impl('block', (job) => job.producer !== 'net'
      ? { inputs: ['t.blur'], wgsl: `fn px(q: vec2i) -> vec4u { return vec4u(rd0(q), 0u, 0u, 0u); }`, js: ({ x, y, read }) => read('t.blur', x, y) }
      : { inputs: ['t.blur'], params: (j) => { const c = cellsOf(j); return [c.ox, c.oy, STARFISH_CORE, 0]; },
        wgsl: `fn px(q: vec2i) -> vec4u {
  let c = vec2i(u.p.x + fdiv(q.x - u.p.x, u.p.z) * u.p.z, u.p.y + fdiv(q.y - u.p.y, u.p.z) * u.p.z);
  var s = 0u; for (var j = 0; j < 8; j++) { for (var i = 0; i < 8; i++) { s += rd0(c + vec2i(16 + 120 * i, 16 + 120 * j)); } }
  return vec4u(rd0(q) + ((s / 64u) & 255u), 0u, 0u, 0u); }`,
        prep: () => new Map(),
        js: ({ x, y, read, p }) => {
          const cx = p[0] + fdiv(x - p[0], p[2]) * p[2], cy = p[1] + fdiv(y - p[1], p[2]) * p[2], memo = /** @type {Map<string, number>} */ (/** @type {any} */ (p[4]));
          let m = memo.get(`${cx},${cy}`);
          if (m === undefined) { let s = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) s += read('t.blur', cx + 16 + 120 * i, cy + 16 + 120 * j); memo.set(`${cx},${cy}`, (m = Math.floor(s / 64) & 255)); }
          return read('t.blur', x, y) + m;
        } }) });
  // coarser levels resident, each from the one below (§1.2 L1, L2–4): L1 from L0 by 3, then by 2
  const below = (/** @type {number} */ k) => (k === 1 ? { id: 't.blur', level: 0 } : { id: 't.proxy', level: k - 1 }), by = (/** @type {number} */ k) => SCALE[k] / SCALE[k - 1];
  registerNode({ id: 't.proxy', domain: 'sensor', cache: 'resident', cost: 'B', words: 1, precision: 'u32', inputs: (ctx) => [below(ctx.level)], held: (ctx) => ctx.level === 1,
    need: (rect, ctx) => { const f = by(ctx.level); return { [below(ctx.level).id]: { x: rect.x * f, y: rect.y * f, w: rect.w * f, h: rect.h * f } }; },
    keyFields: () => ({}),
    ...impl('proxy', (job) => { const src = below(job.level).id; return { inputs: [src], params: () => [by(job.level), 0, 0, 0],
      wgsl: `fn px(q: vec2i) -> vec4u { let s = u.p.x; var t = 0u; for (var y = 0; y < s; y++) { for (var x = 0; x < s; x++) { t += rd0(q * s + vec2i(x, y)); } } return vec4u(t / u32(s * s), 0u, 0u, 0u); }`,
      js: ({ x, y, read, p }) => { const s = p[0]; let t = 0; for (let b = 0; b < s; b++) for (let a = 0; a < s; a++) t += read(src, x * s + a, y * s + b); return Math.floor(t / (s * s)); } }; }) });
  registerNode({ id: 't.warp', domain: 'picture', cache: null, cost: 'B', words: 1, precision: 'u32',
    inputs: (ctx) => [ctx.level === 0 ? 't.block' : 't.proxy'], keyFields: () => ({ geometry: 'identity' }),
    ...impl('warp', (job) => { const src = job.level === 0 ? 't.block' : 't.proxy'; return { inputs: [src], wgsl: `fn px(q: vec2i) -> vec4u { return vec4u(rd0(q), 0u, 0u, 0u); }`, js: ({ x, y, read }) => read(src, x, y) }; }) });
  const table = (/** @type {Job} */ job) => (job.tier === 'draft' || job.tier === 'preview' || (o.cheat && job.purpose === 'view') ? 1 : 0);
  registerNode({ id: 't.develop', domain: 'picture', cache: null, cost: 'A', words: 1, precision: 'f32', stage: 'develop', variants: { '*': true }, inputs: () => ['t.warp'],
    keyFields: (edit, ctx) => ({ gain: edit?.gain ?? 0, table: ctx.tier === 'draft' || ctx.tier === 'preview' }),
    ...impl('develop', (job) => ({ inputs: ['t.warp'], params: () => [job.edit?.gain ?? 0, table(job), 0, 0],
      wgsl: `fn px(q: vec2i) -> vec4u { var v = (rd0(q) * u32(64 + u.p.x)) >> 6u; if (u.p.y == 1) { v = (v >> 5u) << 5u; } return vec4u(v, 0u, 0u, 0u); }`,
      js: ({ x, y, read, p }) => { let v = Math.floor((read('t.warp', x, y) * (64 + p[0])) / 64); if (p[1] === 1) v = (v >> 5) << 5; return v; } })) });
  registerNode({ id: 't.finish', domain: 'picture', cache: null, halo: 1, cost: 'B', words: 1, precision: 'f32', inputs: () => ['t.develop'],
    keyFields: (edit) => ({ sharp: edit?.sharp ?? 1 }),
    ...impl('finish', (job) => ({ inputs: ['t.develop'], params: () => [job.edit?.sharp ?? 1, 0, 0, 0],
      wgsl: `fn px(q: vec2i) -> vec4u { let c = i32(rd0(q)); let e = i32(rd0(q + vec2i(1, 0)) + rd0(q - vec2i(1, 0)) + rd0(q + vec2i(0, 1)) + rd0(q - vec2i(0, 1))); return vec4u(u32(clamp(c + u.p.x * (4 * c - e) / 8, 0, 8190)), 0u, 0u, 0u); }`,
      js: ({ x, y, read, p }) => { const c = read('t.develop', x, y), e = read('t.develop', x + 1, y) + read('t.develop', x - 1, y) + read('t.develop', x, y + 1) + read('t.develop', x, y - 1); return Math.min(8190, Math.max(0, c + Math.trunc((p[0] * (4 * c - e)) / 8))); } })) });
  registerNode({ id: 't.output', domain: 'picture', cache: 'picture', cost: 'A', inputs: () => ['t.finish'],
    words: (ctx) => (ctx.output?.depth === 16 ? 2 : 1), precision: (ctx) => (ctx.output?.depth === 16 ? 'rgba16' : 'rgba8'),
    keyFields: (_e, ctx) => ({ depth: ctx.output?.depth ?? 8, dither: ctx.output?.dither ?? true }),
    ...impl('output', (job) => ({ inputs: ['t.finish'], params: () => [job.ctx.output?.depth === 16 ? 16 : 8, job.ctx.output?.dither === false ? 0 : 1, 0, 0],
      wgsl: `fn px(q: vec2i) -> vec4u {
  let v = min(rd0(q), 4095u);
  if (u.p.x == 16) { let h = (v * 65535u + 2047u) / 4095u; return vec4u(h | (h << 16u), h | (65535u << 16u), 0u, 0u); }
  let d = select(2047u, hash(q.x, q.y) % 4095u, u.p.y == 1);
  let b = (v * 255u + d) / 4095u; return vec4u(b | (b << 8u) | (b << 16u) | (255u << 24u), 0u, 0u, 0u); }`,
      js: ({ x, y, read, p }) => {
        const v = Math.min(read('t.finish', x, y), 4095);
        if (p[0] === 16) { const h = Math.floor((v * 65535 + 2047) / 4095); return [(h | (h << 16)) >>> 0, (h | (65535 << 16)) >>> 0]; }
        const d = p[1] === 1 ? hash(x, y) % 4095 : 2047, b = Math.floor((v * 255 + d) / 4095);
        return (b | (b << 8) | (b << 16) | (255 << 24)) >>> 0;
      } })) });
  return ['t.raw', 't.cfa', 't.blur', 't.block', 't.proxy', 't.warp', 't.develop', 't.finish', 't.output'];
}

/** The test chain's sink in the photo's terms. */
export const TEST_SINK = 't.output';
