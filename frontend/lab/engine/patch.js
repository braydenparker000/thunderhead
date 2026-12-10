// @ts-check
// Remove's patches (retouch's content-aware fill): a region of the photo filled by a learned inpainter (seg/best.js
// LAMA, in the segmentation worker), kept as pixels on the sensor, so every edit after it (light, colour, crop, the
// export) treats the fill as the photo's own. A Remove spot of the edit (heal.js Spot, tool 'Remove') carries
// `patch: { blob, model, rect, w, h }`: `rect` the sensor rectangle [x0, y0, x1, y1] its pixels cover (sensor pixels,
// before the lens, as the spots' own places), `w` × `h` its pixels (the editing copy's: a third of the sensor's on a
// RAW). Its region is what the owner brushed (`path`, with the spot's `r`) or lassoed (`lasso`), in mask units, and the
// model, so a patch whose pixels are lost is made again from them (seg/remove.js).
//
// The pixels live beside the photo, in OPFS masks/<photo>/<blob>.patch (RGBA, 16 bits a channel: the camera's values
// as the editing copy holds them, alpha the fill's weight), and the warp pass (warp.js) lays them in from one texture
// (`atlas`), so the view and the export draw the same fill at every zoom. The photo is drawn again once a patch that was
// not here has loaded (seg/rasters.js `onLoaded`).
import { fromUpright, PATCHES, PATCH_ROWS } from './warp.js';
import { tell } from './seg/rasters.js';

export { PATCHES, PATCH_ROWS };
/** @typedef {{ w: number, h: number, data: Uint16Array }} Pixels
 * @typedef {{ blob: string, model: string, rect: number[], w: number, h: number }} Patch
 * @typedef {{ x: number, y: number, r: number, path?: number[], lasso?: number[] }} Region mask units */

// ---- the region, on the editing copy ----
/** Where a region lies on the editing copy, with room round it for the fill to see what surrounds it: the crop
 * ([x, y, w, h] in copy pixels), its pixels, the hole (1 where filled) and the copy's cell (sensor pixels to a copy pixel).
 * @param {Region} reg @param {any} g geometry (warp.js Geo) @param {{ proxy: Uint16Array, width: number, height: number }} img */
export function cropFor(reg, g, img) {
  const c = placeOf(reg, g, g.W / img.width, img.width, img.height, Infinity), rgba = new Uint16Array(c.w * c.h * 4);
  for (let y = 0; y < c.h; y++) rgba.set(img.proxy.subarray(((c.y + y) * img.width + c.x) * 4, ((c.y + y) * img.width + c.x + c.w) * 4), y * c.w * 4);
  return { ...c, rgba };
}
/** The same at the sensor's full resolution (one sensor pixel a pixel, `cell` 1), its pixels made by `read` (full.js
 * `crop`): a removed thing is then filled at the detail the photo has, sharp at 100 % and in the export. Null where
 * there is no reader, or the region is too large to fill at full size (`MAX_FULL`: the editing copy's crop is used).
 * @param {Region} reg @param {any} g @param {((x: number, y: number, w: number, h: number) => Promise<Uint16Array | null>) | null | undefined} read */
export async function cropFull(reg, g, read) {
  if (!read) return null;
  const c = placeOf(reg, g, 1, g.W, g.H, MAX_FULL);
  if (!c) return null;
  const rgba = await read(c.x, c.y, c.w, c.h);
  return rgba ? { ...c, rgba } : null;
}
/** The longest side of a full-size crop (sensor pixels: 4 MP, about 34 MB of pixels and 100 MB of the fill's planes at
 * most): a hole whose crop is larger is filled on the editing copy. */
export const MAX_FULL = 2048;
/** The crop's place and hole at `cell` sensor pixels a pixel on a picture w × h; null when it is longer than `most`.
 * @param {Region} reg @param {any} g @param {number} cell @param {number} W @param {number} H @param {number} most */
