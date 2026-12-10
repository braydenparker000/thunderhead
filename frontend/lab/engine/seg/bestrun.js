// @ts-check
// What the best quality's networks (best.js) are asked and how their answers become masks, in the segmentation
// worker: BiRefNet's subject at 1024; SAM 2.1's image encoding (once a photo: the caller keeps it) and its decoding of
// taps and a box; people found by RF-DETR, each parsed at its own size (MediaPipe's people network on the person,
// SegFormer's face parsing on the face), so small and distant figures are found as well as near ones; LaMa's fill of a
// region. Each returns a probability map (or pixels, for the fill) the worker refines to the photo's edges.
import { BIREFNET, DETECT, FACE, LAMA, SAM } from './best.js';
import { detail } from './detail.js';
import { release, run, session, tensor } from './ortrun.js';
import { planes, resample } from './pre.js';

/** @typedef {import('./pre.js').Picture} Picture */
const MEAN = [0.485, 0.456, 0.406],
  SD = [0.229, 0.224, 0.225];
/** Three planes of 0..255 at w × h → ImageNet-normalised. @param {Float32Array} rgb */
const imagenet = (rgb) => {
  const n = rgb.length / 3,
    out = new Float32Array(rgb.length);
  for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) out[c * n + i] = (rgb[c * n + i] / 255 - MEAN[c]) / SD[c];
  return out;
};
const sigmoid = (/** @type {Float32Array} */ x) => x.map((v) => 1 / (1 + Math.exp(-v)));
/** A picture's rectangle [x, y, w, h] (pixels, clipped), as its own picture. @param {Picture} p @param {number[]} r */
export function crop(p, r) {
  const x0 = Math.max(0, Math.min(p.width - 1, Math.floor(r[0]))),
    y0 = Math.max(0, Math.min(p.height - 1, Math.floor(r[1])));
  const x1 = Math.max(x0 + 1, Math.min(p.width, Math.ceil(r[0] + r[2]))),
    y1 = Math.max(y0 + 1, Math.min(p.height, Math.ceil(r[1] + r[3])));
  const w = x1 - x0,
    h = y1 - y0,
    data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    data.set(p.data.subarray(((y0 + y) * p.width + x0) * 4, ((y0 + y) * p.width + x0 + w) * 4), y * w * 4);
  return { width: w, height: h, data, x: x0, y: y0 };
}

/** BiRefNet's subject: a probability map at its size (1024, or 512 for the phone's). @param {Picture} pic @param {import('./best.js').Best} [net] */
export async function subject(pic, net = BIREFNET) {
  const S = net.size;
  try {
    const ss = await session(net),
      x = imagenet(resample(planes(pic), 3, pic.width, pic.height, S, S));
    const out = await run(ss, { [ss.s.inputNames[0]]: await tensor(x, [1, 3, S, S]) }),
      y = out[ss.s.outputNames[ss.s.outputNames.length - 1]];
    return { prob: sigmoid(y.data), pw: S, ph: S, way: ss.way };
  } finally {
    await release(net);
  }
}

/** SAM 2.1's encoding of a picture (stretched to 1024 × 1024, as its processor does): three feature maps, kept by the
 * caller for the photo (64 MB as float32, 16.8 million numbers). @param {Picture} pic */
export async function samEncode(pic) {
  try {
    const ss = await session(SAM, SAM.assets[0].file),
      x = imagenet(resample(planes(pic), 3, pic.width, pic.height, 1024, 1024));
    const out = await run(ss, { pixel_values: await tensor(x, [1, 3, 1024, 1024]) });
    return {
      e0: out['image_embeddings.0'].data,
      e1: out['image_embeddings.1'].data,
      e2: out['image_embeddings.2'].data,
      way: ss.way,
    };
  } finally {
    await release(SAM);
  }
}
/** SAM 2.1's mask for taps (u, v in 0..1 of the picture; `add` false takes away) and a box ([u0, v0, u1, v1]): the
 * best of its three answers by its own score, as a probability map at 256 × 256.
 * @param {{ e0: Float32Array, e1: Float32Array, e2: Float32Array }} emb @param {{ u: number, v: number, add: boolean }[]} taps @param {number[] | null} [boxUV] */
export async function samDecode(emb, taps, boxUV = null) {
  const ss = await session(SAM, SAM.assets[2].file),
    ort = await import('./ortrun.js').then((m) => m.runtime());
  const pts = taps.length ? taps : [{ u: 0.5, v: 0.5, add: true }];
  const feeds = {
    input_points: new ort.Tensor('float32', Float32Array.from(pts.flatMap((t) => [t.u * 1024, t.v * 1024])), [
      1,
      1,
      pts.length,
      2,
    ]),
    input_labels: new ort.Tensor(
      'int64',
      BigInt64Array.from(pts.map((t) => BigInt(taps.length ? (t.add ? 1 : 0) : -1))),
      [1, 1, pts.length],
    ),
    input_boxes: new ort.Tensor('float32', Float32Array.from(boxUV ? boxUV.map((v) => v * 1024) : []), [
      1,
      boxUV ? 1 : 0,
      4,
    ]),
    'image_embeddings.0': new ort.Tensor('float32', emb.e0, [1, 32, 256, 256]),
    'image_embeddings.1': new ort.Tensor('float32', emb.e1, [1, 64, 128, 128]),
    'image_embeddings.2': new ort.Tensor('float32', emb.e2, [1, 256, 64, 64]),
  };
  const out = await run(ss, feeds),
    iou = out.iou_scores.data,
    m = out.pred_masks,
    [, , k, h, w] = m.dims;
  let best = 0;
  for (let i = 1; i < k; i++) if (iou[i] > iou[best]) best = i;
  return { prob: sigmoid(m.data.slice(best * h * w, (best + 1) * h * w)), pw: w, ph: h, score: iou[best], way: ss.way };
}

