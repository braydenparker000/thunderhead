// The model store (README "Release and rollback"): the AI masks' networks live at /seg-models/<sha256>.<ext>, never in a
// release. scripts/deploy-models.sh uploads only the files the live store lacks; a release whose models are all there
// fetches and uploads nothing. deploy.sh refuses to publish while one is missing and its cleanup never removes one.
// Both scripts run here in a scratch folder against a stand-in Azure CLI and a local release.json; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entries } from '../scripts/seg-model.mjs';
import { PREFIX, missing } from '../scripts/seg-store.mjs';
import { servedAt, storeName } from '../frontend/lab/engine/seg/nets.js';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const all = entries();
const full = all.map((e) => ({ n: PREFIX + e.name, l: e.bytes }));

test('each model file is named by its SHA-256, once, and served from the store', () => {
  for (const e of all) {
    assert.match(e.name, new RegExp(`^${e.sha256}\\.(onnx|onnx_data|tflite|mjs|wasm)$`), e.file);
    assert.equal(servedAt(e), `/${PREFIX}${storeName(e)}`);
  }
  assert.equal(new Set(all.map((e) => e.name)).size, all.length);
  assert.deepEqual(missing(all, full), [], 'a store with every file lacks nothing');
  assert.deepEqual(missing(all, full.slice(1)).map((e) => e.name), [all[0].name]);
  assert.deepEqual(missing(all, [{ ...full[0], l: 1 }, ...full.slice(1)]).map((e) => e.name), [all[0].name], 'a short copy is uploaded again');
});

/** A scratch checkout (scripts/ of this one) and a stand-in `az` keeping the store's listing in a file. */
function scratch(store) {
  const dir = mkdtempSync(join(tmpdir(), 'model-store-'));
  symlinkSync(join(REPO, 'scripts'), join(dir, 'scripts'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(dir, 'store.json'), JSON.stringify(store));
  writeFileSync(join(bin, 'az'), `#!/usr/bin/env node
const fs = require('node:fs'), a = process.argv.slice(2), arg = (k) => a[a.indexOf(k) + 1];
fs.appendFileSync(${JSON.stringify(join(dir, 'calls'))}, a.slice(0, 3).join(' ') + ' ' + (arg('--name') ?? '') + '\\n');
const store = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'store.json'))}, 'utf8'));
if (a[2] === 'list' && a.includes('--prefix')) process.stdout.write(JSON.stringify(store));
else if (a[2] === 'list' && arg('--output') === 'tsv') process.stdout.write([...store.map((x) => x.n), 'index.html', 'stale.js'].join('\\n') + '\\n');
else if (a[2] === 'list') process.stdout.write('[]');
else if (a[2] === 'upload' && arg('--name').startsWith('seg-models/')) { store.push({ n: arg('--name'), l: fs.statSync(arg('--file')).size }); fs.writeFileSync(${JSON.stringify(join(dir, 'store.json'))}, JSON.stringify(store)); }
`);
  execFileSync('chmod', ['+x', join(bin, 'az')]);
  const calls = () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : []);
  return { dir, bin, calls };
}
const run = (dir, bin, cmd, env = {}) => new Promise((done) => {
  const p = spawn('bash', cmd, { cwd: dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, AZURE_STORAGE_ACCOUNT: 'thunderheadtest', ...env } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => done({ code, out }));
});

test('a release whose models are all in the store fetches and uploads nothing', async () => {
  const s = scratch(full);
  try {
    const r = await run(s.dir, s.bin, ['scripts/deploy-models.sh']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /nothing to fetch or upload/);
    assert.ok(!s.calls().some((c) => c.includes('upload')), 'no upload');
  } finally { rmSync(s.dir, { recursive: true, force: true }); }
});

