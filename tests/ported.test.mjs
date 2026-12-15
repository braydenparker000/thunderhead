// The apps that came from the old site (MIGRATION.md §5.1, SECURITY.md §4.4), checked against
// frontend/ported.json: each folder reaches only its recorded hosts, its pages keep their recorded
// CSP, and none touches the new sign-in. Since 2026-11-01 they are our code like any other (AGENTS.md):
// their bytes are no longer checked against the old repository's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEXT, cspOf, filesUnder, hostsIn, undo } from '../scripts/ported.mjs';

const SITE = fileURLToPath(new URL('../frontend/', import.meta.url));
const P = JSON.parse(await readFile(join(SITE, 'ported.json'), 'utf8'));
// `improvement`: a change to a ported app the owner agreed to (ROADMAP P5–P8, P10), with its decisions line.
const KINDS = ['paths', 'route-folder', 'api-address', 'csp', 'data-move', 'improvement'];
/** Apps whose data has moved to the new Worker (SECURITY.md §4.4 rule 4), and the one new-site file
 * each may load: Music in P5, through its own worker; Guitar in P6, its sources with the session;
 * Astra (2026-11-18), its Worker client with the session, to ask for a film's address. */
const MOVED = { 'music/sw.js': ['/th/music/bridge.js'], 'guitar/sources.js': ['/th/ported/session.js'], 'podcasts/sw.js': ['/th/podcasts/bridge.js'], 'assets/error-report.js': ['/th/ported/session.js'],
  'astra/src/addons/worker-api.js': ['/th/ported/session.js'],
  // Signed out, Music's and Podcasts' pages go to the sign-in door (MIGRATION.md §8): they only read whether there is a session.
  'music/src/library/r2.js': ['/th/ported/session.js'], 'music/src/library/access.js': ['/th/ported/session.js'], 'podcasts/app.js': ['/th/ported/session.js'] };
/** Improvements the owner agreed to that load a new-site file of their own (never the session directly;
 * th/senses/send.js reads it to send the owner's app openings, as the reporter's own data move does;
 * th/data/page.js counts the page's bytes on the phone for Settings › Data use; th/music/release.js keeps
 * Music's files for their release, so a second open asks the network for none of them). */
const IMPROVED = {
  'assets/error-report.js': ['/th/senses/send.js', '/th/data/page.js'],
  'music/src/app.js': ['/th/music/dj.js'],
  'music/src/player/player.js': ['/th/music/dj.js', '/th/music/stream/deck.js'],
  // The queue's moves, split from player.js (it imports them), pass over "never" songs as the player does.
  'music/src/player/queue-moves.js': ['/th/music/dj.js'],
  'music/src/list/sources.js': ['/th/music/search.js'],
  // The search worked out ahead in slices (2026-11-26): each song's fields and tiers, taken by sources.js's search.
  'music/src/list/search-prep.js': ['/th/music/search.js'],
  'guitar/reader.js': ['/th/guitar/teacher.js', '/th/guitar/practice.js'],
  // The mind's arrangement in each app's slot (th/ported/arrangement.js), Guitar's intents and its progress's sync.
  'guitar/app.js': ['/th/guitar/intents.js', '/th/ported/arrangement.js', '/th/guitar/progress.js'],
  'astra/src/ui/components.js': ['/th/ported/arrangement.js'],
  'astra/src/main.js': ['/th/astra/open.js'],
  'podcasts/app.js': ['/th/podcasts/progress.js', '/th/ported/arrangement.js'],
  // Downloads (2026-11-26): songs, playlists and albums streamed to the phone's Downloads by Music's worker,
  // each song fetched through the bridge's own answer (th/music/downloads.js, which loads th/music/zip-stream.js and,
  // for the covers embedded in Opus songs, th/music/ogg-cover.js: neither is named by a Music file). And the flight
  // recorder's sender (2026-12-15): the events Music's pages record go from Music's own worker, as from home's.
  'music/sw.js': ['/th/music/release.js', '/th/music/downloads.js', '/th/report/fields.js', '/th/report/send.js'],
  // The player's background-play events kept by the flight recorder (the owner, 2026-12-15: "extensive automatically
  // saving logging"; MUSIC.md §23.6). The recorder reads no session: the worker that sends its events does.
  'music/src/player/report-log.js': ['/th/report/journal.js'],
};
const sha = b => createHash('sha256').update(b).digest('hex');
const listed = async dir => (await filesUnder(join(SITE, dir))).map(f => relative(SITE, f));

