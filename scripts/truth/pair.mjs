#!/usr/bin/env node
// One render's classic and graph crops, side by side, with numbers (docs/engineering/TRUTH.md "The fan-out"). Reads a folder
// render.mjs wrote with `--pipeline graph` (each capture holds the classic 100 % view as `live` and the render graph's crop of the
// same rectangle as `classic`), and writes, per capture, `<name>-p<i>.png` (classic | graph | |difference| × 8, the middle
// 512 × 512 at 1:1) and one `<name>-p<i>.json` of numbers only: ΔE2000 mean / 99th percentile / max between the two (every pixel),
// the 8-bit difference, SSIM, sharpness of each, and the verdict against scripts/truth/gate.json: the graph against the classic
// pipeline of the same build is allowed `flip` above the `floor` (the two dithers alone differ by the floor), as the harness's flip and
// truth-zoom tests have it. These are the public X-E5's numbers; another camera's floor may differ a little (the table is the verdict, read it). Public photos only: the PNGs are
// pictures of the public corpus; never run on a private photo's render outside /home/user/th-truth.
//
//   node scripts/truth/pair.mjs --render <out>/<label> --out <folder> --name <photo id>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { gap } from '../../frontend/lab/engine/compare.js';
import { amplified, crop, diff, sharpness, ssim } from '../../frontend/lab/selftest/metrics.js';
import { load } from './compare.mjs';

const args = process.argv.slice(2), opt = (/** @type {string} */ k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const GATE = JSON.parse(readFileSync(new URL('./gate.json', import.meta.url), 'utf8')), LIMIT = { mean: GATE.floor.mean + GATE.flip.mean, max: GATE.floor.max + GATE.flip.max };
const R3 = (/** @type {number} */ x) => Math.round(x * 1000) / 1000;

const dir = resolve(opt('render')), out = resolve(opt('out')), name = opt('name', 'photo');
mkdirSync(out, { recursive: true });
const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
let n = 0;
for (const c of m.captures) {
  if (!c.live || !c.classic?.graph) continue;   // a capture the graph made as well as the classic view
  const A = await load(join(dir, c.live.file)), B = await load(join(dir, c.classic.file));
  if (A.width !== B.width || A.height !== B.height) { console.log(`p${c.point} ${c.step}: sizes differ (${A.width}x${A.height} against ${B.width}x${B.height}): not compared`); continue; }
  const s = Math.min(512, A.width, A.height), x = (A.width - s) >> 1, y = (A.height - s) >> 1, a = crop(A, x, y, s, s), b = crop(B, x, y, s, s), d = amplified(a, b, 8);
  const side = Buffer.alloc(s * 3 * s * 4);
  for (let r = 0; r < s; r++) for (const [k, im] of [a, b, d].entries()) Buffer.from(im.data.buffer, im.data.byteOffset + r * s * 4, s * 4).copy(side, (r * s * 3 + k * s) * 4);
  const tag = `${name}-p${c.point}${c.step === 'in' ? '' : `-${c.step}`}`;
  await sharp(side, { raw: { width: s * 3, height: s, channels: 4 } }).png().toFile(join(out, `${tag}.png`));
  const g = gap(A, B, 1), e = diff(A, B), body = {
    photo: name, point: c.point, step: c.step, u: c.u, v: c.v, size: [A.width, A.height], at: c.live.at, tier: c.classic.graph.tier, why: c.classic.graph.why || '',
    deltaE: { mean: R3(g.mean), p99: R3(g.p99), max: R3(g.max) }, byte: e, ssim: R3(ssim(a, b)), sharp: { classic: R3(sharpness(a).lapVar), graph: R3(sharpness(b).lapVar) },
    gate: { mean: R3(LIMIT.mean), max: R3(LIMIT.max) }, pass: g.mean <= LIMIT.mean && g.max <= LIMIT.max, took: { open: m.t?.open, graph: c.classic.graph.took, view: c.took }, facts: { build: m.facts?.build, adapter: m.facts?.adapter },
  };
  writeFileSync(join(out, `${tag}.json`), JSON.stringify(body, null, 1));
  console.log(`${tag}: dE mean ${body.deltaE.mean} max ${body.deltaE.max} (gate ${R3(LIMIT.mean)} / ${R3(LIMIT.max)}) ${body.pass ? 'pass' : 'FAIL'}`);
  n++;
}
if (!n) { console.error(`no capture of ${dir} was made by both the classic view and the graph (render.mjs --pipeline graph)`); process.exit(1); }
