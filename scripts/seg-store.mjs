// The model store (/seg-models/<sha256>.<ext>): the AI masks' networks, ONNX Runtime Web and the best quality's
// networks, each under its own SHA-256, in a folder of the site the deploy only ever adds to (scripts/deploy-models.sh).
// Given the store's live listing, this writes the files the live site lacks, and only those, to a folder for upload:
// each from this checkout's copy when it has the right hash (scripts/seg-model.mjs put it there), else from its pinned
// upstream, checked by size and SHA-256 either way. A release whose models are all live already needs nothing: it
// fetches nothing and cannot fail because an upstream host is down.
// Usage: node scripts/seg-store.mjs <live listing: JSON [{ n: name, l: bytes }]> <folder to write the missing files to>
//        node scripts/seg-store.mjs --verify <live listing>   exit 1 unless every file the release names is live
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entries } from './seg-model.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
export const PREFIX = 'seg-models/';
const sha = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest('hex');

/** The files a release needs that the store lacks (a name there with another size counts as lacking: it is uploaded
 * again, over the bad copy). @template {{ name: string, bytes: number }} E @param {E[]} want
 * @param {{ n: string, l: number }[]} live @returns {E[]} */
export function missing(want, live) {
  const have = new Map(live.map((x) => [x.n, Number(x.l)]));
  return want.filter((e) => have.get(PREFIX + e.name) !== e.bytes);
}

/** A file's bytes: this checkout's copy if it is the pinned one, else upstream's (which `get` checks).
 * @param {{ file: string, bytes: number, sha256: string, get: () => Promise<Uint8Array> }} e */
async function bytesOf(e) {
  const b = await readFile(join(repo, 'frontend/lab/engine/seg/models', e.file)).catch(() => null);
  if (b && b.length === e.bytes && sha(b) === e.sha256) return new Uint8Array(b);
  const got = await e.get();
  if (got.length !== e.bytes || sha(got) !== e.sha256) throw new Error(`${e.file}: not the pinned file`);
  return got;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const verify = process.argv[2] === '--verify';
  const [listing, dir] = verify ? [process.argv[3], ''] : process.argv.slice(2);
  if (!listing || (!verify && !dir)) throw new Error('usage: node scripts/seg-store.mjs <live.json> <dir> | --verify <live.json>');
  const live = JSON.parse(await readFile(listing, 'utf8'));
  const need = missing(entries(), live);
  if (verify) {
    for (const e of need) console.error(`not in the model store: ${PREFIX}${e.name} (${e.file})`);
    process.exit(need.length ? 1 : 0);
  }
  await mkdir(dir, { recursive: true });
  let total = 0;
  for (const e of need) {
    await writeFile(join(dir, e.name), await bytesOf(e));
    total += e.bytes;
    console.log(`to upload: ${PREFIX}${e.name} (${e.file}, ${e.bytes} bytes, sha256 checked)`);
  }
  console.log(need.length ? `${need.length} model files, ${total} bytes, to upload` : 'the model store has every file this release needs: nothing to fetch or upload');
}
