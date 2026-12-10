// Picks the staged files that differ from what is live, so deploy.sh uploads only those.
// Reads the $web listing (name, Content-MD5, content type) that deploy.sh saved, compares each
// staged file's MD5 and content type, and links the changed ones into .deploy/changed/ with the
// same paths. A file with no MD5 on the live side (large uploads) counts as changed.
// With --split, deploy.sh also separates:
//   - deferred release manifests (config.js, lab/offline.json, precache.json, sw.js) uploaded last
//   - content-hashed immutable assets (<changed>-immutable/) for `public, max-age=31536000, immutable`
//   - large files >= 4 MiB (<changed>-large.tsv) uploaded individually with --content-md5 so Azure keeps Content-MD5
// Usage: node scripts/changed.mjs <listing.json> <staged dir> <changed dir> [--split]
import { createHash } from 'node:crypto';
import { link, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative } from 'node:path';
import { CONTENT_TYPES, TAGGED } from './site-config.mjs';

export const DEFERRED_MANIFESTS = new Set(['config.js', 'lab/offline.json', 'precache.json', 'sw.js']);
export const LARGE_BYTES = 4 * 1024 * 1024;
/** Only truly content-hashed paths may carry `immutable` caching. @param {string} path */
export const isImmutable = (path) => TAGGED.test(path) || /^look\/pictures\/.*\.[0-9a-f]{8}\.webp$/.test(path);

/** @param {{ name: string, md5?: string | null, type?: string | null }[]} live
 *  @param {{ path: string, md5: string, type: string, size?: number }[]} staged */
export function changedFiles(live, staged) {
  const byName = new Map(live.map((b) => [b.name, b]));
  return staged.filter((f) => {
    const b = byName.get(f.path);
    return !b || !b.md5 || b.md5 !== f.md5 || b.type !== f.type;
  });
}

async function main(args) {
  const split = args.includes('--split');
  const [listing, from, to] = args.filter((a) => a !== '--split');
  if (!listing || !from || !to) throw new Error('usage: changed.mjs <listing.json> <staged dir> <changed dir> [--split]');
  const live = JSON.parse(await readFile(listing, 'utf8')).map((b) => ({ name: b.n, md5: b.m, type: b.t }));
  const staged = [];
  for (const e of await readdir(from, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name);
    const path = relative(from, full).replaceAll('\\', '/');
    const bytes = await readFile(full);
    const md5 = createHash('md5').update(bytes).digest('base64');
    staged.push({ path, md5, size: bytes.byteLength, type: CONTENT_TYPES[extname(path)], full });
  }
  const changed = changedFiles(live, staged);
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  if (split) {
    const immDir = `${to}-immutable`;
    await rm(immDir, { recursive: true, force: true });
    await mkdir(immDir, { recursive: true });
    const large = [];
    for (const f of changed) {
      if (DEFERRED_MANIFESTS.has(f.path)) continue;
      const imm = isImmutable(f.path);
      if (f.size >= LARGE_BYTES) {
        const cc = imm ? 'public, max-age=31536000, immutable' : 'no-cache';
        large.push(`${f.path}\t${f.type}\t${cc}\t${f.md5}`);
        continue;
      }
      const dest = join(imm ? immDir : to, f.path);
      await mkdir(dirname(dest), { recursive: true });
      await link(f.full, dest);
    }
    await writeFile(`${to}-large.tsv`, large.join('\n') + (large.length ? '\n' : ''));
  } else {
    for (const f of changed) {
      await mkdir(dirname(join(to, f.path)), { recursive: true });
      await link(f.full, join(to, f.path));
    }
  }
  await writeFile(`${to}.txt`, changed.map((f) => f.path).join('\n') + (changed.length ? '\n' : ''));
  console.log(`changed: ${changed.length} of ${staged.length} files`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2));