function placeOf(reg, g, cell, W, H, most) {
  const uw = g.rot % 2 ? g.H : g.W, at = (/** @type {number} */ x, /** @type {number} */ y) => fromUpright(g, x * uw, y * uw).map((v) => v / cell);
  const poly = reg.lasso && reg.lasso.length >= 6 ? chunk(reg.lasso).map(([x, y]) => at(x, y)) : null;
  const dots = poly ? [] : chunk(reg.path && reg.path.length >= 2 ? reg.path : [reg.x, reg.y]).map(([x, y]) => at(x, y)), rad = (reg.r * uw) / cell;
  const pts = poly || dots, pad = poly ? 0 : rad;
  let x0 = Math.min(...pts.map((p) => p[0])) - pad, x1 = Math.max(...pts.map((p) => p[0])) + pad, y0 = Math.min(...pts.map((p) => p[1])) - pad, y1 = Math.max(...pts.map((p) => p[1])) + pad;
  const room = Math.max(24, 0.75 * Math.max(x1 - x0, y1 - y0));   // what surrounds it, as much again on each side
  x0 = Math.max(0, Math.floor(x0 - room)); y0 = Math.max(0, Math.floor(y0 - room)); x1 = Math.min(W, Math.ceil(x1 + room)); y1 = Math.min(H, Math.ceil(y1 + room));
  const w = Math.min(W, Math.max(8, x1 - x0)), h = Math.min(H, Math.max(8, y1 - y0));
  x0 = Math.max(0, Math.min(x0, W - w)); y0 = Math.max(0, Math.min(y0, H - h));
  if (Math.max(w, h) > most) return /** @type {any} */ (null);
  const hole = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = x0 + x + 0.5, py = y0 + y + 0.5;
    hole[y * w + x] = poly ? +inside(poly, px, py) : +dots.some((d, i) => near(d, dots[i + 1] || d, px, py) <= rad);
  }
  return { x: x0, y: y0, w, h, hole, cell };
}
const chunk = (/** @type {number[]} */ a) => Array.from({ length: a.length >> 1 }, (_, i) => [a[2 * i], a[2 * i + 1]]);
/** Even-odd. @param {number[][]} p @param {number} x @param {number} y */
function inside(p, x, y) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
/** Distance from (x, y) to the segment a–b. @param {number[]} a @param {number[]} b @param {number} x @param {number} y */
function near(a, b, x, y) { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0; return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); }

/** The crop as the inpainter sees a photo: 8 bits, gamma-encoded against its own bright end (the copy's values are the
 * camera's, linear). Returns the picture and the white it was scaled to. @param {{ w: number, h: number, rgba: Uint16Array }} c */
export function toPicture(c) {
  const v = []; for (let i = 0; i < c.w * c.h; i += 7) v.push(Math.max(c.rgba[i * 4], c.rgba[i * 4 + 1], c.rgba[i * 4 + 2]));
  v.sort((a, b) => a - b);
  const white = Math.max(64, v[Math.floor(v.length * 0.995)] || 1), data = new Uint8ClampedArray(c.w * c.h * 4);
  for (let i = 0; i < c.w * c.h; i++) { for (let k = 0; k < 3; k++) data[i * 4 + k] = 255 * Math.min(1, c.rgba[i * 4 + k] / white) ** (1 / 2.2); data[i * 4 + 3] = 255; }
  return { picture: { width: c.w, height: c.h, data }, white };
}
/** The patch from the inpainter's answer (three planes, 0..255, the crop's size): back to the camera's values, the
 * fill where the hole is and a little round it (a soft edge of two copy pixels), nothing elsewhere.
 * @param {ReturnType<typeof cropFor>} c @param {Float32Array} rgb @param {number} white @returns {Pixels & { rect: number[] }} */