// Where this checkout has a model's pinned copy, the store lacking it is filled from that copy (no network needed).
const local = all.filter((e) => { try { return readFileSync(join(REPO, 'frontend/lab/engine/seg/models', e.file)).length === e.bytes; } catch { return false; } }).sort((a, b) => a.bytes - b.bytes)[0];
test('the files the store lacks, and only those, are checked and uploaded', { skip: !local && 'no model file fetched here (node scripts/seg-model.mjs)' }, async () => {
  const s = scratch(full.filter((x) => x.n !== PREFIX + local.name));
  try {
    const r = await run(s.dir, s.bin, ['scripts/deploy-models.sh']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(s.calls().filter((c) => c.includes('upload')), [`storage blob upload ${PREFIX}${local.name}`]);
    assert.match(r.out, /sha256 checked/);
  } finally { rmSync(s.dir, { recursive: true, force: true }); }
});

test('deploy.sh waits for the store and never removes a file in it', async () => {
  const sha = 'a'.repeat(40);
  const server = createServer((_, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ commit: sha })); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const stage = (dir) => {
    mkdirSync(join(dir, '.deploy/site'), { recursive: true });
    for (const f of ['index.html', 'precache.json', 'sw.js']) writeFileSync(join(dir, '.deploy/site', f), 'x');
    writeFileSync(join(dir, '.deploy/release.json'), JSON.stringify({ commit: sha }));
    writeFileSync(join(dir, '.deploy/types.txt'), 'html\ttext/html\n');
    writeFileSync(join(dir, '.deploy/seg-models.json'), '[]\n');
  };
  const env = { SITE_URL: `http://127.0.0.1:${server.address().port}/` };
  const lacking = scratch(full.slice(1)), whole = scratch(full);
  try {
    stage(lacking.dir);
    const r1 = await run(lacking.dir, lacking.bin, ['scripts/deploy.sh', sha], env);
    assert.notEqual(r1.code, 0, 'not published while the store lacks a file');
    assert.match(r1.out, /run scripts\/deploy-models\.sh first/);
    assert.ok(!lacking.calls().some((c) => c.includes('upload')), 'nothing went up');
    stage(whole.dir);
    const r2 = await run(whole.dir, whole.bin, ['scripts/deploy.sh', sha], env);
    assert.equal(r2.code, 0, r2.out);
    assert.deepEqual(whole.calls().filter((c) => c.includes('delete')), ['storage blob delete stale.js'], 'only the stale page file');
  } finally {
    server.close();
    for (const s of [lacking, whole]) rmSync(s.dir, { recursive: true, force: true });
  }
});

test('the prune script, by hand only, lists the store files no recent release names, and by default removes nothing', async () => {
  const { stale } = await import('../scripts/prune-models.mjs');
  const keep = new Set(all.map((e) => e.name)), extra = `${PREFIX}${'0'.repeat(64)}.onnx`;
  assert.deepEqual(stale([...full.map((x) => x.n), extra, 'index.html'], keep), [extra], 'only an unnamed store file, never a page');
  const dir = mkdtempSync(join(tmpdir(), 'prune-'));
  try {
    writeFileSync(join(dir, 'live.json'), JSON.stringify([...full, { n: extra, l: 5 }]));
    const out = execFileSync(process.execPath, ['scripts/prune-models.mjs', '--commits', 'HEAD', '--live', join(dir, 'live.json')], { cwd: REPO, encoding: 'utf8', env: { ...process.env, AZURE_STORAGE_ACCOUNT: '' } });
    assert.match(out, new RegExp(`would remove: ${extra}`));
    assert.match(out, /1 files, 5 bytes \(a dry run/);
    const bad = spawnSync(process.execPath, ['scripts/prune-models.mjs', '--ref', 'no-such-ref', '--live', join(dir, 'live.json')], { cwd: REPO, encoding: 'utf8' });
    assert.equal(bad.status, 2); assert.match(bad.stderr, /no no-such-ref in this checkout/); assert.doesNotMatch(bad.stderr, /at .*\.mjs:\d+/, 'a clear error, no stack');
    const badDel = spawnSync(process.execPath, ['scripts/prune-models.mjs', '--commits', 'HEAD', '--live', join(dir, 'live.json'), '--delete'], { cwd: REPO, encoding: 'utf8', env: { ...process.env, AZURE_STORAGE_ACCOUNT: 'otheracct' } });
    assert.notEqual(badDel.status, 0, '--live --delete still enforces thunderhead* account guard');
    assert.match(badDel.stderr, /thunderhead\*/);
    const badRel = spawnSync(process.execPath, ['scripts/prune-models.mjs', '--releases', '0', '--live', join(dir, 'live.json')], { cwd: REPO, encoding: 'utf8' });
    assert.notEqual(badRel.status, 0, '--releases 0 is rejected');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const yml = readFileSync(join(REPO, '.github/workflows/deploy.yml'), 'utf8');
  assert.doesNotMatch(yml, /prune-models/, 'never run by the deploy or a rollback');
});
