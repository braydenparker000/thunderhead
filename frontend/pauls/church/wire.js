// from build/heights pauls_walk/wire.js; here also a worker: { url, stride } or { bytes, stride } -> { points, corners, parts: [[first point, first corner, corners], ..] }
// Reads what wire.py writes: unwire(the bytes after gzip) -> [{ points: Uint16Array x, y, z (stride words a point), corners: Uint16Array or Uint32Array }, ...] in the order they were packed. Points times the shape's step (box side / 65535) plus its corner, as ever.
// const b = new Uint8Array(await new Response((await fetch('x.bin')).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); const shapes = unwire(b);
export function unwire(b, stride = 3) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), n = v.getUint32(0, true), k = [], out = []; let o = 4 + 8 * n;
  { let at = o + 24; for (let i = 0; i < 6; i++) { k.push(at); at += v.getUint32(o + 4 * i, true); } }
  let [code, long, x, y, z, high] = k; const E = new Uint32Array(48), R = new Uint32Array(16);          // the last edges (from, to, the point across), the last points
  for (let s = 0; s < n; s++) {
    const np = v.getUint32(4 + 8 * s, true), nt = v.getUint32(8 + 8 * s, true), P = new Uint16Array(np * stride), T = np > 65535 ? new Uint32Array(nt * 3) : new Uint16Array(nt * 3); let ne = 0, nv = 0, next = 0, lx = 0, ly = 0, lz = 0, t = 0;
    const edge = (p, q, r) => { const i = (ne++ & 15) * 3; E[i] = p; E[i + 1] = q; E[i + 2] = r; }, seen = p => { R[nv++ & 15] = p; };
    const num = () => { let q = 0, h = 0, c; do { c = b[long++]; q |= (c & 127) << h; h += 7; } while (c & 128); return q >>> 0; };
    const fresh = (gx, gy, gz) => { let c = b[x++] | b[high++] << 8; lx = gx + ((c >> 1) ^ -(c & 1)) & 65535; c = b[y++] | b[high++] << 8; ly = gy + ((c >> 1) ^ -(c & 1)) & 65535; c = b[z++] | b[high++] << 8; lz = gz + ((c >> 1) ^ -(c & 1)) & 65535; const i = next * stride; P[i] = lx; P[i + 1] = ly; P[i + 2] = lz; return next++; };
    for (let i = 0; i < nt; i++, t += 3) {
      const c = b[code++], h = c >> 4, w = c & 15;
      if (h < 15) {
        const f = (ne - 1 - h & 15) * 3, p = E[f], q = E[f + 1], r = E[f + 2]; let d;
        if (w == 0) { const I = p * stride, K = q * stride, L = r * stride; d = fresh(P[I] + P[K] - P[L], P[I + 1] + P[K + 1] - P[L + 1], P[I + 2] + P[K + 2] - P[L + 2]); seen(d); } else if (w == 15) { d = next - 1 - num(); seen(d); } else d = R[nv - w & 15];
        T[t] = p; T[t + 1] = q; T[t + 2] = d; edge(d, q, p); edge(p, d, q);
      } else {
        for (let j = 0; j < 3; j++) { const q = num(); const d = q == 0 ? fresh(lx, ly, lz) : next - q; T[t + j] = d; seen(d); }
        edge(T[t + 1], T[t], T[t + 2]); edge(T[t + 2], T[t + 1], T[t]); edge(T[t], T[t + 2], T[t + 1]);
      }
    }
    out.push({ points: P, corners: T });
  }
  return out;
}
if (typeof window === 'undefined') self.onmessage = async ({ data: { id, url, bytes } }) => {
  try { const r = bytes ? new Response(bytes) : await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); const b = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), l = unwire(b, 4), n = l.reduce((a, q) => a + q.points.length, 0), m = l.reduce((a, q) => a + q.corners.length, 0), P = new Uint16Array(n), C = new Uint16Array(m), parts = []; let i = 0, j = 0, lot = 0;
    for (const q of l) { if ((i + q.points.length) / 4 - lot > 65535) lot = i / 4; const up = i / 4 - lot; /* as many shapes as 16 bit corners reach share one lot of points */ parts.push([lot, j, q.corners.length]); P.set(q.points, i); if (up) for (let k = 0; k < q.corners.length; k++) C[j + k] = q.corners[k] + up; else C.set(q.corners, j); i += q.points.length; j += q.corners.length; } self.postMessage({ id, points: P, corners: C, parts }, [P.buffer, C.buffer]); } catch (e) { self.postMessage({ id, error: e.message }); } };
