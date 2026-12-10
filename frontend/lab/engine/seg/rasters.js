// @ts-check
// Where an AI mask's pixels live: beside the photo on the phone, in OPFS masks/<photo>/<blob>.png (the place the edit
// document names for them, doc/types.js MaskItem `raster`, and the one its backup reads and restores, doc/backup.js),
// as an 8-bit grey PNG. The document holds only { blob, model, w, h }; the engine draws a raster item from its pixels at
// `raster.data` (engine/local.js), so `attach` hands the engine the document's layers with each AI item's pixels laid
// on, the same object for the same blob every time (brush.js uploads a raster again only when that object changes),
// loading what is not here yet and saying so through `onLoaded` (the photo is then drawn again).

/** @typedef {{ width: number, height: number, data: Uint8Array }} Raster */
const held = /** @type {Map<string, { blob: string, model: string, w: number, h: number, data: Uint8Array }>} */ (
  new Map()
);
const loading = /** @type {Map<string, Promise<unknown>>} */ (new Map());
const missing = /** @type {Set<string>} */ (new Set());
let heard = /** @type {(() => void)[]} */ ([]),
  lost = /** @type {((r: any, photo: string) => void)[]} */ ([]);
/** Called with an item's raster ({ blob, model, w, h, source? }) whose pixels are not on this phone (a document restored
 * or synced without its masks folder): layer.js `remake` makes them again from what the item recorded. @param {(r: any, photo: string) => void} fn */
export const onMissing = (fn) => {
  lost.push(fn);
  return () => {
    lost = lost.filter((f) => f !== fn);
  };
};
/** Called once a raster that `attach` lacked has loaded. @param {() => void} fn */
export const onLoaded = (fn) => {
  heard.push(fn);
  return () => {
    heard = heard.filter((f) => f !== fn);
  };
};

/** Says something the engine draws has loaded (patch.js: a Remove patch), so the photo is drawn again. */
export const tell = () => {
  for (const f of [...heard]) f();
};
const dirOf = async (/** @type {string} */ photo, create = false) =>
  (await (await navigator.storage.getDirectory()).getDirectoryHandle('masks', { create })).getDirectoryHandle(photo, {
    create,
  });
