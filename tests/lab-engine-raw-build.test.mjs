// The engine test page's RAW stage as committed (frontend/lab/engine/pkg/ and pkg-threads/, built from engine/raw by
// scripts/engine-raw-build.mjs): every file matches the hash engine/raw/build.json records for it, no file is there
// that the build did not make, and the inputs it was made from (the crate's sources, Cargo.toml, Cargo.lock, the
// toolchain file and the build script) are the ones on disk, so a source edit that was never rebuilt fails here.
// Also: the versions are pinned (exact in Cargo.toml, as Cargo.lock has them; the toolchains named), and the licence
// notice ships beside the wasm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, NIGHTLY } from '../scripts/engine-raw-build.mjs';

const REPO = new URL('..', import.meta.url).pathname;
const read = (/** @type {string} */ f) => readFileSync(join(REPO, f), 'utf8');

test('the committed pkg/ and pkg-threads/ are the files engine/raw/build.json records', () => {
  const { build, bad } = check();
  assert.deepEqual(bad, [], 'rebuild with node scripts/engine-raw-build.mjs');
  for (const f of ['pkg/th_raw.js', 'pkg/th_raw_bg.wasm', 'pkg-threads/th_raw.js', 'pkg-threads/th_raw_bg.wasm']) assert.ok(build.files[f], f);
  assert.ok(Object.keys(build.files).some((f) => /^pkg-threads\/snippets\/wasm-bindgen-rayon-[0-9a-f]+\/src\/workerHelpers\.no-bundler\.js$/.test(f)));
});

test('engine/raw has not changed since the build: its sources, manifest, lock, toolchain and build script', () => {
  const { inputsChanged } = check();
  assert.deepEqual(inputsChanged, [], 'rebuild with node scripts/engine-raw-build.mjs');
});

test('the toolchains and every dependency are pinned', () => {
  const { build } = check();
  const channel = /^channel = "(\d+\.\d+\.\d+)"$/m.exec(read('engine/raw/rust-toolchain.toml'))?.[1];
  assert.ok(channel, 'rust-toolchain.toml names an exact stable release');
  assert.match(build.rustc, new RegExp(`^rustc ${channel.replace(/\./g, '\\.')} `));
  assert.match(NIGHTLY, /^nightly-\d{4}-\d{2}-\d{2}$/);
  assert.equal(build.nightly.toolchain, NIGHTLY);
  const lock = read('engine/raw/Cargo.lock'), toml = read('engine/raw/Cargo.toml');
  for (const [, name, spec] of toml.matchAll(/^([a-z0-9-]+) = (?:\{ version = )?"([^"]+)"/gm)) {
    if (['name', 'version', 'edition', 'license', 'description', 'opt-level', 'lto', 'panic', 'channel'].includes(name)) continue;
    assert.match(spec, /^=\d+\.\d+\.\d+$/, `${name} is pinned exactly`);
    assert.ok(lock.includes(`name = "${name}"\nversion = "${spec.slice(1)}"`), `${name} ${spec} is the version Cargo.lock has`);
  }
});

test('the licence notice and the licence texts it names ship beside the wasm', () => {
  const notice = read('frontend/lab/engine/NOTICES.txt');
  for (const name of ['rawler', 'LGPL-2.1', 'GPL-3.0', 'darktable', 'vkdt', 'BSD-2-Clause', 'jpeg-encoder', 'wasm-bindgen-rayon', 'engine/raw']) assert.ok(notice.includes(name), name);
  for (const f of ['LGPL-2.1.txt', 'GPL-3.0.txt']) assert.ok(existsSync(join(REPO, 'frontend/lab/engine/licenses', f)), f);
  assert.match(read('frontend/lab/engine/licenses/LGPL-2.1.txt'), /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1, February 1999/);
  assert.match(read('frontend/lab/engine/licenses/GPL-3.0.txt'), /GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
});
