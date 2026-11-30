// @ts-check
// The render graph's types (docs/design/EDITOR-ARCHITECTURE.md §1.3, §1.11), copied from the design as JSDoc: no code.
// A wave-0 stub (WP0); WP1 owns it from wave 1 and keeps it in step with graph/index.js, node.js, present.js.
// Types the design names without defining are stubs here, marked "stub", for their owners to fill.

/** §1.3 the request.
 *  @typedef {{ x: number, y: number, w: number, h: number }} Rect   // picture pixels at L0 (100 %)
 *  @typedef {0 | 1 | 2 | 3 | 4} Level
 *  @typedef {'draft' | 'preview' | 'full' | 'best'} Tier
 *  @typedef {'view' | 'thumb' | 'look' | 'export' | 'analysis' | 'compare' | 'proof'} Purpose
 *  @typedef {{ space: 'srgb' | 'display-p3' | 'linear-prophoto', depth: 8 | 16 | 32, dither: boolean, hdr?: boolean }} Output
 *  @typedef {{
 *    photo: PhotoGraph,          // from openPhoto(); holds the resident mosaic and the photo's caches
 *    edit: import('../../editor/app/doc/types.js').Edit,   // frozen snapshot (Object.freeze'd by doc); never mutated
 *    region: Rect | 'all',       // picture rectangle at L0; 'all' = the whole picture
 *    level: Level,               // scale of evaluation; region is scaled by 3^-k (L1 = 1/3 …)
 *    tier: Tier,
 *    purpose: Purpose,
 *    output: Output,
 *    aids?: { clip?: boolean, gamut?: 'srgb' | 'display-p3' | null, focus?: boolean },   // view only
 *    produce?: { scene?: 'classic1' | 'classic2' | 'starfish' },   // Diagnostics only (methods compare)
 *    priority?: number,          // higher first; visible viewport 100, upgrade 50, look tiles 20, prefetch 5
 *    signal?: AbortSignal,
 *  }} Request */

/** Named in §1.11 without a definition of their own.
 * @typedef {import('../../editor/app/doc/types.js').Edit} Edit
 * @typedef {import('../heal.js').Spot} Spot
 * @typedef {Record<string, any>} PhotoMeta   // stub: what the decoder said (size, wb, iso, lens, phase…); WP1/WP2 fill
 * @typedef {{ shown: Tier, making: Tier | null, why?: string }} StageInfo   // as present.js `stage()` describes it
 * @typedef {Record<string, any>} Ctx   // stub: what a node is planned with (device, photo, process…); WP1 fills
 * @typedef {Record<string, any>} Job   // stub: one ≈ 12 ms GPU submission (§1.7); WP1 fills */

/** §1.11 graph/index.js.
 * @typedef {{
 *   id: string, meta: PhotoMeta,                         // what the decoder said (size, wb, iso, lens, phase…)
 *   size(edit: Edit, level?: Level): [number, number],  // picture size under an edit's geometry
 *   ready: { l1: Promise<void>, mosaic: Promise<void>, hq: Promise<void> },
 *   render(req: Request): Promise<Result>,              // one request, resolves when complete at req.tier
 *   viewport(canvas: HTMLCanvasElement, opts?: { onStage?: (s: StageInfo) => void }): Viewport,
 *   analyse(edit: Edit, what: 'histogram' | 'waveform' | 'autoTone' | 'autoWhite' | 'level'): Promise<any>,
 *   sample(edit: Edit, at: { u: number, v: number }, what: 'white' | 'tone' | 'color'): Promise<any>,  // eyedroppers, range masks
 *   toMask(edit: Edit, u: number, v: number): [number, number], fromMask(edit: Edit, x: number, y: number): [number, number],
 *   healSource(edit: Edit, spot: Spot, wide?: boolean): { sx: number, sy: number },
 *   close(): void,
 * }} PhotoGraph */
/** @typedef {{ pixels?: ImageData | Uint16Array, rect: Rect, level: Level, tier: Tier, stage: string, key: string, ms: number }} Result */
/** The source `openPhoto(source)` takes.
 * @typedef {{ id: string, raw: () => Promise<ArrayBuffer | File>, kind: 'raf' | 'jpeg' | 'stack',
 *   kept?: { l1?: Uint16Array, meta?: object } }} Source */

/** §1.11 graph/present.js.
 * @typedef {{
 *   show(edit: Edit, view: { zoom: number, cx: number, cy: number }, tierCap: Tier): void,  // what to show; cheap, call per frame
 *   draft(on: boolean): void,           // a finger works a control (pace.js)
 *   moving(on: boolean): void,          // a finger moves the photo: nothing is requested, the layer is transformed
 *   stage(): StageInfo,                 // { shown: Tier, making: Tier | null, why?: string }
 *   readback(): Promise<ImageData>,     // tests and the clipping overlay
 *   dispose(): void,
 * }} Viewport */

/** §1.11 graph/node.js: how a stage is declared (WP2, WP3 register theirs).
 * @typedef {{
 *   id: string,                      // 'scene.l0', 'detail.l0', 'proxy.l1', 'warp', 'analysis', 'masks', 'develop', 'finish', 'output'
 *   domain: 'sensor' | 'picture' | 'whole' | 'mask',
 *   halo: number,                    // pixels at the node's level
 *   cost: 'A' | 'B' | 'C' | 'D',
 *   parents(req: Request): string[],
 *   keyFields(edit: Edit, ctx: Ctx): object,
 *   producer?(tier: Tier, ctx: Ctx): string,            // e.g. 'classic2'
 *   variant(process: number): string,                   // from graph/process.js manifest
 *   plan(rect: Rect, ctx: Ctx): Job[],                  // ≈ 12 ms GPU jobs
 *   bytes(rect: Rect): number,                          // for budget.reserve
 * }} NodeDef */

export {};
