#!/usr/bin/env node
// The truth harness's renderer (docs/engineering/TRUTH.md): one build of the site (a checkout: the working tree, or a
// read-only `git worktree` of an older commit), one RAF, driven through the real editor in headless Chromium the way the
// owner uses it: the photo opened from the Library, the fitted view read, then a double tap to 100 % at each chosen place
// of the picture, waited on until the view is made ("Full detail", the classic demosaic, and Starfish's over it when on),
// and both canvases read back as lossless PNGs with the sensor rectangle each holds. With --interact, at the first place
// the view is also captured after a pan away and back, a tone edit (and undoing it), and a sharpening/noise change.
//
//   node scripts/truth/render.mjs --root <checkout> --raf <file> --out <folder> [--label new] [--points <points.json>]
//        [--neural] [--starfish-points 2] [--dpr 2] [--interact] [--export] [--edit local] [--gentle 1] [--n 6] [--fitted-only]
//
// The places are shares of the picture (u, v), chosen once a photo from its fitted view (the most detailed windows by
// local variance, the centre and a corner) and kept in <out>/points.json, so two builds look at the same scene; compare.mjs
// lines their crops up by cross-correlation (the decoders' mosaic origins differ by a few sensels between releases).
// Private photos: --out must be under /home/user/th-truth/ (never the repository).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { choosePoints } from '../../frontend/lab/selftest/metrics.js';
import { canvasPng, detailCanvas, drag, exportRegion, facts, launch, openRaf, quiet, setValues, settled, site, until, zoomState, zoomTo } from './page.mjs';

