// Builds the engine test page's RAW stage (engine/raw, README there) into frontend/lab/engine/pkg/ and pkg-threads/,
// the files the site serves as they are (it has no build step), and records in engine/raw/build.json the SHA-256 of
// every file built and of every input (the crate's sources, Cargo.toml and Cargo.lock, the toolchain file and this
// script), so tests/lab-engine-raw-build.test.mjs can tell a source edit that was never rebuilt. Two builds:
//   pkg/          the pinned stable Rust (engine/raw/rust-toolchain.toml), one thread, every page;
//   pkg-threads/  the pinned nightly below with its std rebuilt with atomics (build-std), shared memory and a rayon
//                 pool on Web Workers (wasm-bindgen-rayon), for the cross-origin isolated page.
// Each is bound with wasm-bindgen and optimised with wasm-opt -O3. Paths on this machine are remapped out of the wasm.
//   node scripts/engine-raw-build.mjs           rebuilds both (needs rustup with the two toolchains, the wasm32 target
//                                                and rust-src for the nightly, wasm-bindgen-cli 0.2.129 and wasm-opt:
//                                                cargo install wasm-bindgen-cli --version 0.2.129 --locked;
//                                                cargo install wasm-opt --version 0.133.0 --locked;
//                                                WASM_BINDGEN and WASM_OPT name other paths)
//   node scripts/engine-raw-build.mjs --check   checks the committed files and the inputs against build.json
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';

const repo = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const crate = join(repo, 'engine/raw');
const OUT = { pkg: join(repo, 'frontend/lab/engine/pkg'), 'pkg-threads': join(repo, 'frontend/lab/engine/pkg-threads') };
/** The nightly the threads build is made with (build-std needs one); the stable one is in engine/raw/rust-toolchain.toml. */
export const NIGHTLY = 'nightly-2026-11-01';
const TARGET = 'wasm32-unknown-unknown';
// wasm features both builds use: the Rust target's defaults, and SIMD (simd128, which every browser the editor runs in has)
const FEATURES = ['+simd128'];
const OPT = ['--enable-bulk-memory', '--enable-mutable-globals', '--enable-sign-ext', '--enable-nontrapping-float-to-int', '--enable-reference-types', '--enable-multivalue', '--enable-simd'];
// shared memory up to 2 GiB (a 40 MP RAF's decode needs about 400 MB), and the exports wasm-bindgen's thread start needs
const THREADS = ['-C', 'target-feature=+atomics,+bulk-memory,+mutable-globals', '-C', 'link-arg=--shared-memory', '-C', 'link-arg=--import-memory', '-C', 'link-arg=--max-memory=2147483648',
  ...['__wasm_init_tls', '__tls_size', '__tls_align', '__tls_base'].flatMap((e) => ['-C', `link-arg=--export=${e}`])];

const sha = (/** @type {string | Buffer} */ x) => createHash('sha256').update(x).digest('hex');
const walk = (/** @type {string} */ d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));