export function patchOf(c, rgb, white) {
  // the soft edge: two copy pixels wide whatever the patch's resolution (six sensor pixels at full size on a RAW)
  const { w, h } = c, n = w * h, a = soften(c.hole, w, h, Math.max(1, Math.round(3 / c.cell)));
  let bx0 = w, by0 = h, bx1 = -1, by1 = -1;   // only the fill and its edge are kept: the crop's context is the photo's own
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a[y * w + x] > 0) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
  if (bx1 < 0) { bx0 = by0 = 0; bx1 = by1 = 0; }
  const pw = bx1 - bx0 + 1, ph = by1 - by0 + 1, data = new Uint16Array(pw * ph * 4);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const i = (by0 + y) * w + bx0 + x, o = (y * pw + x) * 4;
    for (let k = 0; k < 3; k++) {
      const ch = rgb[k * n + i], u = Number.isFinite(ch) ? Math.max(0, Math.min(1, ch / 255)) : 0;
      data[o + k] = a[i] > 0 ? Math.round(Math.min(65535, white * u ** 2.2)) : c.rgba[i * 4 + k];
    }
    data[o + 3] = Math.round(a[i] * 65535);
  }
  return { w: pw, h: ph, data, rect: [(c.x + bx0) * c.cell, (c.y + by0) * c.cell, (c.x + bx0 + pw) * c.cell, (c.y + by0 + ph) * c.cell] };
}
/** The hole grown by `k` pixels and its edge softened over twice that: the fill's weight. @param {Float32Array} m @param {number} w @param {number} h @param {number} [k] */
function soften(m, w, h, k = 1) {
  let grow = m;
  for (let j = 0; j < k; j++) { const g = new Float32Array(m.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) v = Math.max(v, grow[Y * w + X]); } g[y * w + x] = v; } grow = g; }
  let out = grow;
  for (let j = 0; j < k; j++) { const o = new Float32Array(m.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, q = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) { s += out[Y * w + X]; q++; } } o[y * w + x] = s / q; } out = o; }
  for (let i = 0; i < m.length; i++) out[i] = Math.max(m[i], out[i]);
  return out;
}

// ---- kept beside the photo ----
const held = /** @type {Map<string, Pixels>} */ (new Map()), loading = /** @type {Set<string>} */ (new Set()), missing = /** @type {Set<string>} */ (new Set());
let lost = /** @type {((spot: any) => void)[]} */ ([]);
/** Called with a Remove spot whose patch's pixels are not on this phone (seg/remove.js makes them again). @param {(spot: any) => void} fn */
export const onMissing = (fn) => { lost.push(fn); return () => { lost = lost.filter((f) => f !== fn); }; };
const dirOf = async (/** @type {string} */ photo, create = false) => (await (await navigator.storage.getDirectory()).getDirectoryHandle('masks', { create })).getDirectoryHandle(photo, { create });
/** A patch's blob name: its pixels' SHA-256. @param {Pixels} p */
export async function blobOf(p) { const h = new Uint8Array(await crypto.subtle.digest('SHA-256', /** @type {BufferSource} */ (new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength)))); return `rm-${Array.from(h.subarray(0, 10), (b) => b.toString(16).padStart(2, '0')).join('')}`; }
/** Keeps a patch beside a photo (and holds it for the warp); its blob name. @param {string} photo @param {Pixels} p @param {string} [name] */
export async function save(photo, p, name) {
  const id = name || (await blobOf(p)), head = new Uint32Array([0x31504854, p.w, p.h]);   // 'THP1'
  try { const f = await (await dirOf(photo, true)).getFileHandle(`${id}.patch`, { create: true }), wr = await f.createWritable(); await wr.write(new Blob(/** @type {BlobPart[]} */ ([head, p.data]))); await wr.close(); } catch { /* no OPFS: held for this session */ }
  hold(id, p);
  return id;
}
/** Holds a patch's pixels for the warp, and draws the photo again. @param {string} blob @param {Pixels} p */
export function hold(blob, p) { held.set(blob, p); missing.delete(blob); tell(); }
/** A kept patch, or null. @param {string} photo @param {string} blob @returns {Promise<Pixels | null>} */
export async function load(photo, blob) {
  try {
    const b = new Uint8Array(await (await (await (await dirOf(photo)).getFileHandle(`${blob}.patch`)).getFile()).arrayBuffer());
    if (b.byteLength < 12) return null;
    const u = new Uint32Array(b.buffer, 0, 3);
    if (u[0] !== 0x31504854 || !u[1] || !u[2] || b.byteLength !== 12 + u[1] * u[2] * 8) return null;
    return { w: u[1], h: u[2], data: new Uint16Array(b.buffer.slice(12)) };
  } catch { return null; }
}
/** Which photo's folder holds a patch (when the photo is not named). @param {string} blob */
async function find(blob) {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('masks').catch(() => null);
  if (root) for await (const [photo, h] of /** @type {any} */ (root).entries()) if (h.kind === 'directory') { try { await h.getFileHandle(`${blob}.patch`); return /** @type {string} */ (photo); } catch { /* not here */ } }
  return '';
}
let photoNow = '';
/** The photo whose patches are drawn (its folder is where they are read from). @param {string} photo */
export const open = (photo) => { if (photo !== photoNow) { held.clear(); missing.clear(); atlas = null; atlasKey = ''; photoNow = photo; } };

