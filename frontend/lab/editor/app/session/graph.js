// @ts-check
// The open photo on the render graph (docs/design/EDITOR-ARCHITECTURE.md §1.11, §9.1), for whoever draws through it (the
// viewer's graph drawer, ui/viewer/graph-draw.js, asks `session.photo()`). Made only when first asked, so a photo drawn the
// classic way decodes once: its source is copy-kept.js `graphSource` (the kept copy at once where there is one), opened by
// graph/index.js `openPhoto` with the sensor stages and the develop nodes registered. One at a time; closed when another
// photo opens. A JPEG or a stack has none yet (null).
let made = /** @type {{ id: string, p: Promise<any>, photo: any } | null} */ (null);

/** The graph photo for `id` if made, else null (asking starts making it; `ready` runs once it is there).
 * @param {string} id @param {string} kind @param {() => Promise<ArrayBuffer | Blob>} raw @param {() => void} ready */
export function graphPhoto(id, kind, raw, ready) {
  if (!id || kind !== 'raf') return null;
  if (made?.id === id) return made.photo;
  close();
  const me = /** @type {{ id: string, p: Promise<any>, photo: any }} */ ({ id, photo: null, p: Promise.resolve() });
  made = me;
  me.p = (async () => {
    await Promise.all(['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output'].map((n) => import(`/lab/engine/graph/nodes/${n}.js`)));
    const [{ graphSource }, G] = await Promise.all([import('../copy-kept.js'), import(['/lab/engine/graph', 'index.js'].join('/'))]);
    const photo = await G.openPhoto(await graphSource(id, raw));
    if (made !== me) { photo.close?.(); return; }
    me.photo = photo; ready();
  })().catch((e) => { console.warn('the graph did not open the photo', e); });   // (not asked again for this photo)
  return null;
}
/** Lets the graph photo go (another photo opens, or this one closes). */
export function close() { const m = made; made = null; try { m?.photo?.close?.(); } catch { /* gone with its device */ } }
