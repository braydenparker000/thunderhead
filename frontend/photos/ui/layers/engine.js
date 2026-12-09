// @ts-check
// The engine's pure maths these tabs read (read-only, never edited here): engine/crop.js (the crop's layout) and
// engine/brush.js (how a stroke is laid). Loaded by a path the type checker does not follow, because the engine's
// files are WP3's and checked with their own; the shapes used are written out here instead.

/** engine/crop.js Crop. @typedef {{ quarter: number, flipH: boolean, flipV: boolean, angle: number, vertical: number, horizontal: number, scale: number, keystoneAspect?: number,
 *   rect: { x: number, y: number, w: number, h: number } | null, aspect?: string, portrait?: boolean }} Crop */
/** engine/heal.js Spot. @typedef {{ x: number, y: number, r: number, sx: number, sy: number, tool: 'Heal' | 'Clone' | 'Remove', feather: number, opacity: number, path?: number[], patch?: { blob: string, model: string, rect: number[], w: number, h: number, lasso?: number[] } }} Spot */
/** engine/crop.js `frame`'s result. @typedef {{ bw: number, bh: number, rect: { x: number, y: number, w: number, h: number }, cover: number, mag: number, ow: number, oh: number, h: number[] }} Frame */
const load = (/** @type {string} */ p) => import(p);
/** @type {{ frame: (c: Crop, w: number, h: number) => Frame, isNone: (c: Crop | null | undefined) => boolean, NONE: Crop }} */
export const crop = await load('/lab/engine/crop.js');
/** @type {{ lay: (d: Uint16Array, W: number, H: number, s: any, from?: number) => number[] | null }} */
export const brush = await load('/lab/engine/brush.js');
/** engine/heal.js: how many of the passes' places spots take (a brush stroke one a disc). @type {{ placesOf: (s: Spot[]) => number, MOST: number }} */
export const heal = await load('/lab/engine/heal.js');
