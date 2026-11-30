// @ts-check
// The sensor's colours for the screen at 100 %, kept a tile at a time (full.js). What the demosaic or the network
// makes of a sensor pixel depends only on the mosaic, the shot's white balance and the lens's fringe table (fixed for
// a photo), the retouch spots, the highlight rebuild, which of the two made it and, for the network, the Noise dial:
// never on the rectangle it was asked for (measured on the known photo: a rectangle at any offset, even off the
// pattern's period, gives the same values to the last bit as the whole sensor, both ways). So a screenful is laid
// together from tiles on a fixed grid of the sensor, and a pan, or a pan back, makes only the tiles it has not got;
// an edit of tone or colour makes none. The grid's tiles are a whole number of the pattern's 6 × 6 periods, so a tile
// starts on the pattern where every other does (and the network's windows on its `lead`, whatever the tile).
//
// The tiles live in one buffer of slots (a storage binding of its own; Mali's limit is 128 MB or more), the least
// recently used given up for a new one, never more than `budget` bytes, decided when the view is made (gpu-memory.js:
// the phone's memory, and what is free under the editor's budget then). A tile is made as part of the smallest set of
// rectangles that holds the missing ones (the maker's own pass over a rectangle costs less than over its tiles one
// by one: its margins are made once), its values scattered to their slots, and a rectangle gathered from the slots
// back into the maker's result buffer, where noise reduction, sharpening and the layout read it as before.
import { memory } from './gpu-memory.js';

/** A tile's side in sensor pixels: 16 of the pattern's periods. Small, so a screen's rectangle is made with little
 * more than itself round it (13 % more pixels on average at a phone's 100 %), and a pan makes a thin strip. */
export const T = 96;
const PX = 8;   // bytes a pixel: two u32, as demosaic.js writes them
const MB = 1 << 20;
/** The most a view's tiles may hold: `?tiles=` (MB, the checks' way to hold a small one), else by the phone's memory
 * (navigator.deviceMemory: 4 or 8 on these phones), as gpu-memory.js sets the editor's budget. About a screen and a
 * half at 100 % on a 4 GB phone, several on an 8 GB one. */
export function tileBudget() {
  const asked = Number(new URLSearchParams(globalThis.location?.search || '').get('tiles'));
  if (asked > 0) return asked * MB;
  const ram = /** @type {any} */ (globalThis.navigator)?.deviceMemory || 4;
  return (ram >= 8 ? 96 : ram >= 4 ? 32 : 16) * MB;
}
/** Slots a sensor rectangle of rw × rh needs at most, wherever it lies on the grid. @param {number} rw @param {number} rh */
export const tilesFor = (rw, rh) => (Math.ceil(rw / T) + 1) * (Math.ceil(rh / T) + 1);

const code = (/** @type {boolean} */ gather) => /* wgsl */ `
struct C { r: vec4i,    // the rectangle: its first sensor pixel (x, y), width, height
           g: vec4i };  // the first tile it touches (column, row), how many columns its tiles take, the tile's side
@group(0) @binding(0) var<uniform> c: C;
@group(0) @binding(1) var<storage, read> table: array<u32>;   // each of its tiles' slot, row by row
@group(0) @binding(2) var<storage, ${gather ? 'read' : 'read_write'}> pool: array<vec2u>;
@group(0) @binding(3) var<storage, ${gather ? 'read_write' : 'read'}> rect: array<vec2u>;   // the rectangle, its width a row
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (i32(id.x) >= c.r.z || i32(id.y) >= c.r.w) { return; }
  let s = c.r.xy + vec2i(id.xy); let t = s / c.g.w; let o = s - t * c.g.w;
  let at = table[u32((t.y - c.g.y) * c.g.z + t.x - c.g.x)] * u32(c.g.w * c.g.w) + u32(o.y * c.g.w + o.x);
  let i = id.y * u32(c.r.z) + id.x;
  ${gather ? 'rect[i] = pool[at];' : 'pool[at] = rect[i];'}
}`;
const made = /** @type {WeakMap<GPUDevice, Promise<GPUComputePipeline[]>>} */ (new WeakMap());
/** The two passes (gather, scatter), compiled once for a device. @param {GPUDevice} device */
export function tilePipes(device) {
  let p = made.get(device);
  if (!p) { p = Promise.all([true, false].map((g) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: code(g) }), entryPoint: 'main' } }))); made.set(device, p); }
  return p;
}

/** A short name for what a tile's values were made from (FNV-1a over the numbers): the maker and its settings, and the
 * retouch spots. @param {string} maker 'classic', 'faster' or 'network' @param {number[]} settings @param {Float32Array | null | undefined} spots */
