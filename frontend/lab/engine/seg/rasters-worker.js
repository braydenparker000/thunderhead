// @ts-check
// rasters.js's grey PNG work off the page's own thread: a mask of the editing copy's size is ten million pixels, and
// reading it out of a canvas and walking it took the page over a second on a phone (its reports, 2026-12: 1,130 ms held
// by rasters.js). Asked with { id, op: 'unpng', blob } or { id, op: 'png', width, height, data }; answers { id, ... }.

/** @param {Blob} b */
async function unpng(b) {
  const bm = await createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }),
    c = new OffscreenCanvas(bm.width, bm.height),
    x = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
  x.drawImage(bm, 0, 0);
  bm.close();
  const d = x.getImageData(0, 0, c.width, c.height).data,
    out = new Uint8Array(c.width * c.height);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
  return { width: c.width, height: c.height, data: out };
}
/** @param {{ width: number, height: number, data: Uint8Array }} r */
async function png(r) {
  const c = new OffscreenCanvas(r.width, r.height),
    x = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')),
    im = x.createImageData(r.width, r.height),
    px = new Uint32Array(im.data.buffer);
  for (let i = 0; i < r.data.length; i++) px[i] = 0xff000000 | (r.data[i] * 0x010101);
  x.putImageData(im, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}
self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.op === 'unpng') {
      const r = await unpng(m.blob);
      /** @type {any} */ (self).postMessage({ id: m.id, ...r }, [r.data.buffer]);
    } else if (m.op === 'png') /** @type {any} */ (self).postMessage({ id: m.id, blob: await png(m) });
    else throw new Error('rasters-worker: not asked for something it does');
  } catch (err) {
    /** @type {any} */ (self).postMessage({ id: m.id, err: String(/** @type {any} */ (err)?.message || err) });
  }
};
