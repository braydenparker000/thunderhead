#!/usr/bin/env node
// The CI check's reference numbers (tests/lab-truth-zoom-browser.test.mjs, docs/engineering/TRUTH.md): measured on a render
// of the public X-E5 sample by the reference build (render.mjs --edit local, the last good release), the first place's
// 100 % classic view: the seams, sharpness and agreement with the fitted picture of its middle 512 × 512, as the test
// measures its own. Numbers only, never pixels (the file is committed).
//
//   node scripts/truth/golden.mjs --render <out>/rel [--write scripts/truth/golden-xe5-8509.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { agreesWithFitted, blockiness, crop, sharpness } from '../../frontend/lab/selftest/metrics.js';
import { load } from './compare.mjs';

const args = process.argv.slice(2), opt = (/** @type {string} */ k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const dir = resolve(opt('render')), m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')), SIDE = 512;
const c = m.captures.find((/** @type {any} */ x) => x.point === 0 && x.step === 'in' && x.classic);
if (!c) throw new Error('no first 100 % classic view in that render');
const im = await load(join(dir, c.classic.file)), fit = await load(join(dir, 'fitted.png')), x = (im.width - SIDE) >> 1, y = (im.height - SIDE) >> 1, mid = crop(im, x, y, SIDE, SIDE);
const out = {
  about: 'Reference numbers for tests/lab-truth-zoom-browser.test.mjs, measured by scripts/truth/golden.mjs on a render of the public CC0 X-E5 sample (scripts/truth/public.json xe5-8509) by the build named here. Numbers only.',
  build: m.label === 'rel' ? '20290b67' : m.label, dpr: m.dpr, edit: m.edit || {}, point: { u: c.u, v: c.v }, shape0: m.facts.shape[0],
  seams: blockiness(mid, c.classic.at.X + x, c.classic.at.Y + y), sharp: +sharpness(mid).lapVar.toFixed(1), agree: agreesWithFitted(im, c.classic.at.X, c.classic.at.Y, fit, m.facts.shape[0]),
};
console.log(JSON.stringify(out, null, 1));
if (opt('write')) writeFileSync(resolve(opt('write')), `${JSON.stringify(out, null, 1)}\n`);
