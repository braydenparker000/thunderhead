// @ts-check
// The segmentation worker: off the editor's thread, it reads a network from this phone's cache (files.js put it
// there), runs it on WebGPU where the phone has it and on the CPU where not, and makes the mask (pipeline.js). A
// network is read and compiled once and kept while the worker lives (a large one, nets.js `gpuBytes`, only while it
// runs). The best quality's networks (best.js) run through ONNX Runtime (ortrun.js, bestrun.js) in the same worker.
// Messages: { type: 'run', id, net, picture, long, point?, part? } → { type: 'done', id, mask, ms, way } or
// { type: 'error', id, name, message }; { type: 'cancel', id }; { type: 'parts', id, picture, long, part, detect, face }
// (people and their parts, each person alone) → done; { type: 'sam-encode', id, picture } → { type: 'done', id, emb };
// { type: 'sam-decode', id, picture, long, emb, taps, box } → done (mask, score); { type: 'fill', id, picture, hole }
// → { type: 'done', id, rgb }.

import { BEST, IRIS } from './best.js';
import * as best from './bestrun.js';
import { runCpu } from './cpu.js';
import { CACHE, read } from './files.js';
import { gpuRunner } from './gpu.js';
import { NETS, PARTS, PEOPLE, REFINE, servedAt } from './nets.js';
import { graphOf, inputOf, probability, refine } from './pipeline.js';
import { bytes, classesOf, guide, guided, keepAt, maskSize, resample } from './pre.js';
import { tfliteGraph } from './tflite.js';

const cancelled = new Set();
/** @type {Map<string, Promise<{ g: import('./ir.js').Graph, run: (x: Float32Array, tick: () => Promise<void>) => Promise<Float32Array>, way: string, dispose: () => void }>>} */
const ready = new Map();
let device = /** @type {Promise<GPUDevice | null> | null} */ (null);
const gpu = () =>
  (device ||= (async () => {
    if (/** @type {any} */ (self).SEG_CPU || !navigator.gpu) return null;
    try {
      const a = await navigator.gpu.requestAdapter();
      if (!a) return null;
      const d = await a.requestDevice({
        requiredLimits: {
          maxStorageBufferBindingSize: Math.min(a.limits.maxStorageBufferBindingSize, 256 << 20),
          maxBufferSize: Math.min(a.limits.maxBufferSize, 256 << 20),
        },
      });
      d.lost.then(() => {
        device = null;
        ready.clear();
      });
      return d;
    } catch {
      return null;
    }
  })());
/** The network's bytes: this phone's kept copy, else (a test page, `fetchModels`) the site. @param {import('./nets.js').Net} net */
async function bytesOf(net) {
  const url = servedAt(net),
    hit = await read(await caches.open(CACHE), url);
  if (hit) return hit;
  const res = /** @type {any} */ (self).SEG_FETCH ? await fetch(url) : null;
  if (!res?.ok) throw Object.assign(new Error(`${net.file} is not on this phone yet`), { name: 'NotReady' });
  return new Uint8Array(await res.arrayBuffer());
}
/** @param {import('./nets.js').Net} net */
const prepared = (net) => {
  let p = ready.get(net.id);
  if (!p) {
    p = (async () => {
      const g = graphOf(net, await bytesOf(net)),
        d = await gpu();
      if (d) {
        const r = gpuRunner(d, g);
        return { g, run: r.run, way: 'webgpu', dispose: r.dispose };
      }
      return {
        g,
        run: (/** @type {Float32Array} */ x, /** @type {() => Promise<void>} */ tick) => runCpu(g, x, tick),
        way: 'cpu',
        dispose: () => {},
      };
    })();
    p.catch(() => ready.delete(net.id));
    ready.set(net.id, p);
  }
  return p;
};

