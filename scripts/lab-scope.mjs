#!/usr/bin/env node
// Whether a branch changes only test pages (frontend/lab/<page>/, frontend/photos/ as the editor's, the engine builds they load, engine/, and
// those pages' own tests), so Test can run the lab checks instead of every suite (docs/engineering/TESTING.md §1, "Lab
// changes"; owner, 2026-11-09). Prints `all`, or `lab` and then the test files to run: the static
// site checks (which read every page, labs included) and each changed page's own tests
// (tests/<page>-lab*.test.mjs, a test naming /lab/<page>/). Any other path, a deleted file, or any
// doubt is `all`.
// Test runs it through scripts/test-scope.mjs, which also narrows doc, Worker and mind changes.
// Usage: node scripts/lab-scope.mjs <base>   (e.g. origin/main; compared from the merge base)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Always run for a lab change: the static checks every page must pass (outside hosts, CSP, imports, credentials). */
export const ALWAYS = ['tests/site.test.mjs'];
/** engine/<folder> builds a lab page's files. */
const ENGINE_PAGE = /** @type {Record<string, string>} */ ({ 'lightcraft-web': 'lightcraft', raw: 'engine' });

/** Files that go with a lab change without being a page's own, and the tests that read them: the table CI deals
 * its parts by. Not the staging (scripts/stage.mjs, scripts/site-config.mjs): it builds every page and the service
 * worker's list, so a change to it runs every suite (audit 2026-11-20). */
