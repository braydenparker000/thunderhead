// @ts-check
// The networks on this phone: fetched from the site the first time an AI mask is asked for (after the owner says yes to
// the download), checked byte for byte against the hashes nets.js pins, and kept in their own cache (Cache Storage
// `th-seg`), which no release replaces and which works with no signal; Settings › Storage shows its size and can
// remove it. Works in the page and in the worker.

import { RUNTIME } from './best.js';
import { servedAt, TIERS } from './nets.js';

export const CACHE = 'th-seg';
/** @typedef {import('./nets.js').Net | import('./best.js').Best} Net
 * @typedef {{ file: string, bytes: number, sha256: string }} File */
/** The files a network is (a best-quality one: its graph and weights, and the runtime it needs). @param {Net} n @returns {File[]} */
export const filesOf = (n) => ('assets' in n ? [...RUNTIME, ...n.assets] : [n]);
/** The files of a set, each once. @param {Net[]} nets */
const all = (nets) => [...new Map(nets.flatMap(filesOf).map((f) => [f.file, f])).values()];
/** Bytes a set of networks is (the runtime once). @param {Net[]} nets */
export const bytesOf = (nets) => all(nets).reduce((s, n) => s + n.bytes, 0);
/** Bytes the standard download is (the two small networks). */
export const TOTAL = bytesOf(TIERS.standard);
const KEY = 'th.seg.tier';
/** The quality chosen on this phone (nets.js TIERS): 'standard' (the default) or 'high'. @returns {'standard' | 'high'} */
export function chosen() {
  try {
    return globalThis.localStorage?.getItem(KEY) === 'high' ? 'high' : 'standard';
  } catch {
    return 'standard';
  }
}
/** Chooses it; standard again lets the larger networks go. @param {'standard' | 'high'} t */
export async function choose(t) {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* private mode: this session only */
  }
  if (t === 'standard') for (const n of TIERS.high) if (!TIERS.standard.includes(n)) await drop(n);
}
/** Whether one network is kept here. @param {Net} n */
export async function has(n) {
  try {
    const c = await caches.open(CACHE);
    for (const f of filesOf(n)) if (!(await c.match(servedAt(f)))) return false;
    return true;
  } catch {
    return false;
  }
}
/** Bytes of a network not yet here (what its download would be). @param {Net} n */
export async function missing(n) {
  try {
    const c = await caches.open(CACHE);
    let b = 0;
    for (const f of filesOf(n)) if (!(await c.match(servedAt(f)))) b += f.bytes;
    return b;
  } catch {
    return bytesOf([n]);
  }
}
// A large file is kept in pieces of at most PIECE bytes (`<address>?piece=<i>`), then a small entry at its own address
// that says how many: Chromium keeps a Cache Storage body as one blob, and a blob of more than a few hundred MB cannot
// be written where blobs may not go to disk (an incognito window; 2026-12-02: the face parser's 340 MB failed there).
// The entry at the address is written last, so a file is kept only once every piece is.
export const PIECE = 64 << 20;
/** A kept file's bytes, or null. Works in the page and in the worker. @param {Cache} c @param {string} url */
export async function read(c, url) {
  const head = await c.match(url);
  if (!head) return null;
  const n = Number(head.headers.get('x-th-pieces')) || 0;
  if (!n) return new Uint8Array(await head.arrayBuffer());
  const total = Number(head.headers.get('x-th-bytes')) || 0;
  if (total > 0) {
    const all = new Uint8Array(total);
    let at = 0;
    for (let i = 0; i < n; i++) {
      const r = await c.match(`${url}?piece=${i}`);
      if (!r) return null;
      const p = new Uint8Array(await r.arrayBuffer());
      if (at + p.length > total) return null;
      all.set(p, at);
      at += p.length;
    }
    return at === total ? all : all.subarray(0, at);
  }
  const parts = [];
  for (let i = 0; i < n; i++) {
    const r = await c.match(`${url}?piece=${i}`);
    if (!r) return null;
    parts.push(new Uint8Array(await r.arrayBuffer()));
  }
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}
/** Keeps a file's bytes at its address (in pieces when large). @param {Cache} c @param {string} url @param {Uint8Array} b */
async function keep(c, url, b) {
  const type = { 'content-type': 'application/octet-stream' };
  if (b.length <= PIECE) {
    await c.put(
      url,
      new Response(/** @type {BlobPart} */ (b), { headers: { ...type, 'content-length': String(b.length) } }),
    );
    return;
  }
  const n = Math.ceil(b.length / PIECE);
  for (let i = 0; i < n; i++) {
    const p = b.subarray(i * PIECE, Math.min(b.length, (i + 1) * PIECE));
    await c.put(
      `${url}?piece=${i}`,
      new Response(/** @type {BlobPart} */ (p.slice()), { headers: { ...type, 'content-length': String(p.length) } }),
    );
  }
  await c.put(
    url,
    new Response('', { headers: { ...type, 'x-th-pieces': String(n), 'x-th-bytes': String(b.length) } }),
  );
}
/** Lets a kept file go, its pieces too. @param {Cache} c @param {string} url */
async function forgetFile(c, url) {
  const head = await c.match(url),
    n = Number(head?.headers.get('x-th-pieces')) || 0;
  await c.delete(url);
  for (let i = 0; i < n; i++) await c.delete(`${url}?piece=${i}`);
}
const hex = (/** @type {ArrayBuffer} */ b) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** Whether every network of a set (the standard ones by default) is kept here. @param {Net[]} [nets] */
export async function kept(nets = TIERS.standard) {
  try {
    const c = await caches.open(CACHE);
    for (const n of all(nets)) if (!(await c.match(servedAt(n)))) return false;
    return true;
  } catch {
    return false;
  }
}
/** Bytes kept here (Settings › Storage). */
export async function size() {
  try {
    if (!(await caches.has(CACHE))) return 0;
    const c = await caches.open(CACHE);
    let s = 0;
    for (const req of await c.keys()) {
      const r = await c.match(req);
      if (r?.headers.get('x-th-pieces')) continue;
      s += Number(r?.headers.get('content-length')) || (await r?.clone().arrayBuffer())?.byteLength || 0;
    }
    return s;
  } catch {
    return 0;
  }
}
/** Lets the networks go (Settings › Storage); the masks already made stay, they are the photos'. */
export async function remove() {
  try {
    return await caches.delete(CACHE);
  } catch {
    return false;
  }
}

