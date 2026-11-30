// @ts-check
// How bright a full-size view's pixels are, made once a frame for the tools that work by areas (wgsl.js `lightAt`). A
// full-size view takes a pixel's brightness over the 3 x 3 pixels that make one of the editing copy's, and the frame pass
// made each of the nine from the stored values every time: its clipped colours rebuilt and the camera matrix, nine times
// a pixel. Here one pass first writes each pixel's camera-matrix red and green (luminance in linear ProPhoto has no blue:
// wgsl.js LUM), and the frame pass sums nine of those: the same sum, a ninth of the work (a mask's white balance, which
// scales each colour, is applied to the sums, as it was to each). Only where an area tool is on, as before.
import { HEAD, WGSL } from './wgsl.js';

/** The frame pass's lightAt, as wgsl.js has it, and what takes its place: they must match, or the plane is not used. */
const WAS = 's = 0.0; for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { let t = vec2u(clamp(q + vec2i(i, j), vec2i(0), vec2i(p.size.xy) - 1)); s += dot(pixel(t.x, t.y) * wbScale, LUM) / 9.0; } }';
const NOW = 'var rg = vec2f(0.0); for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { let t = vec2u(clamp(q + vec2i(i, j), vec2i(0), vec2i(p.size.xy) - 1)); rg += lplane[t.y * p.size.x + t.x]; } } s = (LUM.x * wbScale.x * rg.x + LUM.y * wbScale.y * rg.y) / 9.0;';
const PLANE = '@group(0) @binding(12) var<storage, read> lplane: array<vec2f>;   // each pixel\'s red and green after the camera matrix (light-plane.js)\n';

/** The frame pass's code reading the plane, or null where wgsl.js's lightAt is not what this replaces. @param {string} format */
export function framePlane(format) {
  if (!WGSL.includes(WAS)) return null;
  return WGSL.replace(WAS, NOW).replace('@compute @workgroup_size(8, 8)\nfn main(', `${PLANE}@compute @workgroup_size(8, 8)\nfn main(`).replace('texture_storage_2d<rgba8unorm, write>', `texture_storage_2d<${format}, write>`);
}

const CODE = /* wgsl */ `${HEAD}
@group(0) @binding(12) var<storage, read_write> lout: array<vec2f>;
@compute @workgroup_size(8, 8)
fn plane(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.size.x || id.y >= p.size.y) { return; }
  lout[id.y * p.size.x + id.x] = pixel(id.x, id.y).rg;
}`;
const made = /** @type {WeakMap<GPUDevice, Promise<GPUComputePipeline>>} */ (new WeakMap());
/** The pass that writes the plane, compiled once for a device. @param {GPUDevice} device */
export function planePipe(device) {
  const p = made.get(device) || device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: CODE }), entryPoint: 'plane' } });
  made.set(device, p);
  return p;
}

/** Whether a frame's settings use the pixel's area brightness (wgsl.js main's `needL`, from its uniform's numbers: highlights,
 * shadows, clarity, texture, dehaze, showing the tone mask, or any mask, whose own may). @param {Float32Array} f @param {Uint32Array} n */
export const needsLight = (f, n) => f[68] !== 0 || f[69] !== 0 || f[88] !== 0 || f[89] !== 0 || f[90] > 0 || (n[55] & 4096) !== 0 || f[680] > 0;
