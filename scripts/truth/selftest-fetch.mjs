#!/usr/bin/env node
// The phone's self-test reports (frontend/lab/selftest/, docs/engineering/TRUTH.md), read from a session the owner gave
// the account's storage to, as scripts/workshop.mjs reads the workshop: the objects under `selftest/` in the private
// bucket, listed, or fetched into a folder OUTSIDE the repository (the crops are of the owner's photos). It only reads.
//
//   node scripts/truth/selftest-fetch.mjs list
//   node scripts/truth/selftest-fetch.mjs get <id | latest> [/home/user/th-truth/selftest]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { account } from '../workshop.mjs';

const API = 'https://api.cloudflare.com/client/v4', BUCKET = 'thunderhead-private', PREFIX = 'selftest/';
const curl = (/** @type {string[]} */ a) => execFileSync('curl', ['-sSf', '--retry', '4', '--max-time', '300', '-H', 'Authorization: Bearer from-the-session', ...a], { maxBuffer: 64 * 1024 * 1024 });

/** Every report: its day, id and files. @param {string} acct */
function reports(acct) {
  const out = /** @type {Map<string, { id: string, day: string, files: { key: string, name: string, size: number }[] }>} */ (new Map());
  let cursor = '';
  do {
    const page = JSON.parse(curl([`${API}/accounts/${acct}/r2/buckets/${BUCKET}/objects?prefix=${encodeURIComponent(PREFIX)}&per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`]).toString('utf8'));
    for (const o of page.result ?? []) {
      const [day, id, name] = o.key.slice(PREFIX.length).split('/');
      if (!day || !id || !name) continue;
      const r = out.get(id) ?? { id, day, files: [] };
      r.files.push({ key: o.key, name, size: o.size });
      out.set(id, r);
    }
    cursor = page.result_info?.is_truncated ? (page.result_info.cursor ?? '') : '';
  } while (cursor);
  return [...out.values()].sort((a, b) => (a.id < b.id ? 1 : -1));   // (UUIDv7: newest first)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [verb, what, folder = '/home/user/th-truth/selftest'] = process.argv.slice(2), acct = account(), all = reports(acct);
  if (verb === 'list') { for (const r of all) console.log(`${r.id}  ${r.day}  ${r.files.length} files`); if (!all.length) console.log('No self-test reports.'); }
  else if (verb === 'get' && what) {
    const r = what === 'latest' ? all[0] : all.find((x) => x.id === what);
    if (!r) throw new Error(`no report ${what}`);
    if (resolve(folder).startsWith(resolve(new URL('../..', import.meta.url).pathname))) throw new Error('not into the repository: the crops are personal');
    const dir = join(folder, `${r.day}-${r.id}`); mkdirSync(dir, { recursive: true });
    for (const f of r.files) writeFileSync(join(dir, f.name), curl([`${API}/accounts/${acct}/r2/buckets/${BUCKET}/objects/${f.key.split('/').map(encodeURIComponent).join('/')}`]));
    console.log(dir);
  } else { console.error('usage: node scripts/truth/selftest-fetch.mjs list | get <id | latest> [folder]'); process.exit(2); }
}
