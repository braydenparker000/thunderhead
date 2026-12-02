// @ts-check
// The best quality's networks (Settings › Storage lists each with its size, licence and what it enables; each is
// downloaded alone, on request, and kept). Unlike the standard and high networks, which our own runner reads (ir.js),
// these are transformers and larger CNNs run by ONNX Runtime Web (ortrun.js: its WebGPU execution provider, the
// WebAssembly one where WebGPU is missing or fails), vendored like the networks: scripts/seg-model.mjs fetches each
// file from its pinned upstream revision and checks its hash; the site serves them from /seg-models/<sha256>.<ext> (nets.js `servedAt`), never
// precached. A network is several files (`assets`: a graph and its external weights); `bytes` and `sha256` are its
// first file's. Every network here needs the runtime (RUNTIME), 28.9 MB more, downloaded with the first.
//
// What each is for, and what running it holds at most (`gpuBytes`, measured as below): a network is offered only where `deviceMemory` says it fits
// (`minMemory`, GB; Chrome says 8 at most, so 8 means "8 GB or more").

/** @typedef {{ file: string, bytes: number, sha256: string, url: string }} Asset
 * @typedef {{ id: string, version: string, file: string, bytes: number, sha256: string, size: number, licence: string, notice: string, what: string,
 *   short: string, tier: 'best', gpuBytes: number, minMemory: number, ort: true, assets: Asset[], enables: string, gpuHalf?: boolean }} Best */

const HF = 'hf:';   // (Hugging Face: scripts/seg-model.mjs fetches from there at build; the site names no outside host)
/** An asset. @param {string} file @param {number} bytes @param {string} sha256 @param {string} url */
const A = (file, bytes, sha256, url) => ({ file, bytes, sha256, url });
/** A network from its assets (its version: its first file's hash). @param {Omit<Best, 'version' | 'file' | 'bytes' | 'sha256' | 'tier' | 'ort'>} n @returns {Best} */
const net = (n) => ({ ...n, version: n.assets[0].sha256.slice(0, 8), file: n.assets[0].file, bytes: n.assets.reduce((s, a) => s + a.bytes, 0), sha256: n.assets[0].sha256, tier: 'best', ort: true });

