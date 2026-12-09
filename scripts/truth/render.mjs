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
//        [--pipeline classic|graph] [--tier full] [--only <i>]
//
// --only <i>: capture place i alone (the places are still chosen from this run's fitted view, or --points): .github/workflows/fan.yml
// renders one photo × place per job.
//
// --pipeline (docs/design/EDITOR-ARCHITECTURE.md §9.1): `classic` sets Settings › Rendering › Advanced `render.pipeline` to
// the classic path before anything is drawn (the working tree's escape hatch); `graph` keeps the page placing the 100 %
// view as classic does (so the places and rectangles are the same as any other build's) and makes each crop of that
// same rectangle through the render graph: the session's own graph photo (app/session.js `photo()`, the editor's source
// and kept copy) asked `render({ purpose: 'view', level: 0, tier })` with the document's edit as it stands. The graph's
// crop is what the manifest's `classic` entry names (so compare.mjs reads it as this build's), the classic one beside it
// as `live`. A release without the setting ignores the flag.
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
/** The legacy names' places in the edit document (app/doc), for a build whose page.mjs `setValues` no longer finds them. */
const PATHS = /** @type {Record<string, string>} */ ({ Highlights: 'light.highlights', Shadows: 'light.shadows', Clarity: 'presence.clarity', Texture: 'presence.texture', Exposure: 'light.exposure', Sharpening: 'detail.sharpen.amount', Noise: 'detail.noise.luma' });
const edit = async (/** @type {import('playwright').Page} */ page, /** @type {Record<string, number>} */ v) => {
  if (!Object.keys(v).length) return;
  await setValues(page, v).catch(async (err) => {   // (a working tree past the switch-over: the document is the edit)
    const ok = await page.evaluate(async ([vals, paths]) => {
      const O = await import(`${/** @type {any} */ (globalThis).__ed}/app/doc/open.js`).catch(() => null), cur = O?.current?.();
      if (!cur) return false;
      const e = structuredClone(cur.edit);
      for (const [k, x] of Object.entries(vals)) { const at = paths[k].split('.'), last = /** @type {string} */ (at.pop()); let o = e; for (const p of at) o = o[p]; o[last] = x; }
      O.replace(e, 'truth'); return true;
    }, /** @type {const} */ ([v, PATHS]));
    if (!ok) throw err;
  });
  await until(() => quiet(page), 600_000, 'the edit is drawn');
};
const b64png = async (/** @type {{ png: string }} */ c, /** @type {string} */ file) => { writeFileSync(file, Buffer.from(c.png, 'base64')); };

