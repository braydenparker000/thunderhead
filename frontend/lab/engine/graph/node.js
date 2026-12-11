// @ts-check
// How a stage is declared (docs/design/EDITOR-ARCHITECTURE.md §1.2, §1.11): a node says what it depends on and how it
// may be cut, and the graph does the rest (tiles, caching, gathering inputs with their halos, ordering, cancelling,
// budget). WP2 and WP3 register theirs; tests register synthetic ones (nodes/_test-*.js).
//
// The position-independence contract a node signs by registering (§1.5; `verify.js` `seamCheck` proves it):
//  1. Asked for any rectangle `job.rect`, it writes exactly the pixels a whole-frame run would write there: every cell,
//     block, window, dither or grain pattern is anchored on global coordinates of its level (`job.rect` is where to
//     write, never an origin), the CFA by `job.phase`.
//  2. It reads its inputs only inside what `need(rect)` asked for (default: core + halo); the graph hands it exactly
//     that, gathered dense, with reads beyond the frame already folded (the sensor mirrored on its pattern at L0, the
//     edge pixel elsewhere: grid.js `edgeOf`). A node never does its own edge handling on a gathered input.
//  3. Its output depends only on its inputs, its key fields, its producer and its variant: never on the purpose,
//     the request's region, the time or the order it is run in (I1, I5).

import { checkVariants } from './process.js';

/** @typedef {import('./grid.js').Rect} Rect @typedef {import('./grid.js').Domain} Domain @typedef {import('./cache.js').Surface} Surface
 * @typedef {'draft' | 'preview' | 'full' | 'best'} Tier
 * @typedef {'view' | 'thumb' | 'look' | 'export' | 'analysis' | 'compare' | 'proof' | 'prefetch'} Purpose   ('prefetch': the network over the whole photo, behind everything else: fill.js)
 * @typedef {0 | 1 | 2 | 3 | 4} Level
 * @typedef {Surface & { value?: unknown }} Input   a gathered input (dense: stride = rect.w), or a resident whole (`value`: what its node kept, e.g. a texture)
 * @typedef {{
 *   photo: { id: string, meta: Record<string, any> },   // what the decoder said (width, height, phase, …)
 *   edit: any,                                          // the frozen edit snapshot
 *   level: number, tier: Tier, purpose: Purpose,
 *   process: number,                                    // the edit's process (process.js)
 *   output: { space: string, depth: number, dither: boolean, hdr?: boolean | number } | null,
 *   produce: { scene?: string } | null,                 // Diagnostics' forced producer
 *   aids: Record<string, unknown> | null,
 * }} Ctx   what a node is planned with
 * @typedef {{
 *   id: string, level: number, tier: Tier, purpose: Purpose, producer: string, variant: string, process: number, key: string, fields: any,
 *   rect: Rect,                         // the core to write, in the node's level coordinates
 *   out: Surface,                       // where: `out.rect` ⊇ rect, rows of `out.stride` pixels of `out.words` u32
 *   inputs: Record<string, Input>,      // each input over what `need(rect)` asked for
 *   frame: { w: number, h: number },    // the node's own frame at its level
 *   phase: [number, number],            // the CFA phase (demosaic.js phaseOf; [0, 0] without one)
 *   meta: Record<string, any>, edit: any, ctx: Ctx,
 *   kind: 'gpu' | 'cpu', device: GPUDevice | null,
 *   submit(build: (enc: GPUCommandEncoder) => void): Promise<void>,   // one ≈ 12 ms submission in the scheduler's turn (throws Cancelled / DeviceLost)
 *   turn(): Promise<void>,                                            // waits a scheduler turn without submitting an empty GPU command buffer (throws Cancelled / DeviceLost)
 *   scratch(bytes: number): import('./cache.js').Store,               // a store for this job only (counted; given back when the job ends)
 *   uniform(data: ArrayBufferView | ArrayBuffer): GPUBuffer | null,   // a small uniform buffer for this job only
 *   pipeline(name: string, make: (device: GPUDevice) => Promise<GPUComputePipeline> | GPUComputePipeline): Promise<GPUComputePipeline>,   // compiled once per device
 *   keep(value: unknown, destroy?: () => void, bytes?: number): void,  // a resident node's own object handed to readers as `inputs[id].value`; `bytes` put on 'resident' ledger
 *   share: number,                      // the share of its usual piece the node should hand the GPU now (gentle.js: ½ after a reset it was making)
 *   wanted(): boolean,                  // whether more pressing work waits (a long node slices finer: net-pace.js `busy`)
 *   signal: AbortSignal, alive(): boolean,
 * }} Job   what a node's `run` (GPU) or `cpu` (CPU backend) is handed
 * @typedef {{ run?: (job: Job) => Promise<void> | void, cpu?: (job: Job) => Promise<void> | void }} Impl
 * @typedef {{
 *   id: string,
 *   domain: Domain,
 *   inputs?: (ctx: Ctx) => (string | { id: string, level: number })[],   // the parents, in key order (§1.11 `parents`)
 *   halo?: number,                      // pixels at the node's level it reads beyond its core in every input of its level
 *   need?: (rect: Rect, ctx: Ctx) => Record<string, Rect | 'all'>,         // what it reads of each input (other levels, a warp's reach, a block's window; 'all': the resident whole, not gathered)
 *   through?: (ctx: Ctx) => string | null | undefined,   // the input this fused node only hands on for this edit (nothing of its own to do): readers are given the input itself, no copy
 *   steady?: boolean,                   // a fused node a drag's drafts usually read unchanged (the geometry): kept from one draft to the next (eval.js `steady`)
 *   cost: 'A' | 'B' | 'C' | 'D',
 *   words: number | ((ctx: Ctx) => number),   // u32 words a pixel of output (packed 2, rgba8 1, rgba16 2, rgba32f 4); by ctx where the output's depth decides (O1)
 *   precision?: string | ((ctx: Ctx) => string),   // 'packed' | 'rgba8' | 'rgba16' | 'f16' | 'f32' | …: part of the key, and how `render` hands the words out
 *   cache?: 'n1' | 'n2' | 'picture' | 'resident' | null,   // where its output is kept (null: made for each reader, fused)
 *   group?: number,                     // tiles a side it is made in at once (Starfish 4; classic 8 makes missing tiles as one rectangle)
 *   stage?: string,                     // its column in the process manifest
 *   variants?: Record<string, Impl | true>,   // an implementation per variant id the manifest names ('*': one for all)
 *   keyFields(edit: any, ctx: Ctx): object,
 *   producer?: (tier: Tier, ctx: Ctx) => string,
 *   extent?: (ctx: Ctx) => [number, number],   // its frame at ctx.level (default: the sensor's or the picture's)
 *   reserve?: (rect: Rect, ctx: Ctx) => number,   // a working set to reserve before it runs (Starfish 210 MB; §1.11 `bytes`)
 *   fallback?: Tier,                    // the tier it drops to when that reservation fails (Starfish: 'full')
 *   held?: (ctx: Ctx) => boolean,       // a resident whole an open photo cannot work without (its mosaic, its L1 copy): evicted last (cache.js `residents`)
 *   note?: string,                      // what the badge says while it is made (work.js `doing`; gentle.js blames it for a reset)
 *   run?: (job: Job) => Promise<void> | void, cpu?: (job: Job) => Promise<void> | void,
 *   open?: (source: any, photo: any) => Promise<Record<string, any> | void>,   // a source node: decodes and says the meta
 *   services?: Partial<Record<'size' | 'analyse' | 'sample' | 'toMask' | 'fromMask' | 'healSource' | 'blocks' | 'small', Function>>,   // what PhotoGraph delegates to it (`blocks`: the network's blocks still to be made, fill.js; `small`: the small picture's, nodes/small.js)
 *   warm?: (device: GPUDevice, pipeline: (name: string, make: (device: GPUDevice) => Promise<GPUComputePipeline> | GPUComputePipeline) => Promise<GPUComputePipeline>, draft?: boolean) => void,   // `draft`: the second call, for a draft's own programs, once the settled picture's have compiled
 * }} NodeDef */

