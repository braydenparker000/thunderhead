// @ts-check
// The photo being opened, its camera JPEG decoded before it is shown (so the photo before is never seen under the new
// name: session.js `open`), and the size an export makes of it (Crop and Export both say it).
import { geo, ready, uncropped } from './session.js';
import { frame, isNone } from '/lab/engine/crop.js';
import { jpegUrl } from './store.js';

/** The photo asked for, from the tap until it is the open one (session.js `open` sets and clears it). */
export const opening = { id: '', name: '' };

/** The photo's camera JPEG, decoded, ready to be shown the moment it is put on: its URL. @param {string} id */
export async function preview(id) {
  const url = await jpegUrl(id) || '', im = new Image();
  im.src = url;
  await im.decode().catch(() => {});   // a picture that will not decode shows as it can
  return url;
}

/** The picture's size as an export makes it before its long edge is set (engine/warp.js `geometry`: the crop's frame
 * in whole editing-copy pixels, a third of the sensor's), for the crop `g` (the photo's own when not given): Crop and
 * Export both say this one. Null until the photo's size is known. @param {import('/lab/engine/crop.js').Crop | null} [g] */
export function outSize(g = geo()) {
  if (!ready) return null;
  const [w, h] = uncropped();
  if (!g || isNone(g)) return [w, h];
  const c = frame(g, w, h), whole = (/** @type {number} */ v) => Math.max(8 * CELL, Math.round(v / CELL) * CELL);
  return [whole(c.ow), whole(c.oh)];
}
const CELL = 3;   // sensor pixels to an editing-copy pixel (engine/picture.js, the decoder)
