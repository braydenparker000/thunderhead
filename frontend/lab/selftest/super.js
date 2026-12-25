// @ts-check
// The speed run's part for Supercell: its own runner (engine/net-super.js), as Photos would run it, on made-up numbers in
// the shapes that are being trained, a whole window at a time, with the shipped network's window before, between and after,
// for the chip warms. `speed-designs` adds up a shape's layers; this is the thing itself, its first and last passes too.
import { mid, round, sound, spread, together } from './clock.js';
import { bytesOf } from './ways.js';

/** @typedef {import('./ways.js').Pass} Pass @typedef {ReturnType<typeof import('./ways.js').kit>} Kit
 * @typedef {{ name: string, at: number, ms?: number, mid?: number, share?: number, err?: string }} Row a window's least and middle ms, `at` seconds into the stage */

/** The shapes in training, and the lean one. `small` is Anvil's own body; `large` a wider and deeper one. Both hand the
 * measured numbers on at the end (`keep`). */
export const SUPER = {
  small: { c: [64, 96, 160], down: [3, 2], mid: 4, up: [3, 2], bend: 1, lastBend: 1, keep: 4 },
  large: { c: [64, 128, 224], down: [3, 2], mid: 6, up: [3, 2], bend: 1, lastBend: 1, keep: 4 },
  lean: { c: [48, 96, 192], down: [1, 2], mid: 5, up: [1, 2], bend: 1 },
};

/** A made-up window for a network, `W` pixels a side, and room for its answer. @param {Kit} K @param {number} W @param {boolean} f16 */
export function madeWindow(K, W, f16) {
  const px = W * W, plane = (/** @type {(i: number) => number} */ of) => K.buf(px * K.wide, bytesOf(Float32Array.from({ length: px }, (_, i) => of(i)), f16));
  return { mos: plane((i) => 0.2 + 0.1 * Math.sin((i % W) / 31) * Math.cos(i / W / 47)), sig: plane(() => 0.01), clp: plane(() => 0), out: K.buf(3 * px * K.wide), valid: K.buf(16, new Uint32Array([W, W, 0, 0]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) };
}

/** Each row's part of the shipped network's time at that moment: on the line between its readings before and after. @param {Row[]} rows */
export function against(rows) {
  const read = rows.filter((r) => r.name === 'anvil' && r.ms);
  for (const r of rows) {
    if (r.name === 'anvil' || !r.ms || !read.length) continue;
    const a = read.filter((x) => x.at <= r.at).pop() || read[0], b = read.find((x) => x.at > r.at) || a, t = b.at > a.at ? (r.at - a.at) / (b.at - a.at) : 0;
    r.share = round(r.ms / (Number(a.ms) + t * (Number(b.ms) - Number(a.ms))), 3);
  }
  return rows;
}

/** @param {{ budgetMs: number, win?: number, wakeMs?: number, order?: string[] }} cfg `order`: what is timed, one after the other @param {any} g graph/device.js's @param {{ lost: string[] }} gpu
 * @param {(s: string) => void} say @param {(out: Record<string, any>) => void} keep @param {typeof import('./speed.js').TOOLS} tools */
export async function superPart(cfg, g, gpu, say, keep, tools) {
  const [{ fetchApexV4 }, { createApexV4Runner }, S] = await Promise.all([import('/lab/engine/net-v4-bridge.js'), import('/lab/engine/net-wino-v4.js'), import('/lab/engine/net-super.js')]);
  const device = /** @type {GPUDevice} */ (g.device), t0 = tools.now(), W = cfg.win || 1056, rows = /** @type {Row[]} */ ([]), out = /** @type {Record<string, any>} */ ({ win: W, supers: rows });
  say('Loading the shipped network…');
  const net = await fetchApexV4(g.f16 ? 'f16' : 'f32');
  if (!net) throw new Error('the weights did not load');
  const sw = tools.stopwatch(device), K = tools.kit(device, g.f16);
  const make = async (/** @type {string} */ name) => {
    if (name === 'anvil') return createApexV4Runner(device, net.manifest, net.weightsBin, { win: W, f16: g.f16 });
    const kind = SUPER[/** @type {keyof typeof SUPER} */ (name)], { params } = S.layersOf(kind), weights = new Uint16Array(params);
    for (let i = 0; i < params; i++) weights[i] = 0x1c00 | (Math.imul(i, 40503) & 0x83ff);   // (each about 0.005, one way or the other: the work is the same whatever they are)
    return S.createSuperRunner(device, { shape: { format: S.FORMAT_SUPER, name: 'Supercell', ...kind, params }, weights }, { win: W, f16: g.f16 });
  };
  const one = async (/** @type {string} */ name) => {
    const row = /** @type {Row} */ ({ name, at: 0 });
    let runner = /** @type {Awaited<ReturnType<typeof make>> | null} */ (null), built = /** @type {{ passes: any[], destroy: () => void } | null} */ (null);
    say(name === 'anvil' ? 'The shipped network…' : `Supercell, untrained, the ${name} shape…`);
    try {
      await sound(device, async () => {
        runner = await make(name); const from = tools.now(); built = runner.buildPasses(madeWindow(K, W, g.f16), W, W);
        const all = built.passes, layers = [...new Set(all.map((p) => p[6]))].map((k) => /** @type {Pass[]} */ (all.filter((p) => p[6] === k).map((p) => p.slice(0, 5))));
        await sw.wake(layers[1], cfg.wakeMs ?? 800);
        const x = await sw.run(layers), y = await sw.run(layers), pieces = together(layers, spread(x.each.map((v, i) => Math.min(v, y.each[i])), Math.min(x.all, y.all))), ms = [];
        for (let i = 0; i < 5; i++) ms.push((await sw.run(pieces)).all);
        if (!(Math.min(...ms) > 0)) throw new Error('the clock told no time');
        row.at = round((from + tools.now()) / 2000 - t0 / 1000, 1); row.ms = round(Math.min(...ms), 1); row.mid = round(mid(ms), 1);
      });
    } catch (e) { row.err = String(/** @type {any} */ (e)?.message || e).slice(0, 200); }
    /** @type {any} */ (built)?.destroy(); /** @type {any} */ (runner)?.destroy(); K.clear(); rows.push(row); against(rows); keep(out);
  };
  try {
    for (const name of cfg.order || ['anvil', 'small', 'large', 'anvil', 'lean', 'small', 'large', 'anvil']) {
      if (tools.now() - t0 > cfg.budgetMs || gpu.lost.length) { out.cut = 1; break; }
      await one(name);
    }
  } finally { out.timed = sw.how(); K.clear(); sw.destroy(); }
  return out;
}
