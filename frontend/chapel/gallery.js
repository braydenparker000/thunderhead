// @ts-check
// Your own photography mounted in the West wall's walnut & gilt frame (APP_PHOTOS_AlpinePrint): reads the phone's
// on-device Photos library strictly read-only (`th-editor` IndexedDB — only if it already exists, never created or
// mutated — and OPFS `view/` / `thumb/` / `jpg/` / `grid/` with `{ create: false }`), rendering the chosen photograph
// into the exact mat opening inside the frame, lit softly by the desk candle's flicker. If no local photos exist (or
// the owner cycles back to the chapel's own print), the surface hides cleanly and the Cycles Alpine Print shows.

import { GROUPS } from './flicker.js';
import { anisotropic, levelsOf, put, storage, texture } from './gl.js';

const KEY = 'th.chapel.print';
const CANVAS_W = 640;
const CANVAS_H = 436;
/** A photo is decoded this wide, half as wide again as the print it is drawn into (a camera's 12 megapixels decoded
 * whole held 48 MB for the moment it took); a panorama too low for the print at that width, by its height instead. */
export const DECODE_W = 960;

/** @typedef {{ id: string, name?: string, title?: string, taken?: number, rating?: number, flag?: string, edited?: boolean, deleted?: number }} PhotoRec */

/** Builds the exact inner-mat quad on the West wall from `scene.hotspots.photos`, facing +X.
 * @param {any} scene @returns {import('./surfaces.js').MeshDef | null} */
function frameQuad(scene) {
  const list = scene?.hotspots?.photos;
  const box = Array.isArray(list) ? list.find((b) => b.name === 'APP_PHOTOS_AlpinePrint') : null;
  if (!box?.min || !box?.max) return null;
  const x = box.max[0] + 0.003;
  const y0 = box.min[1] + 0.003;
  const y1 = box.max[1] - 0.003;
  const z0 = box.min[2] + 0.004;
  const z1 = box.max[2] - 0.004;
  // Looking West (-X): +Z is left (u = 0), -Z is right (u = 1); +Y is top (v = 1).
  return {
    pos: [
      [x, y0, z1],
      [x, y0, z0],
      [x, y1, z0],
      [x, y1, z1],
    ],
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    idx: [0, 1, 2, 0, 2, 3],
  };
}

/** Reads `th-editor` photos strictly read-only without ever creating the database. @returns {Promise<PhotoRec[]>} */
async function readPhotos() {
  if (typeof indexedDB === 'undefined') return [];
  // Never create `th-editor` if Photos hasn't created it yet
  if (typeof indexedDB.databases === 'function') {
    const dbs = await indexedDB.databases().catch(() => null);
    if (!dbs?.some((d) => d.name === 'th-editor')) return [];
  } else {
    return [];
  }
  return new Promise((resolve) => {
    let created = false;
    const req = indexedDB.open('th-editor');
    req.onupgradeneeded = () => {
      created = true;
      req.transaction?.abort();
    };
    req.onerror = () => resolve([]);
    req.onsuccess = () => {
      const db = req.result;
      if (created || !db.objectStoreNames.contains('photos')) {
        db.close();
        resolve([]);
        return;
      }
      try {
        const tx = db.transaction('photos', 'readonly');
        const g = tx.objectStore('photos').getAll();
        g.onsuccess = () => {
          db.close();
          const rows = Array.isArray(g.result) ? g.result : [];
          resolve(rows.filter((p) => p && !p.deleted));
        };
        g.onerror = () => {
          db.close();
          resolve([]);
        };
      } catch {
        db.close();
        resolve([]);
      }
    };
  });
}

/** Orders photos so picks, high-rated, and edited prints surface naturally first. @param {PhotoRec[]} rows */
function rankPhotos(rows) {
  return [...rows].sort((a, b) => {
    const score = (/** @type {PhotoRec} */ p) =>
      (p.flag === 'pick' ? 40 : p.flag === 'reject' ? -40 : 0) + (p.rating || 0) * 6 + (p.edited ? 12 : 0);
    const diff = score(b) - score(a);
    return diff || (b.taken || 0) - (a.taken || 0);
  });
}