let chain = Promise.resolve();
self.onmessage = (/** @type {MessageEvent} */ e) => {
  const m = e.data;
  if (m.type === 'cancel') {
    cancelled.add(m.id);
    return;
  }
  if (m.type === 'config') {
    const oldReady = [...ready.values()],
      oldDev = device;
    ready.clear();
    device = null;
    chain = chain.then(async () => {
      for (const p of oldReady)
        try {
          (await p)?.dispose?.();
        } catch {
          /* gone */
        }
      try {
        (await oldDev)?.destroy?.();
      } catch {
        /* gone */
      }
      Object.assign(self, { SEG_CPU: !!m.cpu, SEG_FETCH: !!m.fetch });
    });
    return;
  }
  if (!['run', 'parts', 'sam-encode', 'sam-decode', 'fill'].includes(m.type)) return;
  const runJob = async () => {
    const t0 = performance.now(),
      ms = () => Math.round(performance.now() - t0);
    let n = 0;
    const tick = async () => {
      if (++n % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      if (cancelled.has(m.id)) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    };
    try {
      if (cancelled.has(m.id)) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
      if (m.type === 'sam-encode') {
        const r = await best.samEncode(m.picture);
        post({ type: 'done', id: m.id, emb: r, ms: ms(), way: r.way }, [r.e0.buffer, r.e1.buffer, r.e2.buffer]);
        return;
      }
      if (m.type === 'sam-decode') {
        const r = await best.samDecode(m.emb, m.taps, m.box);
        const mask = edges(m.picture, r.prob, r.pw, r.ph, m.long, REFINE.sam);
        post({ type: 'done', id: m.id, mask, score: r.score, ms: ms(), way: r.way }, [mask.data.buffer]);
        return;
      }
      if (m.type === 'fill') {
        const r = await best.fill(m.picture, m.hole);
        post({ type: 'done', id: m.id, rgb: r.rgb, ms: ms(), way: r.way }, [r.rgb.buffer]);
        return;
      }
      if (m.type === 'parts') {
        const mask = await parts(m, tick);
        post({ type: 'done', id: m.id, mask, ms: ms(), way: 'webgpu' }, [mask.data.buffer]);
        return;
      }
      const net = [...NETS, ...BEST].find((x) => x.id === m.net);
      if (!net) throw new Error(`no such network: ${m.net}`);
      if ('ort' in net) {
        // BiRefNet
        const r = await best.subject(m.picture, /** @type {any} */ (net)),
          mask = edges(m.picture, r.prob, r.pw, r.ph, m.long, REFINE[net.id] || REFINE.birefnet);
        if (m.point) keepAt(mask, m.point[0], m.point[1]);
        post({ type: 'done', id: m.id, mask, ms: ms(), way: r.way }, [mask.data.buffer]);
        return;
      }
      const p = await prepared(net);
      await tick();
      let out;
      // a large network (nets.js `gpuBytes`) lets its weights and buffers go once its answer is read: the editor needs the room
      try {
        out = await p.run(inputOf(net, m.picture), tick);
      } finally {
        if (net.gpuBytes >= 200e6) {
          p.dispose();
          ready.delete(net.id);
        }
      }
      const [prob, pw, ph] = probability(
        net,
        out,
        /** @type {number[]} */ (p.g.shapes.get(p.g.output)),
        m.part || 'people',
      );
      await tick();
      const mask = refine(net, m.picture, prob, pw, ph, m.long || 2048);
      if (m.point) keepAt(mask, m.point[0], m.point[1]);
      /** @type {any} */ (self).postMessage(
        { type: 'done', id: m.id, mask, ms: Math.round(performance.now() - t0), way: p.way },
        [mask.data.buffer],
      );
    } catch (err) {
      const x = /** @type {any} */ (err);
      /** @type {any} */ (self).postMessage({
        type: 'error',
        id: m.id,
        name: x?.name || 'Error',
        message: String(x?.message || x),
      });
    } finally {
      cancelled.delete(m.id);
    }
  };
  chain = chain.then(runJob, runJob);
};

/** @param {any} msg @param {Transferable[]} [t] */
function post(msg, t = []) {
  /** @type {any} */ (self).postMessage(msg, t);
}
/** A probability map taken to the picture's own edges (pre.js `guided`), as mask bytes. @param {any} pic @param {Float32Array} prob @param {number} pw @param {number} ph @param {number} [long] @param {any} [o] */
function edges(pic, prob, pw, ph, long = 2048, o = REFINE[PEOPLE.id]) {
  const [W, H] = maskSize(pic.width, pic.height, long);
  return { width: W, height: H, data: bytes(guided(guide(pic, W, H), W, H, prob, pw, ph, o)) };
}
/** The face parser's classes each part is, and how a pixel's brightness splits a class (iris from sclera, teeth from the mouth). */
const FACE_PARTS = /** @type {Record<string, { k: number[], light?: number }>} */ ({
  face: { k: [1, 2, 8, 9] },
  brows: { k: [6, 7] },
  eyes: { k: [4, 5] },
  iris: { k: [4, 5], light: -1 },
  sclera: { k: [4, 5], light: 1 },
  lips: { k: [11, 12] },
  teeth: { k: [10], light: 1 },
  mouth: { k: [10] },
});
let irisG = /** @type {Promise<import('./ir.js').Graph> | null} */ (null);
/** The two irises on a face's crop (best.js IRIS: MediaPipe's face landmarks, on this runner's CPU kernels, about a
 * second): each [x, y, r] in the crop's pixels, or null where the network is not kept. The network sees the face's whole
 * square (`sq`: x, y, side in the picture's pixels), black past the picture's edge, as MediaPipe gives it: a crop the
 * picture's edge cut short would be squashed into 256 × 256 and the points would miss.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} P the picture @param {number[]} sq @param {{ x: number, y: number }} f the crop */
async function irises(P, sq, f) {
  irisG ||= (async () => {
    const url = servedAt(IRIS);
    const glob = /** @type {any} */ (self);
    const b =
      (await read(await caches.open(CACHE), url)) ||
      (glob.SEG_FETCH ? new Uint8Array(await (await fetch(url)).arrayBuffer()) : null);
    if (!b) throw Object.assign(new Error('the iris network is not on this phone'), { name: 'NotReady' });
    return tfliteGraph(b, null);
  })().catch((e) => {
    irisG = null;
    throw e;
  });
  const g = await irisG.catch(() => null);
  if (!g) return null;
  const N = 256,
    x = new Float32Array(3 * N * N),
    k = sq[2] / N;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      // the square, bilinear, from the picture itself
      const u = sq[0] + (i + 0.5) * k - 0.5,
        v = sq[1] + (j + 0.5) * k - 0.5,
        x0 = Math.floor(u),
        y0 = Math.floor(v),
        a = u - x0,
        b = v - y0;
      for (let c = 0; c < 3; c++) {
        const at = (/** @type {number} */ X, /** @type {number} */ Y) =>
          X < 0 || Y < 0 || X >= P.width || Y >= P.height ? 0 : P.data[(Y * P.width + X) * 4 + c];
        x[c * N * N + j * N + i] =
          ((1 - b) * ((1 - a) * at(x0, y0) + a * at(x0 + 1, y0)) +
            b * ((1 - a) * at(x0, y0 + 1) + a * at(x0 + 1, y0 + 1))) /
          255;
      }
    }
  const y = await runCpu(g, x);
  // points 468–472 and 473–477: each iris's middle, then four points on its edge
  return [468, 473].map((c) => {
    const cx = y[c * 3],
      cy = y[c * 3 + 1];
    let r = 0;
    for (let i = 1; i <= 4; i++) r += Math.hypot(y[(c + i) * 3] - cx, y[(c + i) * 3 + 1] - cy);
    return [sq[0] + cx * k - f.x, sq[1] + cy * k - f.y, (r / 4) * k];
  });
}
/** People and their parts, each person on their own: found by RF-DETR where it is kept (else the whole picture is one
 * person), their body by MediaPipe's people network on the person's own crop, their face's parts by the face parser
 * on the face's crop; laid together at the mask's size and taken to the photo's edges.
 * @param {any} m @param {() => Promise<void>} tick */
