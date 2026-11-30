// @ts-check
// The render graph's grids (docs/design/EDITOR-ARCHITECTURE.md §1.5): levels, the sensor tile grid at L0 and the
// picture tile grid at every level, regions ↔ tiles, halos, and what a read beyond the frame returns. Everything here
// is a pure function of global coordinates, so a tile and a whole render agree by construction (I2). The sizes are
// single constants: change one here and every cache, plan and check follows.

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect
 * @typedef {{ i: number, j: number, x: number, y: number, w: number, h: number }} Tile   a grid cell: index and core rect
 * @typedef {'sensor' | 'picture' | 'whole' | 'mask'} Domain
 * @typedef {'pattern' | 'clamp'} Edge   what a read outside the frame returns: the sensor mirrored on its pattern, or the edge pixel */

/** Sensor tile core (40 pattern periods), its halo (8 periods), picture tile core, its halo, Starfish block (tiles a side). */
export const SENSOR_TILE = 240, SENSOR_HALO = 48, PICTURE_TILE = 256, PICTURE_HALO = 8, STARFISH_BLOCK = 4;
/** The X-Trans pattern's period. Every sensor grid is a multiple of it. */
export const PERIOD = 6;
/** How many L0 pixels one pixel of level k spans (L1 = 1/3, L2 = 1/6, L3 = 1/12, L4 = 1/24: §0.2; not 3^k). */
export const SCALE = /** @type {const} */ ([1, 3, 6, 12, 24]);
/** Starfish's window: a block's core and the sensor halo round it (4 × 240 + 2 × 48 = 1056, the network's own size). */
export const STARFISH_CORE = STARFISH_BLOCK * SENSOR_TILE, STARFISH_WINDOW = STARFISH_CORE + 2 * SENSOR_HALO;
if (SENSOR_TILE % PERIOD || SENSOR_HALO % PERIOD || STARFISH_WINDOW !== 1056) throw new Error('grid: the sensor grid must stay on the pattern, and a Starfish block one window');

/** A level's size from the L0 size (rounded up: X-E5 7725 → 7725, 2575, 1288, 644, 322). @param {number} w @param {number} h @param {number} k @returns {[number, number]} */
export const levelSize = (w, h, k) => [Math.ceil(w / SCALE[k]), Math.ceil(h / SCALE[k])];

/** An L0 rectangle at level k, rounded outward so it covers every level pixel the L0 one touches. @param {Rect} r @param {number} k @returns {Rect} */
export function toLevel(r, k) {
  const s = SCALE[k], x = Math.floor(r.x / s), y = Math.floor(r.y / s);
  return { x, y, w: Math.ceil((r.x + r.w) / s) - x, h: Math.ceil((r.y + r.h) / s) - y };
}
/** A level-k rectangle in L0 pixels. @param {Rect} r @param {number} k @returns {Rect} */
export const fromLevel = (r, k) => ({ x: r.x * SCALE[k], y: r.y * SCALE[k], w: r.w * SCALE[k], h: r.h * SCALE[k] });

/** @param {Rect} r @param {number} by @returns {Rect} */
export const expand = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
/** The overlap of two rectangles, or null. @param {Rect} a @param {Rect} b @returns {Rect | null} */
export function intersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x && y1 > y ? { x, y, w: x1 - x, h: y1 - y } : null;
}
/** The smallest rectangle holding both. @param {Rect} a @param {Rect} b @returns {Rect} */
export function union(a, b) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
/** @param {Rect} a @param {Rect} b */
export const contains = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;

/** Where the sensor grid starts: the pattern's period start nearest the origin at or before it, so `origin + phase` is a
 * multiple of 6 and every tile, halo and block begins on the same place of the pattern. `phase` is demosaic.js
 * `phaseOf`: added to a sensor position it lands on the pattern. @param {number[] | null | undefined} phase @returns {[number, number]} */
export const sensorOrigin = (phase) => /** @type {[number, number]} */ ((phase || [0, 0]).map((p) => (PERIOD - (((p % PERIOD) + PERIOD) % PERIOD)) % PERIOD));

/** The tile grid a node of `domain` is cut on at `level`: tile size and origin (null for a node made whole).
 * @param {Domain} domain @param {number} level @param {number[] | null | undefined} [phase] @returns {{ size: number, ox: number, oy: number } | null} */
export function gridOf(domain, level, phase) {
  if (domain === 'picture') return { size: PICTURE_TILE, ox: 0, oy: 0 };
  if (domain === 'sensor' && level === 0) { const [ox, oy] = sensorOrigin(phase); return { size: SENSOR_TILE, ox, oy }; }
  return null;   // sensor levels ≥ 1 are resident (35 MB at L1), masks whole
}

/** The tiles of a grid that cover `rect` (any rectangle: beyond the frame too), row by row.
 * @param {Rect} rect @param {{ size: number, ox: number, oy: number }} g @returns {Tile[]} */
export function tilesOf(rect, g) {
  const out = /** @type {Tile[]} */ ([]);
  if (rect.w <= 0 || rect.h <= 0) return out;
  const i0 = Math.floor((rect.x - g.ox) / g.size), i1 = Math.floor((rect.x + rect.w - 1 - g.ox) / g.size);
  const j0 = Math.floor((rect.y - g.oy) / g.size), j1 = Math.floor((rect.y + rect.h - 1 - g.oy) / g.size);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.push({ i, j, x: g.ox + i * g.size, y: g.oy + j * g.size, w: g.size, h: g.size });
  return out;
}
/** The sensor tiles (L0) covering a sensor rectangle. @param {Rect} rect @param {number[] | null | undefined} phase */
export const sensorTiles = (rect, phase) => tilesOf(rect, /** @type {NonNullable<ReturnType<typeof gridOf>>} */ (gridOf('sensor', 0, phase)));
/** The picture tiles at `level` covering a level rectangle. @param {Rect} rect @param {number} [_level] */
export const pictureTiles = (rect, _level) => tilesOf(rect, { size: PICTURE_TILE, ox: 0, oy: 0 });
/** The tiles of a grid that hold any pixel of a frame `[0, w) × [0, h)`. @param {number} w @param {number} h @param {{ size: number, ox: number, oy: number }} g */
export const tilesInFrame = (w, h, g) => tilesOf({ x: 0, y: 0, w, h }, g);