/** Reads the best available rendered JPEG for `photo` from OPFS without creating directories. @param {PhotoRec} photo */
async function readPhotoBlob(photo) {
  const root = await navigator.storage?.getDirectory?.().catch(() => null);
  if (!root) return null;
  /** @type {[string, string][]} */
  const tries = [
    ...(photo.edited
      ? /** @type {[string, string][]} */ ([
          ['view', `${photo.id}.pic`],
          ['thumb', `${photo.id}.jpg`],
        ])
      : []),
    ['jpg', `${photo.id}.jpg`],
    ['grid', `${photo.id}.jpg`],
  ];
  for (const [folder, file] of tries) {
    try {
      const dir = await root.getDirectoryHandle(folder, { create: false });
      const fh = await dir.getFileHandle(file, { create: false });
      const f = await fh.getFile();
      if (f.size > 0) return f;
    } catch {
      /* try next fallback */
    }
  }
  return null;
}

/**
 * A photo decoded for the print: DECODE_W wide, or, if that leaves it lower than the print, half as high again as
 * the print (its width as its shape gives). Null if it does not decode.
 * @param {Blob} blob @returns {Promise<ImageBitmap | null>}
 */
export async function decodePrint(blob) {
  const wide = await createImageBitmap(blob, { resizeWidth: DECODE_W, resizeQuality: 'high' }).catch(() => null);
  if (!wide || wide.height >= CANVAS_H) return wide;
  wide.close();
  return createImageBitmap(blob, { resizeHeight: Math.round(CANVAS_H * 1.5), resizeQuality: 'high' }).catch(() => null);
}

/** Draws `img` into the framed print canvas with warm archival paper tone, subtle bevel shadow, and glass sheen.
 * @param {CanvasRenderingContext2D} ctx @param {CanvasImageSource} img */
function drawFramedPrint(ctx, img) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Aspect-preserving center crop (never stretches 3:2, 4:3, or portrait photos)
  const any = /** @type {any} */ (img);
  const sw = any.naturalWidth || any.width || w;
  const sh = any.naturalHeight || any.height || h;
  const scale = Math.max(w / sw, h / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);

  // Gentle candlelit evening grading so the print belongs naturally inside the chapel's warm light
  ctx.fillStyle = 'rgba(26, 17, 9, 0.24)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255, 212, 152, 0.06)';
  ctx.fillRect(0, 0, w, h);

  // Soft warm glass reflection from the upper-right chapel chandelier & desk lamp
  const sheen = ctx.createLinearGradient(w * 0.15, 0, w * 0.85, h);
  sheen.addColorStop(0, 'rgba(255, 236, 204, 0.08)');
  sheen.addColorStop(0.35, 'rgba(255, 226, 184, 0.02)');
  sheen.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  // Subtle recessed mat-bevel shadow along all four inner edges
  const top = ctx.createLinearGradient(0, 0, 0, 26);
  top.addColorStop(0, 'rgba(10, 7, 4, 0.56)');
  top.addColorStop(1, 'rgba(10, 7, 4, 0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, 26);

  const bot = ctx.createLinearGradient(0, h - 18, 0, h);
  bot.addColorStop(0, 'rgba(10, 7, 4, 0)');
  bot.addColorStop(1, 'rgba(10, 7, 4, 0.34)');
  ctx.fillStyle = bot;
  ctx.fillRect(0, h - 18, w, 18);

  const left = ctx.createLinearGradient(0, 0, 20, 0);
  left.addColorStop(0, 'rgba(10, 7, 4, 0.38)');
  left.addColorStop(1, 'rgba(10, 7, 4, 0)');
  ctx.fillStyle = left;
  ctx.fillRect(0, 0, 20, h);

  const right = ctx.createLinearGradient(w - 20, 0, w, 0);
  right.addColorStop(0, 'rgba(10, 7, 4, 0)');
  right.addColorStop(1, 'rgba(10, 7, 4, 0.38)');
  ctx.fillStyle = right;
  ctx.fillRect(w - 20, 0, 20, h);
}

