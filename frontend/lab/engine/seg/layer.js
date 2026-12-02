// @ts-check
// Adding a Subject or Sky layer (the Layers tab's add menu, through ui/layers/deps.js `addAi`): the networks fetched
// if this is the first time (sheet.js asks), the picture as shown before crop and straightening, its mask made in
// the worker, kept beside the photo (rasters.js) and held for the engine, then the layer added with its raster frozen
// into the document: { blob, model: 'id@version', w, h }. A second add while one is being made replaces it.
import { prepare, subject, sky, save, hold } from './index.js';

let running = /** @type {AbortController | null} */ (null);
/** @typedef {{ photo: string, picture: () => Promise<{ width: number, height: number, data: Uint8ClampedArray } | null>, add: (o: any) => string, say: (words: string) => void, point?: number[] }} Ctx */
/** Adds an AI layer of `kind`; its id, or '' when it was not added (said why). @param {'subject' | 'sky'} kind @param {Ctx} ctx */
export async function addAi(kind, ctx) {
  running?.abort();
  const ctl = (running = new AbortController());
  try {
    if (!(await prepare())) return '';
    ctx.say(kind === 'sky' ? 'Finding the sky…' : 'Finding the subject…');
    const pic = await ctx.picture();
    if (!pic) { ctx.say('Open a photo first'); return ''; }
    const r = await (kind === 'sky' ? sky(pic, { signal: ctl.signal }) : subject(pic, { signal: ctl.signal, point: ctx.point }));
    let on = 0; for (const v of r.raster.data) if (v >= 128) on++;
    const blob = await save(ctx.photo, r.raster), raster = { blob, model: r.label, w: r.raster.width, h: r.raster.height };
    hold(raster, r.raster.data);
    if (ctl.signal.aborted) return '';
    const id = ctx.add({ raster });
    if (id && on < r.raster.data.length * 0.002) ctx.say(kind === 'sky' ? 'No sky found in this photo' : 'No clear subject found in this photo');
    return id;
  } catch (e) {
    if (/** @type {any} */ (e)?.name !== 'AbortError') { console.warn('seg', e); ctx.say(`The ${kind} mask could not be made: ${/** @type {any} */ (e)?.message || e}`); }
    return '';
  } finally { if (running === ctl) running = null; }
}
/** Stops a mask being made (the photo closed). */
export const cancel = () => running?.abort();