/** ONNX Runtime Web 1.31.1 (Microsoft, MIT), its WebGPU build: the module, and the WebAssembly runtime it loads. */
export const RUNTIME = /** @type {Asset[]} */ ([
  A('ort/ort.webgpu.min.mjs', 70_742, '329cd956772397a1aedd668e911195d39afefb182f6fc14aafa4f08ac8d8f379', 'npm:onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs'),
  A('ort/ort-wasm-simd-threaded.asyncify.mjs', 53_457, '59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302', 'npm:onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.asyncify.mjs'),
  A('ort/ort-wasm-simd-threaded.asyncify.wasm', 28_747_738, 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec', 'npm:onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.asyncify.wasm'),
]);
/** The npm tarball the runtime comes from, pinned (scripts/seg-model.mjs reads the three files out of it). */
export const RUNTIME_TARBALL = { url: 'npm-tarball:onnxruntime-web/-/onnxruntime-web-1.31.1.tgz', bytes: 0, sha256: 'bdccdb9fbb9ab537247c0c734e9b1d2b1b338b4f2a09faa58f0dc1cfa27c312c' };

/** Subject and Background: BiRefNet (Zheng et al. 2024, "Bilateral Reference for High-Resolution Dichotomous Image
 * Segmentation"), general weights, Swin-L backbone, 1024 × 1024, half floats (onnx-community's export). */
export const BIREFNET = net({
  id: 'birefnet', size: 1024, licence: 'MIT', notice: '/lab/engine/licenses/birefnet.txt', what: 'BiRefNet (general), subject at 1024 px', short: 'BiRefNet',
  enables: 'Subject and Background: the finest edges (hair, fur, wires, leaves)', gpuBytes: 2_600_000_000, minMemory: 8, gpuHalf: true,
  assets: [A('birefnet-fp16.onnx', 489_666_272, '3654c741eb80bd926ada8fed1713b506ccf8d30eb1f6487e87eb9f234f33df09', `${HF}onnx-community/BiRefNet-ONNX/resolve/534d3c82d3bb8b2f0867db6dfbc3a525b8e42f67/onnx/model_fp16.onnx`)],
});
/** Subject and Background on a phone: BiRefNet's general model trained at 512 × 512 by its author (ZhengPeng7/
 * BiRefNet_512x512, MIT; onnx-community's half-float export). Measured as above: 463 MB of weights + 1.03 GB live with
 * float32 activations (half that with half floats on a GPU: about 1 GB in all), against 4.8 GB for the 1024 one: it fits
 * a 6 GB phone with room, and its edges are a little softer than the 1024 one's (hair, twigs), still finer than IS-Net's. */
export const BIREFNET512 = net({
  id: 'birefnet-512', size: 512, licence: 'MIT', notice: '/lab/engine/licenses/birefnet.txt', what: 'BiRefNet (general, 512), subject on a phone', short: 'BiRefNet 512',
  enables: 'Subject and Background: fine edges (hair, fur, leaves) on a phone', gpuBytes: 1_500_000_000, minMemory: 6,
  assets: [A('birefnet512-fp16.onnx', 473_498_113, '1b254749feb1edf83667a4c9da710cc1962a1980b8d0b2f4432100278c9ac0af', `${HF}onnx-community/BiRefNet_512x512-ONNX/resolve/b0b30aff33d009f6bcd7dacdc3cdcf2f8f42175b/onnx/model_fp16.onnx`)],
});
/** Tap to select: SAM 2.1 (Meta, 2024), Hiera-Small, half floats (onnx-community's export): the image encoder once a
 * photo (its answer kept beside the photo), the prompt decoder for each tap, point and box. */
export const SAM = net({
  id: 'sam2.1-small', size: 1024, licence: 'Apache-2.0', notice: '/lab/engine/licenses/sam2.txt', what: 'SAM 2.1 (Hiera-Small), tap to select', short: 'SAM 2.1',
  enables: 'Object: tap anything to select it, tap again to add or take away', gpuBytes: 1_600_000_000, minMemory: 6,
  assets: [
    A('sam21s/vision_encoder_fp16.onnx', 422_501, 'f236074c31a7ba9d1e00362e8c29cb95bf9dcdd61e208048493902878d9dc4db', `${HF}onnx-community/sam2.1-hiera-small-ONNX/resolve/a7df49d8de14b9d2e4504d1687b0d568f905fd8d/onnx/vision_encoder_fp16.onnx`),
    A('sam21s/vision_encoder_fp16.onnx_data', 81_182_784, '557e013522bace72a6b8441f66747f1c4b2a237d1e3c86f84dba86b6d814ec1f', `${HF}onnx-community/sam2.1-hiera-small-ONNX/resolve/a7df49d8de14b9d2e4504d1687b0d568f905fd8d/onnx/vision_encoder_fp16.onnx_data`),
    A('sam21s/prompt_encoder_mask_decoder_fp16.onnx', 229_799, 'b36b0f515864220402b18054e37f236e7ef33486a7716fb45d0df17c64332392', `${HF}onnx-community/sam2.1-hiera-small-ONNX/resolve/a7df49d8de14b9d2e4504d1687b0d568f905fd8d/onnx/prompt_encoder_mask_decoder_fp16.onnx`),
    A('sam21s/prompt_encoder_mask_decoder_fp16.onnx_data', 10_454_016, '33fc89eb7fb87fd638c7232a5bb6f8a1743bd4eee1a4aadca88a141f5b35945f', `${HF}onnx-community/sam2.1-hiera-small-ONNX/resolve/a7df49d8de14b9d2e4504d1687b0d568f905fd8d/onnx/prompt_encoder_mask_decoder_fp16.onnx_data`),
  ],
});
/** Face parts: SegFormer-B5 fine-tuned on CelebAMask-HQ (jonathandinu/face-parsing), 512 × 512 face crops, 19 classes. */
export const FACE = net({
  id: 'face-parsing', size: 512, licence: 'NVIDIA Source Code Licence (non-commercial) + CelebAMask-HQ (non-commercial research)', notice: '/lab/engine/licenses/face-parsing.txt',
  what: 'SegFormer-B5 face parsing (CelebAMask-HQ)', short: 'Face parsing', enables: 'Eyebrows, eyes (iris and sclera, with MediaPipe face landmarks, Apache-2.0), lips, teeth, face skin, per person', gpuBytes: 980_000_000, minMemory: 6,
  assets: [
    A('face-parsing.onnx', 340_316_611, '6d4e67af60ff78184745ebf74cc15163c0adc27d45cdeba31e3a03d1096fb8c3', `${HF}jonathandinu/face-parsing/resolve/a99b26503a09c8cc0de4aad7057d39ac9224979e/onnx/model.onnx`),
    // the iris: MediaPipe's face landmarks (478 points, ten of them the two irises' middles and edges), Apache-2.0, run
    // by this site's own runner (tflite.js) on the face's crop: read out of MediaPipe's face_landmarker.task (`IRIS_TASK`)
    A('face_landmarks_detector.tflite', 2_553_590, 'c7d54204ce0448474c7f3fa9af494787c0965cbdd6f20fc72867e43046bd43d5', 'mediapipe:face_landmarker/face_landmarker/float16/1/face_landmarker.task#face_landmarks_detector.tflite'),
  ],
});
/** The MediaPipe task bundle the iris network is read out of (a zip), pinned (scripts/seg-model.mjs checks it). */
export const IRIS_TASK = { bytes: 3_758_596, sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff' };
/** The face landmarks network's file (the second of FACE's). */
export const IRIS = FACE.assets[1];
/** Finding people, however small (their boxes, so each is parsed at its own size): RF-DETR base (Roboflow, 2025), COCO. */
export const DETECT = net({
  id: 'rfdetr-base', size: 560, licence: 'Apache-2.0', notice: '/lab/engine/licenses/rfdetr.txt', what: 'RF-DETR (base), finds people', short: 'RF-DETR',
  enables: 'People and their parts for small and distant figures (each found, then parsed alone)', gpuBytes: 360_000_000, minMemory: 4,
  assets: [A('rfdetr-fp16.onnx', 55_235_811, '960b58271b5c3d2040d99885ebc78c7a07b0f4cd64dd5d169624caae9372476c', `${HF}onnx-community/rfdetr_base-ONNX/resolve/7b18fa82ba7b1d6bc9446518cf2cc1d991097a3f/onnx/model_fp16.onnx`)],
});
/** Remove: LaMa (Suvorov et al. 2022, big-lama), 512 × 512, Carve's ONNX export (its Fourier convolutions as matrix products). */
export const LAMA = net({
  id: 'lama', size: 512, licence: 'Apache-2.0', notice: '/lab/engine/licenses/lama.txt', what: 'LaMa (big-lama), fills what is removed', short: 'LaMa',
  enables: 'Remove: content-aware fill of a brushed or lassoed region', gpuBytes: 980_000_000, minMemory: 4,
  assets: [A('lama.onnx', 208_044_816, '1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6', `${HF}Carve/LaMa-ONNX/resolve/c3c0c9e468934d62e79c329e35d82dd09ff8c444/lama_fp32.onnx`)],
});
// gpuBytes: the peak memory of one run. First measured (2026-12-02) as the CPU process's peak (ONNX Runtime 1.29, arena
// off): BiRefNet general at 1024 7.9 GB, SAM 2.1's encoder 1.6 GB, the face parser 975 MB, LaMa 981 MB, RF-DETR 362 MB.
// Then, for BiRefNet, what a run must hold at once: the weights plus every tensor alive between the node that makes it
// and the last that reads it, in ONNX Runtime's own order of execution (its profile's output sizes; what WebGPU's buffer
// manager holds before its caching): general 463 MB + 4.34 GB, lite 89 MB + 4.24 GB, with the activations as float32
// (the CPU's). With half-float activations on a GPU with shader-f16 that is about 2.6 GB (general) and 2.2 GB (lite):
// the lite weights save little, the 1024 × 1024 decoder is what costs, and both exports fix the input at 1024 (a
// smaller input needs a new export). So BiRefNet general is offered only on a phone of 8 GB or more whose GPU runs half
// floats (`gpuHalf`): there about 2.6 GB, which an 8 GB phone has; never on the CPU path (4.8 GB in a 4 GB heap).
export const BEST = [BIREFNET, BIREFNET512, SAM, FACE, DETECT, LAMA];
