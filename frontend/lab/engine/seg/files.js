// @ts-check
// The networks on this phone: fetched from the site the first time an AI mask is asked for (after the owner says yes to
// the download), checked byte for byte against the hashes nets.js pins, and kept in their own cache (Cache Storage
// `th-seg`), which no release replaces and which works with no signal; Settings › Storage shows its size and can
// remove it. Works in the page and in the worker.
import { TIERS, servedAt } from './nets.js';

export const CACHE = 'th-seg';
/** @typedef {import('./nets.js').Net} Net */
/** Bytes a set of networks is. @param {Net[]} nets */
export const bytesOf = (nets) => nets.reduce((s, n) => s + n.bytes, 0);
/** Bytes the standard download is (the two small networks). */
export const TOTAL = bytesOf(TIERS.standard);
const KEY = 'th.seg.tier';
/** The quality chosen on this phone (nets.js TIERS): 'standard' (the default) or 'high'. @returns {'standard' | 'high'} */
export function chosen() { try { return globalThis.localStorage?.getItem(KEY) === 'high' ? 'high' : 'standard'; } catch { return 'standard'; } }
/** Chooses it; standard again lets the larger networks go. @param {'standard' | 'high'} t */
export async function choose(t) {
  try { localStorage.setItem(KEY, t); } catch { /* private mode: this session only */ }
  if (t === 'standard') for (const n of TIERS.high) if (!TIERS.standard.includes(n)) await drop(n);
}
/** Whether one network is kept here. @param {Net} n */
export async function has(n) { try { return !!(await (await caches.open(CACHE)).match(servedAt(n))); } catch { return false; } }
const hex = (/** @type {ArrayBuffer} */ b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** Whether every network of a set (the standard ones by default) is kept here. @param {Net[]} [nets] */
export async function kept(nets = TIERS.standard) {
  try { const c = await caches.open(CACHE); for (const n of nets) if (!(await c.match(servedAt(n)))) return false; return true; } catch { return false; }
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

/** Lets one network go (the owner chose the standard quality again). @param {Net} n */
export async function drop(n) { try { await (await caches.open(CACHE)).delete(servedAt(n)); } catch { /* not kept */ } }
/** Fetches what is missing of a set (the standard one by default), checking each file's hash, and keeps it.
 * `onProgress(done, total)` in bytes. @param {{ onProgress?: (done: number, total: number) => void, signal?: AbortSignal, nets?: Net[] }} [o] */
export async function download(o = {}) {
  const c = await caches.open(CACHE), nets = o.nets || TIERS.standard, TOTAL = bytesOf(nets);
  let done = 0;
  const tell = () => o.onProgress?.(done, TOTAL);
  for (const n of nets) {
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
