// @ts-check
// One mask from one picture, whatever runs the network (gpu.js in the worker, cpu.js there without WebGPU and in the
// tests): the picture at the network's input, the network, its answer as a probability, and that taken to the
// picture's own size (≤ 2048 on the longer side) along the picture's edges. Pure apart from `run`.
import { SUBJECT, SKY, ISNET, PEOPLE, SKYHIGH, PARTS, SKY_CLASS, CLASSES, REFINE } from './nets.js';
import { onnxGraph } from './onnx.js';
import { tfliteGraph } from './tflite.js';
import { planes, resample, u2Input, isnetInput, deeplabInput, imagenetInput, softmaxOf, classesOf, stretch, maskSize, guide, guided, bytes } from './pre.js';

/** A network's graph from its file. @param {import('./nets.js').Net} net @param {Uint8Array} file */
export function graphOf(net, file) {
  if (net.id === SUBJECT.id || net.id === ISNET.id || net.id === SKYHIGH.id) return onnxGraph(file, [3, net.size, net.size]);
  if (net.id === SKY.id) return tfliteGraph(file, (n) => n.startsWith('model/tf.image.resize/resize'));
  if (net.id === PEOPLE.id) return tfliteGraph(file, null);
  throw new Error(`no such network: ${net.id}`);
}
/** The network's input for a picture. @param {import('./nets.js').Net} net @param {import('./pre.js').Picture} pic */
export function inputOf(net, pic) {
  const rgb = resample(planes(pic), 3, pic.width, pic.height, net.size, net.size);
  return net.id === SUBJECT.id ? u2Input(rgb) : net.id === SKYHIGH.id ? imagenetInput(rgb) : net.id === ISNET.id ? isnetInput(rgb) : deeplabInput(rgb);   // (the people network's input is the sky's: (p − 127.5) / 127.5 as its card says, within half a level)
}
/** The network's answer as a probability map: [map, its width, its height]. @param {import('./nets.js').Net} net
 * @param {Float32Array} out @param {number[]} shape the output's [c, h, w] @param {string} [part] the people network: which part (nets.js PARTS) */
export function probability(net, out, shape, part = 'people') {
  if (net.id === SKY.id) return /** @type {const} */ ([softmaxOf(out, CLASSES, SKY_CLASS), shape[2], shape[1]]);
  if (net.id === PEOPLE.id) return /** @type {const} */ ([classesOf(out, shape[0], PARTS[part] || PARTS.people), shape[2], shape[1]]);
  return /** @type {const} */ ([stretch(out), shape[2], shape[1]]);
}
/** The mask: r8 bytes at the picture's size (≤ `long`), edges from its colour. @param {import('./nets.js').Net} net
 * @param {import('./pre.js').Picture} pic @param {Float32Array} prob @param {number} pw @param {number} ph @param {number} [long] */
export function refine(net, pic, prob, pw, ph, long = 2048) {
  const [W, H] = maskSize(pic.width, pic.height, long), G = guide(pic, W, H);
  return { width: W, height: H, data: bytes(guided(G, W, H, prob, pw, ph, REFINE[net.id])) };
}
/** All of it. @param {import('./nets.js').Net} net @param {import('./ir.js').Graph} g @param {import('./pre.js').Picture} pic
 * @param {(input: Float32Array) => Promise<Float32Array>} run @param {number} [long] @param {string} [part] */
export async function mask(net, g, pic, run, long = 2048, part = 'people') {
  const out = await run(inputOf(net, pic)), [p, pw, ph] = probability(net, out, /** @type {number[]} */ (g.shapes.get(g.output)), part);
  return refine(net, pic, p, pw, ph, long);
}
