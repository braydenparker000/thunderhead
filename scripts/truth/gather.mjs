#!/usr/bin/env node
// Gathers the fan-out's results (.github/workflows/fan.yml) into one summary: every `*.json` under the given folders that
// scripts/truth/pair.mjs or tests/helpers/real-crop.mjs `report` wrote, as a markdown table (and the PNG names beside it).
// Numbers only. Exits 1 if any pair fails the gate, so the gathering job is red when a picture has moved.
//
//   node scripts/truth/gather.mjs <folder>… [--out summary.md] [--json summary.json]
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2), opt = (/** @type {string} */ k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : ''; };
const roots = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
/** @param {string} d @returns {string[]} */
const walk = (d) => { try { return readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.json') ? [join(d, f)] : [])); } catch { return []; } };
const all = roots.flatMap((r) => walk(resolve(r))).map((f) => { try { return { file: f, ...JSON.parse(readFileSync(f, 'utf8')) }; } catch { return null; } }).filter(Boolean);
const pairs = all.filter((r) => r.deltaE).sort((a, b) => (a.photo + a.point).localeCompare(b.photo + b.point, 'en', { numeric: true }));
const harness = all.filter((r) => r.name?.startsWith('harness-')).sort((a, b) => a.name.localeCompare(b.name));
const lines = ['## Truth fan-out', '', `${pairs.length} photo × place renders, ${harness.length} harness results.`, ''];
if (pairs.length) {
  lines.push('| photo | place | graph tier | ΔE2000 mean | p99 | max | SSIM | sharpness classic → graph | open s | gate |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const p of pairs) lines.push(`| ${p.photo} | p${p.point}${p.step === 'in' ? '' : ` ${p.step}`} | ${p.tier}${p.why ? ` (${p.why})` : ''} | ${p.deltaE.mean} | ${p.deltaE.p99} | ${p.deltaE.max} | ${p.ssim} | ${p.sharp.classic} → ${p.sharp.graph} | ${p.took?.open ?? ''} | ${p.pass ? 'pass' : '**FAIL**'} |`);
  lines.push('', `Gate (scripts/truth/gate.json, floor + flip): mean ≤ ${pairs[0].gate.mean}, max ≤ ${pairs[0].gate.max} ΔE2000 between the classic view and the graph's crop of the same rectangle.`, '');
}
for (const h of harness) lines.push(`### ${h.name} (${h.mode}${h.window ? `, ${h.window.w}x${h.window.h}` : ''})`, '', '```json', JSON.stringify(Object.fromEntries(Object.entries(h).filter(([k]) => !['file', 'name', 'mode', 'window', 'gpu'].includes(k))), null, 1).slice(0, 6000), '```', '');
if (!pairs.length && !harness.length) lines.push('**FAIL:** no truth renders or harness results found.', '');
const md = lines.join('\n');
console.log(md);
if (opt('out')) writeFileSync(resolve(opt('out')), md);
if (opt('json')) writeFileSync(resolve(opt('json')), JSON.stringify({ pairs, harness }, null, 1));
process.exit((!pairs.length && !harness.length) || pairs.some((p) => !p.pass) ? 1 : 0);
