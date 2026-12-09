// The model store's pruning, by hand only (never run by the deploy or a rollback): lists the files under seg-models/
// that none of the last N releases on main names (each release's own scripts/seg-model.mjs `entries`, read from a
// worktree at that commit, as its stage wrote .deploy/seg-models.json), plus this checkout's. A dry run by default:
// `--delete` removes them (blob soft delete keeps them 7 days). A rollback further back than N releases would then need
// its models uploaded again (scripts/deploy-models.sh from that commit), so keep N above how far back you may roll.
// Needs: `az login` done, AZURE_STORAGE_ACCOUNT (or --live <listing.json>, a listing as deploy-models.sh writes it).
// Usage: node scripts/prune-models.mjs [--releases 10] [--ref origin/main | --commits <sha,sha,…>] [--live listing.json] [--delete]
//   --ref: the branch whose last N releases (first-parent commits) are kept (origin/main by default; fetch it first in a shallow clone)
//   --commits: exactly these commits' releases are kept, in place of --ref and --releases
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const PREFIX = 'seg-models/';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();

/** The store names a commit's release needs (none before the store existed). @param {string} sha */
function namesAt(sha) {
  if (!git('ls-tree', '--name-only', sha, 'scripts/seg-store.mjs')) return [];
  const wt = mkdtempSync(join(tmpdir(), 'prune-'));
  try {
    git('worktree', 'add', '--quiet', '--detach', wt, sha);
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', "const { entries } = await import(process.cwd() + '/scripts/seg-model.mjs'); console.log(JSON.stringify(entries().map((e) => e.name)));"], { cwd: wt, encoding: 'utf8' });
    return JSON.parse(out);
  } finally { try { git('worktree', 'remove', '--force', wt); } catch { rmSync(wt, { recursive: true, force: true }); } }
}

/** What to remove: store names no kept release needs. @param {string[]} live @param {Set<string>} keep */
export const stale = (live, keep) => live.filter((n) => n.startsWith(PREFIX) && !keep.has(n.slice(PREFIX.length)));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const N = Number(arg('--releases', '10')), del = process.argv.includes('--delete');
  if (!Number.isInteger(N) || N < 1) throw new Error('--releases must be a positive integer');
  const account = process.env.AZURE_STORAGE_ACCOUNT || '';
  if ((!arg('--live') || del) && !/^thunderhead[a-z0-9]{0,13}$/.test(account)) throw new Error('set AZURE_STORAGE_ACCOUNT (a thunderhead* account) or pass --live (without --delete)');
  const az = (...a) => execFileSync('az', ['storage', 'blob', ...a, '--account-name', account, '--auth-mode', 'login', '--only-show-errors'], { encoding: 'utf8' });
  const listing = arg('--live') ? readFileSync(arg('--live'), 'utf8') : az('list', '--container-name', '$web', '--prefix', PREFIX, '--num-results', '*', '--query', '[].{n:name,l:properties.contentLength}', '--output', 'json');
  const live = JSON.parse(listing);
  const ref = arg('--ref', 'origin/main'), given = arg('--commits');
  let releases;
  if (given) releases = given.split(',').filter(Boolean);
  else {
    try { git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`); } catch { console.error(`prune-models: no ${ref} in this checkout (a shallow clone?): run git fetch origin main, or pass --ref or --commits`); process.exit(2); }
    releases = git('log', '--first-parent', '-n', String(N), '--format=%H', ref).split('\n').filter(Boolean);
  }
  for (const c of releases) { try { git('rev-parse', '--verify', '--quiet', `${c}^{commit}`); } catch { console.error(`prune-models: no commit ${c} in this checkout`); process.exit(2); } }
  const keep = new Set();
  for (const sha of ['HEAD', ...releases]) for (const n of namesAt(sha)) keep.add(n);
  const gone = stale(live.map((x) => x.n), keep), bytes = gone.reduce((s, n) => s + Number(live.find((x) => x.n === n).l), 0);
  console.log(`the store has ${live.length} files; the last ${releases.length} releases and this checkout name ${keep.size}`);
  for (const n of gone) console.log(`${del ? 'remove' : 'would remove'}: ${n}`);
  console.log(`${gone.length} files, ${bytes} bytes${del ? ' removed' : ' (a dry run: --delete removes them)'}`);
  if (del) for (const n of gone) az('delete', '--container-name', '$web', '--name', n, '--output', 'none');
}
