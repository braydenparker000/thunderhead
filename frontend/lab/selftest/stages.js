// @ts-check
// The self-test's stages made in this page (docs/engineering/TRUTH.md, "The phone as the instrument"): the engine's own
// numbers for one network on the phone's graphics chip (`engineStage`: the photo opened by the editor's session, the
// network that compiled and how long it took, the squares the 100 % view and the export make and whether they agree,
// a wide square searched for a block border that shows, an export's pieces timed one by one, Ultra's, the budget's
// refusals), and every network compiled and run on a made-up block with no photo at all (`shaderStage`: half floats
// and full floats, Anvil, X-Trans V3, Starfish). Each stage runs in a page of its own (selftest.js reloads between
// them), so its switches (`thFlip`: which network, which floats) are set before the engine is loaded. Numbers, fixed
// words and a few squares of the photo (shown on the page; sent only when the owner says so).

const MB = 1048576;
/** A square as an ImageData (metrics.js gives plain { data, width, height }). @param {any} x */
const img = (x) => (x instanceof ImageData ? x : new ImageData(x.data, x.width, x.height));
const plain = (/** @type {unknown} */ s) => String(s ?? '').replace(/[^A-Za-z0-9 .,:;()\[\]\/_=+#<>~-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The programs the page asks the graphics chip to compile, from now on (the editor's frame watches its own too:
 * inside.js): how many, how long each took from asked to ready, and the slowest by name (the entry point and the size of
 * its code: the code itself never leaves the phone). `at`: ms since the page began when it was asked. Programs asked
 * together compile side by side, so the times overlap: `pipeMs` is their sum, not a wait. `devices`: the graphics devices
 * the page made; `ended`: when and why each one ended. */
export function watchPrograms() {
  const w = { modules: 0, errors: /** @type {string[]} */ ([]), warnings: 0, pipelines: 0, pipeMs: 0, pipeWorst: 0, slow: /** @type {{ entry: string, kb: number, at: number, ms: number }[]} */ ([]),
    devices: 0, ended: /** @type {{ at: number, why: string }[]} */ ([]) };
  const proto = /** @type {any} */ (globalThis).GPUDevice?.prototype, sizes = new WeakMap();
  if (proto && !proto.thWatched) {
    proto.thWatched = true;
    const mod = proto.createShaderModule;
    proto.createShaderModule = function (/** @type {any} */ d) {
      const m = mod.call(this, d); w.modules++;
      try { sizes.set(m, String(d?.code || '').length); } catch { /* not counted */ }
      m.getCompilationInfo?.().then((/** @type {any} */ info) => { for (const x of info.messages || []) { if (x.type === 'error') { if (w.errors.length < 8) w.errors.push(plain(`${x.lineNum}:${x.linePos} ${x.message}`)); } else if (x.type === 'warning') w.warnings++; } }, () => {});
      return m;
    };
    for (const name of ['createComputePipelineAsync', 'createRenderPipelineAsync']) {
      const make = proto[name];
      proto[name] = function (/** @type {any} */ d) {
        const t = performance.now(); w.pipelines++; const p = make.call(this, d);
        p.then(() => {
          const ms = performance.now() - t; w.pipeMs += ms; w.pipeWorst = Math.max(w.pipeWorst, ms);
          const st = d?.compute || d?.vertex || {};
          w.slow.push({ entry: plain(st.entryPoint || '').slice(0, 24), kb: +((sizes.get(st.module) || 0) / 1024).toFixed(1), at: Math.round(t), ms: Math.round(ms) });
          w.slow.sort((a, b) => b.ms - a.ms); w.slow.length = Math.min(w.slow.length, 8);
        }, () => {});
        return p;
      };
    }
    // every graphics device made, and each one's end (a device the browser itself ends says 'destroyed' and no fault is told)
    const ad = /** @type {any} */ (globalThis).GPUAdapter?.prototype, ask = ad?.requestDevice;
    if (ask) ad.requestDevice = function (/** @type {any[]} */ ...a) {
      const p = ask.apply(this, a);
      p.then((/** @type {any} */ d) => { w.devices++; d?.lost?.then((/** @type {any} */ l) => { if (w.ended.length < 8) w.ended.push({ at: Math.round(performance.now()), why: plain(l?.reason) }); }, () => {}); }, () => {});
      return p;
    };
  }
  return w;
}
/** Counts what the page asks the graphics chip to compile, from now on: shader modules (and what the compiler said of
 * each), pipelines and how long they took to make. Set before the engine loads. */
export function watchGpu() {
  const w = Object.assign(watchPrograms(), { lost: /** @type {string[]} */ ([]), faults: /** @type {Record<string, unknown>[]} */ ([]), ooms: 0 });   // (the one object: its counts go on counting)
  addEventListener('th-graph-lost', (e) => { w.lost.push(plain(/** @type {CustomEvent} */ (e).detail?.message)); });
  addEventListener('th-gpu-oom', () => { w.ooms++; });
  addEventListener('th-fault', (e) => { const d = /** @type {CustomEvent} */ (e).detail || {}; if (w.faults.length < 16) w.faults.push({ where: plain(d.where), type: plain(d.err?.name), err: plain(d.err?.message), step: plain(d.more?.step) }); });
  return w;
}
export const snap = (/** @type {ReturnType<typeof watchPrograms>} */ w) => ({ modules: w.modules, errors: [...w.errors], warnings: w.warnings, pipelines: w.pipelines, pipeMs: Math.round(w.pipeMs), pipeWorst: Math.round(w.pipeWorst), slow: w.slow.map((x) => ({ ...x })), devices: w.devices, ended: w.ended.map((x) => ({ ...x })) });

// squares kept from the first network's stage, for the later ones to be set against (this phone's private files; cleared when a run begins)
const refDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('selftest', { create: true });
/** @param {string} name @param {ImageData} im */
async function putRef(name, im) { try { const f = await (await (await refDir()).getFileHandle(`${name}.rgba`, { create: true })).createWritable(); await f.write(/** @type {any} */ (im.data)); await f.close(); } catch { /* no room: no comparison */ } }
/** @param {string} name @param {number} w @param {number} h */
async function getRef(name, w, h) { try { const b = await (await (await (await refDir()).getFileHandle(`${name}.rgba`)).getFile()).arrayBuffer(); return b.byteLength === w * h * 4 ? new ImageData(new Uint8ClampedArray(b), w, h) : null; } catch { return null; } }

/** One network's stage on the open photo. @param {{ id: string, flip: Record<string, unknown>, places: number, exportMs: number, exportCount?: number, ultra?: boolean, ref?: boolean }} cfg
 * @param {ReturnType<typeof watchGpu>} gpu @param {(s: string) => void} say */
export async function engineStage(cfg, gpu, say) {
  const R = await import('./run.js'), M = await import('./metrics.js'), N = /** @type {any} */ (await import('/lab/engine/neural.js'));
  const out = /** @type {Record<string, any>} */ ({ flip: cfg.flip }), crops = /** @type {{ name: string, im: ImageData }[]} */ ([]), t0 = performance.now();
  const part = async (/** @type {string} */ name, /** @type {() => Promise<unknown>} */ f) => { const t = performance.now(); try { await f(); } catch (e) { out[`${name}Err`] = plain(/** @type {any} */ (e)?.message || e); } out.took = { ...(out.took || {}), [name]: +((performance.now() - t) / 1000).toFixed(1) }; };
  await part('open', async () => { out.openS = +(await R.open(cfg.id, say)).toFixed(1); });
  if (out.openErr) return { out, crops };
  out.graph = R.onGraph() ? 1 : 0;
  const tag = cfg.flip.net ? String(cfg.flip.net) : cfg.flip.f32 ? 'f32' : 'auto';
  // the first block: the network compiled and proved, its first run (a phone waits for this at its first 100 % view)
  await part('first', async () => {
    const [fw, fh] = R.sizeOf(), S = 1024, X = Math.max(0, Math.round(fw / 2 - S / 2)), Y = Math.max(0, Math.round(fh / 2 - S / 2));
    say('The network: compiling, proving, a first wide square…');
    const P = /** @type {any} */ ((await import('/photos/app/session.js')).photo()), edit = (await import('/photos/app/session.js')).shownEdit(), t = performance.now();
    const r = await P.render({ edit, region: { x: X, y: Y, w: Math.min(S, fw), h: Math.min(S, fh) }, level: 0, tier: 'best', purpose: 'view', output: { space: 'srgb', depth: 8, dither: false } });
    out.first = { ms: Math.round(performance.now() - t), tier: r.tier, why: plain(r.why || ''), rect: [r.rect.x, r.rect.y, r.rect.w, r.rect.h] };   // (the rectangle in sensor pixels: a line found at `seam.cols.at` is at rect.x + at)
    const im = /** @type {ImageData} */ (r.pixels), cx = Math.round(fw / 2) - 256 - r.rect.x, cy = Math.round(fh / 2) - 256 - r.rect.y;
    if (r.tier === 'best' && r.level === 0 && im?.width >= 512 && cx >= 0 && cy >= 0 && cx + 512 <= im.width && cy + 512 <= im.height) {
      out.seam = M.seamScan(im);   // (a block border that shows: one line far above the picture's own detail)
      // where that line is on the network's 960 px grid (0 to 5 from a border, give or take what the lens pass moved it): a line elsewhere is the picture's own
      out.seam.cols.grid = (r.rect.x + out.seam.cols.at) % 960; out.seam.rows.grid = (r.rect.y + out.seam.rows.at) % 960;
      const sq = img(M.crop(im, cx, cy, 512, 512));   // (the photo's own centre, whatever rectangle came back: the same sensor pixels for every network)
      out.centre = { sharp: +M.sharpness(sq).lapVar.toFixed(1), fine: +M.sharpness(sq).fine.toFixed(3), falseColour: +M.falseColour(sq).ratio.toFixed(4) };
      crops.push({ name: `${tag}-centre`, im: sq });
      if (cfg.ref) await putRef('centre', sq);
      else { const ref = await getRef('centre', 512, 512); if (ref) { const d = M.diff(ref, sq); out.vsShipped = { mean: +d.mean.toFixed(3), max: d.max, psnr: +d.psnr.toFixed(2) }; crops.push({ name: `${tag}-minus-shipped-x8`, im: img(M.amplified(ref, sq, 8)) }); } }
    }
  });
  try { out.model = await N.modelStatus(); out.model.compiled = N.compiledModelName?.() || ''; } catch { /* not asked for */ }
  out.shaders = snap(gpu);
  if (cfg.places > 0) await part('squares', async () => { const r = await R.run(cfg.places, true, say); out.places = r.places; out.fitted = r.fitted; for (const c of r.crops) crops.push({ name: `${tag}-${c.name}`, im: c.im }); });
  if (cfg.exportMs > 0) await part('export', async () => { out.export = await R.exportPieces({ most: cfg.exportMs, count: cfg.exportCount }, say); });
  // the same first piece again: its blocks are there (made once, kept), so it costs the develop alone
  if (out.export?.made) await part('again', async () => { const a = await R.exportPieces({ most: 60_000, count: 1 }, say); out.exportAgainMs = a.firstMs; out.exportAgainNet = a.pieces[0]?.net ?? null; });
  if (cfg.ultra && out.export?.made) await part('ultra', async () => { out.ultra = await R.exportPieces({ most: 100_000, count: 2, tta: 4 }, say); const a = await R.exportPieces({ most: 60_000, count: 1, tta: 4 }, say); out.ultraAgainMs = a.firstMs; out.ultraAgainNet = a.pieces[0]?.net ?? null; });
  out.counts = R.graphCounts(); out.lost = gpu.lost; out.faults = gpu.faults; out.ooms = gpu.ooms; out.all = +((performance.now() - t0) / 1000).toFixed(1);
  out.heapMb = Math.round((/** @type {any} */ (performance).memory?.usedJSHeapSize || 0) / MB);
  return { out, crops };
}

/** Every network compiled and run on a made-up block, with no photo: which compile, which prove, how long each takes to
 * make and to run a 960 px block, with half floats and with full. @param {{ budgetMs: number }} cfg @param {ReturnType<typeof watchGpu>} gpu @param {(s: string) => void} say */
export async function shaderStage(cfg, gpu, say) {
  const N = /** @type {any} */ (await import('/lab/engine/neural.js')), D = /** @type {any} */ (await import('/lab/engine/graph/device.js'));
  const flip = /** @type {any} */ (globalThis).thFlip ||= {}, t0 = performance.now(), out = /** @type {Record<string, any>} */ ({ nets: [] });
  const g = await D.acquire(), device = /** @type {GPUDevice} */ (g.device), SIDE = 1200;
  out.f16 = g.f16 ? 1 : 0; out.subgroups = g.subgroups ? 1 : 0;
  const mosaic = { buffer: device.createBuffer({ size: SIDE * SIDE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), width: SIDE, height: SIDE };
  { const m = new Uint16Array(SIDE * SIDE * 2); for (let i = 0; i < m.length; i++) m[i] = 1500 + ((i * 2654435761) >>> 20) % 3000 + Math.round(2500 * (1 + Math.sin((i % SIDE) / 37) * Math.cos(Math.floor(i / SIDE) / 53))); device.queue.writeBuffer(mosaic.buffer, 0, m); }
  const info = { phase: [0, 0], black: 1022, white: 16383, wb: [1.9, 1, 1.6], iso: 800, smooth: 1, xd: 0.5, noise: null, fringe: null };
  for (const kind of g.f16 ? ['f16', 'f32'] : ['f32']) for (const net of ['', 'v3', 'starfish']) {
    if (performance.now() - t0 > cfg.budgetMs) { out.cut = 1; break; }
    const one = /** @type {Record<string, any>} */ ({ kind, asked: net || 'shipped' }), before = snap(gpu), nf = gpu.faults.length;
    flip.net = net || undefined;
    say(`Compiling ${net || 'the shipped network'}, ${kind === 'f16' ? 'half' : 'full'} floats…`);
    try {
      let t = performance.now();
      const n = await N.compile(device, kind);
      one.compileMs = Math.round(performance.now() - t); one.ran = n.modelName; one.off = typeof n.off === 'number' ? +n.off.toFixed(5) : null;
      t = performance.now();
      const dm = await N.demosaicer(device, mosaic, info, 960, 960, { kind });
      one.layMs = Math.round(performance.now() - t);
      const times = [];
      for (let k = 0; k < 4 && performance.now() - t0 < cfg.budgetMs + 30_000; k++) { t = performance.now(); await dm.runExport(0, 0, 960, 960, null, 1, 0, 0, 1, {}); await device.queue.onSubmittedWorkDone(); times.push(Math.round(performance.now() - t)); }
      one.blockMs = times; one.blockBest = times.length ? Math.min(...times) : null;
      dm.destroy();
    } catch (e) { one.err = plain(/** @type {any} */ (e)?.message || e); }
    const after = snap(gpu);
    one.modules = after.modules - before.modules; one.pipelines = after.pipelines - before.pipelines; one.pipeMs = after.pipeMs - before.pipeMs; one.errors = after.errors.slice(before.errors.length);
    one.fell = gpu.faults.slice(nf).filter((f) => f.step === 'net-fallback').map((f) => f.err);
    out.nets.push(one);
    if (gpu.lost.length) break;
  }
  flip.net = undefined;
  mosaic.buffer.destroy();
  out.lost = gpu.lost; out.faults = gpu.faults.filter((f) => f.step !== 'net-fallback').slice(0, 8); out.all = +((performance.now() - t0) / 1000).toFixed(1);
  return { out, crops: [] };
}

/** What the phone is (no engine loaded: the browser's own answers). */
export async function deviceStage() {
  const a = await /** @type {any} */ (navigator).gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null), info = a?.info || {};
  const est = await navigator.storage?.estimate?.().catch(() => null);
  let gentle = null; try { gentle = JSON.parse(localStorage.getItem('th.editor.gentle.5') || 'null'); } catch { /* none */ }
  let budget = null; try { budget = localStorage.getItem('th.editor.gpuBudget.2') || null; } catch { /* none */ }
  return { gpu: a ? { vendor: info.vendor || '', architecture: info.architecture || '', device: info.device || '', description: info.description || '', f16: a.features.has('shader-f16'), subgroups: a.features.has('subgroups'), timestamps: a.features.has('timestamp-query'),
      maxBufferMb: Math.round(a.limits.maxBufferSize / MB), maxStorageMb: Math.round(a.limits.maxStorageBufferBindingSize / MB), maxStorageBuffers: a.limits.maxStorageBuffersPerShaderStage, maxInvocations: a.limits.maxComputeInvocationsPerWorkgroup } : null,
    memoryGB: /** @type {any} */ (navigator).deviceMemory || null, cores: navigator.hardwareConcurrency || null, ua: navigator.userAgent, dpr: devicePixelRatio, screen: [screen.width, screen.height], window: [innerWidth, innerHeight],
    isolated: crossOriginIsolated ? 1 : 0, storeMb: est ? Math.round((est.usage || 0) / MB) : null, quotaMb: est ? Math.round((est.quota || 0) / MB) : null, gentle, budget };
}
