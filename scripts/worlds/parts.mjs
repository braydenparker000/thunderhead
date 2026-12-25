// The live room cut into small pieces, each also in coarser copies: what is out of sight is then left out a piece at a
// time and what is far away is drawn with fewer triangles, never with an error one could see. Belongs in
// thunderhead-spaces/worlds/py/.
//
// usage: node parts.mjs <release folder> <out folder>      needs: npm i meshoptimizer (MIT)
//
// From `room/look.bin` and `room/room.bin` it makes `room/parts.bin` (gzip): new triangles over the very points of
// room.bin, whose own are then not used. First the table's length (u32), the table (JSON), then the triangles. The table:
// { errors, sections: [{ at, pieces: [[x, y, z, sx, sy, sz, n, n, ...], ...] }, ...] }, the sections as in look.json: where a section's
// triangles are to begin, and of each piece its box and how many indices each copy has (0: the finer one serves). A section's
// triangles go copy by copy, the finest first, and in each the pieces in turn. Copy k strays at most errors[k] metres. In the
// file every section's indices are told as steps from the one before (zigzag, 24 bits: all the lowest bytes, then the
// middle ones, then the highest), which gzip makes a quarter as large. look.json gets `parts: 1`, by which the page knows of it.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

/** How far a copy may stray from the room as it was made (metres): its shape, and its light and grain in kind. */
export const ERRORS = (process.env.ERRORS ?? '0,0.004,0.016,0.05').split(',').map(Number);
/** What a normal's turn, a slip of the picture and one of the light weigh against that (meshoptimizer's own measure). */
const WEIGHTS = [0.7, 0.7, 0.7, 1.6, 1.6, 40, 40];
const MOST = 1800; // triangles a piece
const WIDE = 2.6; // metres across, for the small things gathered into one
const { MeshoptSimplifier: M, MeshoptEncoder: E } = createRequire(`${process.env.MESHOPT ?? process.cwd()}/`)('meshoptimizer');

const unpack = (/** @type {Buffer} */ b) => {
  const n = b.readUInt32LE(0);
  let at = 4 + n;
  return new Map(JSON.parse(b.subarray(4, 4 + n).toString()).map(([name, size]) => [name, b.subarray(at, (at += size))]));
};

/** A section's points, as the shader has them. */
function points(all, s) {
  const pos = new Float32Array(s.nv * 3);
  const more = new Float32Array(s.nv * 7); // normal, picture, light
  const P = new Uint16Array(all.buffer, all.byteOffset + s.pos, s.nv * 4);
  const N = new Int8Array(all.buffer, all.byteOffset + s.nor, s.nv * 4);
  const U = new Uint16Array(all.buffer, all.byteOffset + s.uv, s.nv * 2);
  const L = new Uint16Array(all.buffer, all.byteOffset + s.lm, s.nv * 2);
  for (let i = 0; i < s.nv; i++) {
    for (let k = 0; k < 3; k++) {
      pos[i * 3 + k] = s.lo[k] + (P[i * 4 + k] / 65535) * s.sz[k];
      more[i * 7 + k] = N[i * 4 + k] / 127;
    }
    for (let k = 0; k < 2; k++) {
      more[i * 7 + 3 + k] = s.u0[k] + (U[i * 2 + k] / 65535) * s.us[k];
      more[i * 7 + 5 + k] = L[i * 2 + k] / 65535;
    }
  }
  return { pos, more };
}

/** The triangles in lots: a thing by itself, small things near one another together, a large one cut up.
 * @returns {{ lots: number[][], shared: Uint8Array }} each lot's triangles; the points two lots of one thing share */