async function main() {
  const root = resolve(opt('root', '.')), raf = resolve(opt('raf')), out = resolve(opt('out')), label = opt('label', 'new');
  const pipe = opt('pipeline', ''), tier = opt('tier', 'full');
  const only = opt('only') === '' ? null : Number(opt('only'));
  const neural = flag('neural'), dpr = Number(opt('dpr', '2')), n = Number(opt('n', '6')), sfPoints = Number(opt('starfish-points', '2'));
  if (!existsSync(raf)) throw new Error(`no RAF at ${raf}`);
  const dir = join(out, label); mkdirSync(dir, { recursive: true });
  const log = (/** @type {string} */ s) => console.log(`[${label} ${new Date().toISOString().slice(11, 19)}] ${s}`);
  const { server, base } = await site(root), browser = await launch();
  const truthDir = resolve(process.env.TH_TRUTH_DIR || '/home/user/th-truth');
  const isPriv = raf.startsWith('/home/user/th-truth') || raf.startsWith(truthDir) || raf.includes('/private/');
  const manifest = /** @type {any} */ ({ label, root, gentle: Number(opt('gentle', '0')), raf: isPriv ? '(private)' : raf, dpr, neural, captures: [], t: {} });
  try {
    // classic everywhere first (fast); Starfish on its own page afterwards, for the first `sfPoints` places (a software GPU is slow at it)
    const gentle = Number(opt('gentle', '0')), a = await openRaf(browser, base, raf, { dpr, neural: false, gentle, log, ...(pipe ? { pipeline: /** @type {'classic'} */ ('classic') } : {}) });
    if (pipe) { manifest.pipeline = pipe; manifest.tier = pipe === 'graph' ? tier : undefined; await classicPlaces(a.page); }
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
      const prev = sf ? manifest.captures.find((/** @type {any} */ x) => x.point === i && x.step === step) : null;
      const cap = prev || /** @type {any} */ ({ point: i, step, took, ...points[i] });
      if (!prev) {
        const via = await detailCanvas(page), live = await canvasPng(page, via);
        cap.via = via;
        if (live?.at) { cap.classic = { file: `p${i}-${step}-classic.png`, at: live.at, width: live.width, height: live.height }; await b64png(live, join(dir, cap.classic.file)); }
        if (live?.at && pipe === 'graph') {   // the same rectangle by the render graph: this build's crop
          const t = Date.now(), g = await graphPng(page, live.at, tier);
          cap.live = cap.classic; cap.classic = { file: `p${i}-${step}-graph.png`, at: live.at, width: g.width, height: g.height, graph: { tier: g.tier, why: g.why || '', took: (Date.now() - t) / 1000 } };
          await b64png(g, join(dir, cap.classic.file));
        }
      } else cap.starfishTook = took;
      if (sf) { const c = await canvasPng(page, 'closer'); if (c?.at && c.shown) { cap.starfish = { file: `p${i}-${step}-starfish.png`, at: c.at, width: c.width, height: c.height }; await b64png(c, join(dir, cap.starfish.file)); } }
      const kinds = /** @type {[string, boolean][]} */ (prev ? [['starfish', true]] : [['classic', false], ...(sf ? /** @type {[string, boolean][]} */ ([['starfish', true]]) : [])]);
      for (const [kind, best] of kinds) if (flag('export') && step === 'in' && cap[kind]) {   // the same place by the export's path: what shows at 100 % should be what exports
        const at = cap[kind].at, s = Math.min(512, at.w - 16, at.h - 16), X = at.X + ((at.w - s) >> 1), Y = at.Y + ((at.h - s) >> 1), t = Date.now(), ex = await exportRegion(page, X, Y, s, s, best);
        if (ex) { cap[`${kind}Export`] = { file: `p${i}-export-${kind}.png`, at: ex.at, width: s, height: s, net: ex.net, took: (Date.now() - t) / 1000 }; await b64png(ex, join(dir, cap[`${kind}Export`].file)); }
      }
      if (!prev) manifest.captures.push(cap);
      log(`p${i} ${step}: ${took.toFixed(1)} s ${cap.classic ? `classic ${cap.classic.at.X},${cap.classic.at.Y} ${cap.classic.width}x${cap.classic.height}` : 'no classic'}${cap.starfish ? ' + starfish' : ''}`);
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
    };
    const timed = async (/** @type {() => Promise<unknown>} */ f) => { const t = Date.now(); await f(); return (Date.now() - t) / 1000; };
    for (let i = 0; i < (flag('fitted-only') ? 0 : points.length); i++) {
      if (only !== null && i !== only) continue;
      const took = await timed(async () => { await zoomTo(a.page, points[i].u, points[i].v); await settled(a.page, false); });
      await grab(a.page, i, 'in', false, took);
      if (i === 0 && flag('interact')) await interact(a.page, (step, t) => grab(a.page, 0, step, false, t), timed, false);
    }
    manifest.errors = a.errors; await a.context.close();
    if (neural && !flag('fitted-only')) {
      const b = await openRaf(browser, base, raf, { dpr, neural: true, gentle, log, ...(pipe ? { pipeline: /** @type {'classic'} */ ('classic') } : {}) });
      if (pipe) await classicPlaces(b.page);
      manifest.t.openNeural = b.opened; await edit(b.page, manifest.edit);
      for (let i = 0; i < Math.min(sfPoints, points.length); i++) {
        if (only !== null && i !== only) continue;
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

/** The page draws the classic way (`render.pipeline`, the editor's own setting): where the 100 % view is placed, and
 * the classic crops, are then the same as any build's. @param {import('playwright').Page} page */
const classicPlaces = (page) => page.evaluate(async () => {
  const s = await import(`${/** @type {any} */ (globalThis).__ed}/app/settings.js`).catch(() => null);
  if (s?.set) { await s.ready?.catch?.(() => {}); await s.set('render.pipeline', 'classic').catch(() => {}); }
});
/** A rectangle of the picture at 100 % through the render graph, as a PNG: the session's graph photo (made on asking, then
 * waited for), the document's edit, the screen's 8 bits dithered. @param {import('playwright').Page} page @param {{ X: number, Y: number, w: number, h: number }} at @param {string} tier */
const graphPng = (page, at, tier) => page.evaluate(async ([a, t]) => {
  const S = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`), E = await import(`${/** @type {any} */ (globalThis).__ed}/app/session/edit.js`);
  let ph = S.photo();
  for (let k = 0; !ph && k < 1200; k++) { await new Promise((r) => setTimeout(r, 500)); ph = S.photo(); }
  if (!ph) throw new Error('the session gave no graph photo');
  const ev = /** @type {any} */ (S).cur?.shotEv; if (ph.meta.shotEv == null && typeof ev === 'number') ph.meta.shotEv = ev;   // (an older tree's source did not carry it)
  const r = await ph.render({ edit: E.edit(), region: { x: a.X, y: a.Y, w: a.w, h: a.h }, level: 0, tier: t, purpose: 'view', output: { space: 'srgb', depth: 8, dither: true }, degrade: false, owner: 'truth' });
  const px = new Uint8ClampedArray(r.words.buffer, r.words.byteOffset, r.words.byteLength);
  const o = new OffscreenCanvas(r.rect.w, r.rect.h); /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d')).putImageData(new ImageData(px.slice(), r.rect.w, r.rect.h), 0, 0);
  const b = new Uint8Array(await (await o.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return { png: btoa(s), width: r.rect.w, height: r.rect.h, tier: r.tier, why: r.why };
}, /** @type {const} */ ([at, tier]));

/** After the first zoom: a pan away and back, a tone edit and its undoing, a sharpening and noise change, each captured
 * once the view rests again (the regression may show only after an interaction).
 * @param {import('playwright').Page} page @param {(step: string, took: number) => Promise<void>} grab
 * @param {(f: () => Promise<unknown>) => Promise<number>} timed @param {boolean} sf */
async function interact(page, grab, timed, sf) {
  const was = await page.evaluate(async () => { const p = await import(`${/** @type {any} */ (globalThis).__ed}/app/session.js`); const v = /** @type {any} */ (p.cur)?.values || {}; return { Exposure: v.Exposure || 0, Sharpening: v.Sharpening ?? 0, Noise: v.Noise ?? 0, Shadows: v.Shadows || 0 }; });
  await grab('pan', await timed(async () => { await drag(page, 300, 0); await settled(page, sf); await drag(page, -300, 0); await settled(page, sf); }));
  await grab('tone', await timed(async () => { await setValues(page, { Exposure: was.Exposure + 0.7, Shadows: 40 }); await settled(page, sf); }));
  await grab('toneback', await timed(async () => { await setValues(page, { Exposure: was.Exposure, Shadows: was.Shadows }); await settled(page, sf); }));
  await grab('detail', await timed(async () => { await setValues(page, { Sharpening: 90, Noise: 50 }); await settled(page, sf); }));
  await setValues(page, { Sharpening: was.Sharpening, Noise: was.Noise }); await settled(page, sf);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