const args = process.argv.slice(2), opt = (/** @type {string} */ k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, flag = (/** @type {string} */ k) => args.includes(`--${k}`);

/** Edits made before any capture (--edit): none, or the area tools that read the tone mask (local: a full-size view
 * that reads the mask from the wrong place, as 3e911de6 did, shows a ghost of elsewhere in the photo only with these). */
export const EDITS = /** @type {Record<string, Record<string, number>>} */ ({ none: {}, local: { Highlights: -40, Shadows: 40, Clarity: 30, Texture: 20 } });
const edit = async (/** @type {import('playwright').Page} */ page, /** @type {Record<string, number>} */ v) => { if (Object.keys(v).length) { await setValues(page, v); await until(() => quiet(page), 600_000, 'the edit is drawn'); } };
const b64png = async (/** @type {{ png: string }} */ c, /** @type {string} */ file) => { writeFileSync(file, Buffer.from(c.png, 'base64')); };

async function main() {
  const root = resolve(opt('root', '.')), raf = resolve(opt('raf')), out = resolve(opt('out')), label = opt('label', 'new');
  const neural = flag('neural'), dpr = Number(opt('dpr', '2')), n = Number(opt('n', '6')), sfPoints = Number(opt('starfish-points', '2'));
  if (!existsSync(raf)) throw new Error(`no RAF at ${raf}`);
  const dir = join(out, label); mkdirSync(dir, { recursive: true });
  const log = (/** @type {string} */ s) => console.log(`[${label} ${new Date().toISOString().slice(11, 19)}] ${s}`);
  const { server, base } = await site(root), browser = await launch();
  const manifest = /** @type {any} */ ({ label, root, gentle: Number(opt('gentle', '0')), raf: raf.startsWith('/home/user/th-truth') ? '(private)' : raf, dpr, neural, captures: [], t: {} });
  try {
    // classic everywhere first (fast); Starfish on its own page afterwards, for the first `sfPoints` places (a software GPU is slow at it)
    const gentle = Number(opt('gentle', '0')), a = await openRaf(browser, base, raf, { dpr, neural: false, gentle, log });
    manifest.t.open = a.opened; manifest.facts = await facts(a.page); manifest.edit = EDITS[opt('edit', 'none')] || {};
    await edit(a.page, manifest.edit);
    const fit = await canvasPng(a.page, 'fitted'); if (!fit) throw new Error('no fitted view');
    await b64png(fit, join(dir, 'fitted.png')); manifest.fitted = { file: 'fitted.png', width: fit.width, height: fit.height };
    const pf = opt('points') ? resolve(opt('points')) : join(out, 'points.json');
    let points = existsSync(pf) ? JSON.parse(readFileSync(pf, 'utf8')) : null;
    if (!points) {
      const { data, info } = await sharp(Buffer.from(fit.png, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      points = choosePoints(data, info.width, info.height, manifest.facts.shape[0], n);
      writeFileSync(pf, JSON.stringify(points, null, 1));
    }
    manifest.points = points;
    const grab = async (/** @type {import('playwright').Page} */ page, /** @type {number} */ i, /** @type {string} */ step, /** @type {boolean} */ sf, /** @type {number} */ took) => {
      await zoomState(page);
      const via = await detailCanvas(page), live = await canvasPng(page, via), cap = /** @type {any} */ ({ point: i, step, took, via, ...points[i] });
      if (live?.at) { cap.classic = { file: `p${i}-${step}-classic.png`, at: live.at, width: live.width, height: live.height }; await b64png(live, join(dir, cap.classic.file)); }
      if (sf) { const c = await canvasPng(page, 'closer'); if (c?.at && c.shown) { cap.starfish = { file: `p${i}-${step}-starfish.png`, at: c.at, width: c.width, height: c.height }; await b64png(c, join(dir, cap.starfish.file)); } }
      for (const [kind, best] of /** @type {[string, boolean][]} */ ([['classic', false], ['starfish', true]])) if (flag('export') && step === 'in' && cap[kind]) {   // the same place by the export's path: what shows at 100 % should be what exports
        const at = cap[kind].at, s = Math.min(512, at.w - 16, at.h - 16), X = at.X + ((at.w - s) >> 1), Y = at.Y + ((at.h - s) >> 1), t = Date.now(), ex = await exportRegion(page, X, Y, s, s, best);
        if (ex) { cap[`${kind}Export`] = { file: `p${i}-export-${kind}.png`, at: ex.at, width: s, height: s, net: ex.net, took: (Date.now() - t) / 1000 }; await b64png(ex, join(dir, cap[`${kind}Export`].file)); }
      }
      manifest.captures.push(cap); log(`p${i} ${step}: ${took.toFixed(1)} s ${cap.classic ? `classic ${cap.classic.at.X},${cap.classic.at.Y} ${cap.classic.width}x${cap.classic.height}` : 'no classic'}${cap.starfish ? ' + starfish' : ''}`);
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
    };
    const timed = async (/** @type {() => Promise<unknown>} */ f) => { const t = Date.now(); await f(); return (Date.now() - t) / 1000; };
    for (let i = 0; i < (flag('fitted-only') ? 0 : points.length); i++) {
      const took = await timed(async () => { await zoomTo(a.page, points[i].u, points[i].v); await settled(a.page, false); });
      await grab(a.page, i, 'in', false, took);
      if (i === 0 && flag('interact')) await interact(a.page, (step, t) => grab(a.page, 0, step, false, t), timed, false);
    }
    manifest.errors = a.errors; await a.context.close();
    if (neural && !flag('fitted-only')) {
      const b = await openRaf(browser, base, raf, { dpr, neural: true, gentle, log });
      manifest.t.openNeural = b.opened; await edit(b.page, manifest.edit);
      for (let i = 0; i < Math.min(sfPoints, points.length); i++) {
        const took = await timed(async () => { await zoomTo(b.page, points[i].u, points[i].v); await settled(b.page, true); });
        await grab(b.page, i, 'in', true, took);
        if (i === 0 && flag('interact')) await interact(b.page, (step, t) => grab(b.page, 0, step, true, t), timed, true);
      }
      manifest.errorsNeural = b.errors; await b.context.close();
    }
  } finally {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
    await browser.close(); server.close();
  }
  log(`done: ${join(dir, 'manifest.json')}`);
}

/** After the first zoom: a pan away and back, a tone edit and its undoing, a sharpening and noise change, each captured
 * once the view rests again (the regression may show only after an interaction).
 * @param {import('playwright').Page} page @param {(step: string, took: number) => Promise<void>} grab
 * @param {(f: () => Promise<unknown>) => Promise<number>} timed @param {boolean} sf */
async function interact(page, grab, timed, sf) {
  const was = await page.evaluate(async () => { const p = await import('/lab/editor/app/session.js'); const v = /** @type {any} */ (p.cur)?.values || {}; return { Exposure: v.Exposure || 0, Sharpening: v.Sharpening ?? 0, Noise: v.Noise ?? 0, Shadows: v.Shadows || 0 }; });
  await grab('pan', await timed(async () => { await drag(page, 300, 0); await settled(page, sf); await drag(page, -300, 0); await settled(page, sf); }));
  await grab('tone', await timed(async () => { await setValues(page, { Exposure: was.Exposure + 0.7, Shadows: 40 }); await settled(page, sf); }));
  await grab('toneback', await timed(async () => { await setValues(page, { Exposure: was.Exposure, Shadows: was.Shadows }); await settled(page, sf); }));
  await grab('detail', await timed(async () => { await setValues(page, { Sharpening: 90, Noise: 50 }); await settled(page, sf); }));
  await setValues(page, { Sharpening: was.Sharpening, Noise: was.Noise }); await settled(page, sf);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