/** People's boxes ([x, y, w, h] in pixels, score), by RF-DETR at 560: COCO's class 1. @param {Picture} pic */
export async function people(pic) {
  try {
    const S = DETECT.size,
      ss = await session(DETECT),
      x = imagenet(resample(planes(pic), 3, pic.width, pic.height, S, S));
    const out = await run(ss, { pixel_values: await tensor(x, [1, 3, S, S]) }),
      b = out.pred_boxes.data,
      l = out.logits.data,
      C = out.logits.dims[2];
    const found = /** @type {{ box: number[], score: number }[]} */ ([]);
    for (let q = 0; q < out.pred_boxes.dims[1]; q++) {
      const s = 1 / (1 + Math.exp(-l[q * C + 1]));
      if (s < 0.45) continue;
      const [cx, cy, w, h] = [b[q * 4], b[q * 4 + 1], b[q * 4 + 2], b[q * 4 + 3]];
      found.push({
        box: [(cx - w / 2) * pic.width, (cy - h / 2) * pic.height, w * pic.width, h * pic.height],
        score: s,
      });
    }
    // the same person twice (overlapping boxes): the surer one
    found.sort((a, b2) => b2.score - a.score);
    const iou = (/** @type {number[]} */ a, /** @type {number[]} */ c) => {
      const w = Math.max(0, Math.min(a[0] + a[2], c[0] + c[2]) - Math.max(a[0], c[0])),
        h = Math.max(0, Math.min(a[1] + a[3], c[1] + c[3]) - Math.max(a[1], c[1]));
      return (w * h) / (a[2] * a[3] + c[2] * c[3] - w * h);
    };
    return found.filter((f, i) => found.slice(0, i).every((g) => iou(f.box, g.box) < 0.6)).slice(0, 12);
  } finally {
    await release(DETECT);
  }
}

/** The face parser's 19 classes for a face crop (512 × 512 in, 128 × 128 scores out): softmax planes. @param {Picture} face */
export async function faceClasses(face) {
  try {
    const ss = await session(FACE),
      x = imagenet(resample(planes(face), 3, face.width, face.height, 512, 512));
    const out = await run(ss, { pixel_values: await tensor(x, [1, 3, 512, 512]) }),
      y = out.logits,
      [, C, h, w] = y.dims,
      n = h * w,
      p = new Float32Array(C * n);
    for (let i = 0; i < n; i++) {
      let m = -Infinity;
      for (let c = 0; c < C; c++) m = Math.max(m, y.data[c * n + i]);
      let s = 0;
      for (let c = 0; c < C; c++) {
        const e = Math.exp(y.data[c * n + i] - m);
        p[c * n + i] = e;
        s += e;
      }
      for (let c = 0; c < C; c++) p[c * n + i] /= s;
    }
    return { p, w, h, C };
  } finally {
    await release(FACE);
  }
}

/** LaMa's fill of `pic` where `hole` (0..1, the picture's size) is set: the picture at 512 × 512 and back (the
 * caller crops the region with its context first, and keeps the original outside the hole). @param {Picture} pic @param {Float32Array} hole */
export async function fill(pic, hole) {
  try {
    const S = LAMA.size,
      ss = await session(LAMA),
      img = resample(planes(pic), 3, pic.width, pic.height, S, S).map((v) => v / 255);
    const m = resample(hole, 1, pic.width, pic.height, S, S).map((v) => (v > 0.01 ? 1 : 0));
    const out = await run(ss, { image: await tensor(img, [1, 3, S, S]), mask: await tensor(m, [1, 1, S, S]) }),
      y = out[ss.s.outputNames[0]].data;
    let mx = 0;
    for (let i = 0; i < y.length; i += 17) if (y[i] > mx) mx = y[i];
    const big = mx > 2 ? 1 : 255; // (Carve's export answers 0..255; another 0..1)
    const rgb = resample(
        y.map((v) => v * big),
        3,
        S,
        S,
        pic.width,
        pic.height,
      ),
      scale = Math.max(pic.width, pic.height) / S;
    // a crop larger than LaMa sees (a full-size one: patch.js `cropFull`): its fine detail put back from the photo round it (detail.js)
    return { rgb: scale > 1.25 ? detail(planes(pic), hole, rgb, pic.width, pic.height, scale) : rgb, way: ss.way };
  } finally {
    await release(LAMA);
  }
}