/**
 * Mounts the owner's local Photos print inside the West wall frame.
 * @param {{ chapel: import('./chapel.js').Chapel, scene: any }} o
 */
export function createGallery({ chapel, scene }) {
  const quad = frameQuad(scene);
  if (!quad) {
    return {
      count: 0,
      label: () => 'The Alpine print',
      next: async () => false,
      setImage: () => {},
      destroy() {},
    };
  }
  const c = document.createElement('canvas');
  c.width = CANVAS_W;
  c.height = CANVAS_H;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');

  const { gl } = chapel;
  const none = texture(gl); // nothing to show until a print is drawn
  /** @type {WebGLTexture | null} the print's picture: made at its first drawing, with all its mipmaps (it is sent up
   * again with each print) */
  let tex = null;
  const deskGroup = GROUPS.findIndex((g) => g.name === 'desk');
  const surf = chapel.surfaces.add(quad, none, 'over', {
    order: 1.5,
    ...(deskGroup >= 0 ? { lit: { group: deskGroup, share: 0.45 } } : {}),
  });
  surf.show = false;

  /** The print as drawn on the canvas, sent up. */
  function send() {
    if (!tex) {
      tex = storage(gl, CANVAS_W, CANVAS_H, levelsOf(CANVAS_W, CANVAS_H));
      anisotropic(gl);
      surf.tex = tex;
    }
    put(gl, tex, c);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** @type {PhotoRec[]} */
  let list = [];
  /** Index into `list`, or -1 when showing the chapel's own Alpine print. */
  let index = -1;
  let alive = true;

  /** @param {CanvasImageSource} img */
  function setImage(img) {
    if (!alive || !ctx) return;
    drawFramedPrint(ctx, img);
    send();
    surf.show = true;
    chapel.changed();
  }

  /** @param {number} idx */
  async function showAt(idx) {
    if (!alive) return false;
    if (idx < 0 || idx >= list.length) {
      index = -1;
      surf.show = false;
      chapel.changed();
      try {
        localStorage.setItem(KEY, 'chapel');
      } catch {}
      return true;
    }
    const rec = list[idx];
    const blob = await readPhotoBlob(rec);
    if (!alive || !blob) return false;
    const bmp = await decodePrint(blob);
    if (!bmp) return false;
    if (!alive || !ctx) {
      bmp.close();
      return false;
    }
    drawFramedPrint(ctx, bmp);
    bmp.close();
    send();
    surf.show = true;
    index = idx;
    chapel.changed();
    try {
      localStorage.setItem(KEY, rec.id);
    } catch {}
    return true;
  }

  // Load asynchronously after the room appears (never delays initial paint)
  (async () => {
    const rows = rankPhotos(await readPhotos());
    if (!alive || !rows.length) return;
    list = rows.slice(0, 36);
    let saved = '';
    try {
      saved = localStorage.getItem(KEY) || '';
    } catch {}
    if (saved === 'chapel') return;
    const start = saved
      ? Math.max(
          0,
          list.findIndex((p) => p.id === saved),
        )
      : 0;
    for (let k = 0; k < Math.min(list.length, 6); k++) {
      if (await showAt((start + k) % list.length)) break;
    }
  })().catch(() => {});

  return {
    /** Number of on-device photos available to mount. */
    get count() {
      return list.length;
    },
    /** Human-readable name for the callout card. */
    label() {
      if (index < 0 || !list[index]) return 'The Alpine print';
      const p = list[index];
      return p.title?.trim() || 'Your framed print';
    },
    /** Cycles to the next on-device photo (wrapping once through the chapel's own Alpine print). */
    async next() {
      if (!list.length) return false;
      if (index < 0) {
        for (let k = 0; k < list.length; k++) {
          if (await showAt(k)) return true;
        }
        return false;
      }
      if (index + 1 >= list.length) return showAt(-1);
      for (let k = index + 1; k < list.length; k++) {
        if (await showAt(k)) return true;
      }
      return showAt(-1);
    },
    setImage,
    destroy() {
      alive = false;
      surf.show = false;
      gl.deleteTexture(tex);
      gl.deleteTexture(none);
    },
  };
}