const nodes = /** @type {Map<string, NodeDef>} */ (new Map());

/** Registers a stage. A node registered again under its id replaces the old (a test's, a reload's). @param {NodeDef} def @returns {NodeDef} */
export function registerNode(def) {
  if (!def || typeof def.id !== 'string' || !def.id) throw new TypeError('registerNode: a node needs an id');
  if (!['sensor', 'picture', 'whole', 'mask'].includes(def.domain)) throw new TypeError(`node ${def.id}: domain ${def.domain}?`);
  if (!['A', 'B', 'C', 'D'].includes(def.cost)) throw new TypeError(`node ${def.id}: cost ${def.cost}?`);
  if (typeof def.words !== 'function' && !(def.words >= 1 && def.words <= 4 && Number.isInteger(def.words))) throw new TypeError(`node ${def.id}: words a pixel 1–4`);
  if (typeof def.keyFields !== 'function') throw new TypeError(`node ${def.id}: keyFields(edit, ctx) is what its key is made of`);
  if ((def.halo ?? 0) < 0 || !Number.isInteger(def.halo ?? 0)) throw new TypeError(`node ${def.id}: halo`);
  if (!def.run && !def.cpu && !def.variants && !def.open) throw new TypeError(`node ${def.id}: nothing to run`);
  checkVariants(def);
  nodes.set(def.id, Object.freeze({ ...def }));
  return /** @type {NodeDef} */ (nodes.get(def.id));
}
/** A registered node, or throws. @param {string} id */
export function nodeOf(id) { const d = nodes.get(id); if (!d) throw new Error(`no node ${id} is registered`); return d; }
/** Whether a node is registered. @param {string} id */ export const hasNode = (id) => nodes.has(id);
/** Every registered node. */ export const allNodes = () => [...nodes.values()];
/** Forgets a node (tests). @param {string} id */ export const unregisterNode = (id) => { nodes.delete(id); };

/** The implementation of a node for a variant. @param {NodeDef} def @param {string} variant @returns {Impl} */
export function implOf(def, variant) {
  const v = def.variants?.[variant] ?? def.variants?.['*'];
  return v && v !== true ? v : { run: def.run, cpu: def.cpu };
}

/** A node's inputs as { id, level } at a level. @param {NodeDef} def @param {Ctx} ctx */
export const inputsOf = (def, ctx) => (def.inputs?.(ctx) || []).map((p) => (typeof p === 'string' ? { id: p, level: ctx.level } : p));

/** What a node reads of each input for a core rect: its own `need`, else core + halo of every input at its level. @param {NodeDef} def @param {Rect} rect @param {Ctx} ctx */
export function needOf(def, rect, ctx) {
  const own = def.need?.(rect, ctx) || {}, h = def.halo || 0, out = /** @type {Record<string, Rect | 'all'>} */ ({});
  for (const p of inputsOf(def, ctx)) out[p.id] = own[p.id] ?? { x: rect.x - h, y: rect.y - h, w: rect.w + 2 * h, h: rect.h + 2 * h };
  return out;
}

/** Whether a node runs while a finger is down and in a draft (class A: pointwise and cheap). @param {NodeDef} def */
export const isLight = (def) => def.cost === 'A';