async function parts(m, tick) {
  const P = m.picture,
    part = m.part,
    [W, H] = maskSize(P.width, P.height, m.long || 2048),
    acc = new Float32Array(W * H),
    sc = W / P.width;
  const boxes = m.detect ? (await best.people(P)).map((f) => f.box) : [];
  if (!boxes.length) boxes.push([0, 0, P.width, P.height]);
  const lay = (
    /** @type {Float32Array} */ prob,
    /** @type {number} */ pw,
    /** @type {number} */ ph,
    /** @type {{ x: number, y: number, width: number, height: number }} */ c,
  ) => {
    const w = Math.max(1, Math.round(c.width * sc)),
      h = Math.max(1, Math.round(c.height * sc)),
      x0 = Math.round(c.x * sc),
      y0 = Math.round(c.y * sc),
      r = resample(prob, 1, pw, ph, w, h);
    for (let y = 0; y < h; y++) {
      if (y0 + y >= H) break;
      for (let x = 0; x < w; x++) {
        if (x0 + x >= W) break;
        const i = (y0 + y) * W + x0 + x;
        acc[i] = Math.max(acc[i], r[y * w + x]);
      }
    }
  };
  const p = await prepared(PEOPLE),
    fp = FACE_PARTS[part];
  for (const b of boxes) {
    const pad = 0.12,
      c = best.crop(P, [b[0] - b[2] * pad, b[1] - b[3] * pad, b[2] * (1 + 2 * pad), b[3] * (1 + 2 * pad)]);
    const out = await p.run(inputOf(PEOPLE, c), tick),
      [C, ph, pw] = /** @type {number[]} */ (p.g.shapes.get(p.g.output));
    if (!fp || !m.face) {
      const ks = PARTS[part] || (part === 'face' ? [3] : PARTS.people);
      lay(classesOf(out, C, ks), pw, ph, c);
      await tick();
      continue;
    }
    // the face: where the people network's face skin is, squared and widened to take in the hair line and the chin
    const face = classesOf(out, C, [3]);
    let x0 = pw,
      y0 = ph,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < ph; y++)
      for (let x = 0; x < pw; x++)
        if (face[y * pw + x] > 0.5) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
    if (x1 < 0) continue;
    const fx = c.x + ((x0 + x1 + 1) / 2) * (c.width / pw),
      fy = c.y + ((y0 + y1 + 1) / 2) * (c.height / ph),
      side = 1.7 * Math.max((x1 - x0 + 1) * (c.width / pw), (y1 - y0 + 1) * (c.height / ph));
    const f = best.crop(P, [fx - side / 2, fy - side / 2, side, side]),
      fc = await best.faceClasses(f),
      n = fc.w * fc.h,
      prob = new Float32Array(n);
    for (const k of fp.k) for (let i = 0; i < n; i++) prob[i] += fc.p[k * n + i];
    // the iris and the white of the eye: the eye (the face parser's) inside or outside each iris's circle (the face
    // landmarks'), laid at 512 across the crop so a small iris is still many pixels; where the landmarks are not here
    // or miss the eye, the eye split by its lightness as before
    const eyes =
      part === 'iris' || part === 'sclera'
        ? await irises(P, [fx - side / 2, fy - side / 2, side], f).catch(() => null)
        : null;
    const E = 512;
    const held = eyes?.every(([cx, cy]) => {
      const gx = Math.floor((cx / f.width) * fc.w),
        gy = Math.floor((cy / f.height) * fc.h);
      return gx >= 0 && gy >= 0 && gx < fc.w && gy < fc.h && prob[gy * fc.w + gx] > 0.2;
    });
    if (eyes && held) {
      // the grid is E × E over a crop the picture's edge may have cut short: its cells are px wide and py tall
      const up = resample(prob, 1, fc.w, fc.h, E, E),
        out = new Float32Array(E * E),
        px = f.width / E,
        py = f.height / E,
        soft = Math.max(px, py);
      for (let yy = 0; yy < E; yy++)
        for (let xx = 0; xx < E; xx++) {
          let disc = 0;
          for (const [cx, cy, r] of eyes)
            disc = Math.max(
              disc,
              Math.min(1, Math.max(0, (r - Math.hypot((xx + 0.5) * px - cx, (yy + 0.5) * py - cy)) / soft + 0.5)),
            );
          out[yy * E + xx] = up[yy * E + xx] * (part === 'iris' ? disc : 1 - disc);
        }
      lay(out, E, E, f);
      await tick();
      continue;
    }
    if (fp.light) {
      // within the eye, the iris is the dark part and the sclera the light; within the mouth, teeth are light
      const g = resample(
        Float32Array.from(
          { length: f.width * f.height },
          (_, i) => (f.data[i * 4] + f.data[i * 4 + 1] + f.data[i * 4 + 2]) / 765,
        ),
        1,
        f.width,
        f.height,
        fc.w,
        fc.h,
      );
      let s = 0,
        wsum = 0;
      for (let i = 0; i < n; i++) {
        s += g[i] * prob[i];
        wsum += prob[i];
      }
      const mid = wsum > 0 ? s / wsum : 0.5;
      for (let i = 0; i < n; i++) prob[i] *= Math.min(1, Math.max(0, 0.5 + fp.light * (g[i] - mid) * 8));
    }
    if (part === 'face') {
      // face skin, not a hand held to it: only where the people network also sees face (widened a cell)
      for (let i = 0; i < n; i++) {
        const gx = Math.floor((f.x + ((i % fc.w) + 0.5) * (f.width / fc.w) - c.x) * (pw / c.width)),
          gy = Math.floor((f.y + (Math.floor(i / fc.w) + 0.5) * (f.height / fc.h) - c.y) * (ph / c.height));
        let v = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const x = gx + dx,
              y = gy + dy;
            if (x >= 0 && y >= 0 && x < pw && y < ph) v = Math.max(v, face[y * pw + x]);
          }
        prob[i] *= Math.min(1, v * 2);
      }
    }
    lay(prob, fc.w, fc.h, f);
    await tick();
  }
  return {
    width: W,
    height: H,
    data: bytes(guided(guide(P, W, H), W, H, acc, W, H, fp ? REFINE.face : REFINE[PEOPLE.id])),
  };
}
