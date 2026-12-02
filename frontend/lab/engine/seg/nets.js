// @ts-check
// The two networks behind AI masks, each as its authors released it, byte for byte (scripts/seg-model.mjs fetches and
// pins them; the site serves them from lab/engine/seg/models/, never precached: a phone fetches them the first time a
// Subject or Sky mask is asked for and keeps them, Settings › Storage can let them go). A mask records the network
// that made it (`id@version`, the version the file's own hash), and is kept as made: a later network never changes it.

/** @typedef {{ id: string, version: string, file: string, bytes: number, sha256: string, size: number, licence: string, notice: string, url: string, what: string }} Net */

/** Subject: U²-Netp (Qin et al. 2020, "U²-Net: Going deeper with nested U-structure for salient object detection"),
 * the 1.1-million-weight form, salient-object detection at 320 × 320; rembg's ONNX export. */
export const SUBJECT = /** @type {Net} */ ({
  id: 'u2netp', version: '309c8469', file: 'u2netp.onnx', bytes: 4_574_861,
  sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8', size: 320,
  licence: 'Apache-2.0', notice: '/lab/engine/licenses/u2netp.txt', what: 'U²-Netp, salient subject',
  url: 'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8/onnx/model.onnx',
});
/** Sky: DeepLabV3+ on MobileNetEdgeTPUV2-XS, 32 ADE20K classes at 512 × 512 (TensorFlow Model Garden's EdgeTPU vision
 * project), int8 as Google released it, from NXP's copy; class 3 is the sky. */
export const SKY = /** @type {Net} */ ({
  id: 'deeplab-edgetpu-ade32', version: 'b76bb2b5', file: 'deeplab-edgetpu-ade32.tflite', bytes: 3_934_592,
  sha256: 'b76bb2b5895b922868b5b7a20225f37a182ec796878b1242400761deecd2e6e1', size: 512,
  licence: 'Apache-2.0', notice: '/lab/engine/licenses/deeplab-edgetpu.txt', what: 'DeepLabV3+ EdgeTPU, ADE20K (sky)',
  url: 'https://huggingface.co/nxp/deeplabv3-ade20k-imx/resolve/d3f9d37a424a7f9da97d4bc14a07165fe82271b3/assets/quantized_tflite_model/deeplabv3plus_mobilenet_edgetpuv2_xs_fused_quant.tflite',
});
export const NETS = [SUBJECT, SKY];
/** The sky's class among the 32 (0 is "other"; ADE20K's own order after it: wall, building, sky, …). */
export const SKY_CLASS = 3, CLASSES = 32;
/** Where the site serves a network. @param {Net} n */
export const servedAt = (n) => `/lab/engine/seg/models/${n.file}`;
/** What a mask records of the network that made it (doc/layers.js `newItem`: 'birefnet-lite@1.0'). @param {Net} n */
export const label = (n) => `${n.id}@${n.version}`;
/** How each network's coarse answer is taken to the photo's edges (pre.js `guided`): a subject's map is already near its
 * edges, so one narrow round that follows fine colour edges (hair); the sky's is coarse (32 × 32 scores), so a wide round
 * pulls it to the skyline first, then a narrow one to the leaves and wires, and the end is made crisp. */
export const REFINE = {
  [SUBJECT.id]: { work: 768, steps: [[4, 2e-4, 0, 1]], final: [0.05, 0.95] },
  [SKY.id]: { work: 768, steps: [[24, 4e-3, 0, 1], [6, 5e-4, 0.25, 0.75]], final: [0.1, 0.9] },
};
