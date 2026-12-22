// @ts-check
// The painting in the parlour: Photos' place (the owner, 2026-12-22: "Photos should be accessible from maybe a
// painting on the wall"). In its gilt frame hangs one of the owner's own photographs, as if in oils; until there is
// one on this phone, or if they would rather, the picture painted there (the city among the stars) stays.
// Photos' library is only ever read, and only where it already is (`th-editor` in IndexedDB, and its pictures in the
// phone's private files): nothing is made, changed or sent.

import { breath } from './gl.js';

/** Which photograph hangs there: its id, or `none` for the picture painted there. */
const KEY = 'th.worlds.painting';
/** The canvas in the frame, three by four. */
export const PANEL = { W: 660, H: 880 };

/** @typedef {{ id: string, name?: string, title?: string, taken?: number, rating?: number, flag?: string, edited?: boolean, deleted?: number }} PhotoRec */

/** Photos' own list, read only. @returns {Promise<PhotoRec[]>} */
async function readPhotos() {
  // never made here: opening a database that is not there would make it
  const dbs = await indexedDB?.databases?.().catch(() => null);
  if (!dbs?.some((d) => d.name === 'th-editor')) return [];
  return new Promise((resolve) => {
    const req = indexedDB.open('th-editor');
    let made = false;
    req.onupgradeneeded = () => {
      made = true;
      req.transaction?.abort();
    };
    req.onerror = () => resolve([]);
    req.onsuccess = () => {
      const db = req.result;
      const done = (/** @type {PhotoRec[]} */ rows) => {
        db.close();
        resolve(rows);
      };
      if (made || !db.objectStoreNames.contains('photos')) return done([]);
      try {
        const g = db.transaction('photos', 'readonly').objectStore('photos').getAll();
        g.onsuccess = () => done((Array.isArray(g.result) ? g.result : []).filter((p) => p && !p.deleted));
        g.onerror = () => done([]);
      } catch {
        done([]);
      }
    };
  });
}

/** The ones most worth hanging first: picked, highly rated, worked on, then the newest. @param {PhotoRec[]} rows */
export function rankPhotos(rows) {
  const worth = (/** @type {PhotoRec} */ p) =>
    (p.flag === 'pick' ? 40 : p.flag === 'reject' ? -40 : 0) + (p.rating || 0) * 6 + (p.edited ? 12 : 0);
  return [...rows].sort((a, b) => worth(b) - worth(a) || (b.taken || 0) - (a.taken || 0));
}

/** The best picture of a photograph that this phone holds, or null. @param {PhotoRec} photo */
async function readPicture(photo) {
  const root = await navigator.storage?.getDirectory?.().catch(() => null);
  if (!root) return null;
  const edited = [
    ['view', 'pic'],
    ['thumb', 'jpg'],
  ];
  const plain = [
    ['jpg', 'jpg'],
    ['grid', 'jpg'],
  ];
  for (const [folder, type] of photo.edited ? [...edited, ...plain] : plain) {
    try {
      const dir = await root.getDirectoryHandle(folder, { create: false });
      const f = await (await dir.getFileHandle(`${photo.id}.${type}`, { create: false })).getFile();
      if (f.size) return await createImageBitmap(f);
    } catch {}
  }
  return null;
}

/**
 * Paints a picture over in oils, in place: every dab takes the colour of the calmest of the four corners round it
 * (Kuwahara's way), so that edges stay and the rest goes to strokes; then the weave, the bristles' ridges and an old
 * varnish. A row of dabs at a time, so the page is never held up.
 * @param {ImageData} img @param {number} r the brush, dots @param {() => Promise<unknown>} rest @returns {Promise<void>}
 */