/** The inputs a build is made from, each with its SHA-256, and one hash over them all. */
export function inputs() {
  const files = [...walk(join(crate, 'src')), ...['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'].map((f) => join(crate, f)), join(repo, 'scripts/engine-raw-build.mjs')];
  const list = Object.fromEntries(files.map((f) => [relative(repo, f), sha(readFileSync(f))]).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { sha256: sha(Object.entries(list).map(([f, h]) => `${h}  ${f}\n`).join('')), files: list };
}
/** Every file the two builds put in the site, with its size and SHA-256. */
export function outputs() {
  const files = {};
  for (const [name, dir] of Object.entries(OUT)) for (const f of walk(dir).sort()) files[`${name}/${relative(dir, f)}`] = { bytes: readFileSync(f).length, sha256: sha(readFileSync(f)) };
  return files;
}
/** What differs from build.json: output files changed, added or missing, and whether the inputs changed. */
export function check() {
  const build = JSON.parse(readFileSync(join(crate, 'build.json'), 'utf8'));
  const now = outputs(), bad = [];
  for (const f of new Set([...Object.keys(build.files), ...Object.keys(now)])) if (build.files[f]?.sha256 !== now[f]?.sha256) bad.push(f);
  const inp = inputs(), changed = Object.keys({ ...build.inputs.files, ...inp.files }).filter((f) => build.inputs.files[f] !== inp.files[f]);
  return { build, bad, inputsChanged: inp.sha256 === build.inputs.sha256 ? [] : changed.length ? changed : ['(the input list)'] };
}

if (process.argv.includes('--check')) {
  const { bad, inputsChanged } = check();
  if (bad.length) console.error(`frontend/lab/engine: ${bad.join(', ')} differ from engine/raw/build.json`);
  if (inputsChanged.length) console.error(`engine/raw: ${inputsChanged.join(', ')} changed since the build`);
  if (bad.length || inputsChanged.length) { console.error('rebuild with node scripts/engine-raw-build.mjs'); process.exit(1); }
  console.log('frontend/lab/engine/pkg and pkg-threads match engine/raw/build.json');
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo'), rustupHome = process.env.RUSTUP_HOME ?? join(homedir(), '.rustup');
  const env = { ...process.env, PATH: `${join(cargoHome, 'bin')}:${process.env.PATH}` };
  delete env.RUSTFLAGS; delete env.CARGO_ENCODED_RUSTFLAGS; delete env.RUSTUP_TOOLCHAIN; delete env.CARGO_BUILD_TARGET_DIR; delete env.CARGO_TARGET_DIR;
  const run = (/** @type {string} */ cmd, /** @type {string[]} */ args, o = {}) => execFileSync(cmd, args, { cwd: crate, env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...o })?.trim() ?? '';
  const bindgen = process.env.WASM_BINDGEN ?? 'wasm-bindgen', opt = process.env.WASM_OPT ?? 'wasm-opt';
  // this machine's paths, as panic messages would carry them, written as the same names everywhere
  const remap = [[join(cargoHome, 'registry/src'), '/cargo/registry/src'], [join(cargoHome, 'git/checkouts'), '/cargo/git'], [rustupHome, '/rustup'], [repo, '/thunderhead']].flatMap(([from, to]) => [`--remap-path-prefix=${from}=${to}`]);
  const stable = run('rustc', ['--version']);
  const t0 = Date.now();
  const variants = [
    { name: 'pkg', toolchain: [], flags: [], args: [], target: join(crate, 'target') },
    { name: 'pkg-threads', toolchain: [`+${NIGHTLY}`], flags: THREADS, args: ['--features', 'threads', '-Z', 'build-std=std,panic_abort'], target: join(crate, 'target/threads'), opt: ['--enable-threads'] },
  ];
  for (const v of variants) {
    const rustflags = ['-C', `target-feature=${FEATURES.join(',')}`, ...v.flags, ...remap].join('\x1f');
    run('cargo', [...v.toolchain, 'build', '--release', '--locked', '--lib', '--target', TARGET, '--target-dir', v.target, ...v.args], { env: { ...env, CARGO_ENCODED_RUSTFLAGS: rustflags }, stdio: ['ignore', 'inherit', 'inherit'] });
    const dir = OUT[v.name];
    rmSync(dir, { recursive: true, force: true });
    run(bindgen, ['--target', 'web', '--no-typescript', '--out-dir', dir, join(v.target, TARGET, 'release/th_raw.wasm')]);
    rmSync(join(dir, '.gitignore'), { force: true });
    const wasm = join(dir, 'th_raw_bg.wasm');
    run(opt, ['-O3', ...OPT, ...(v.opt ?? []), wasm, '-o', wasm]);
    const text = readFileSync(wasm, 'latin1');
    for (const p of [cargoHome, rustupHome, repo]) if (text.includes(p)) throw new Error(`${relative(repo, wasm)} still names ${p}`);
  }
  const build = {
    rustc: stable,
    nightly: { toolchain: NIGHTLY, rustc: run('rustc', [`+${NIGHTLY}`, '--version']) },
    wasm_bindgen: run(bindgen, ['--version']),
    wasm_opt: run(opt, ['--version']),
    profile: `release (opt-level 3, fat LTO, 1 codegen unit, panic abort, stripped), --locked, ${FEATURES.join(' ')}; wasm-opt -O3. pkg-threads/: + atomics, bulk-memory, mutable-globals, build-std, shared memory up to 2 GiB`,
    inputs: inputs(),
    files: outputs(),
  };
  writeFileSync(join(crate, 'build.json'), `${JSON.stringify(build, null, 2)}\n`);
  console.log(`built in ${Math.round((Date.now() - t0) / 1000)} s:`, Object.fromEntries(Object.entries(build.files).map(([f, v]) => [f, v.bytes])));
}
