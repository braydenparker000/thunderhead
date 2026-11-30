// The truth harness's public corpus (docs/engineering/TRUTH.md): the CC0 RAFs listed in public.json, fetched into the OS
// temp folder and checked by SHA-256, as tests/fixtures/sample-raf.mjs does for the one CI sample. Never into the repository.
//   node scripts/truth/fetch.mjs            fetch every file not here yet
//   node scripts/truth/fetch.mjs xe5-8509   just those
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIST = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'public.json'), 'utf8')).files;
/** Where the public corpus is kept between runs. */
export const DIR = join(tmpdir(), 'th-truth-public');
/** Where a public file lives (the CI sample reuses tests/fixtures/sample-raf.mjs's own place). @param {string} id */
export const pathOf = (id) => (id === 'xe5-8509' ? join(tmpdir(), 'th-photos-engine-sample', 'xe5-8509.raf') : join(DIR, `${id}.raf`));
const sha = (/** @type {string} */ f) => createHash('sha256').update(readFileSync(f)).digest('hex');

/** The file for `id`, fetched first if it is missing or wrong; null (and why, on stderr) where it cannot be had. @param {string} id */
export function fetchOne(id) {
  const e = LIST.find((/** @type {any} */ x) => x.id === id);
  if (!e) throw new Error(`no public file ${id}`);
  const f = pathOf(id);
  if (existsSync(f) && sha(f) === e.sha256) return f;
  if (process.env.TH_OFFLINE) return null;
  mkdirSync(dirname(f), { recursive: true });
  const part = `${f}.part`;
  try {
    execFileSync('curl', ['-sSfL', '--retry', '3', '--max-time', '600', '-o', part, e.url], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    rmSync(part, { force: true });
    console.error(`${id}: not fetched (${String(/** @type {Error} */ (err).message).split('\n')[0]})`);
    return null;
  }
  if (sha(part) !== e.sha256) { rmSync(part, { force: true }); console.error(`${id}: SHA-256 does not match`); return null; }
  renameSync(part, f);
  return f;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const want = process.argv.slice(2), ids = want.length ? want : LIST.map((/** @type {any} */ x) => x.id);
  let bad = 0;
  for (const id of ids) { const f = fetchOne(id); console.log(f ? `${id}\t${f}` : `${id}\tMISSING`); if (!f) bad++; }
  process.exit(bad ? 1 : 0);
}
