// @ts-check
// ONNX Runtime Web in the segmentation worker, for the best quality's networks (best.js). Loaded from this phone's
// kept copies (Cache Storage `th-seg`, files.js put them there, checked by hash), as blob URLs, so it works with no
// signal and nothing is fetched from another host; the WebGPU execution provider where the phone has it, the
// WebAssembly one (threads where the page is cross-origin isolated) where not, or where WebGPU fails on a network.
// The worker has no CSP of its own (the editor's meta CSP is the page's), which ONNX Runtime's WebGPU build needs: its
// Emscripten glue makes JS method callers with `new Function`.
import { BEST, RUNTIME } from './best.js';
import { CACHE, read } from './files.js';
import { servedAt } from './nets.js';

/** @typedef {import('./best.js').Best} Best */
/** A runtime or best file's address on the site (content-addressed: nets.js `storeName`). */
const at = (/** @type {string} */ f) => {
  const a = [...RUNTIME, ...BEST.flatMap((n) => n.assets)].find((x) => x.file === f);
  if (!a) throw new Error(`${f} is not a known file`);
  return servedAt(a);
};
/** A kept file's bytes (or, on a test page, the site's). @param {string} file */
export async function bytes(file) {
  const hit = await read(await caches.open(CACHE), at(file));
  if (hit) return hit;
  const res = /** @type {any} */ (self).SEG_FETCH ? await fetch(at(file)) : null;
  if (!res?.ok) throw Object.assign(new Error(`${file} is not on this phone yet`), { name: 'NotReady' });
  return new Uint8Array(await res.arrayBuffer());
}
const url = async (/** @type {string} */ file, /** @type {string} */ type) =>
  URL.createObjectURL(new Blob([/** @type {BlobPart} */ (await bytes(file))], { type }));

let ortP = /** @type {Promise<any> | null} */ (null);
/** The runtime, once. */
export function runtime() {
  if (!ortP) {
    ortP = (async () => {
      const [mod, glue, wasm] = await Promise.all([
        url(RUNTIME[0].file, 'text/javascript'),
        url(RUNTIME[1].file, 'text/javascript'),
        url(RUNTIME[2].file, 'application/wasm'),
      ]);
      try {
        const ort = await import(/* @vite-ignore */ mod);
        URL.revokeObjectURL(mod);
        ort.env.wasm.wasmPaths = { mjs: glue, wasm };
        ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
        ort.env.logLevel = 'error';
        return ort;
      } catch (e) {
        URL.revokeObjectURL(mod);
        URL.revokeObjectURL(glue);
        URL.revokeObjectURL(wasm);
        throw e;
      }
    })().catch((e) => {
      ortP = null;
      throw e;
    });
  }
  return ortP;
}

let f16 = /** @type {Promise<boolean> | null} */ (null);
/** Whether the GPU runs half-float shaders. */
function halfFloats() {
  if (!f16) {
    f16 = (async () => {
      try {
        const a = await /** @type {any} */ (navigator).gpu?.requestAdapter();
        return !!a?.features.has('shader-f16');
      } catch {
        return false;
      }
    })();
  }
  return f16;
}
let soft = /** @type {Promise<boolean> | null} */ (null);
/** Whether the GPU is a software one (SwiftShader, a fallback adapter): there the WebAssembly runtime is far faster. */
const software = () =>
  (soft ||= (async () => {
    try {
      const a = await /** @type {any} */ (navigator).gpu?.requestAdapter();
      const i = a?.info || {};
      return (
        !a || !!a.isFallbackAdapter || /swiftshader/i.test(`${i.architecture} ${i.vendor} ${i.device} ${i.description}`)
      );
    } catch {
      return true;
    }
  })());
const sessions = /** @type {Map<string, Promise<{ s: any, way: string }>>} */ (new Map());
/** A session for one graph of a network (`file`: the graph; its external weights are the asset after it named
 * `<file>_data`), WebGPU first. @param {Best} net @param {string} [file] */
export function session(net, file = net.assets[0].file) {
  const key = `${net.id}/${file}`;
  let p = sessions.get(key);
  if (!p) {
    p = (async () => {
      // One graph session at a time: the WebAssembly runtime's memory is one heap that never shrinks (4 GB at most),
      // so any prior session (including SAM's 1.6 GB encoder when its decoder loads) is released before creating the next.
      for (const k of [...sessions.keys()])
        if (k !== key) {
          const q = sessions.get(k);
          sessions.delete(k);
          try {
            await (await q)?.s.release();
          } catch {
            /* gone */
          }
        }
      const ort = await runtime(),
        model = await bytes(file),
        ext = net.assets.find((a) => a.file === `${file}_data`);
      const externalData = ext ? [{ path: ext.file.split('/').pop(), data: await bytes(ext.file) }] : undefined;
      // a half-float graph needs the GPU's shader-f16 (most phones' have it; a software GPU has not): else the CPU
      const tries =
        /** @type {any} */ (self).SEG_CPU ||
        !('gpu' in navigator) ||
        (await software()) ||
        (/fp16/.test(file) && !(await halfFloats()))
          ? ['wasm']
          : ['webgpu', 'wasm'];
      let last;
      for (const ep of tries) {
        try {
          return {
            s: await ort.InferenceSession.create(model, {
              executionProviders: [ep],
              graphOptimizationLevel: 'all',
              externalData,
            }),
            way: ep === 'wasm' ? 'cpu' : 'webgpu',
          };
        } catch (e) {
          last = e;
        }
      }
      throw last;
    })();
    p.catch(() => sessions.delete(key));
    sessions.set(key, p);
  }
  return p;
}
/** Lets a network's sessions go (a large one, after its answer: the editor needs the room). @param {Best} net */
export async function release(net) {
  for (const [k, p] of [...sessions])
    if (k.startsWith(`${net.id}/`)) {
      sessions.delete(k);
      try {
        await (await p).s.release();
      } catch {
        /* gone */
      }
    }
}
/** A float32 tensor. @param {Float32Array} data @param {number[]} dims */
export async function tensor(data, dims) {
  const ort = await runtime();
  return new ort.Tensor('float32', data, dims);
}
/** Runs a session: its outputs' data and dims by name. @param {{ s: any }} ss @param {Record<string, any>} feeds */
export async function run(ss, feeds) {
  try {
    const out = await ss.s.run(feeds),
      r = /** @type {Record<string, { data: Float32Array, dims: number[] }>} */ ({});
    for (const [k, v] of Object.entries(out)) {
      const t = /** @type {any} */ (v);
      r[k] = { data: t.data.slice(), dims: t.dims };
      t.dispose?.();
    }
    return r;
  } finally {
    for (const v of Object.values(feeds)) v?.dispose?.();
  }
}