// ---- for the warp pass ----
let atlasKey = '', atlas = /** @type {{ key: string, w: number, h: number, data: Uint16Array } | null} */ (null);
/** The patches of a spot list as the warp pass carries them: rows (counts; then each patch's sensor rectangle and its
 * place in the atlas) and the atlas (one RGBA 16-bit picture, the patches side by side), or null when there are none
 * (or none has loaded yet: those load, and the photo is drawn again). @param {any[] | null | undefined} spots */
export function patchRows(spots) {
  const list = (spots || []).filter((s) => s?.tool === 'Remove' && s.patch?.blob).slice(0, PATCHES), have = /** @type {{ p: Patch, px: Pixels, o: number }[]} */ ([]);
  for (const s of list) {
    const px = held.get(s.patch.blob);
    if (px) { have.push({ p: s.patch, px, o: s.opacity ?? 1 }); continue; }
    const b = s.patch.blob;
    if (!loading.has(b) && !missing.has(b)) {
      loading.add(b);
      void (photoNow ? Promise.resolve(photoNow) : find(b)).then((ph) => load(ph, b)).then((got) => { if (got) hold(b, got); else { missing.add(b); for (const f of [...lost]) f(s); } }).finally(() => loading.delete(b));
    }
  }
  if (!have.length) return null;
  // side by side in one texture of at most ATLAS pixels each way: the largest patches drawn from a half-size copy until they fit
  for (let i = 0; i < 24 && (have.reduce((s, x) => s + x.px.w, 0) > ATLAS || Math.max(...have.map((x) => x.px.h)) > ATLAS); i++) {
    const big = have.reduce((a, x) => (x.px.w * x.px.h > a.px.w * a.px.h ? x : a));
    big.px = half(big.px);
  }
  const W = have.reduce((s, x) => s + x.px.w, 0), H = Math.max(...have.map((x) => x.px.h));
  const key = have.map((x) => `${x.p.blob}:${x.px.w}`).join(',');
  if (key !== atlasKey) {
    const data = new Uint16Array(W * H * 4); let at = 0;
    for (const x of have) { for (let y = 0; y < x.px.h; y++) data.set(x.px.data.subarray(y * x.px.w * 4, (y + 1) * x.px.w * 4), (y * W + at) * 4); at += x.px.w; }
    atlas = { key, w: W, h: H, data }; atlasKey = key;
  }
  // rows: [count, atlas width, atlas height, 0]; then each patch's sensor rectangle [x0, y0, x1, y1] and its place in
  // the atlas [x, opacity, w, h] (the patches lie side by side from the atlas's top, so its y is always 0)
  const rows = new Float32Array(PATCH_ROWS * 4); rows.set([have.length, W, H, 0]);
  let at = 0;
  have.forEach((x, i) => { rows.set(x.p.rect, 4 + i * 8); rows.set([at, x.o, x.px.w, x.px.h], 8 + i * 8); at += x.px.w; });
  return { rows, atlas: /** @type {NonNullable<typeof atlas>} */ (atlas) };
}
/** What the warp node's cache key takes of the patches: which are drawn now. @param {any[] | null | undefined} spots */
export const patchKey = (spots) => (spots || []).filter((s) => s?.tool === 'Remove' && s.patch?.blob).map((s) => `${s.patch.blob}:${held.has(s.patch.blob) ? 1 : 0}:${s.opacity ?? 1}`).join(',');

/** The atlas's largest side (WebGPU's least maxTextureDimension2D: every phone has it). */
const ATLAS = 8192;
/** A patch at half size (each pixel the mean of four), for an atlas it would not fit. @param {Pixels} p @returns {Pixels} */
function half(p) {
  const w = Math.max(1, p.w >> 1), h = Math.max(1, p.h >> 1), data = new Uint16Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) {
    const at = (/** @type {number} */ X, /** @type {number} */ Y) => p.data[(Math.min(p.h - 1, Y) * p.w + Math.min(p.w - 1, X)) * 4 + k];
    data[(y * w + x) * 4 + k] = (at(2 * x, 2 * y) + at(2 * x + 1, 2 * y) + at(2 * x, 2 * y + 1) + at(2 * x + 1, 2 * y + 1) + 2) >> 2;
  }
  return { w, h, data };
}