function lots(idx, pos, nv) {
  const nt = idx.length / 3;
  // points at one spot are one
  const spot = new Uint32Array(nv);
  const seen = new Map();
  for (let i = 0; i < nv; i++) {
    const k = `${pos[i * 3].toFixed(4)},${pos[i * 3 + 1].toFixed(4)},${pos[i * 3 + 2].toFixed(4)}`;
    const w = seen.get(k);
    if (w === undefined) seen.set(k, i);
    spot[i] = w ?? i;
  }
  const up = Uint32Array.from({ length: nv }, (_, i) => i);
  const root = (i) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  for (let t = 0; t < nt; t++) for (const k of [1, 2]) up[root(spot[idx[t * 3 + k]])] = root(spot[idx[t * 3]]);
  const things = new Map();
  for (let t = 0; t < nt; t++) {
    const r = root(spot[idx[t * 3]]);
    (things.get(r) ?? things.set(r, []).get(r)).push(t);
  }
  const mid = (t, k) => (pos[idx[t * 3] * 3 + k] + pos[idx[t * 3 + 1] * 3 + k] + pos[idx[t * 3 + 2] * 3 + k]) / 3;
  const box = (list) => {
    const lo = [1e9, 1e9, 1e9];
    const hi = [-1e9, -1e9, -1e9];
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const m = mid(t, k);
        lo[k] = Math.min(lo[k], m);
        hi[k] = Math.max(hi[k], m);
      }
    return { lo, hi };
  };
  /** Halves a list across its longest side until every part is small. */
  const halve = (list, size, small, weigh) => {
    const lo = [1e9, 1e9, 1e9];
    const hi = [-1e9, -1e9, -1e9];
    for (const x of list) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], size(x, k)); hi[k] = Math.max(hi[k], size(x, k)); }
    const across = hi.map((v, k) => v - lo[k]);
    if (list.length < 2 || small(list.reduce((n, x) => n + weigh(x), 0), Math.max(...across))) return [list];
    const k = across.indexOf(Math.max(...across));
    const sorted = [...list].sort((a, b) => size(a, k) - size(b, k));
    const half = sorted.length >> 1;
    return [...halve(sorted.slice(0, half), size, small, weigh), ...halve(sorted.slice(half), size, small, weigh)];
  };
  const out = [];
  const little = [];
  for (const list of things.values())
    if (list.length > MOST) out.push(...halve(list, mid, (n) => n <= MOST, () => 1));
    else {
      const b = box(list);
      little.push({ list, at: b.lo.map((v, k) => (v + b.hi[k]) / 2) });
    }
  if (little.length) for (const g of halve(little, (x, k) => x.at[k], (n, wide) => n <= MOST && (wide <= WIDE || n < 60), (x) => x.list.length)) out.push(g.flatMap((x) => x.list));
  const owner = new Int32Array(nv).fill(-1);
  const twice = new Uint8Array(nv);
  out.forEach((list, i) => {
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const v = spot[idx[t * 3 + k]];
        if (owner[v] < 0) owner[v] = i;
        else if (owner[v] !== i) twice[v] = 1;
      }
  });
  return { lots: out, shared: Uint8Array.from(spot, (v) => twice[v]) };
}

/** The same triangles in the order that asks for the fewest points twice. @param {Uint32Array} list */
function tidy(list) {
  const names = [...new Set(list)];
  const small = new Map(names.map((v, i) => [v, i]));
  const out = list.map((v) => /** @type {number} */ (small.get(v)));
  const [again] = E.reorderMesh(out, true, false); // (it also names the points anew: undone here)
  const back = new Uint32Array(names.length);
  names.forEach((v, i) => (back[again[i]] = v));
  return out.map((v) => back[v]);
}

