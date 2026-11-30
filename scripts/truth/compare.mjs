#!/usr/bin/env node
// The truth harness's comparison (docs/engineering/TRUTH.md): two renders of the same photo by render.mjs (build A, the
// reference, e.g. the last good release; build B, the one under test), each crop lined up with its twin by
// cross-correlation (the releases' decoders start the mosaic a few sensels apart), cut to what both hold, and measured
// with frontend/lab/selftest/metrics.js: mean/max difference, PSNR, SSIM, sharpness, seams at fixed periods, false
// colour. Within B, each interaction's capture (pan away and back, a tone edit undone) is set against B's own first view
// at that place too: they should be the same picture. Writes summary.json and a contact sheet (index.html with PNGs).
//
//   node scripts/truth/compare.mjs --a <render>/rel --b <render>/new --out <folder> [--title "..."]
// Private photos: --out under /home/user/th-truth/out/ only.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { agreesWithFitted, align, amplified, blockiness, crop, pairReport, sharpness, falseColour } from '../../frontend/lab/selftest/metrics.js';
import { T } from './tiles-of.mjs';

const args = process.argv.slice(2), opt = (/** @type {string} */ k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };

/** @param {string} file @returns {Promise<import('../../frontend/lab/selftest/metrics.js').Img>} */
export async function load(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}
/** @param {import('../../frontend/lab/selftest/metrics.js').Img} im @param {string} file */
export const save = (im, file) => sharp(Buffer.from(im.data.buffer, im.data.byteOffset, im.data.length), { raw: { width: im.width, height: im.height, channels: 4 } }).png().toFile(file);

/** Two captures of the same scene lined up: the overlap of each, and where it starts in each crop.
 * @param {any} a @param {any} b crops with `at` (their sensor rectangles) @param {import('../../frontend/lab/selftest/metrics.js').Img} A @param {import('../../frontend/lab/selftest/metrics.js').Img} B */
export function overlap(a, b, A, B, r = 12) {
  const g = align(A, B, r, a.at.X - b.at.X, a.at.Y - b.at.Y);   // B's (x + dx, y + dy) is A's (x, y)
  const ax = Math.max(0, -g.dx), ay = Math.max(0, -g.dy), bx = ax + g.dx, by = ay + g.dy;
  const w = Math.min(A.width - ax, B.width - bx), h = Math.min(A.height - ay, B.height - by);
  if (w < 64 || h < 64) return null;   // not the same place
  return { g, ax, ay, bx, by, w, h, A: crop(A, ax, ay, w, h), B: crop(B, bx, by, w, h) };
}

/** A central window of side `s` of an image (for the contact sheet at 1:1). @param {import('../../frontend/lab/selftest/metrics.js').Img} im @param {number} s */
const middle = (im, s) => { const w = Math.min(s, im.width), h = Math.min(s, im.height); return crop(im, (im.width - w) >> 1, (im.height - h) >> 1, w, h); };

const fmt = (/** @type {Record<string, number>} */ o) => Object.entries(o).map(([k, v]) => `${k}:${v.toFixed(2)}`).join(' ');

