// @ts-check
// The networks behind AI masks (scripts/seg-model.mjs fetches and pins them; the site serves them from
// /seg-models/<sha256>.<ext> (`servedAt`; the deploy's model store, only ever added to), never precached: a phone fetches them the first time an AI mask is asked for, after the owner
// agrees, and keeps them; Settings › Storage shows what is kept, lets it go, and picks the quality). A mask records the
// network that made it (`id@version`, the version the served file's own hash) and what was asked (layer.js `source`).
//
// Two qualities (`tier`), the owner's choice (index.js `setTier`, the download sheet and Settings › Storage):
//   standard  U²-Netp (subject) and DeepLabV3+ EdgeTPU (sky): 8.5 MB, a second or two on a phone
//   high      adds IS-Net (DIS, general use) for the subject at 1024 × 1024 and MediaPipe's multiclass selfie network for
//             people and their parts (hair, face skin, body skin, clothes): 107 MB more (90.6 + 16.4)
// A mask asked for at high quality on a phone that has not downloaded it, or cannot hold it (index.js `fits`), is made
// by the standard network, and says so (its label and the layer's note).

import { BEST, BIREFNET, BIREFNET512, SAM } from './best.js';

/** @typedef {{ id: string, version: string, file: string, bytes: number, sha256: string, size: number, licence: string, notice: string,
 *   what: string, short: string, tier: 'standard' | 'high', gpuBytes: number }} Net
 * `size`: the square input; `gpuBytes`: what running it holds on the GPU at most (weights and the live tensors, measured
 * by tests/lab-seg-pre.test.mjs from the plan), for the phone's budget. Where each comes from upstream (its pinned URL,
 * and for a converted file the upstream file's hash) is in scripts/seg-model.mjs and the notice. */

/** Subject, standard: U²-Netp (Qin et al. 2020), the 1.1-million-weight form, salient-object detection at 320 × 320;
 * rembg's ONNX export. */
export const SUBJECT = /** @type {Net} */ ({
  id: 'u2netp', version: '309c8469', file: 'u2netp.onnx', bytes: 4_574_861,
  sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8', size: 320,
  licence: 'Apache-2.0', notice: '/lab/engine/licenses/u2netp.txt', what: 'U²-Netp, salient subject (small)', short: 'U²-Netp', tier: 'standard', gpuBytes: 125e6,
});
/** Sky: DeepLabV3+ on MobileNetEdgeTPUV2-XS, 32 ADE20K classes at 512 × 512 (TensorFlow Model Garden's EdgeTPU vision
 * project), int8 as Google released it, from NXP's copy; class 3 is the sky. */
export const SKY = /** @type {Net} */ ({
  id: 'deeplab-edgetpu-ade32', version: 'b76bb2b5', file: 'deeplab-edgetpu-ade32.tflite', bytes: 3_934_592,
  sha256: 'b76bb2b5895b922868b5b7a20225f37a182ec796878b1242400761deecd2e6e1', size: 512,
  licence: 'Apache-2.0', notice: '/lab/engine/licenses/deeplab-edgetpu.txt', what: 'DeepLabV3+ EdgeTPU, ADE20K (sky)', short: 'DeepLab EdgeTPU', tier: 'standard', gpuBytes: 40e6,
});
/** Subject, high: IS-Net (Qin et al., "Highly Accurate Dichotomous Image Segmentation", ECCV 2022), the authors'
 * general-use weights (44 million) at 1024 × 1024, from rembg's ONNX export; its weights rewritten as half floats at
 * build (f16.js: the same network, half the download; masks within 0.6/255 of the float32 file's). */
export const ISNET = /** @type {Net} */ ({
  id: 'isnet-general', version: '13534d82', file: 'isnet-general-f16.onnx', bytes: 90_611_926,
  sha256: '13534d82ac18c13b0103779c7cc2d5cb4f339a5c62ee8e57d8ac64587a2602eb', size: 1024,
  licence: 'Apache-2.0', notice: '/lab/engine/licenses/isnet.txt', what: 'IS-Net (DIS), salient subject at 1024 px', short: 'IS-Net', tier: 'high', gpuBytes: 380e6,
});
/** People and their parts, high: MediaPipe's multiclass selfie segmenter (Google, 2023; a MobileViT-style network,
 * float32, 256 × 256), as Google released it: six classes, background, hair, body skin, face skin, clothes, others
 * (accessories). Made for people who fill much of the frame; a small figure far off is found less well. */
export const PEOPLE = /** @type {Net} */ ({
  id: 'selfie-multiclass', version: 'c6748b12', file: 'selfie-multiclass-256.tflite', bytes: 16_371_837,
  sha256: 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0', size: 256,
  licence: 'Apache-2.0', notice: '/lab/engine/licenses/mediapipe-selfie-multiclass.txt', what: 'MediaPipe multiclass selfie, people and their parts', short: 'MediaPipe people', tier: 'high', gpuBytes: 70e6,
});
/** Sky, high: a U²-Net (the full 44-million-weight form) trained for sky alone at 320 × 320 (xiongzhu666's
 * Sky-Segmentation-and-Post-processing, MIT; the ONNX file VGGT uses, JianyuanWang/skyseg on Hugging Face, MIT), its
 * weights rewritten as half floats at build like IS-Net's. Chosen over DeepLab EdgeTPU and SegFormer-B5 (ADE20K) by
 * eye on trees against the sky: it keeps the sky between twigs and leaves where the others fill it or halo it. */