/** A blob's name for these pixels: the first 20 hex digits of their SHA-256 (with the size), so the same mask is one file. @param {Raster} r */
export async function blobId(r) {
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, r.width);
  new DataView(head.buffer).setUint32(4, r.height);
  const all = new Uint8Array(8 + r.data.length);
  all.set(head);
  all.set(r.data, 8);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return `ai-${Array.from(h.subarray(0, 10), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
// The PNG work is done off the page's own thread (rasters-worker.js: a mask of the editing copy's size held the page
// over a second, the phone's reports of 2026-12); here only where a worker is not to be had (a test, an old browser).
let worker = /** @type {Worker | null} */ (null),
  noWorker = typeof Worker !== 'function' || typeof location === 'undefined',
  asks = 0;
const waiting = /** @type {Map<number, { ok: (v: any) => void, no: (e: Error) => void }>} */ (new Map());
/** Asks the worker; rejects where there is none (the caller does the work here). @param {Record<string, unknown>} msg */
function away(msg) {
  return new Promise((ok, no) => {
    if (noWorker) {
      no(new Error('no worker'));
      return;
    }
    try {
      if (!worker) {
        const w = new Worker(new URL('./rasters-worker.js', import.meta.url), { type: 'module', name: 'rasters' });
        w.onmessage = (e) => {
          const p = waiting.get(e.data?.id);
          if (!p) return;
          waiting.delete(e.data.id);
          if (e.data.err) p.no(new Error(e.data.err));
          else p.ok(e.data);
        };
        w.onerror = () => {
          noWorker = true;
          worker = null;
          for (const p of waiting.values()) p.no(new Error('the rasters worker failed'));
          waiting.clear();
        };
        worker = w;
      }
      const id = ++asks;
      waiting.set(id, { ok, no });
      worker.postMessage({ id, ...msg });
    } catch (err) {
      noWorker = true;
      no(/** @type {Error} */ (err));
    }
  });
}
/** An r8 raster as a grey PNG. @param {Raster} r @returns {Promise<Blob>} */
export async function png(r) {
  try {
    return (await away({ op: 'png', width: r.width, height: r.height, data: r.data })).blob;
  } catch {
    /* here, below */
  }
  const c = new OffscreenCanvas(r.width, r.height),
    x = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')),
    im = x.createImageData(r.width, r.height);
  for (let i = 0; i < r.data.length; i++) {
    const v = r.data[i];
    im.data[i * 4] = v;
    im.data[i * 4 + 1] = v;
    im.data[i * 4 + 2] = v;
    im.data[i * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}
/** A grey PNG back as an r8 raster, exactly (no colour conversion, no premultiplying). @param {Blob} b @returns {Promise<Raster>} */
export async function unpng(b) {
  try {
    const r = await away({ op: 'unpng', blob: b });
    return { width: r.width, height: r.height, data: r.data };
  } catch {
    /* here, below */
  }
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
/** Keeps a mask beside photo `photo`; its blob's name (the document's `raster.blob`), or `name` (a mask made again
 * under the name its item records). @param {string} photo @param {Raster} r @param {string} [name] */
export async function save(photo, r, name) {
  const id = name || (await blobId(r)),
    dir = await dirOf(photo, true),
    w = await (await dir.getFileHandle(`${id}.png`, { create: true })).createWritable();
  await w.write(await png(r));
  await w.close();
  return id;
}
/** A kept mask, or null when it is not on this phone. @param {string} photo @param {string} blob @returns {Promise<Raster | null>} */
export async function load(photo, blob) {
  try {
    return await unpng(await (await (await dirOf(photo)).getFileHandle(`${blob}.png`)).getFile());
  } catch {
    return null;
  }
}
/** Which photo's folder holds a blob (the engine's hook knows the blob only). @param {string} blob */
async function find(blob) {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('masks').catch(() => null);
  if (root)
    for await (const [photo, h] of /** @type {any} */ (root).entries())
      if (h.kind === 'directory') {
        try {
          await h.getFileHandle(`${blob}.png`);
          return /** @type {string} */ (photo);
        } catch {
          /* not here */
        }
      }
  return '';
}
/** Removes a photo's kept masks (the photo deleted for good). @param {string} photo */
export async function drop(photo) {
  try {
    await (await (await navigator.storage.getDirectory()).getDirectoryHandle('masks')).removeEntry(photo, {
      recursive: true,
    });
  } catch {
    /* none */
  }
}
/** Holds a mask just made, so the engine has it before it is read back (and it is never read for nothing); a mask
 * made again for a blob that was missing is drawn from then on. @param {{ blob: string, model: string, w: number, h: number }} r @param {Uint8Array} data */
export function hold(r, data) {
  const x = { ...r, data };
  held.set(r.blob, x);
  if (missing.delete(r.blob)) for (const f of [...heard]) f();
  return x;
}

let active = '';
/** Sets the open photo's id so `attach` reads only that photo's OPFS masks folder (pasting an AI layer onto another photo triggers `remake`). @param {string} photo */
export const forPhoto = (photo) => {
  if (active !== photo) {
    active = photo || '';
    held.clear();
    missing.clear();
  }
};

/** The document's layers with each AI item's pixels laid on (`raster.data`), for the engine (graph/params.js `frameArgs`).
 * An item whose pixels are not here yet goes as it is (drawn as no mask) while they load. @param {any[]} layers @param {string} [photo] */
export function attach(layers, photo = '') {
  if (!Array.isArray(layers) || !layers.some((l) => l?.mask?.items?.some((/** @type {any} */ m) => m?.raster?.blob)))
    return layers;
  const pid = photo || active;
  return layers.map((l) => {
    const items = l?.mask?.items;
    if (!items?.some((/** @type {any} */ m) => m?.raster?.blob && !m.raster.data)) return l;
    return {
      ...l,
      mask: {
        ...l.mask,
        items: items.map((/** @type {any} */ m) => {
          const b = m?.raster?.blob;
          if (!b || m.raster.data) return m;
          const got = held.get(b);
          if (got) return { ...m, raster: got };
          if (!loading.has(b) && !missing.has(b))
            loading.set(
              b,
              (async () => {
                const expected = active,
                  dir = pid || (await find(b));
                const r = dir ? await load(dir, b) : null;
                if (active !== expected) return;
                if (r) {
                  held.set(b, { ...m.raster, w: r.width, h: r.height, data: r.data });
                  for (const f of [...heard]) f();
                } else {
                  missing.add(b);
                  for (const f of [...lost]) f(m.raster, pid);
                }
              })()
                .catch(() => {
                  if (active === pid || !active) missing.add(b);
                })
                .finally(() => loading.delete(b)),
            );
          return m;
        }),
      },
    };
  });
}
/** Whether an AI mask's pixels are already loaded in memory. @param {string} blob */
export const isLoaded = (blob) => held.has(blob);
/** Lets the pixels held for the engine go (another photo opened). */
export const forget = () => {
  active = '';
  held.clear();
  missing.clear();
};