/** Lets one network go (the owner chose the standard quality again). @param {Net} n */
export async function drop(n) {
  try {
    const c = await caches.open(CACHE);
    for (const f of 'assets' in n ? n.assets : [n]) await forgetFile(c, servedAt(f));
  } catch {
    /* not kept */
  }
}
/** Fetches what is missing of a set (the standard one by default), checking each file's hash, and keeps it.
 * `onProgress(done, total)` in bytes. @param {{ onProgress?: (done: number, total: number) => void, signal?: AbortSignal, nets?: Net[] }} [o] */
export async function download(o = {}) {
  const c = await caches.open(CACHE),
    list = o.nets || TIERS.standard,
    nets = all(list),
    TOTAL = bytesOf(list);
  let done = 0;
  const tell = () => o.onProgress?.(done, TOTAL);
  for (const n of nets) {
    if (await c.match(servedAt(n))) {
      done += n.bytes;
      tell();
      continue;
    }
    const res = await fetch(servedAt(n), { signal: o.signal, cache: 'no-store' });
    if (!res.ok || !res.body) throw new Error(`${n.file}: the site answered ${res.status}`);
    const reader = res.body.getReader(),
      buf = new Uint8Array(n.bytes);
    let got = 0,
      over = false;
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      if (!over && got + value.length <= n.bytes) buf.set(value, got);
      else over = true;
      got += value.length;
      done += value.length;
      tell();
    }
    if (over || got !== n.bytes || hex(await crypto.subtle.digest('SHA-256', buf)) !== n.sha256)
      throw new Error(`${n.file} is not the file this release expects (${got} bytes)`);
    await keep(c, servedAt(n), buf);
  }
  tell();
  return true;
}