export const SKYHIGH = /** @type {Net} */ ({
  id: 'skyseg', version: 'f1061223', file: 'skyseg-f16.onnx', bytes: 88_034_839,
  sha256: 'f10612233ce528e375b619ff6d4a11697b4568386f0b4604c4fadbdc9801e995', size: 320,
  licence: 'MIT', notice: '/lab/engine/licenses/skyseg.txt', what: 'U²-Net sky segmentation (skyseg), sky at 320 px', short: 'Sky U²-Net', tier: 'high', gpuBytes: 210e6,
});
export const NETS = [SUBJECT, SKY, ISNET, PEOPLE, SKYHIGH];
/** Every network, the best quality's (best.js, ONNX Runtime) too. */
export const ALL = /** @type {(Net | import('./best.js').Best)[]} */ ([...NETS, ...BEST]);
/** The networks each quality downloads. */
export const TIERS = /** @type {Record<'standard' | 'high', Net[]>} */ ({ standard: [SUBJECT, SKY], high: [SUBJECT, SKY, ISNET, PEOPLE, SKYHIGH] });
/** The people network's classes each kind of mask is made of (the softmax of its six, summed). */
export const PARTS = /** @type {Record<string, number[]>} */ ({ people: [1, 2, 3, 4, 5], hair: [1], skin: [2, 3], face: [3], body: [2], clothes: [4] });
/** Which network makes a kind of mask, best first (people and their parts by the people network alone: no fallback). @type {Record<string, Net[]>} */
export const MAKERS = /** @type {Record<string, (Net | import('./best.js').Best)[]>} */ ({ subject: [BIREFNET, BIREFNET512, ISNET, SUBJECT], background: [BIREFNET, BIREFNET512, ISNET, SUBJECT], sky: [SKYHIGH, SKY], object: [SAM], ...Object.fromEntries(Object.keys(PARTS).map((k) => [k, [PEOPLE]])) });
/** The face's parts (the face parser, best.js FACE, on each person's face; worker.js FACE_PARTS says which classes). */
export const FACE_KINDS = ['brows', 'eyes', 'iris', 'sclera', 'lips', 'teeth'];
/** The sky's class among the 32 (0 is "other"; ADE20K's own order after it: wall, building, sky, …). */
export const SKY_CLASS = 3, CLASSES = 32;
/** Where the site serves a network or file (/seg-models/<sha256>.<ext>). @param {{ file: string, sha256: string }} n */
export const servedAt = (n) => `/seg-models/${storeName(n)}`;
/** A model file's name on the site: its SHA-256 and its extension, content-addressed, so a release adds a model file once
 * and never replaces or deletes one (scripts/deploy-models.sh). @param {{ file: string, sha256: string }} n */
export const storeName = (n) => `${n.sha256}.${n.file.slice(n.file.lastIndexOf('.') + 1)}`;
/** What a mask records of the network that made it (doc/layers.js `newItem`). */
export const label = (/** @type {{ id: string, version: string }} */ n) => `${n.id}@${n.version}`;
/** The network a label names. @param {string} l */
export const netOf = (l) => ALL.find((n) => label(n) === l || n.id === String(l).split('@')[0]) || null;
/** How each network's coarse answer is taken to the photo's edges (pre.js `guided`): a subject's map is already near its
 * edges, so one narrow round that follows fine colour edges (hair); IS-Net's is drawn at 1024 and already follows them,
 * so a narrower one at its own size; the sky's is coarse (32 × 32 scores), so a wide round pulls it to the skyline
 * first, then a narrow one to the leaves and wires, and the end is made crisp. */
export const REFINE = {
  [SUBJECT.id]: { work: 768, steps: [[4, 2e-4, 0, 1]], final: [0.05, 0.95] },
  [ISNET.id]: { work: 1024, steps: [[2, 1e-4, 0, 1]], final: [0.03, 0.97] },
  [SKY.id]: { work: 768, steps: [[24, 4e-3, 0, 1], [6, 5e-4, 0.25, 0.75]], final: [0.1, 0.9] },
  [SKYHIGH.id]: { work: 1024, steps: [[6, 1e-3, 0, 1], [2, 2e-4, 0.1, 0.9]], final: [0.05, 0.95] },
  [PEOPLE.id]: { work: 768, steps: [[8, 1e-3, 0, 1], [3, 2e-4, 0.1, 0.9]], final: [0.05, 0.95] },
  // the best quality's (best.js): BiRefNet's map is drawn at 1024 and follows hair already; SAM's is 256 × 256, so a
  // wider round first; a face's parts are small, so a fine round at a larger working size
  birefnet: { work: 1024, steps: [[2, 1e-4, 0, 1]], final: [0.02, 0.98] },
  sam: { work: 1024, steps: [[8, 1e-3, 0, 1], [2, 2e-4, 0.1, 0.9]], final: [0.05, 0.95] },
  face: { work: 1536, steps: [[2, 4e-4, 0, 1]], final: [0.1, 0.9] },
};
