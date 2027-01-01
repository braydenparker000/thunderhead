// @ts-check
// A tile's own proportion (its width over its height), which the Library's grid lays whole photos out by
// (ui/library/grid.js). Read from the file's first bytes: a tile is a JPEG the app made (store.js `reduced`, the
// editor's `saveTile`), so its size stands near its start and nothing is decoded. A camera's own JPEG, which may be
// turned by its Exif, is decoded small instead.

/** The size in a JPEG's first bytes, or null where it is not there or the file carries Exif. @param {Uint8Array} b @returns {{ w: number, h: number } | null} */
export function sizeIn(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; ) {
    const m = b[i + 1];
    if (m === 0xe1) return null; // Exif may turn it
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}
/** A tile file's proportion to three places; 0 when it cannot be told. @param {Blob | null} blob @returns {Promise<number>} */
export async function shapeOf(blob) {
  if (!blob) return 0;
  try {
    let s = sizeIn(new Uint8Array(await blob.slice(0, 2048).arrayBuffer()));
    if (!s) {
      const bm = await createImageBitmap(blob, { resizeWidth: 96 });
      s = { w: bm.width, h: bm.height };
      bm.close();
    }
    return s.w && s.h ? Math.round((s.w / s.h) * 1000) / 1000 : 0;
  } catch {
    return 0;
  }
}