export const WITH = /** @type {Record<string, string[]>} */ ({ 'scripts/test-durations.json': ['tests/test-part.test.mjs'] });
/** Lab pages that load another's files. */
const USED_BY = /** @type {Record<string, string[]>} */ ({ engine: ['editor', 'selftest'] });
/** The editor's page moved from /lab/editor/ to /photos/ (docs/design/EDITOR-ARCHITECTURE.md §3.8): it still counts as the lab page `editor`. */
const PHOTOS = /(?<![\w-])(?:frontend)?\/photos\//;
const named = (/** @type {string} */ text) => [...text.matchAll(/\/lab\/([a-z0-9-]+)\//g)].map((m) => m[1]).concat(PHOTOS.test(text) ? ['editor'] : []);

/** The lab pages a list of changed paths touches, or null when any path is outside the labs. A test file that names
 * a lab page is that page's own (a change to the editor comes with its tests: without this, almost none counted as a
 * lab change, and every suite ran for it; owner, 2026-11-14), as are the files in `WITH`.
 * @param {string[]} paths @param {Record<string, string>} [sources] test file → text @returns {Set<string> | null} */
export function labPages(paths, sources = {}) {
  const pages = new Set();
  for (const p of paths) {
    const lab = /^frontend\/lab\/([^/]+)\/./.exec(p)?.[1] ?? (/^frontend\/photos\/./.test(p) ? 'editor' : undefined), engine = /^engine\/([^/]+)\//.exec(p)?.[1];
    if (lab) pages.add(lab);
    else if (engine && ENGINE_PAGE[engine]) pages.add(ENGINE_PAGE[engine]);
    else if (p in WITH) continue;
    else if (/^tests\/[^/]+\.test\.mjs$/.test(p) && named(sources[p] || '').length) for (const page of named(sources[p])) pages.add(page);
    else return null;
  }
  // the editor is made of the engine: what changes the engine is checked by the editor's tests too
  for (const [page, users] of Object.entries(USED_BY)) if (pages.has(page)) for (const u of users) pages.add(u);
  return pages.size ? pages : null;
}

/** The tests for those pages: ALWAYS, every test file that names /lab/<page>/ in its source (or via tests/helpers/), and the tests that read
 * a changed file of `WITH`. @param {Set<string>} pages @param {Record<string, string>} sources file → text @param {string[]} [paths] what changed */
export function labTests(pages, sources, paths = []) {
  const own = Object.entries(sources).filter(([f, text]) => !f.startsWith('tests/helpers/') && [...pages].some((p) => text.includes(`/lab/${p}/`) || (p === 'editor' && PHOTOS.test(text)))).map(([f]) => f);
  return [...new Set([...ALWAYS, ...own, ...paths.flatMap((p) => WITH[p] || [])])].sort();
}

/** An Astra change (owner, 2026-11-18: "get it live if there's no errors pertaining to the Astra side of things.
 * They shouldn't affect each other."): nothing but the film app's own page files, its tests, fixtures and tools.
 * The Worker, the shared contract and the vendored decoders are not among them: a change there runs every suite. */
const ASTRA = [/^frontend\/astra\/./, /^tests\/astra-[^/]+\.test\.mjs$/, /^tests\/fixtures\/astra(\/.|-host\.mjs$)/, /^scripts\/astra\/./];
/** Files that go with an Astra change, and the tests that read them. */
export const WITH_ASTRA = /** @type {Record<string, string[]>} */ ({ ...WITH, 'frontend/whats-new.json': ['tests/news-browser.test.mjs'],
  'frontend/ported.json': ['tests/ported.test.mjs', 'tests/ported-browser.test.mjs'], 'docs/product/apps/ASTRA.md': [] });
/** @param {string[]} paths */
export const astraChange = (paths) => paths.length > 0 && paths.every((p) => ASTRA.some((r) => r.test(p)) || p in WITH_ASTRA);
/** The tests for an Astra change: ALWAYS, Astra's own, every other test that opens or reads /astra/ (the ported pages'
 * records, the service worker's lists, the shell's checks of it), and those that read a changed file of `WITH_ASTRA`.
 * @param {Record<string, string>} sources test file → text @param {string[]} [paths] what changed */
export function astraTests(sources, paths = []) {
  const own = Object.entries(sources).filter(([f, text]) => !f.startsWith('tests/helpers/') && (/^tests\/astra-/.test(f) || text.includes('/astra/'))).map(([f]) => f);
  return [...new Set([...ALWAYS, ...own, ...paths.flatMap((p) => WITH_ASTRA[p] || [])])].sort();
}

/** The verdict for `git diff --name-status` lines: `all`, or `lab` and then the test files to run. A deleted or renamed
 * file could be one another page loads: everything runs. @param {string[]} lines @param {Record<string, string>} [sources]
 * test file → text (read from tests/ when not given) */
export function labVerdict(lines, sources = readSources()) {
  if (!lines.length || !lines.every((l) => /^[AM]\t/.test(l))) return 'all';
  const paths = lines.map((l) => l.slice(2)), pages = labPages(paths, sources);
  if (pages) return `lab ${labTests(pages, sources, paths).join(' ')}`;
  // the same word, since Test only needs the list: an Astra change runs Astra's checks and the static ones
  if (astraChange(paths)) return `lab ${astraTests(sources, paths).join(' ')}`;
  return 'all';
}
function readSources() {
  const helpers = Object.fromEntries(readdirSync(`${ROOT}tests/helpers`).filter((f) => f.endsWith('.mjs')).map((f) => [f, readFileSync(`${ROOT}tests/helpers/${f}`, 'utf8')]));
  const files = readdirSync(`${ROOT}tests`).filter((f) => f.endsWith('.test.mjs')).map((f) => `tests/${f}`);
  return Object.fromEntries(files.filter((f) => !ALWAYS.includes(f)).map((f) => {
    let text = readFileSync(`${ROOT}${f}`, 'utf8');
    for (const [h, ht] of Object.entries(helpers)) if (text.includes(`helpers/${h}`)) text += `\n${ht}`;
    return [f, text];
  }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let out = 'all';
  try {
    const base = process.argv[2] || 'origin/main';
    const git = (/** @type {string[]} */ ...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
    out = labVerdict(git('diff', '--name-status', `${git('merge-base', base, 'HEAD')}..HEAD`).split('\n').filter(Boolean));
  } catch (err) { console.error(`lab-scope: ${err}`); }
  console.log(out);
}