async function checkFile(rel, r) {
  const bytes = await readFile(join(SITE, rel));
  assert.equal(sha(bytes), r.sha256, `${rel} changed since ported.json was written (re-run scripts/ported.mjs)`);
  for (const k of r.adjustments) assert.ok(KINDS.includes(k), `${rel}: unknown adjustment ${k}`);
  if (r.adjustments.includes('data-move')) assert.ok(rel in MOVED, `${rel}: a data move only where its app moved`);
  if (r.edits?.length) {
    assert.ok(r.adjustments.length, `${rel}: edits without an adjustment kind`);
    assert.equal(sha(Buffer.from(undo(bytes.toString('utf8'), r.edits), 'utf8')), r.old_sha256, `${rel}: differs from the old file beyond its recorded edits`);
  } else {
    assert.deepEqual(r.adjustments, [], `${rel}: adjustments without edits`);
    assert.equal(r.sha256, r.old_sha256, `${rel}: not byte-equal to the old file`);
  }
}

test('ported.json names the old repo commit and the five apps', () => {
  assert.equal(P.v, 1);
  assert.match(P.old_repo_commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(P.folders).sort(), ['astra', 'guitar', 'media', 'music', 'podcasts']);
  for (const name of Object.keys(P.folders)) assert.ok(existsSync(join(SITE, name, 'index.html')), `${name}/index.html is a real page`);
});

test('every shared old file is loaded by a ported folder, and every listed one exists', () => {
  const wanted = Object.values(P.folders).flatMap(f => f.assets);
  for (const a of wanted) assert.ok(a.endsWith('/') ? Object.keys(P.shared).some(s => s.startsWith(a)) : a in P.shared, `missing shared file ${a}`);
  for (const s of Object.keys(P.shared)) assert.ok(wanted.some(a => a.endsWith('/') ? s.startsWith(a) : a === s), `${s} is loaded by no ported folder`);
});

test('each ported folder reaches only its recorded hosts and keeps its recorded CSP', async () => {
  for (const [name, f] of Object.entries(P.folders)) {
    for (const rel of Object.keys(f.files).filter(r => TEXT.test(r))) {
      const text = await readFile(join(SITE, rel), 'utf8');
      for (const h of hostsIn(text)) assert.ok(f.hosts.includes(h), `${rel} reaches ${h}, not in its ported.json hosts`);
      if (rel.endsWith('.html')) {
        const csp = cspOf(text);
        assert.ok(csp, `${rel} has no meta CSP`);
        assert.equal(csp, f.csp[rel], `${rel}: CSP differs from ported.json`);
        for (const [, h] of csp.matchAll(/https?:\/\/([^\s;]+)/g)) assert.ok(f.hosts.includes(h), `${rel}: CSP host ${h} not in its ported.json hosts`);
      }
    }
  }
  for (const rel of Object.keys(P.shared).filter(r => TEXT.test(r)))
    for (const h of hostsIn(await readFile(join(SITE, rel), 'utf8'))) assert.ok(P.shared_hosts.includes(h), `${rel} reaches ${h}`);
});

test('no ported page touches the new sign-in (SECURITY.md §4.4 rule 3)', async () => {
  // Every file in the ported folders, recorded or written since (a new module may not reach th/ unlisted either).
  const folders = (await Promise.all(Object.keys(P.folders).map(listed))).flat();
  const all = [...new Set([...folders, ...Object.keys(P.shared)])].filter(r => /\.(js|html)$/.test(r));
  for (const rel of all) {
    const text = await readFile(join(SITE, rel), 'utf8');
    const fromTh = [...text.matchAll(/['"]((?:\/|\.\.\/)+th\/[a-z/-]+\.js)['"]/g)].map((m) => m[1]);
    assert.deepEqual(fromTh, [...(MOVED[rel] ?? []), ...(IMPROVED[rel] ?? [])], `${rel} loads from th/`);
    assert.doesNotMatch(text, /thunderhead-api\./, `${rel} names the new API`);
  }
});