/** The block a tile belongs to when a node is made `n` × `n` tiles at a time (Starfish: 4), anchored on the grid's own
 * multiples of n, so blocks never depend on what was asked for. @param {{ i: number, j: number }} t @param {number} n */
export const blockOf = (t, n) => ({ bi: Math.floor(t.i / n), bj: Math.floor(t.j / n) });
/** A block's core rectangle and its window (core + halo). @param {number} bi @param {number} bj @param {number} n @param {{ size: number, ox: number, oy: number }} g @param {number} halo */
export function blockRect(bi, bj, n, g, halo) {
  const core = { x: g.ox + bi * n * g.size, y: g.oy + bj * n * g.size, w: n * g.size, h: n * g.size };
  return { core, window: expand(core, halo) };
}

/** Centre-out order: the tiles nearest the rectangle's middle first (what the eye lands on). @template {{ x: number, y: number, w: number, h: number }} T @param {T[]} tiles @param {Rect} around @returns {T[]} */
export function centreOut(tiles, around) {
  const cx = around.x + around.w / 2, cy = around.y + around.h / 2;
  const d = (/** @type {T} */ t) => Math.hypot(t.x + t.w / 2 - cx, t.y + t.h / 2 - cy);
  return tiles.map((t, k) => ({ t, k, d: d(t) })).sort((a, b) => a.d - b.d || a.k - b.k).map((e) => e.t);
}

// ── reads beyond the frame ───────────────────────────────────────────────────────────────────────────────────────────

/** The edge rule of a node's output (§1.5 rule 4): the sensor's mosaic mirrored on its pattern at L0, the edge pixel
 * for anything already demosaiced or laid out as the picture. @param {Domain} domain @param {number} level @returns {Edge} */
export const edgeOf = (domain, level) => (domain === 'sensor' && level === 0 ? 'pattern' : 'clamp');

/** The pattern mirror's residue per axis: x → c − x keeps the pattern where c = 2 − 2·phase (mod 6) (neural.js `fold`).
 * @param {number[] | null | undefined} phase @returns {[number, number]} */
export const foldResidue = (phase) => /** @type {[number, number]} */ ((phase || [0, 0]).map((p) => (((2 - 2 * p) % 6) + 6) % 6));

/** One axis of a read at `q` of a frame `n` long: inside, itself; outside, mirrored on the pattern about the edge pixel
 * or one or two in (the nearest the pattern allows), the edge's 6 repeated where the frame is smaller than the reach;
 * or (`r` < 0) the edge pixel. The same in grid.js, the CPU gather and the GPU gather (gather.js `FOLD`).
 * @param {number} q @param {number} n @param {number} r residue, or −1 to clamp */
export function fold1(q, n, r) {
  if (q >= 0 && q < n) return q;
  if (r < 0) return q < 0 ? 0 : n - 1;
  const f = q < 0 ? ((r + 1) % 6) - 1 - q : 2 * n - 1 - ((((2 * n - 1 - r) % 6) + 6) % 6) - q;
  if (f >= 0 && f < n) return f;
  return q < 0 ? q + 6 * Math.ceil(-q / 6) : q - 6 * Math.ceil((q - n + 1) / 6);
}
/** The residues a node's edge rule folds with ([−1, −1]: clamp). @param {Edge} edge @param {number[] | null | undefined} phase @returns {[number, number]} */
export const residues = (edge, phase) => (edge === 'pattern' ? foldResidue(phase) : [-1, -1]);

/** The smallest rectangle inside the frame `[0, w) × [0, h)` that holds every pixel a read of `rect` lands on.
 * @param {Rect} rect @param {number} w @param {number} h @param {[number, number]} r residues */
export function foldedBounds(rect, w, h, r) {
  const axis = (/** @type {number} */ a, /** @type {number} */ len, /** @type {number} */ n, /** @type {number} */ res) => {
    if (a >= 0 && a + len <= n) return [a, a + len];
    let lo = Infinity, hi = -Infinity;
    for (let q = a; q < a + len; q++) { const f = fold1(q, n, res); if (f < lo) lo = f; if (f > hi) hi = f; }
    return [lo, hi + 1];
  };
  const [x0, x1] = axis(rect.x, rect.w, w, r[0]), [y0, y1] = axis(rect.y, rect.h, h, r[1]);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The level a view shows the picture at: the coarsest whose pixels are still at least as many as the screen's
 * (§1.3: A15 portrait L2; zoom 34–99 % L0). `zoom`: device pixels a picture pixel at L0.
 * Also as (devicePx, pictureSize): the picture's long side on screen and at L0. @param {number} zoomOrPx @param {number} [pictureSize] @returns {0 | 1 | 2 | 3 | 4} */
export function levelFor(zoomOrPx, pictureSize) {
  const zoom = pictureSize ? zoomOrPx / pictureSize : zoomOrPx;
  let k = 0;
  while (k < SCALE.length - 1 && 1 / SCALE[k + 1] >= zoom - 1e-9) k++;
  return /** @type {0 | 1 | 2 | 3 | 4} */ (k);
}