export async function inOils(img, r, rest) {
  const { width: w, height: h, data } = img;
  // sums over every corner of the picture, so any square's mean and spread are a few subtractions away
  const W = w + 1;
  const sum = [0, 1, 2, 3].map(() => new Float64Array(W * (h + 1)));
  for (let y = 0; y < h; y++) {
    const row = [0, 0, 0, 0];
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
      row[0] += data[i];
      row[1] += data[i + 1];
      row[2] += data[i + 2];
      row[3] += l * l;
      const at = (y + 1) * W + x + 1;
      for (let k = 0; k < 4; k++) sum[k][at] = sum[k][at - W] + row[k];
    }
    if (y % 128 === 127) await rest();
  }
  const out = new Uint8ClampedArray(data.length);
  const light = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let least = Number.POSITIVE_INFINITY;
      let [R, G, B] = [0, 0, 0];
      for (let c = 0; c < 4; c++) {
        const x0 = Math.max(0, c & 1 ? x : x - r);
        const y0 = Math.max(0, c & 2 ? y : y - r);
        const x1 = Math.min(w, (c & 1 ? x + r : x) + 1);
        const y1 = Math.min(h, (c & 2 ? y + r : y) + 1);
        const n = (x1 - x0) * (y1 - y0);
        const [a, b, d, e] = [y1 * W + x1, y0 * W + x1, y1 * W + x0, y0 * W + x0];
        const mean = (/** @type {number} */ k) => (sum[k][a] - sum[k][b] - sum[k][d] + sum[k][e]) / n;
        const [mr, mg, mb] = [mean(0), mean(1), mean(2)];
        const l = (mr * 3 + mg * 6 + mb) / 10;
        const spread = mean(3) - l * l;
        if (spread < least) {
          least = spread;
          [R, G, B] = [mr, mg, mb];
        }
      }
      const i = (y * w + x) * 4;
      out[i] = R;
      out[i + 1] = G;
      out[i + 2] = B;
      light[y * w + x] = (R * 3 + G * 6 + B) / 10;
    }
    if (y % 48 === 47) await rest();
  }
  // a painter lifts a dark scene until it can be seen by candles: its light alone is raised, by a curve that keeps
  // black black and the middle strong, so that every colour stays as deep as it was
  let mean = 0;
  for (let i = 0; i < light.length; i += 7) mean += light[i];
  mean /= (light.length / 7) * 255;
  const curve = Math.max(0.5, Math.min(1.3, Math.log(0.36) / Math.log(Math.max(0.03, Math.min(0.95, mean)))));
  const lift = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const t = Math.max(i, 1) / 255;
    const up = t ** curve;
    lift[i] = Math.min(3.2, (up * 0.55 + up * up * (3 - 2 * up) * 0.45) / t);
  }
  const side = Float32Array.from({ length: w }, (_, x) => 1 - (1 - Math.min(1, Math.min(x, w - 1 - x) / (w * 0.2))) ** 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // the paint stands up where one stroke meets another, and catches the light from above on the left
      const a = light[Math.max(0, y - 1) * w + Math.max(0, x - 1)];
      const b = light[Math.min(h - 1, y + 1) * w + Math.min(w - 1, x + 1)];
      const ridge = Math.max(-16, Math.min(16, (b - a) * 0.34));
      const weave = ((x & 1) ^ (y & 1) ? 1.4 : -1.4) + Math.sin((x * 0.31 + light[i] * 0.4) * 1.7 + y * 0.05) * 1.6;
      // darker to the frame, and lit from the candles under it
      const shade = (0.58 + 0.42 * side[x] * side[((y * w) / h) | 0]) * (0.84 + 0.24 * (y / h));
      const k = i * 4;
      const up = lift[light[i] | 0] * 0.88;
      const grey = light[i] * up * 0.14;
      // old varnish: the lights go to honey, and nothing is ever quite black
      data[k] = (out[k] * up + grey + ridge + weave + 7) * shade;
      data[k + 1] = ((out[k + 1] * up + grey) * 0.92 + ridge + weave + 5) * shade;
      data[k + 2] = ((out[k + 2] * up + grey) * 0.78 + ridge * 0.8 + weave + 3) * shade;
      data[k + 3] = 255;
    }
    if (y % 128 === 127) await rest();
  }
}

/**
 * The painting, live.
 * @param {{ space: import('./space.js').Space }} o
 */
export function createPainting({ space }) {
  const c = document.createElement('canvas');
  c.width = PANEL.W;
  c.height = PANEL.H;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
  const tex = space.surfaces.canvasTexture();
  const surf = space.surfaces.add(space.look.live.painting, tex, 'over', { order: 1, gain: 2.1, at: ['parlour'] });
  surf.show = false;
  /** @type {PhotoRec[]} */
  let list = [];
  let index = -1;
  let gone = false;
  let job = 0;

  const keep = (/** @type {string} */ v) => {
    try {
      localStorage.setItem(KEY, v);
    } catch {}
  };
  /** Paints a picture and hangs it. @param {ImageBitmap | HTMLCanvasElement} img */
  async function hang(img) {
    const mine = ++job;
    const { W, H } = PANEL;
    const s = Math.max(W / img.width, H / img.height);
    ctx.imageSmoothingQuality = 'high';
    // a little above the middle: that is where faces are
    ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) * 0.4, img.width * s, img.height * s);
    const data = ctx.getImageData(0, 0, W, H);
    await inOils(data, 5, breath);
    if (gone || mine !== job) return;
    ctx.putImageData(data, 0, 0);
    space.surfaces.fill(tex, c);
    surf.show = true;
    space.changed();
  }
  /** @param {number} i @returns {Promise<boolean>} */
  async function show(i) {
    const p = list[i];
    const img = p && (await readPicture(p));
    if (!img || gone) {
      img?.close();
      return false;
    }
    await hang(img);
    img.close();
    index = i;
    return true;
  }

  return {
    hang,
    /** Whether there are photographs to hang here. */
    get many() {
      return list.length > 1;
    },
    /** What hangs there, as it is called. */
    get title() {
      return (index >= 0 && (list[index]?.title ?? '').trim()) || '';
    },
    /** Reads the library and hangs the one last chosen, or the best. */
    async begin() {
      list = rankPhotos(await readPhotos()).slice(0, 48);
      let had = '';
      try {
        had = localStorage.getItem(KEY) ?? '';
      } catch {}
      if (gone || !list.length || had === 'none') return;
      const from = Math.max(
        0,
        list.findIndex((p) => p.id === had),
      );
      for (let k = 0; k < Math.min(6, list.length); k++) if (await show((from + k) % list.length)) return;
    },
    /** Another photograph; after the last, the picture painted there. */
    async next() {
      for (let i = index + 1; i < list.length; i++)
        if (await show(i)) {
          keep(list[i].id);
          return;
        }
      index = -1;
      surf.show = false;
      space.changed();
      keep('none');
    },
    destroy() {
      gone = true;
      surf.show = false;
    },
  };
}
/** @typedef {ReturnType<typeof createPainting>} Painting */
