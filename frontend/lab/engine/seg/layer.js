// @ts-check
// Adding an AI layer (the Layers tab's add menu, through ui/layers/deps.js `addAi`): Subject, Background (the subject's
// mask inverted: the same raster, the item's `invert`) or Sky. The networks fetched if this is the first time at the
// chosen quality (sheet.js asks), the picture as shown before crop and straightening, its mask made in the worker by the
// best network here (index.js `pick`), kept beside the photo (rasters.js) and held for the engine, then the layer added
// with its raster frozen into the document: { blob, model: 'id@version', w, h, source }, `source` being what was asked
// ({ kind, point? }): what `remake` needs to make the same mask again where its pixels are missing (a document restored
// without its masks folder), by the network the item names, under the blob name it names. A second add while one is
// being made replaces it. A mask made by a smaller network than the quality wanted says so (`fallback`).
import { prepare, subject, sky, save, hold } from './index.js';
import { netOf } from './nets.js';

let running = /** @type {AbortController | null} */ (null);
/** @typedef {{ width: number, height: number, data: Uint8ClampedArray }} Pic
 * @typedef {{ photo: string, picture: () => Promise<Pic | null>, add: (o: any) => string, say: (words: string) => void, point?: number[], rename?: (id: string, name: string) => void }} Ctx
 * @typedef {'subject' | 'background' | 'sky'} Kind */
/** What the document's item is for each kind (the schema knows subject and sky; Background is an inverted Subject). */
export const ITEM = /** @type {Record<Kind, 'subject' | 'sky'>} */ ({ subject: 'subject', background: 'subject', sky: 'sky' });
const WORDS = /** @type {Record<Kind, string[]>} */ ({ subject: ['Finding the subject…', 'No clear subject found in this photo'], background: ['Finding the background…', 'No clear subject found in this photo'], sky: ['Finding the sky…', 'No sky found in this photo'] });

/** Makes the mask of a kind. @param {Kind} kind @param {Pic} pic @param {{ signal?: AbortSignal, point?: number[], model?: string }} o */
const make = (kind, pic, o) => (kind === 'sky' ? sky(pic, { signal: o.signal }) : subject(pic, { signal: o.signal, point: o.point, model: o.model }));

/** Adds an AI layer of `kind`; its id, or '' when it was not added (said why). @param {Kind} kind @param {Ctx} ctx */
export async function addAi(kind, ctx) {
  running?.abort();
  const ctl = (running = new AbortController());
  try {
    if (!(await prepare())) return '';
    ctx.say(WORDS[kind][0]);
    const pic = await ctx.picture();
    if (!pic) { ctx.say('Open a photo first'); return ''; }
    const r = await make(kind, pic, { signal: ctl.signal, point: ctx.point });
    let on = 0; for (const v of r.raster.data) if (v >= 128) on++;
    const source = { kind, ...(ctx.point ? { point: ctx.point.map((v) => +v.toFixed(5)) } : {}) };
    const blob = await save(ctx.photo, r.raster), raster = { blob, model: r.label, w: r.raster.width, h: r.raster.height, source };
    hold(raster, r.raster.data);
    if (ctl.signal.aborted) return '';
    const id = ctx.add({ raster, ...(kind === 'background' ? { invert: true } : {}) });
    if (id && kind === 'background') ctx.rename?.(id, 'Background');
    if (id && on < r.raster.data.length * 0.002) ctx.say(WORDS[kind][1]);
    else if (id && r.fallback) ctx.say(`${r.fallback} (lower quality)`);
    return id;
  } catch (e) {
    if (/** @type {any} */ (e)?.name !== 'AbortError') { console.warn('seg', e); ctx.say(`The ${kind} mask could not be made: ${/** @type {any} */ (e)?.message || e}`); }
    return '';
  } finally { if (running === ctl) running = null; }
}
/** Stops a mask being made (the photo closed). */
export const cancel = () => running?.abort();

const remaking = /** @type {Set<string>} */ (new Set());
/** Makes a missing mask again (rasters.js `onMissing`) from what its item recorded: the network it names (when it is on
 * this phone: else nothing is made and the item stays drawn as no mask, as before), the kind and the tap, under the blob
 * name it names. The same network on the same picture gives the same mask (tests/lab-seg-pre.test.mjs); a different
 * GPU can differ by float rounding (a level or two of 255 at an edge). Resolves true when it was made.
 * @param {{ blob: string, model: string, w: number, h: number, source?: { kind?: Kind, point?: number[] } }} r @param {{ photo: string, picture: () => Promise<Pic | null> }} ctx */
export async function remake(r, ctx) {
  if (!r?.blob || remaking.has(r.blob) || !netOf(r.model)) return false;
  remaking.add(r.blob);
  try {
    const pic = await ctx.picture();
    if (!pic) return false;
    const kind = r.source?.kind || (netOf(r.model)?.id.startsWith('deeplab') ? 'sky' : 'subject'), m = await make(kind, pic, { point: r.source?.point, model: r.model });
    if (m.label !== r.model) return false;   // the network it names is not here: not made by another
    await save(ctx.photo, m.raster, r.blob);
    hold({ blob: r.blob, model: r.model, w: m.raster.width, h: m.raster.height }, m.raster.data);
    return true;
  } catch (e) { console.warn('seg: remake', e); return false; } finally { remaking.delete(r.blob); }
}
