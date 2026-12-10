// @ts-check
// Optical Film Halation & Highlight Bloom (runs in linear light inside finish.js before film grain & dither).
//   Halation: models high-intensity highlights scattering through film emulsion off the pressure plate back into
//             the red/green layers — exponential PSF tinted crimson-orange (1.0, 0.22, 0.03), soft knee threshold.
//   Bloom:    models diffusion filters (Pro-Mist / Glimmerglass) — color-preserving highlight veil added in linear
//             light with soft asymptotic compression so specular highlights never clip harshly.
// Physical radius scales inversely with pyramid `scale` (SCALE[level]) so fitted L1, 100% L0, and export match.

/** Maximum pixel halo finish.js can request at L0 when Halation or Bloom is at Radius 100. */
export const GLOW_HALO = 26;

/** Physical radius in L0 sensor pixels for a 0..100 radius slider (4.5..24.0 sensor px -> 1.5..8.0 L1 px). @param {number} r */
export const glowRadiusL0 = (r) => 4.5 + (Math.max(0, Math.min(100, r ?? 40)) / 100) * 19.5;

/** Exact integer halo in pixels needed at a pyramid level with downscale `scale` (1 at L0, 3 at L1, ...).
 * Returns 0 when both Halation and Bloom amounts are 0 (zero runtime cost when unused).
 * @param {any} edit @param {number} [scale] */
export function glowHalo(edit, scale = 1) {
  const hl = edit?.effects?.halation, bl = edit?.effects?.bloom;
  const ha = (hl?.amount || 0) > 0, ba = (bl?.amount || 0) > 0;
  if (!ha && !ba) return 0;
  const rL0 = Math.max(ha ? glowRadiusL0(hl.radius) : 0, ba ? glowRadiusL0(bl.radius) : 0);
  return Math.min(GLOW_HALO, Math.max(2, Math.ceil(rL0 / Math.max(1, scale)) + 1));
}

/** WGSL linear-light optical scatter kernel (uses `rgbAt(vec2i)` from finish.js, automatically translated for graph FINISH/FINISH16). */
export const GLOW_WGSL = /* wgsl */ `
fn dec1(x: f32) -> f32 { return select(pow((x + 0.055) / 1.055, 2.4), x / 12.92, x <= 0.04045); }
fn enc1(x: f32) -> f32 { return select(1.055 * pow(x, 1.0 / 2.4) - 0.055, 12.92 * x, x <= 0.0031308); }
fn dec3(c: vec3f) -> vec3f { let x = max(c, vec3f(0.0)); return vec3f(dec1(x.r), dec1(x.g), dec1(x.b)); }
fn enc3(c: vec3f) -> vec3f { let x = clamp(c, vec3f(0.0), vec3f(1.0)); return vec3f(enc1(x.r), enc1(x.g), enc1(x.b)); }
fn rgbLinF(q: vec2f) -> vec3f {
  let i = vec2i(floor(q)); let fr = q - vec2f(i);
  let c00 = dec3(rgbAt(i)); let c10 = dec3(rgbAt(i + vec2i(1, 0)));
  let c01 = dec3(rgbAt(i + vec2i(0, 1))); let c11 = dec3(rgbAt(i + vec2i(1, 1)));
  return mix(mix(c00, c10, fr.x), mix(c01, c11, fr.x), fr.y);
}
fn scatterRing(base: vec2f, rad: f32, rn: f32, cnt: u32, ph: f32, tLo: f32, tHi: f32, chromatic: bool) -> vec4f {
  let r = rad * rn; let w = exp(-2.7 * rn) * (0.4 + 0.6 * rn);
  let step = 6.2831853 / f32(cnt);
  var acc = vec3f(0.0);
  for (var k = 0u; k < cnt; k++) {
    let a = ph + f32(k) * step;
    let sc = rgbLinF(base + vec2f(cos(a), sin(a)) * r);
    let sy = dot(sc, W);
    let g = smoothstep(tLo, tHi, sy);
    let contrib = select(vec3f(g * max(sy - tLo, 0.0)), sc * g, chromatic);
    acc += w * contrib;
  }
  return vec4f(acc, w * f32(cnt));
}
// 3-ring isotropic exponential optical PSF (1 + 8 + 12 + 16 = 37 bilinear taps, 100% deterministic & seam-free)
fn scatterGlow(at: vec2i, rad: f32, thresh: f32, chromatic: bool) -> vec3f {
  let base = vec2f(at);
  let tLo = max(0.05, thresh - 0.14); let tHi = thresh + 0.16;
  let c0 = dec3(rgbAt(at)); let y0 = dot(c0, W);
  let e0 = smoothstep(tLo, tHi, y0) * max(y0 - tLo, 0.0);
  var acc = select(vec3f(e0), c0 * smoothstep(tLo, tHi, y0), chromatic); var wSum = 1.0;
  let r1 = scatterRing(base, rad, 0.28, 8u, 0.0, tLo, tHi, chromatic);
  let r2 = scatterRing(base, rad, 0.60, 12u, 0.2617994, tLo, tHi, chromatic);
  let r3 = scatterRing(base, rad, 1.00, 16u, 0.1963495, tLo, tHi, chromatic);
  acc += r1.xyz + r2.xyz + r3.xyz; wSum += r1.w + r2.w + r3.w;
  return acc / max(wSum, 1e-4);
}
fn applyGlow(at: vec2i, o: vec3f, hl: vec4f, bl: vec4f) -> vec3f {
  let lin0 = dec3(o);
  var added = vec3f(0.0);
  if (hl.x > 0.0) {
    // Film halation: exponential red-orange scatter around highlights (strongest into shadows/edges)
    let sc = scatterGlow(at, hl.z, hl.y, false);
    added += vec3f(1.0, 0.22, 0.03) * sc * (hl.x * 1.15);
  }
  if (bl.x > 0.0) {
    // Optical bloom: color-preserving highlight glow veil (Pro-Mist style)
    let sc = scatterGlow(at, bl.z, bl.y, true);
    added += sc * (bl.x * 0.75);
  }
  if (dot(added, vec3f(1.0)) <= 1e-6) { return o; }
  // Headroom-aware asymptotic shoulder: linear in darks, never dims original highlights, zero hard clipping at 1.0
  let room = max(vec3f(1.0) - lin0, vec3f(0.0));
  let lin = lin0 + room * (vec3f(1.0) - exp(-added / max(room, vec3f(1e-4))));
  return enc3(lin);
}`;

