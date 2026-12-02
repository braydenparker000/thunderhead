// @ts-check
// The networks on this phone: fetched from the site the first time an AI mask is asked for (after the owner says yes to
// the download), checked byte for byte against the hashes nets.js pins, and kept in their own cache (Cache Storage
// `th-seg`), which no release replaces and which works with no signal; Settings › Storage shows its size and can
// remove it. Works in the page and in the worker.
import { NETS, servedAt } from './nets.js';

export const CACHE = 'th-seg';
/** Bytes the download is, all networks. */
export const TOTAL = NETS.reduce((s, n) => s + n.bytes, 0);
const hex = (/** @type {ArrayBuffer} */ b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** Whether every network is kept here. */
export async function kept() {
  try { const c = await caches.open(CACHE); for (const n of NETS) if (!(await c.match(servedAt(n)))) return false; return true; } catch { return false; }
}
/** Bytes kept here (Settings › Storage). */
export async function size() {
  try {
    if (!(await caches.has(CACHE))) return 0;
    const c = await caches.open(CACHE); let s = 0;
    for (const req of await c.keys()) { const r = await c.match(req); s += Number(r?.headers.get('content-length')) || (await r?.clone().arrayBuffer())?.byteLength || 0; }
    return s;
  } catch { return 0; }
}
/** Lets the networks go (Settings › Storage); the masks already made stay, they are the photos'. */
export async function remove() { try { return await caches.delete(CACHE); } catch { return false; } }

/** Fetches what is missing, checking each file's hash, and keeps it. `onProgress(done, total)` in bytes.
 * @param {{ onProgress?: (done: number, total: number) => void, signal?: AbortSignal }} [o] */
export async function download(o = {}) {
  const c = await caches.open(CACHE);
  let done = 0;
  const tell = () => o.onProgress?.(done, TOTAL);
  for (const n of NETS) {
    if (await c.match(servedAt(n))) { done += n.bytes; tell(); continue; }
    const res = await fetch(servedAt(n), { signal: o.signal, cache: 'no-store' });
    if (!res.ok || !res.body) throw new Error(`${n.file}: the site answered ${res.status}`);
    const parts = /** @type {Uint8Array[]} */ ([]), reader = res.body.getReader();
    let got = 0;
    for (;;) { const { done: end, value } = await reader.read(); if (end) break; parts.push(value); got += value.length; done += value.length; tell(); }
    const all = new Uint8Array(got); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
    if (got !== n.bytes || hex(await crypto.subtle.digest('SHA-256', all)) !== n.sha256) throw new Error(`${n.file} is not the file this release expects (${got} bytes)`);
    await c.put(servedAt(n), new Response(all, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(got) } }));
  }
  tell();
  return true;
}
