// @ts-check
// A kit for the graph's synthetic test nodes (_test-nodes.js): a node is one function of a pixel's global place and its
// inputs, written twice in the same integer arithmetic, in JS (the CPU backend) and in WGSL (the GPU), so the same
// checks run on both and agree bit for bit. Inputs are read with a clamp to what the graph handed the node (a node
// reading past its declared halo sees the edge of its input, which is what makes a wrong halo visible to seamCheck).

/** @typedef {import('../node.js').Job} Job @typedef {import('../node.js').Input} Input
 * @typedef {(name: string, x: number, y: number) => number} Read
 * @typedef {{ x: number, y: number, job: Job, read: Read, p: number[] }} At
 * @typedef {{ js: (at: At) => number | number[], wgsl: string, inputs?: string[], params?: (job: Job) => number[], prep?: (job: Job) => any }} Kernel
 *   `wgsl` defines `fn px(q: vec2i) -> vec4u` (the first `words` lanes are written) and may call `rd<k>(q)` for input k, `u.p` (vec4i), `u.phase`, `u.rect`, `u.frame` */

/** A read of an input surface by global place, clamped to what it holds. @param {Input} s */
export function reader(s) {
  const d = /** @type {Uint32Array} */ (s.store.data), base = s.offset / 4;
  return (/** @type {number} */ x, /** @type {number} */ y) => {
    const lx = Math.min(Math.max(x - s.rect.x, 0), s.rect.w - 1), ly = Math.min(Math.max(y - s.rect.y, 0), s.rect.h - 1);
    return d[base + (ly * s.stride + lx) * s.words];
  };
}

/** The CPU side: every pixel of `job.rect` from `k.js`, in one submission (the scheduler's turn). @param {Job} job @param {Kernel} k */
export async function cpuRun(job, k) {
  const ins = (k.inputs || []).map((n) => [n, reader(job.inputs[n])]), byName = new Map(ins.map(([n, r]) => [n, r]));
  const read = /** @type {Read} */ ((name, x, y) => /** @type {any} */ (byName.get(name))(x, y));
  const p = k.params?.(job) || [0, 0, 0, 0], prep = k.prep?.(job);
  await job.submit(() => {
    const o = job.out, d = /** @type {Uint32Array} */ (o.store.data), base = o.offset / 4, W = o.words;
    for (let y = job.rect.y; y < job.rect.y + job.rect.h; y++) for (let x = job.rect.x; x < job.rect.x + job.rect.w; x++) {
      const v = k.js({ x, y, job, read, p: prep ? [...p, prep] : p }), i = base + ((y - o.rect.y) * o.stride + (x - o.rect.x)) * W;
      if (typeof v === 'number') d[i] = v >>> 0; else for (let c = 0; c < W; c++) d[i + c] = v[c] >>> 0;
    }
  });
}

/** The WGSL around a kernel: one invocation a pixel of `rect`. @param {Kernel} k @param {number} words */
export function wgslOf(k, words) {
  const n = (k.inputs || []).length;
  const reads = Array.from({ length: n }, (_, i) => `@group(0) @binding(${2 + i}) var<storage, read> in${i}: array<u32>;
fn rd${i}(q: vec2i) -> u32 { let r = u.in${i}; let l = clamp(q - r.xy, vec2i(0), r.zw - vec2i(1)); return in${i}[u.inOff${i} + u32(l.y) * u32(r.z) + u32(l.x)]; }`).join('\n');
  const rects = Array.from({ length: 2 }, (_, i) => `in${i}: vec4i, `).join('');
  return /* wgsl */ `
struct U { rect: vec4i, outRect: vec4i, phase: vec2i, frame: vec2i, p: vec4i, ${rects}outOff: u32, outStride: u32, inOff0: u32, inOff1: u32 }
@group(0) @binding(0) var<storage, read_write> out: array<u32>;
@group(0) @binding(1) var<uniform> u: U;
${reads}
fn hash(x: i32, y: i32) -> u32 { var h = (u32(x) * 73856093u) ^ (u32(y) * 19349663u); h = h ^ (h >> 13u); h = h * 1540483477u; return h ^ (h >> 15u); }
fn fdiv(a: i32, b: i32) -> i32 { return select(a / b, (a - b + 1) / b, a < 0); }
fn fmod(a: i32, b: i32) -> i32 { return a - fdiv(a, b) * b; }
${k.wgsl}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= u32(u.rect.z) || g.y >= u32(u.rect.w)) { return; }
  let q = u.rect.xy + vec2i(g.xy);
  let v = px(q);
  let i = u.outOff + (u32(q.y - u.outRect.y) * u.outStride + u32(q.x - u.outRect.x)) * ${words}u;
  ${Array.from({ length: words }, (_, c) => `out[i + ${c}u] = v[${c}];`).join(' ')}
}`;
}

/** The GPU side: one dispatch over `job.rect`. @param {Job} job @param {Kernel} k @param {string} name */
export async function gpuRun(job, k, name) {
  const device = /** @type {GPUDevice} */ (job.device), words = job.out.words, ins = (k.inputs || []).map((n) => job.inputs[n]);
  const pipe = await job.pipeline(`${name}/${words}`, (d) => d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: wgslOf(k, words) }), entryPoint: 'main' } }));
  const p = k.params?.(job) || [0, 0, 0, 0], ab = new ArrayBuffer(112), i = new Int32Array(ab), u = new Uint32Array(ab);
  const r = job.rect, o = job.out;
  i.set([r.x, r.y, r.w, r.h, o.rect.x, o.rect.y, o.rect.w, o.rect.h, job.phase[0], job.phase[1], job.frame.w, job.frame.h, ...p.slice(0, 4)]);
  ins.forEach((s, k2) => i.set([s.rect.x, s.rect.y, s.rect.w, s.rect.h], 16 + 4 * k2));
  u.set([o.offset / 4, o.stride, (ins[0]?.offset || 0) / 4, (ins[1]?.offset || 0) / 4], 24);
  const uni = /** @type {GPUBuffer} */ (job.uniform(ab));
  const group = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: /** @type {GPUBuffer} */ (o.store.buffer) } }, { binding: 1, resource: { buffer: uni } },
    ...ins.map((s, k2) => ({ binding: 2 + k2, resource: { buffer: /** @type {GPUBuffer} */ (s.store.buffer) } }))] });
  await job.submit((enc) => { const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(r.w / 8), Math.ceil(r.h / 8)); pass.end(); });
}

/** JS twins of the WGSL helpers. */
export const hash = (/** @type {number} */ x, /** @type {number} */ y) => { let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0; h = (h ^ (h >>> 13)) >>> 0; h = Math.imul(h, 1540483477) >>> 0; return (h ^ (h >>> 15)) >>> 0; };
export const fdiv = (/** @type {number} */ a, /** @type {number} */ b) => Math.floor(a / b);
export const fmod = (/** @type {number} */ a, /** @type {number} */ b) => a - Math.floor(a / b) * b;
