// @ts-check
// Remove, content-aware (the Retouch tab's Remove, a brushed or lassoed region): the region cropped from the editing
// copy with what surrounds it (engine/patch.js `cropFor`), filled by LaMa in the segmentation worker (index.js `fill`),
// brought back to the camera's values and kept beside the photo as a patch the warp pass lays in (patch.js), so the
// view and the export show the same fill and every later edit treats it as the photo's own. The spot records what
// made it (the model, and its region), so a patch whose pixels are lost is made again (`remake`).
import { fill } from './index.js';
import { toPicture, patchOf, save, hold } from '../patch.js';

/** @typedef {import('../patch.js').Region} Region
 * @typedef {{ photo: string, crop: (reg: Region) => any, signal?: AbortSignal }} Ctx the crop: patch.js `cropFor` or `cropFull`'s, or a promise of one */

/** The patch for a region: { blob, model, rect, w, h } (patch.js Patch), its pixels kept and held; null where the
 * engine cannot crop (no editing copy). @param {Region} reg @param {Ctx} ctx @param {string} [name] the blob name to keep it under */
export async function removeRegion(reg, ctx, name) {
  const c = await ctx.crop(reg);
  if (!c) return null;
  const { picture, white } = toPicture(c), r = await fill(picture, c.hole, { signal: ctx.signal }), p = patchOf(c, r.rgb, white);
  const blob = await save(ctx.photo, { w: p.w, h: p.h, data: p.data }, name);
  return { blob, model: r.label, rect: p.rect.map((v) => +v.toFixed(2)), w: p.w, h: p.h };
}
/** Makes a Remove spot's lost patch again from what it recorded (the same network, the same region), under its own
 * blob name. Resolves true when made. @param {any} spot @param {Ctx} ctx */
export async function remake(spot, ctx) {
  const p = spot?.patch;
  if (!p?.blob) return false;
  try {
    const got = await removeRegion({ x: spot.x, y: spot.y, r: spot.r, path: spot.path, lasso: p.lasso }, ctx, p.blob);
    return !!got && got.model === p.model;
  } catch (e) { console.warn('remove: remake', e); return false; }
}
export { hold };
