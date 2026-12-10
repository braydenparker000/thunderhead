// @ts-check
// "Send to Thunderhead": the self-test's report (JSON) and its crops (PNG) put, one file a request, in the owner's private
// bucket behind sign-in (backend/src/areas/selftest/routes.ts, shared/contract/selftest.ts), under one UUIDv7 id. The crops
// are of the owner's photos: they go there and nowhere else, only after the owner says yes on the page (selftest.js), and
// the owner can delete a report sent (`unsend`) at once; otherwise it is deleted after 14 days.
import { CONFIG } from '/config.js';
import { signedIn } from '/th/client.js';

/** A UUIDv7 (the Worker files a report under the day it names). */
export function uuid7() {
  const b = crypto.getRandomValues(new Uint8Array(16)), ms = Date.now();
  for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) % 256;
  b[6] = (b[6] & 0x0f) | 0x70; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A crop as a PNG. @param {ImageData} im */
export async function pngOf(im) { const c = new OffscreenCanvas(im.width, im.height); /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')).putImageData(im, 0, 0); return c.convertToBlob({ type: 'image/png' }); }

/** Sends the report and up to 12 crops (each its pixels, or a PNG already made); gives the report's id. @param {any} report @param {{ name: string, im?: ImageData, blob?: Blob }[]} crops @param {(s: string) => void} say */
export async function send(report, crops, say) {
  const base = String(CONFIG.api || '').replace(/\/+$/, '');
  if (!base) throw new Error('this copy of the site has no Thunderhead address');
  const id = uuid7(), files = /** @type {[string, Blob][]} */ ([]);
  const list = crops.slice(0, 12);
  for (let i = 0; i < list.length; i++) files.push([`crop-${String(i + 1).padStart(2, '0')}.png`, list[i].blob || await pngOf(/** @type {ImageData} */ (list[i].im))]);
  const named = { ...report, crops: list.map((c, i) => ({ file: files[i][0], what: c.name })) };
  files.unshift(['report.json', new Blob([JSON.stringify(named)], { type: 'application/json' })]);
  await signedIn(async (token) => {
    for (const [k, [name, blob]] of files.entries()) {
      say(`Sending ${k + 1} of ${files.length}…`);
      const r = await fetch(`${base}/v1/selftest/${id}/${name}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'TH-Client': 'selftest.1', 'Content-Type': blob.type || 'image/png' }, body: blob });
      if (!r.ok) { const e = /** @type {any} */ (new Error(`${name}: ${r.status}`)); e.status = r.status; throw e; }
    }
  });
  return id;
}

/** Deletes a report sent (every file of it) from the owner's private storage. @param {string} id */
export async function unsend(id) {
  const base = String(CONFIG.api || '').replace(/\/+$/, '');
  if (!base) throw new Error('this copy of the site has no Thunderhead address');
  await signedIn(async (token) => {
    const r = await fetch(`${base}/v1/selftest/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, 'TH-Client': 'selftest.1' } });
    if (!r.ok) { const e = /** @type {any} */ (new Error(`delete: ${r.status}`)); e.status = r.status; throw e; }
  });
}