async function main() {
  const da = resolve(opt('a')), db = resolve(opt('b')), out = resolve(opt('out')), title = opt('title', 'Truth harness contact sheet');
  mkdirSync(out, { recursive: true });
  const ma = JSON.parse(readFileSync(join(da, 'manifest.json'), 'utf8')), mb = JSON.parse(readFileSync(join(db, 'manifest.json'), 'utf8'));
  const rows = /** @type {any[]} */ ([]), html = /** @type {string[]} */ ([]);
  const pair = async (/** @type {string} */ id, /** @type {string} */ what, /** @type {any} */ a, /** @type {string} */ dirA, /** @type {any} */ b, /** @type {string} */ dirB) => {
    const A = await load(join(dirA, a.file)), B = await load(join(dirB, b.file)), meets = a.at.X < b.at.X + B.width && b.at.X < a.at.X + A.width && a.at.Y < b.at.Y + B.height && b.at.Y < a.at.Y + A.height, o = meets ? overlap(a, b, A, B) : null;
    if (!o) { console.log(`${id}: not the same place, skipped`); return; }
    const rep = { id, what, shift: [o.g.dx, o.g.dy], ncc: +o.g.ncc.toFixed(3), size: [o.w, o.h], ...pairReport(o.A, o.B, b.at.X + o.bx, b.at.Y + o.by), seamsDiff: blockiness(amplified(o.A, o.B, 1), b.at.X + o.bx, b.at.Y + o.by, [T]) };
    rows.push(rep);
    const s = 512, mA = middle(o.A, s), mB = middle(o.B, s), mD = amplified(mA, mB, 8);
    await save(mA, join(out, `${id}-a.png`)); await save(mB, join(out, `${id}-b.png`)); await save(mD, join(out, `${id}-d.png`)); await save(amplified(o.A, o.B, 8), join(out, `${id}-dfull.png`));
    html.push(`<section><h2>${id} <small>${what}</small></h2><div class="row"><figure><img src="${id}-a.png"><figcaption>A ${ma.label}</figcaption></figure><figure><img src="${id}-b.png"><figcaption>B ${mb.label}</figcaption></figure><figure><img src="${id}-d.png"><figcaption>|A−B| × 8 (<a href="${id}-dfull.png">whole overlap</a>)</figcaption></figure></div>
<table><tr><th>shift</th><td>${rep.shift} (ncc ${rep.ncc})</td><th>mean / max</th><td>${rep.mean} / ${rep.max}</td><th>PSNR</th><td>${rep.psnr} dB</td><th>SSIM</th><td>${rep.ssim}</td></tr>
<tr><th>sharpness A→B</th><td>${rep.sharpOld} → ${rep.sharpNew} (×${rep.sharpRatio})</td><th>fine-scale A→B</th><td>${rep.fineOld} → ${rep.fineNew}</td><th>false colour A→B</th><td colspan="3">${rep.falseOld} → ${rep.falseNew}</td></tr>
<tr><th>seams A</th><td colspan="7">${fmt(rep.seamsOld)}</td></tr><tr><th>seams B</th><td colspan="7" class="${Math.max(...Object.values(rep.seamsNew)) > 0.25 ? 'bad' : ''}">${fmt(rep.seamsNew)}</td></tr><tr><th>seams |A−B|</th><td colspan="7">${fmt(rep.seamsDiff)}</td></tr></table></section>`);
  };
  for (const cb of mb.captures) for (const kind of ['classic', 'starfish']) {
    const b = cb[kind]; if (!b) continue;
    const ca = ma.captures.find((/** @type {any} */ c) => c.point === cb.point && c.step === cb.step && c[kind]);
    if (ca) await pair(`p${cb.point}-${cb.step}-${kind}`, `${ma.label} vs ${mb.label}, place ${cb.point} (${cb.why}, u ${cb.u} v ${cb.v}), ${cb.step}, ${kind}`, ca[kind], da, b, db);
    const first = mb.captures.find((/** @type {any} */ c) => c.point === cb.point && c.step === 'in' && c[kind]);
    if (cb.step !== 'in' && first && ['pan', 'toneback'].includes(cb.step)) await pair(`self-p${cb.point}-${cb.step}-${kind}`, `${mb.label} after ${cb.step} vs ${mb.label}'s first view there (should match)`, first[kind], db, b, db);
  }
  // what shows at 100 % against the export's path for the same rectangle, within each build (the invariant: they agree to within dither)
  for (const [m, d] of /** @type {[any, string][]} */ ([[ma, da], [mb, db]])) for (const c of m.captures) for (const kind of ['classic', 'starfish']) {
    const ex = c[`${kind}Export`]; if (!ex || !c[kind]) continue;
    await pair(`${m.label}-zoom-vs-export-p${c.point}-${kind}`, `${m.label}: the 100 % view (A) against the export path (B) of the same rectangle, place ${c.point}, ${kind}`, c[kind], d, ex, d);
  }
  // Starfish against classic within B (where both were captured at the same place): how the two paths differ
  for (const cb of mb.captures) if (cb.step === 'in' && cb.starfish) {
    const cl = mb.captures.find((/** @type {any} */ c) => c.point === cb.point && c.step === 'in' && c.classic);
    if (cl) await pair(`sf-vs-classic-p${cb.point}`, `${mb.label}: Starfish (B) against classic (A) at place ${cb.point}`, cl.classic, db, cb.starfish, db);
  }
  const fitA = await load(join(da, 'fitted.png')), fitB = await load(join(db, 'fitted.png'));
  // each 100 % view against its own build's fitted picture at low frequency (a ghost of elsewhere shows here)
  const agree = /** @type {any[]} */ ([]);
  for (const [m, d, fit] of /** @type {[any, string, any][]} */ ([[ma, da, fitA], [mb, db, fitB]])) for (const c of m.captures) for (const kind of ['classic', 'starfish']) {
    if (!c[kind]) continue;
    const r = agreesWithFitted(await load(join(d, c[kind].file)), c[kind].at.X, c[kind].at.Y, fit, m.facts.shape[0]);
    agree.push({ build: m.label, point: c.point, step: c.step, kind, ...r });
  }
  for (const a of agree) console.log(`agrees-with-fitted ${a.build.padEnd(5)} p${a.point} ${a.step.padEnd(9)} ${a.kind.padEnd(8)} mean ${a.mean} p99 ${a.p99}`);
  html.unshift(`<section><h2>100 % against the fitted picture (low frequencies)</h2><table><tr><th>build</th><th>place</th><th>step</th><th>path</th><th>mean</th><th>p99</th></tr>${agree.map((a) => `<tr><td>${a.build}</td><td>${a.point}</td><td>${a.step}</td><td>${a.kind}</td><td>${a.mean}</td><td class="${a.p99 > 12 ? 'bad' : ''}">${a.p99}</td></tr>`).join('')}</table></section>`);
  const fitted = { a: { ...sharpness(fitA), false: falseColour(fitA).ratio }, b: { ...sharpness(fitB), false: falseColour(fitB).ratio } };
  const summary = { title, agree, a: { label: ma.label, root: ma.root, t: ma.t, facts: ma.facts }, b: { label: mb.label, root: mb.root, t: mb.t, facts: mb.facts }, fitted, rows };
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1));
  await save(fitA, join(out, 'fitted-a.png')); await save(fitB, join(out, 'fitted-b.png'));
  writeFileSync(join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>${title}</title><style>
body{font:13px system-ui;background:#111;color:#ddd;margin:16px}h2{font-size:14px;margin:18px 0 6px}small{color:#999;font-weight:400}.row{display:flex;gap:8px;flex-wrap:wrap}
figure{margin:0}img{image-rendering:pixelated;width:512px;max-width:100%;display:block;background:#000}figcaption{color:#999}table{border-collapse:collapse;margin-top:4px}
td,th{border:1px solid #333;padding:2px 6px;text-align:left;font-weight:400}th{color:#999}.bad{color:#ff6b6b;font-weight:600}a{color:#8cf}</style>
<h1>${title}</h1><p>A = ${ma.label} (${ma.root}); B = ${mb.label} (${mb.root}). Crops are 1:1 sensor pixels at 100 %, read from the canvases (never a screenshot); the difference is ×8. Seams: how far the strongest phase of the luminance step at that period stands above the median (0 none; above 0.25 is marked).</p>
<div class="row"><figure><img src="fitted-a.png" style="width:400px"><figcaption>fitted A</figcaption></figure><figure><img src="fitted-b.png" style="width:400px"><figcaption>fitted B</figcaption></figure></div>
${html.join('\n')}`);
  console.log(`${rows.length} pairs → ${join(out, 'index.html')}`);
  for (const r of rows) console.log(`${r.id.padEnd(34)} shift ${String(r.shift).padEnd(7)} mean ${String(r.mean).padEnd(6)} max ${String(r.max).padEnd(4)} psnr ${String(r.psnr).padEnd(6)} ssim ${r.ssim} sharp ×${r.sharpRatio} seamsB ${fmt(r.seamsNew)} | A ${fmt(r.seamsOld)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