export function inputsOf(maker, settings, spots) {
  let h = 0x811c9dc5;
  const mix = (/** @type {number} */ v) => { h ^= v; h = Math.imul(h, 0x01000193) >>> 0; };
  if (spots) { const u = new Uint32Array(spots.buffer, spots.byteOffset, spots.length); for (let i = 0; i < u.length; i++) mix(u[i]); }
  return `${maker}|${settings.join(',')}|${spots ? spots.length : 0}:${h.toString(36)}`;
}

/** @typedef {{ x: number, y: number, w: number, h: number }} Box a sensor rectangle */
/** A view's kept tiles of the maker's result `out` (a sensor W × H): `plan` says which tiles a rectangle needs and the
 * rectangles to make the missing ones in (each fits `side` × `side`, the maker's own room); once the maker has made one
 * into `out`, `scatter` keeps its tiles; `gather` lays a rectangle back into `out` from them. Null where the slots for
 * even `least` tiles would not fit under the editor's GPU budget (the view then makes each rectangle whole, as before).
 * @param {GPUDevice} device @param {GPUBuffer} out @param {number} W @param {number} H @param {number} side @param {number} least */
export async function tileCache(device, out, W, H, side, least) {
  const each = T * T * PX, cap = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize);
  let slots = Math.min(Math.floor(cap / each), Math.max(least, Math.floor(tileBudget() / each)));
  const free = memory.budget - memory.used;
  if (slots * each > free) slots = Math.max(least, Math.floor((free * 0.5) / each));   // what is free under the budget, never all of it
  if (slots < least || slots * each > free) return null;
  const [gatherP, scatterP] = await tilePipes(device);
  const pool = device.createBuffer({ size: slots * each, usage: GPUBufferUsage.STORAGE });
  const io = [0, 1].map(() => ({ uni: device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), table: device.createBuffer({ size: slots * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }) }));
  const binds = [gatherP, scatterP].map((p, k) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: io[k].uni } }, { binding: 1, resource: { buffer: io[k].table } }, { binding: 2, resource: { buffer: pool } }, { binding: 3, resource: { buffer: out } }] }));
  /** each kept tile's slot by its name (inputs, column, row), the least recently used first */
  const kept = /** @type {Map<string, number>} */ (new Map()), spare = Array.from({ length: slots }, (_, i) => slots - 1 - i);
  const stats = { made: 0, hit: 0, runs: 0, evicted: 0, most: 0 };
  let gone = false;
  const name = (/** @type {string} */ key, /** @type {number} */ ix, /** @type {number} */ iy) => `${ix},${iy}|${key}`;
  /** The grid's tiles a rectangle touches. @param {Box} b */
  const span = (b) => ({ ix0: Math.floor(b.x / T), iy0: Math.floor(b.y / T), ix1: Math.floor((b.x + b.w - 1) / T), iy1: Math.floor((b.y + b.h - 1) / T) });
  /** A tile's slot, moved to the most recent (or -1). */
  const touch = (/** @type {string} */ k) => { const s = kept.get(k); if (s === undefined) return -1; kept.delete(k); kept.set(k, s); return s; };
  /** A slot for a new tile, the least recently used given up for it where none is spare (never one of `keep`). @param {Set<string>} keep */
  const slotFor = (keep) => {
    if (spare.length) return /** @type {number} */ (spare.pop());
    for (const [k, s] of kept) if (!keep.has(k)) { kept.delete(k); stats.evicted++; return s; }
    const [k, s] = /** @type {[string, number]} */ (kept.entries().next().value); kept.delete(k); stats.evicted++; return s;
  };
  /** Writes a pass's settings and table: the rectangle, its first tile, and each of its tiles' slot. @param {number} k 0 gather, 1 scatter @param {Box} b @param {number[]} tab */
  const set = (k, b, tab) => {
    const { ix0, iy0, ix1 } = span(b), u = new Int32Array([b.x, b.y, b.w, b.h, ix0, iy0, ix1 - ix0 + 1, T]);
    device.queue.writeBuffer(io[k].uni, 0, u); device.queue.writeBuffer(io[k].table, 0, new Uint32Array(tab));
  };
  const run = (/** @type {GPUCommandEncoder} */ enc, /** @type {number} */ k, /** @type {Box} */ b) => {
    const pass = enc.beginComputePass(); pass.setPipeline(k ? scatterP : gatherP); pass.setBindGroup(0, binds[k]); pass.dispatchWorkgroups(Math.ceil(b.w / 8), Math.ceil(b.h / 8)); pass.end();
  };
  const self = {
    slots, bytes: slots * each, stats, get held() { return kept.size; },
    /** What a sensor rectangle needs: null where it takes more tiles than there are slots (made whole then); else the
     * rectangles that make its missing tiles (none: it is all kept), the centre's first. Its kept tiles become the most recent.
     * @param {Box} r @param {string} key @returns {null | Box[]} */
    plan(r, key) {
      if (gone) return null;
      const { ix0, iy0, ix1, iy1 } = span(r), cols = ix1 - ix0 + 1, rows = iy1 - iy0 + 1;
      if (cols * rows > slots) return null;
      const miss = /** @type {boolean[]} */ ([]);
      for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) { const has = touch(name(key, ix, iy)) >= 0; miss.push(!has); if (has) stats.hit++; }
      // runs of missing tiles along each row, then rows with the same runs one under another as one rectangle, as large as the maker holds
      /** @type {{ c0: number, c1: number, r0: number, r1: number }[]} */
      const open = [], done = [];
      for (let j = 0; j < rows; j++) {
        const runs = [], n = across();   // (a run wider than the maker holds in pieces, cut alike in every row)
        for (let i = 0; i < cols; i++) if (miss[j * cols + i]) { const last = runs[runs.length - 1]; if (last && last[1] === i - 1 && i - last[0] < n) last[1] = i; else runs.push([i, i]); }
        for (const o of open.splice(0)) { const k = runs.findIndex((u) => u[0] === o.c0 && u[1] === o.c1); if (k >= 0 && fits((o.c1 - o.c0 + 1) * T, (j - o.r0 + 1) * T)) { o.r1 = j; open.push(o); runs.splice(k, 1); } else done.push(o); }
        for (const [c0, c1] of runs) open.push({ c0, c1, r0: j, r1: j });
      }
      const boxes = [...done, ...open].map((o) => { const x = (ix0 + o.c0) * T, y = (iy0 + o.r0) * T; return { x, y, w: Math.min(W, (ix0 + o.c1 + 1) * T) - x, h: Math.min(H, (iy0 + o.r1 + 1) * T) - y }; });
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, far = (/** @type {Box} */ b) => Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy);
      return boxes.sort((a, b) => far(a) - far(b));
    },
    /** Keeps the tiles of `b`, just made into `out` (its width a row), for `key`; those `r` needs are never given up for them.
     * Its own submission (the pass's settings are written now). @param {GPUCommandEncoder} enc @param {Box} b @param {string} key @param {Box} [r] */
    scatter(enc, b, key, r) {
      if (gone) return;
      const keep = new Set(), tab = [], s = span(b);
      if (r) { const n = span(r); for (let iy = n.iy0; iy <= n.iy1; iy++) for (let ix = n.ix0; ix <= n.ix1; ix++) keep.add(name(key, ix, iy)); }
      for (let iy = s.iy0; iy <= s.iy1; iy++) for (let ix = s.ix0; ix <= s.ix1; ix++) {
        const k = name(key, ix, iy); let slot = touch(k);
        if (slot < 0) { slot = slotFor(keep); kept.set(k, slot); }
        tab.push(slot); stats.made++;
      }
      stats.runs++; stats.most = Math.max(stats.most, kept.size);
      set(1, b, tab); run(enc, 1, b);
    },
    /** Lays the rectangle `r` into `out` (its width a row) from the tiles kept for `key`: false, and nothing laid, if
     * one is missing. @param {GPUCommandEncoder} enc @param {Box} r @param {string} key */
    gather(enc, r, key) {
      if (gone) return false;
      const { ix0, iy0, ix1, iy1 } = span(r), tab = [];
      for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) { const slot = touch(name(key, ix, iy)); if (slot < 0) return false; tab.push(slot); }
      set(0, r, tab); run(enc, 0, r);
      return true;
    },
    /** Lets every tile go and the slots with them (memory wanted): the view makes rectangles whole from then on. */
    drop() { if (gone) return; gone = true; kept.clear(); pool.destroy(); for (const b of io) { b.uni.destroy(); b.table.destroy(); } removeEventListener('th-gpu-oom', self.drop); },
    /** Forgets every tile, keeping the slots. */
    clear() { for (const s of kept.values()) spare.push(s); kept.clear(); },
    get gone() { return gone; },
  };
  // the maker's buffers hold a rectangle of `side` × `side` with its margins (demosaic.js: 24 pixels each way at most)
  function fits(/** @type {number} */ w, /** @type {number} */ h) { return w <= side - 48 && (w + 48) * (h + 48) <= side * side; }
  function across() { return Math.max(1, Math.floor((side - 48) / T)); }
  addEventListener('th-gpu-oom', self.drop);   // the GPU ran out (gpu-memory.js): the tiles are the first thing to go
  device.lost.then(() => { gone = true; kept.clear(); });
  return self;
}