export async function cut(from) {
  await M.ready;
  await E.ready;
  const look = JSON.parse(gunzipSync(unpack(readFileSync(`${from}/room/look.bin`)).get('look.json.gz')).toString());
  const raw = gunzipSync(readFileSync(`${from}/room/room.bin`));
  const all = Buffer.from(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const table = [];
  const bits = [];
  let at = 0;
  for (const s of look.sections) {
    const idx = Uint32Array.from(s.wide ? new Uint32Array(all.buffer, s.idx, s.ni) : new Uint16Array(all.buffer, s.idx, s.ni));
    const { pos, more } = points(all, s);
    const { lots: lists, shared } = lots(idx, pos, s.nv);
    const size = s.wide ? 4 : 2;
    at = Math.ceil(at / 4) * 4;
    const mine = { at, pieces: [] };
    /** @type {Uint32Array[][]} */
    const copies = ERRORS.map(() => []);
    for (const list of lists) {
      let was = new Uint32Array(list.length * 3);
      list.forEach((t, i) => was.set(idx.subarray(t * 3, t * 3 + 3), i * 3));
      const lo = [1e9, 1e9, 1e9];
      const hi = [-1e9, -1e9, -1e9];
      for (const i of was) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[i * 3 + k]); hi[k] = Math.max(hi[k], pos[i * 3 + k]); }
      const wide = Math.hypot(...hi.map((v, k) => v - lo[k]));
      const counts = [];
      // the lot's own points, close together
      const names = [...new Set(was)];
      const small = new Map(names.map((v, i) => [v, i]));
      const base = was.map((v) => /** @type {number} */ (small.get(v)));
      const own = Float32Array.from(names.flatMap((v) => [...pos.subarray(v * 3, v * 3 + 3)]));
      const kind = Float32Array.from(names.flatMap((v) => [...more.subarray(v * 7, v * 7 + 7)]));
      const held = Uint8Array.from(names, (v) => shared[v]);
      for (const [k, e] of ERRORS.entries()) {
        let now = was;
        if (k && was.length > 36) {
          const flags = ['ErrorAbsolute', ...(wide < 0.5 ? ['Prune'] : [])];
          const [r] = M.simplifyWithAttributes(base, own, 3, kind, 7, WEIGHTS, held, 0, e, flags);
          if (r.length < was.length * 0.8) now = r.map((i) => names[i]);
        }
        if (now === was && k) counts.push(0);
        else {
          counts.push(now.length);
          copies[k].push(tidy(now));
        }
        was = now;
      }
      while (counts.at(-1) === 0) counts.pop();
      mine.pieces.push([...lo.map((v) => Math.floor(v * 100) / 100), ...hi.map((v, k) => Math.ceil((v - lo[k]) * 100 + 1) / 100), ...counts]);
    }
    const list = Uint32Array.from(copies.flat().flatMap((c) => [...c]));
    const steps = Buffer.alloc(list.length * 3);
    list.forEach((v, i) => {
      const d = v - (list[i - 1] ?? 0);
      const z = d < 0 ? -2 * d - 1 : 2 * d;
      for (let k = 0; k < 3; k++) steps[i + k * list.length] = (z >>> (8 * k)) & 255;
    });
    bits.push(steps);
    at += list.length * size;
    table.push(mine);
  }
  return { look, table, bits, size: at };
}

if (process.argv[1]?.endsWith('parts.mjs')) {
  const [, , from, to] = process.argv;
  const { table, bits, size } = await cut(from);
  let head = Buffer.from(JSON.stringify({ errors: ERRORS, sections: table }));
  head = Buffer.concat([head, Buffer.alloc((4 - ((4 + head.length) % 4)) % 4, 32)]);
  const n = Buffer.alloc(4);
  n.writeUInt32LE(head.length);
  const z = gzipSync(Buffer.concat([n, head, ...bits]), { level: 9 });
  mkdirSync(`${to}/room`, { recursive: true });
  writeFileSync(`${to}/room/parts.bin`, z);
  // (the table of contents of the folder written to, if astc.py has been there before)
  const old = [`${to}/room/look.bin`, `${from}/room/look.bin`].find((f) => existsSync(f));
  const files = unpack(readFileSync(old));
  const now = { ...JSON.parse(gunzipSync(files.get('look.json.gz')).toString()), parts: 1 };
  files.set('look.json.gz', gzipSync(JSON.stringify(now), { level: 9 }));
  const list = Buffer.from(JSON.stringify([...files].map(([name, b]) => [name, b.length])));
  const first = Buffer.alloc(4);
  first.writeUInt32LE(list.length);
  rmSync(`${to}/room/look.bin`, { force: true });
  writeFileSync(`${to}/room/look.bin`, Buffer.concat([first, list, ...files.values()]));
  const per = ERRORS.map((_, k) => table.flatMap((t) => t.pieces).reduce((m, p) => m + (p.slice(6, 7 + k).filter(Boolean).at(-1) ?? 0) / 3, 0));
  console.log('pieces', table.reduce((m, s) => m + s.pieces.length, 0), 'triangles by copy', per.map(Math.round).join(' '), 'raw', (size / 1e6).toFixed(1), 'MB, file', (z.length / 1e6).toFixed(1), 'MB');
}
