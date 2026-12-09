#!/usr/bin/env node
// One yardstick for image-quality changes (docs/engineering/TRUTH.md "measure.mjs"): renders the working tree's picture for each
// named case of scripts/truth/cases.json (a small window around one patch, through the render graph, software GPU), then scores
// it with scripts/truth/measure.py against every reference that exists (camera JPEG, darktable, RawTherapee, LibRaw, a neural
// denoiser) with ONE definition per metric, and files a table. Numbers and pictures stay outside the repository.
//
//   node scripts/truth/measure.mjs <case>…            render + score the named cases, print the tables
//   node scripts/truth/measure.mjs --all              every case; writes <out>/<commit>/table.md and one sheet per case
//   node scripts/truth/measure.mjs --compare A B      deltas between two commits' tables (labels as in <out>/)
//   node scripts/truth/measure.mjs --list             the cases
//   options: --commit <label> (default: git short hash, "+dirty" if tracked files differ)  --root <checkout> (default: this one)
//            --score-only (re-score existing renders)  --render-only  --force (re-render)
// Environment: TH_TRUTH_DIR (default /home/user/th-truth), TH_REF_DIR (reference renders; default below), TH_MEASURE_DIR (output
// root; default <tmp>/th-measure), CHROMIUM_PATH (the browser), TH_PYTHON (python with numpy, opencv, scikit-image, rawpy).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2);
const PROFILE = args.includes('--profile') ? args.splice(args.indexOf('--profile'), 2)[1] : '';   // with TH_PROFILES: the owner's profile zip (never in the repository)
const opt = (/** @type {string} */ k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, flag = (/** @type {string} */ k) => args.includes(`--${k}`);
const VALUE_OPTS = new Set(['commit', 'root']);
const positional = args.filter((a, i) => !a.startsWith('--') && !VALUE_OPTS.has((args[i - 1] || '').slice(2)));
const TRUTH = process.env.TH_TRUTH_DIR || '/home/user/th-truth';
const EXTRA_CASES = join(TRUTH, 'private-cases.json');
const CFG = JSON.parse(readFileSync(join(HERE, 'cases.json'), 'utf8'));
if (existsSync(EXTRA_CASES)) Object.assign(CFG.cases, JSON.parse(readFileSync(EXTRA_CASES, 'utf8')).cases || {});
const REF = process.env.TH_REF_DIR || join(TRUTH, 'ref');
const OUT = resolve(process.env.TH_MEASURE_DIR || join(tmpdir(), 'th-measure'));
const PY = process.env.TH_PYTHON || 'python3';
const ROOT = resolve(opt('root', join(HERE, '../..')));
const caseOf = (/** @type {string} */ n) => ({ ...CFG.defaults, name: n, ...CFG.cases[n] });
const log = (/** @type {string} */ s) => console.error(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

function commitLabel() {
  if (opt('commit')) return opt('commit');
  const git = (/** @type {string[]} */ a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' }).trim();
  try { return git(['rev-parse', '--short=8', 'HEAD']) + (git(['status', '--porcelain', '--untracked-files=no']) ? '+dirty' : ''); } catch { return 'nogit'; }
}

/** The one place a case's picture is made: crop `size` square at the case's centre (upright frame), from a decoded `win` window. */
async function renderCases(/** @type {string[]} */ names, /** @type {string} */ dir) {
  const RC = await import(`${ROOT}/tests/helpers/real-crop.mjs`), { serve } = await import(`${ROOT}/scripts/serve.mjs`);
  const server = await serve(0), browser = await RC.launch();
  try {
    for (const n of names) {
      const c = caseOf(n), pair = c.type === 'pair', raf = join(TRUTH, c.raf), done = join(dir, `${n}.json`);
      if (existsSync(done) && !flag('force')) { log(`${n}: render exists`); continue; }
      if (!existsSync(raf)) { log(`${n}: no RAF at ${raf}; skipped`); continue; }
      const probe = await RC.cropOf({ file: raf, window: { w: 12, h: 12, cx: 0.5, cy: 0.5 }, log });
      const FW = probe.meta.crop.fullWidth, FH = probe.meta.crop.fullHeight, ori = probe.meta.orientation || 'Normal', N = c.size;
      // upright (display) frame -> sensor frame: Rotate270 (EXIF 8) shows the sensor turned counter-clockwise, Rotate90 clockwise
      const [ux, uy] = c.at;
      const [sx, sy] = ori === 'Rotate270' ? [FW - 1 - uy, ux] : ori === 'Rotate90' ? [uy, FH - 1 - ux] : ori === 'Rotate180' ? [FW - 1 - ux, FH - 1 - uy] : [ux, uy];
      const fx = await RC.cropOf({ file: raf, window: { w: c.win, h: c.win, cx: sx / FW, cy: sy / FH }, log });
      const cx0 = fx.meta.crop.x, cy0 = fx.meta.crop.y, W = fx.meta.fullWidth, H = fx.meta.fullHeight;
      const rx = Math.round((sx - cx0 - N / 2) / 6) * 6, ry = Math.round((sy - cy0 - N / 2) / 6) * 6;
      const t0 = Date.now(), page = await browser.newPage();
      page.on('pageerror', (e) => log(`page error: ${e.message}`));
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/lab/engine/graph/keys.js?readback`);
        await RC.install(page, fx);
        if (PROFILE) { const zip = readFileSync(/** @type {string} */ (process.env.TH_PROFILES)); await page.route('**/__profiles.zip', (q) => q.fulfill({ status: 200, body: zip, contentType: 'application/zip' })); }
        const r = await page.evaluate(async ([key, rx, ry, N, pair, id, prof]) => {
          const [j, b] = await Promise.all([fetch(`/__crop/${key}.json`).then((r) => r.json()), fetch(`/__crop/${key}.bin`).then((r) => r.arrayBuffer())]);
          const d = { meta: j.meta, width: j.proxyWidth, height: j.proxyHeight, mosaic: new Uint16Array(b, 0, j.mosaicLength), proxy: new Uint16Array(b, j.mosaicLength * 2, j.proxyLength) };
          const g = await import('/lab/engine/graph/index.js'), S = await import('/photos/app/doc/schema.js');
          for (const m of ['sensor-all', 'proxy', 'scene', 'detail', 'warp', 'masks', 'develop', 'finish', 'analysis', 'output']) await import(`/lab/engine/graph/nodes/${m}.js`);
          const b64 = (/** @type {Uint8Array} */ u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
          const shotEv = 0.25 + Math.log2((d.meta.dr || 100) / 100);   // the editor's opening brightness (app/session.js shotFrom)
          // (--profile <regex>, TH_PROFILES=<zip>: the picture through one of the owner's camera profiles, as the editor's pick hands it)
          let pick = /** @type {any} */ (undefined), used = '';
          if (prof) {
            const P = await import('/lab/engine/profiles.js'), list = await P.catalogue(await P.unzip(await (await fetch('/__profiles.zip')).arrayBuffer()), 'Fujifilm X-E5');
            const e = list.find((x) => new RegExp(prof, 'i').test(x.label));
            if (!e) throw new Error(`no profile matches ${prof}: ${list.map((x) => x.label).join(', ')}`);
            used = e.label; pick = () => ({ profile: e.profile, table: e.table, cube: null });
          }
          const ph = await g.openPhoto({ id, kind: 'raf', decoded: { ...d, mosaic: d.mosaic.slice() }, shotEv, ...(pick ? { pick } : {}) });
          if (pair) {   // the pair's score reads linear camera RGB after noise reduction (node detail.l0), sharpening off, over the window less a margin
            const edit = S.emptyEdit('raf', { at: { 'detail.sharpen.amount': 0 } }), M = 216, R = { x: M, y: M, w: d.meta.fullWidth - 2 * M, h: d.meta.fullHeight - 2 * M };
            const r = await ph.render({ edit, node: 'detail.l0', region: R, level: 0, tier: 'full', purpose: 'export', degrade: false, owner: 'measure' });
            const u = new Uint8Array(r.words.buffer, r.words.byteOffset, r.words.byteLength), out = { bin: b64(u), rect: r.rect, ms: r.ms };
            const { colour, copy, ...meta } = ph.meta; ph.close();
            return { ...out, meta: JSON.parse(JSON.stringify(meta, (k, x) => (ArrayBuffer.isView(x) ? Array.from(x).slice(0, 64) : x))) };
          }
          const edit = S.emptyEdit('raf', { at: {} });
          const r = await ph.render({ edit, region: { x: rx, y: ry, w: N, h: N }, level: 0, tier: 'full', purpose: 'export', output: { space: 'srgb', depth: 8, dither: false }, degrade: false, owner: 'measure' });
          const px = new Uint8ClampedArray(r.words.buffer, r.words.byteOffset, r.words.byteLength), o = new OffscreenCanvas(r.rect.w, r.rect.h);
          /** @type {OffscreenCanvasRenderingContext2D} */ (o.getContext('2d')).putImageData(new ImageData(px.slice(), r.rect.w, r.rect.h), 0, 0);
          const png = b64(new Uint8Array(await (await o.convertToBlob({ type: 'image/png' })).arrayBuffer())); ph.close();
          return { png, rect: r.rect, ms: r.ms, profile: used };
        }, /** @type {const} */ ([fx.key, rx, ry, N, pair, `m-${n}`, PROFILE]));
        if (r.profile) log(`${n}: through the profile ${r.profile}`);
        const head = { case: n, orientation: ori, frame: [FW, FH], window: { x: cx0, y: cy0, w: W, h: H }, crop: { rx, ry, N }, sensorXY: [cx0 + rx, cy0 + ry], iso: fx.meta.iso, ms: r.ms, wall: (Date.now() - t0) / 1000 };
        if (pair) { writeFileSync(join(dir, `${n}.detail.bin`), Buffer.from(r.bin, 'base64')); writeFileSync(join(dir, `${n}.detail.json`), JSON.stringify({ rect: r.rect, meta: r.meta })); }
        else writeFileSync(join(dir, `${n}.png`), Buffer.from(r.png, 'base64'));
        writeFileSync(done, JSON.stringify(head));
        log(`${n}: rendered ${r.rect.w}x${r.rect.h} in ${head.wall.toFixed(0)} s`);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); server.close(); }
}

/** Scores with measure.py (one process per call: the references are big, so it takes every case at once). */
function score(/** @type {string[]} */ names, /** @type {string} */ dir) {
  const extra = existsSync(EXTRA_CASES) ? ['--extra-cases', EXTRA_CASES] : [];
  const r = spawnSync(PY, ['-I', join(HERE, 'measure.py'), 'score', '--cases', join(HERE, 'cases.json'), ...extra, '--dir', dir, '--truth', TRUTH, '--ref', REF, '--out-root', OUT, ...(flag('no-neural') ? ['--no-neural'] : []), ...names], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status) throw new Error(`measure.py exited ${r.status}`);
}

const METRIC_ORDER = ['dE_mean', 'dE_p90', 'p1', 'patchL', 'patchC', 'patchH', 'patchdE', 'detail', 'flatL', 'flatC', 'kept', 'corr', 'rmseL', 'rmseC'];
const LABEL = /** @type {Record<string, string>} */ ({ dE_mean: 'ΔE2000 vs camera, mean', dE_p90: 'ΔE2000 vs camera, p90', p1: 'darkest 1 % (luma, encoded)', patchL: 'patch L*', patchC: 'patch C*', patchH: 'patch hue °', patchdE: 'patch ΔE2000 vs camera', detail: 'fine detail (L high-pass σ1 sd)', flatL: 'flat L noise (sd)', flatC: 'flat chroma noise', kept: 'detail kept vs truth', corr: 'detail correlation vs truth', rmseL: 'L RMSE vs truth', rmseC: 'chroma RMSE vs truth' });
const COLS = /** @type {Record<string, string>} */ ({ ours: 'ours', cam: 'camera JPEG', dt: 'darktable filmic', dts: 'darktable sigmoid', rt: 'RawTherapee', rth: 'RawTherapee ISO High', lr: 'LibRaw', noNR: 'ours, no NR', neural: 'neural (SCUNet)', truth: 'ISO 400 truth' });
const f = (/** @type {any} */ v) => (v == null || Number.isNaN(v) ? '·' : typeof v === 'number' ? String(v) : String(v));

/** @param {string} dir @param {string[]} names */
function tableOf(dir, names, label) {
  const lines = [`# Measure ${label}`, '', `Tree ${label}; software GPU; one definition per metric (scripts/truth/measure.py). "·" = no reference or not applicable. Lower is better for ΔE, RMSE, noise; detail and kept are compared with the references' own value.`, ''];
  for (const n of names) {
    const file = join(dir, `${n}.metrics.json`);
    if (!existsSync(file)) { lines.push(`## ${n}`, '', '(not measured)', ''); continue; }
    const m = JSON.parse(readFileSync(file, 'utf8')), cols = Object.keys(COLS).filter((k) => m.columns[k]);
    lines.push(`## ${n}${m.note ? ` (${m.note})` : ''}`, '', `| metric | ${cols.map((k) => COLS[k]).join(' | ')} |`, `| --- | ${cols.map(() => '---').join(' | ')} |`);
    for (const k of METRIC_ORDER) if (cols.some((c) => m.columns[c][k] != null)) lines.push(`| ${LABEL[k]} | ${cols.map((c) => f(m.columns[c][k])).join(' | ')} |`);
    lines.push('');
  }
  return lines.join('\n');
}

/** Pulls `| metric | ours | … |` rows of a table.md into { case: { metric: { column: value } } }. */
function parseTable(/** @type {string} */ text) {
  const out = /** @type {Record<string, Record<string, Record<string, number>>>} */ ({});
  let cur = '', cols = /** @type {string[]} */ ([]);
  for (const ln of text.split('\n')) {
    const h = /^## (\S+)/.exec(ln); if (h) { cur = h[1]; out[cur] = {}; cols = []; continue; }
    if (!cur || !ln.startsWith('|') || ln.includes('---')) continue;
    const cells = ln.split('|').slice(1, -1).map((s) => s.trim());
    if (cells[0] === 'metric') { cols = cells.slice(1); continue; }
    out[cur][cells[0]] = Object.fromEntries(cols.map((c, i) => [c, parseFloat(cells[i + 1])]));
  }
  return out;
}

function compare(/** @type {string} */ A, /** @type {string} */ B) {
  const read = (/** @type {string} */ l) => parseTable(readFileSync(join(OUT, l, 'table.md'), 'utf8'));
  const a = read(A), b = read(B), lines = [`# Measure ${A} -> ${B} (ours column; reference columns are the same renders, so only ours moves)`, '', `| case | metric | ${A} | ${B} | delta |`, '| --- | --- | ---: | ---: | ---: |'];
  const nAs = (/** @type {number} */ x) => (Number.isFinite(x) ? x : NaN);
  for (const c of Object.keys(b)) for (const m of Object.keys(b[c])) {
    const x = nAs(a[c]?.[m]?.ours), y = nAs(b[c][m].ours);
    if (Number.isNaN(x) || Number.isNaN(y)) continue;
    lines.push(`| ${c} | ${m} | ${x} | ${y} | ${(y - x >= 0 ? '+' : '') + (Math.round((y - x) * 1000) / 1000)} |`);
  }
  console.log(lines.join('\n'));
}

async function main() {
  if (flag('list')) { for (const n of Object.keys(CFG.cases)) console.log(`${n}\t${CFG.cases[n].type || 'crop'}\t${CFG.cases[n].metrics.join(',')}`); return; }
  if (flag('compare')) { const [A, B] = args.slice(args.indexOf('--compare') + 1); return compare(A, B); }
  const names = flag('all') ? Object.keys(CFG.cases) : positional;
  if (!names.length) { console.error('usage: measure.mjs <case>… | --all | --compare A B | --list   (cases: ' + Object.keys(CFG.cases).join(', ') + ')'); process.exit(2); }
  for (const n of names) if (!CFG.cases[n]) throw new Error(`no case "${n}" in cases.json`);
  const label = commitLabel(), dir = join(OUT, label); mkdirSync(dir, { recursive: true });
  if (!flag('score-only')) await renderCases(names, dir);
  if (flag('render-only')) return;
  score(names, dir);
  const md = tableOf(dir, names, label);
  console.log(md);
  if (flag('all')) writeFileSync(join(dir, 'table.md'), md);
  log(flag('all') ? `table: ${join(dir, 'table.md')}; sheets: ${dir}/<case>.sheet.png` : `sheets: ${dir}/<case>.sheet.png`);
}
main().catch((e) => { console.error(e); process.exit(1); });