const FIT_GLOW_WGSL = /* wgsl */ `
struct G { size: vec4u, hl: vec4f, bl: vec4f }
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> g: G;
const W = vec3f(0.2126, 0.7152, 0.0722);
fn rgbAt(q: vec2i) -> vec3f { return textureLoad(src, clamp(q, vec2i(0), vec2i(g.size.xy) - 1), 0).rgb; }
${GLOW_WGSL}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= g.size.x || id.y >= g.size.y) { return; }
  let q = vec2i(id.xy);
  let c = textureLoad(src, q, 0);
  textureStore(dst, q, vec4f(applyGlow(q, c.rgb, g.hl, g.bl), c.a));
}`;

/** Lazy optical Halation & Bloom pass for the fitted frame (gpu.js, matching finish.js): compiles on first non-zero use.
 * @param {GPUDevice} device */
export function fitGlow(device) {
  let pipe = /** @type {GPUComputePipeline | null} */ (null);
  let uni = /** @type {GPUBuffer | null} */ (null);
  let tmp = /** @type {GPUTexture | null} */ (null);
  let bg = /** @type {GPUBindGroup | null} */ (null);
  let bgSrc = /** @type {GPUTexture | null} */ (null);
  let bgTmp = /** @type {GPUTexture | null} */ (null);
  const u = new ArrayBuffer(48);
  return {
    /** @param {GPUCommandEncoder} enc @param {GPUTexture} src @param {number} w @param {number} h
     * @param {{ amount?: number, threshold?: number, radius?: number } | null | undefined} hl
     * @param {{ amount?: number, threshold?: number, radius?: number } | null | undefined} bl @param {number} scale */
    run(enc, src, w, h, hl, bl, scale = 1) {
      if (!pipe) pipe = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: FIT_GLOW_WGSL }), entryPoint: 'main' } });
      if (!uni) uni = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      if (!tmp || tmp.width !== w || tmp.height !== h) {
        tmp?.destroy();
        tmp = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
      }
      if (!bg || bgSrc !== src || bgTmp !== tmp) {
        bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: src.createView() }, { binding: 1, resource: tmp.createView() }, { binding: 2, resource: { buffer: uni } }] });
        bgSrc = src; bgTmp = tmp;
      }
      const sc = Math.max(1, scale);
      new Uint32Array(u, 0, 4).set([w, h, 0, 0]);
      new Float32Array(u, 16, 8).set([
        (hl?.amount || 0) / 100, 0.25 + 0.72 * ((hl?.threshold ?? 70) / 100), Math.max(1, glowRadiusL0(hl?.radius ?? 40) / sc), 0,
        (bl?.amount || 0) / 100, 0.25 + 0.72 * ((bl?.threshold ?? 75) / 100), Math.max(1, glowRadiusL0(bl?.radius ?? 45) / sc), 0,
      ]);
      device.queue.writeBuffer(uni, 0, u);
      const pass = enc.beginComputePass();
      pass.setPipeline(pipe); pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end();
      return tmp;
    },
    destroy() { tmp?.destroy(); uni?.destroy(); tmp = null; uni = null; bg = bgSrc = bgTmp = null; },
  };
}
