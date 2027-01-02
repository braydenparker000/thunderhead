// Copies frontend/ to .deploy/site/, writes config.js, the build into sw.js, precache.json and
// the API host into the pages' CSP (site-config.mjs; WORKER_URL from the repository variable,
// empty until the Worker exists),
// writes .deploy/release.json for the commit (deploy.sh uploads it last), and fails if the
// site breaks a size budget.
// Usage: WORKER_URL=… node scripts/stage.mjs <commit-sha>
import { execFileSync } from 'node:child_process';
import { cp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONTS, needed, present } from './fonts.mjs';
import { entries as segEntries, present as segPresent, presentAsset } from './seg-model.mjs';
import { NETS as SEG_NETS } from '../frontend/lab/engine/seg/nets.js';
import { BEST as SEG_BEST, RUNTIME as SEG_RUNTIME } from '../frontend/lab/engine/seg/best.js';
import { createHash } from 'node:crypto';
import { astraFiles } from './astra/files.mjs';
import { APP_ROUTES, CONTENT_TYPES, configJs, keptLab, labBuildJs, labJson, lookBudgets, precacheJson, precached, stageLook, swJs, withApi } from './site-config.mjs';

const sha = process.argv[2] ?? '';
if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`not a full commit sha: "${sha}"`);

const repo = fileURLToPath(new URL('../', import.meta.url));
const out = join(repo, '.deploy/site');
// The face fetched at build (scripts/fonts.mjs: its licence keeps it out of this public repository).
// A wrong file never ships; a missing one only where it is required (the deploy sets TH_FONTS).
for (const f of FONTS) {
  if (!(await needed(f))) continue;
  const state = await present(f);
  if (state === 'wrong' || (state === 'missing' && process.env.TH_FONTS === 'required')) throw new Error(`${f.file} is ${state}: run node scripts/fonts.mjs`);
  if (state === 'missing') console.warn(`${f.file} is missing (node scripts/fonts.mjs); staging on the fallback face`);
}
// (2026-12-02) The AI mask networks, ONNX Runtime Web and the best quality's networks (scripts/seg-model.mjs, pinned by
// SHA-256) are not part of a release's files: the site serves them from /seg-models/<sha256>.<ext>, a folder the deploy
// only adds to (scripts/deploy-models.sh uploads the ones the live site lacks, before the release goes up; deploy.sh
// never removes one). A local copy is checked all the same, so a wrong file is caught here, and the release's list of
// what it needs (.deploy/seg-models.json) is written for deploy-models.sh and deploy.sh.
for (const n of SEG_NETS) if ((await segPresent(n)) === 'wrong') throw new Error(`${n.file} is wrong: run node scripts/seg-model.mjs`);
for (const a of [...SEG_RUNTIME, ...SEG_BEST.flatMap((n) => n.assets)]) if ((await presentAsset(a)) === 'wrong') throw new Error(`${a.file} is wrong: run node scripts/seg-model.mjs`);
const segStore = segEntries().map(({ name, file, bytes, sha256 }) => ({ name, file, bytes, sha256 }));
await rm(join(repo, '.deploy'), { recursive: true, force: true });
await cp(join(repo, 'frontend'), out, { recursive: true });
// (2026-12-02) The model files' local copies (gitignored) stay out of the release: they are served from the model store.
await rm(join(out, 'lab/engine/seg/models'), { recursive: true, force: true });
await rm(join(out, 'seg-models'), { recursive: true, force: true });
await writeFile(join(repo, '.deploy/seg-models.json'), `${JSON.stringify(segStore, null, 1)}\n`);
// The storage website has no SPA fallback, so each app route gets a real copy of the shell
// (all asset paths are root-absolute, so the copy works from any folder).
// Astra has its own page (frontend/astra/), so it is not stubbed; an existing page is never overwritten.
for (const route of APP_ROUTES) {
  const stub = join(out, route, 'index.html');
  if (!(await stat(stub).catch(() => null))) await cp(join(out, 'index.html'), stub);
}

const api = process.env.WORKER_URL ?? '';
let build = 0;
try { build = Number(execFileSync('git', ['rev-list', '--count', sha], { cwd: repo, encoding: 'utf8' }).trim()) || 0; } catch {}
const repoUrl = process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY}` : '';
// A preview build (.github/workflows/preview.yml) names its branch, shown on the pages' label.
await writeFile(join(out, 'config.js'), configJs({ api, build, commit: sha, repo_url: repoUrl, preview: process.env.TH_PREVIEW ?? '' }));
await writeFile(join(out, 'sw.js'), swJs(await readFile(join(out, 'sw.js'), 'utf8'), build));
await stageLook(out);   // look/ as look/<hash of its files>/, named in ui/theme.js (scripts/look-config.mjs)
// The editor's own label (frontend/lab/engine/build.js): one of its kept files, so it names the code that runs.
await writeFile(join(out, 'lab/engine/build.js'), labBuildJs(await readFile(join(out, 'lab/engine/build.js'), 'utf8'), sha.slice(0, 7)));

// My Media's Drive settings come from the DRIVE_CONFIG_JSON secret (owner ruling 2026-10-28); without
// it the page says the Drive key is not configured, as the unchanged app does.
const drive = process.env.DRIVE_CONFIG_JSON?.trim();
if (drive) {
  let parsed;
  try { parsed = JSON.parse(drive); } catch { throw new Error('DRIVE_CONFIG_JSON is not valid JSON'); }
  if (typeof parsed?.apiKey !== 'string' || typeof parsed?.folderId !== 'string') throw new Error('DRIVE_CONFIG_JSON needs apiKey and folderId');
  await writeFile(join(out, 'assets/drive-config.json'), JSON.stringify(parsed));
}
console.log(`Drive config: ${drive ? 'written' : 'not set'}`);

async function files(dir) {
  const all = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) all.push(...await files(p)); else all.push({ path: p.slice(out.length + 1), size: (await stat(p)).size });
  }
  return all;
}
const list = await files(out);
for (const f of list.filter(f => f.path.endsWith('.html'))) {
  const p = join(out, f.path);
  const html = await readFile(p, 'utf8');
  const next = withApi(html, api, f.path);
  if (next !== html) { await writeFile(p, next); f.size = Buffer.byteLength(next); }
}
// Astra's release (scripts/astra/files.mjs), from the bytes as staged: its name goes in release.json, fetched
// on every visit, and its list of files with their hashes in astra/files.json, fetched only when the name changes.
const astra = await astraFiles(join(out, 'astra'));
const astraList = JSON.stringify(astra);
await writeFile(join(out, 'astra/files.json'), astraList);
list.push({ path: 'astra/files.json', size: Buffer.byteLength(astraList) });
await writeFile(join(repo, '.deploy/release.json'), JSON.stringify({ commit: sha, staged_at: new Date().toISOString(), components: { astra: { tree: astra.tree } } }) + '\n');
// The service worker's list, written last so it holds the final sizes (after the CSP edit), with a hash a file.
const manifest = precacheJson(build, await Promise.all(list.filter(f => precached(f.path)).map(async f => ({ ...f, hash: createHash('sha256').update(await readFile(join(out, f.path))).digest('hex') }))));
await writeFile(join(out, 'precache.json'), manifest);
list.push({ path: 'precache.json', size: Buffer.byteLength(manifest) });
// The editor's own list (kept for use with no signal once it has been opened: sw.js `keepEditor`), with a hash a file.
const labList = labJson(build, await Promise.all(list.filter(f => keptLab(f.path)).map(async f => ({ ...f, hash: createHash('sha256').update(await readFile(join(out, f.path))).digest('hex') }))));
await writeFile(join(out, 'lab/offline.json'), labList);
list.push({ path: 'lab/offline.json', size: Buffer.byteLength(labList) });
const kinds = [...new Set(list.map(f => extname(f.path)))].sort();
const unknown = list.filter(f => !CONTENT_TYPES[extname(f.path)]).map(f => f.path);
if (unknown.length) throw new Error(`no content type for: ${unknown.join(', ')} (add it to CONTENT_TYPES in site-config.mjs)`);
// deploy.sh uploads one kind at a time with this exact type, pages last.
await writeFile(join(repo, '.deploy/types.txt'), kinds.sort((a, b) => (a === '.html') - (b === '.html')).map(k => `${k.slice(1)}\t${CONTENT_TYPES[k]}`).join('\n') + '\n');
console.log(`API: ${api || 'none yet (sign-in stays off)'}, build ${build}`);
const total = list.reduce((n, f) => n + f.size, 0);
const sum = re => list.filter(f => re.test(f.path)).reduce((n, f) => n + f.size, 0);

// The ported apps (P1b) are recorded and checked by size in ported.json instead; their own fonts
// and engines don't count against the shell's budgets (PERFORMANCE.md §2).
const ported = JSON.parse(await readFile(join(out, 'ported.json'), 'utf8'));
const portedRoots = [...Object.keys(ported.folders), 'assets', 'drawercast'];
const shellFile = f => !portedRoots.some(r => f.path.startsWith(r + '/'));
const budgets = [
  ['files', list.length, 2000],
  // (2026-12-09) Dead LightCraft prototype (lab/lightcraft/, 62.2 MB) removed. Less the engine test page's wasm
  // (lab/engine/, its own budget below): loaded only when the editor/engine opens, never with the shell.
  // (2026-11-10) Less Astra's software decoders too (assets/libmedia/, their own budget below): each is fetched
  // only when a film needs that decoder, never with the shell or offline.
  // (2026-11-20) Less Ink and Lamp's daily pictures (look/pictures/): fetched only with that look on, with their own limit (look picture bytes).
  // (2026-12-02) The AI mask networks are not in the release (the model store, /seg-models/: seg model bytes).
  // (2026-12-09) X-Trans V3 Model B weights (lab/engine/nets/xtrans-v3/{f16,f32}/: 2,547,805 + 5,088,669 B) + Winograd
  // runner (net-wino-v3*.js, ~29 KB), keeping Starfish v0.2 intact as fallback: 40,372,348 measured.
  // (2026-12-09) Anvil (Apex V4, lab/engine/nets/apex-v4/{pure_f16,pure_f32,xd_delta_int8}/: 5,059,369 + 10,111,387 +
  // 2,535,009 B + README), keeping V3 and Starfish v0.2 intact as automatic fallbacks: 58,128,083 measured (~872 KB room).
  // Nothing under nets/ is precached; phones cache pure_f16 + xd_delta_int8 (~7.6 MB) in lab/offline.json once Photos opens.
  // (2026-12-18, Evening Chapel overhaul) +93,567 bytes across chapel JS/CSS and attach/show.js exports:
  // 59,011,389 measured (~189 KB room).
  // (2026-12-24, Supercell) +100,000: the runner, store and switch for the network that is to follow Anvil (lab/engine/
  // net-super*.js, 35 KB; its weights are never here but in private storage): 59,203,249 measured, of which 59,164,388 before.
  // (2026-12-25, the room's cooler engine, its walk and the month-books) +200,000: 59,394,175 measured, of which 59,203,249
  // before; nearly all of it the room's code (worlds JS, below).
  // (2026-12-25, the plus's menu) +250,000: 59,699,657, of which 59,446,068 before; 247,216 of it the menu's two pictures (worlds
  // menu, below). Measured without the two licensed fonts, which a clone lacks: 59,613,599, of which 59,360,010 before.
  // (2027-01-01, the look St Paul's) +600,000: 60,029,036 measured, of which 59,727,685 before; nearly all of it the
  // cathedral's own drawing code (pauls bytes, below), loaded only with that look on.
  // (2027-01-02, Photos in the owner's own mix) +100,000: 60,377,014 measured, of which 60,050,835 before; nearly all of it
  // Photos' own screens (editor lab bytes, below).
  ['total bytes', total - sum(/^lab\/engine\/.*\.wasm$/) - sum(/^assets\/libmedia\//) - sum(/^look\/pictures\//), 60_450_000],
  ['home JS bytes', sum(/^(apps\/home|ui)\/.*\.js$/), 120_000],
  // th/ modules the shell loads at boot, and the conversation it loads after the first paint.
  // Task A: measured 72,232 bytes (+133 over the prior limit), including whenResting().
  // (2026-11-02) +204 measured (72,436): motion.js's lift and fade springs for the ring's discs.
  // (2026-11-02) +54 measured (72,490): contract.js's `permit` card class ("You said to ask").
  // (2026-11-02, senses) +8 measured (72,498): contract.js's `habit` fact kind.
  // (2026-11-02) +1,808 measured (74,306): contract.js's verbs, batch 1 (17 more, each with its side
  // and whether it is an app's intent).
  // (2026-11-03, @muse) +104 measured (74,410): api.js's `say` sends the `mention` marker.
  // (2026-11-03, provenance) +11 measured (74,421): contract.js's memory reasons `outside_rule`,
  // `outside_supersede` and `outside_confirm` in place of `session_tainted` and `no_inferred_sensitive`
  // (MEMORY.md §6 M11).
  // (2026-11-03, schedules) +7 measured (74,428): contract.js's `plan` change kind.
  // (2026-11-03, watches) +208 measured (74,636): contract.js's `watch.set` and `watch.cancel` verbs
  // and the `watch` and `prediction` change kinds.
  // (2026-11-04, what lands) +301 measured (74,937): contract.js's `oddsWords` (a card's odds in
  // words) and the cards' odds limits.
  // (2026-11-04, show) +188 measured (75,125): contract.js's `island.show` and `island.clear` verbs.
  // (2026-11-04, settings depth) +577 measured (75,702): motion.js's `buzz()` (Haptics off / full) and
  // Reduced motion on or off from the owner's setting.
  // (2026-11-04, verbs batch 2) +987 measured (76,689): contract.js's seven new verbs, the apps'
  // arrangement kinds and senses, and the law-8 topics.
  // (2026-11-04, the apps' arrangements) +116 measured (76,689 → 76,805): guitar.start_practice in th/contract.js.
  // (2026-11-04, routines) +65 measured (76,805 → 76,870): th/contract.js's `routine` card class and
  // change kind.
  // (2026-11-04, verbs batch 3) +299 measured (76,870 → 77,169): th/contract.js's three new verbs.
  // (2026-11-04, settings second) +1,205 measured (77,169 → 78,374): th/copy.js's `mindName()` (the
  // mind's name wherever the copy says "the mind") and `keepShell()` (the name and the owner's hours
  // kept from home's read of the settings, for the copy and ui/theme.js's Auto).
  // (2026-11-04, Photos) +27 measured (78,374 → 78,401): th/contract.js's Photos built and its change
  // kind, th/session.js forgetting the shelf kept offline at sign-out.
  // (2026-11-11, the owner's second batch of settings) +1,910 measured (78,401 → 80,311): th/pref.js
  // (the phone's settings read where they are used, and the 12-hour clock), the springs' feel in
  // th/motion.js, a prerendered page holding its senses (th/senses is counted elsewhere).
  // (2026-11-14) +568 measured (80,311 → 80,879): th/update.js reloads at its next safe moment when another
  // page applied a release (the editor's pages do as they open, lab/engine/fresh.js: a phone that went straight
  // to them ran the release before's code for days).
  // (2026-11-25) +162 measured (96,868 → 97,030): th/session.js keeps Music's catalogue at a sign-out.
  // (2026-12-10, foundation reset PR 8) +941 measured (96,876 → 97,817): th/session.js race-free sign-out order
  // (static wipeAstra import, isolated try blocks, wiping() handle) and th/client.js draining in-flight wipes before
  // redirecting to /signin/ and setting leaving=true in signOutHere().
  // (2026-12-15, the owner: "Just do all your fixes" for music in the background) +5,602 measured (97,817 → 103,419):
  // th/update.js no longer reloads over a song an app's frame could play on (held(): Music's state, its decks, a song
  // paused under 10 minutes, RESUMABLE_IDLE_MS in th/update-rules.js), names the frames a reload dropped for the next
  // page to make again (REWARM_KEY), and tells home's flight recorder what it waited for and did (waitReasons).
  ['shell th JS bytes', sum(/^th\/[^/]+\.js$/), 103_500], // (2026-12-10) raised 97,500 → 98,000 (measured 97,817) for race-free sign-out wipe drain
  // Replies render rich text (th/chat/rich.js, 2026-10-30), which took over the menu's prose.js;
  // then follow-ups, the time over a turn, folded long replies and the tap for a reply's actions;
  // then (2026-10-30) sending a message's files and drawing a message's attachments.
  // (2026-10-31) + the reply blocks (th/chat/blocks.js), which were the Board reader's: the
  // Briefing's budget fell by more when the Board was cut.
  // (2026-10-31, the look round) + words that fade up, the sent message's lift, the mic's memo and
  // keeping a message sent while today failed to load; the fonts fell by 105 KB the same day.
  // (2026-10-31, later) + the status chip, the mind's lines as cards and the catch-up line after
  // quiet, in place of the voice line (HOME.md §2).
  // (2026-11-01) + off the record: its conversation shown in place of today's, its outbox, no cache.
  // (2026-11-02, night chat) 97,000 → 107,500: the working card (th/chat/working.js, 7,100 bytes;
  // its logic in model.js) and a reply's choice, less the reply slot's thinking words and Stop:
  // measured 107,441 bytes, 10,560 over main's 96,881.
  // (2026-11-02, senses) +430 measured (107,871): each home line's ledger row on its card and a
  // chip's app (for `line.seen` and `reply.open_chip`), and the Memory page's Habits group.
  // (2026-11-03, @muse) +792 measured (108,663): an "@muse" marked and sent from the outbox, its
  // hint and length check (index.js), never waited on as the mind's (model.js), and Muse's done
  // line drawn as plain words (view.js).
  // (2026-11-03, provenance) +304 measured (108,967): the Memory registry's "Learned from outside"
  // shelf and its `whose` ("From outside" for an outside fact taken for the owner's words).
  // (2026-11-03, schedules) +2,726 measured (111,693): a plan's line on home with its Undo (today's
  // plans from the ledger, read so a failure never holds the chat; their cards, the undo call and
  // its words, and their cache).
  // (2026-11-04) +77 measured (111,770): the chat listens for offline before its first sync.
  // (2026-11-04, show) +3,826 measured (115,596): "How I got this" under a reply (th/chat/using.js,
  // the chips moved out of working.js and shared with the fold; a file, a day and a search chip)
  // and the island line's two executors (registry/verbs.js).
  // (2026-11-04, settings depth) +579 measured (116,175): registry/apps.js's `ringApps()`, the ring in
  // the owner's order with Photos last.
  // (2026-11-04, verbs batch 2) +251 measured (116,426): registry/surfaces.js keeps the apps'
  // arrangement kinds off home.
  // (2026-11-04, settings second) +73 measured (116,426 → 116,499): the chat keeps the shell's
  // settings from its read and says the mind's name when Stop can't reach it.
  // (2026-11-11, settings) +53 measured (116,499 → 116,552): Fold long replies and Reply reveal are read.
  // (2026-11-11, back to home) +457 measured (116,552 → 117,009): the live socket is let go as home is
  // left and taken up again when home is shown from the back/forward cache.
  // (2026-11-11, Photos is the new editor) +763 measured (117,009 → 117,772): `landing()` in
  // th/registry/apps.js, the one rule for where Photos' front page lands.
  // (2026-11-24) +4,145 measured (121,179 → 125,324): a reply's code block (th/chat/code.js: its box, Copy
  // and the fallbacks) and the fence parser's CommonMark cases.
  // (2026-11-25) +2,485 measured (125,324 → 127,809): a pick in a reply, its Play button (th/chat/pick.js).
  // (2026-12-10, foundation reset PR 8) +583 measured (128,213 → 128,796): live.js PONG_MS dead-socket watchdog.
  // (2026-12-15) The chat says what it shows after each paint (`th:chat`, current.shown) for the look's book: +223
  // measured, on main's 132,198 (132,421).
  // (2026-12-19, Book of Hours chat parity) +966 measured (132,421 → 133,387): expose current.work, current.why,
  // current.status, and current.ops on th/chat/index.js so the Book of Hours reuses normal chat's exact actions.
  ['chat JS bytes', sum(/^th\/(chat|registry)\/.*\.js$/), 134_000], // (2026-12-11) why a reply is late under the waiting message, the working card's 3 minutes, Muse's attachments, a playlist verb keyed on its job: +4,067 measured (128,038 → 132,105). Earlier: (2026-11-22) the mind's voice-page card: its button into Settings (2026-12-02, the editor moves to /photos/) +229 measured (127,809 → 128,038): landing() and deepLink() map the old /lab/editor/ links.
  // A reply's actions and Find in today, loaded on the first tap or pull.
  ['reply tools JS bytes', sum(/^th\/reply\/.*\.js$/), 12_000],
  // The phone's own commands (th/commands, loaded once the chat starts) and dictation (th/dictate:
  // the mic's wiring with the chat, the recorder on the first press of the mic), 2026-10-31.
  // (2026-11-01) + "off the record" and "back on the record".
  // (2026-11-11, settings) +227 measured (21,000 → 21,227): the Dictation language goes with each piece.
  // (2026-12-19, Book of Hours dictation) +7 measured (21,264 → 21,271): export hear() from th/dictate/mic.js.
  ['commands and dictation JS bytes', sum(/^th\/(commands|dictate)\/.*\.js$/), 21_300], // (2026-12-11) @muse words up to 4,000: +3 measured (21,261 → 21,264)
  // Apps as layers inside home and the island (th/island, loaded when Music or Podcasts opens), 2026-11-01;
  // 24 KB with the sleep timer on it and room for Guitar's.
  // Task C: +8,120 measured bytes (22,958 → 31,078) for one capsule, readiness and retained frames.
  // Podcasts' way home (2026-11-02): +1,778 measured bytes (31,078 → 32,856) for touch swipes and in-app home links.
  // The capsule's details (2026-11-02): +7,411 measured bytes (32,856 → 40,267) for the shared artwork, its
  // off-thread decode and fallback, long titles, the pulse, the times, glyph and Podcasts' skip controls.
  // The mind's line (2026-11-04): +1,681 measured bytes (41,309 → 42,990), line.js and its place in the capsule.
  // (2026-11-04, settings depth): +155 measured bytes (42,990 → 43,145), Island off declines the layer.
  // (2026-11-11, settings) +827 measured (43,145 → 43,972): Long titles, Expanded controls, Alerts, the
  // Sleep timer's minutes and Swipe to skip are read where they are used.
  // (2026-11-19, the owner: "let's make the island premium and feel more like the apple dynamic island") +8,185
  // measured (43,972 → 52,157), under the 8 KB allowed for it: one continuous-corner surface for capsule, card and
  // app (shape.js), touch that follows the finger (hand.js), the song's slide, loaded when the island first appears.
  // (2026-11-19) +44 measured: the drag-down reads the finger from the app's own pixels and its zoom, not screenY.
  // (2026-11-25) +168 measured (58,207 → 58,375): home warms Podcasts only, Music loads when opened (WARMED).
  // (2026-11-26) +123 measured (58,375 → 58,498): Music's pull down starts only in its mini player's box (miniBox).
  // (2026-12-15, the owner: "Just do all your fixes" for music in the background) +5,052 measured (58,498 → 63,550):
  // Music counts as playing between two songs (sounding: one sound at a time, the island's own state), Previous as
  // Music's own, a chip's, search's or a tile's place in Music opened in its layer (openLink, a hash only), the frames
  // made again after an update and on a return from the back/forward cache, and what it did told to the recorder.
  // (2026-12-15, the owner: Music and Podcasts "going to the old island still" in Evening Chapel) +114 measured
  // (63,550 → 63,664): a look may give the island's place for an app to grow from and go back into (st.at).
  ['island JS bytes', sum(/^th\/island\/.*\.js$/), 63_664],
  // Off the record (th/record, 2026-11-01): starting and ending one, home's view of it, its marker.
  ['off the record JS bytes', sum(/^th\/record\/.*\.js$/), 4_500],
  // The + sheet (2026-10-30): pickers, the bar's tray, the voice memo strip, Remind me, uploads
  // and attachments in the conversation, loaded when the sheet opens or a message has files.
  // (2026-11-01) + Off the record in the sheet.
  // (2026-11-04, show) +56 measured (36,256): show.js's `save`, shared with a reply's file chip.
  // (2026-12-18) +59 measured (36,646 → 36,705): export bytesOf, itemOf, pictureOf and openPhoto from show.js for the Book of Hours.
  ['attach JS bytes', sum(/^th\/attach\/.*\.js$/), 36_705],
  // What's new after an update (th/news, loaded after the first paint), 2026-11-01.
  ['news JS bytes', sum(/^th\/news\/.*\.js$/), 6_000],
  // The menu's conversations and search, loaded when the menu first opens.
  // (2026-10-31) + a held card's Continue, Rename and Pin (actions.js), Settings by name in search.
  // (2026-11-01) + Delete with its sheet and Now's hold, the off-the-record tag, Recently deleted by name.
  // (2026-11-03, @muse) 65,000 → 70,205 measured (+6,071 over main's 64,134): the Tasks group and
  // its sheet (tasks.js, 5,640) and their place in the menu (menu.js, +431).
  // (2026-11-04, verbs batch 2) +111 measured (70,316): a row's topic (thread.file) before its summary.
  // (2026-11-14) +239 measured (70,555): an old chat stays at its end when the card's height comes late
  // (convos/past.js; it ended a card's height short on a slow phone).
  // (2026-12-25) +834 measured (71,389): a conversation deleted here is out of the list this phone keeps, one off the record
  // never comes into it, a list read while something changed is read again, and the room hears of it (convos/data.js). What
  // reads the month-books themselves is the room's (worlds/months.js).
  ['menu JS bytes', sum(/^th\/convos\/.*\.js$/), 71_389],
  // The Briefing page, loaded after the first paint.
  // + skeletons, pull to refresh and the owner's arrangement of the tiles (2026-10-30).
  // (2026-11-02) 20,000 → 24,000: + Due and its sheet (due.js, loaded on tap), Holidays, the day's
  // line, tomorrow on the weather tile and the night line: 19,199 → 23,588 bytes.
  // (2026-11-03) 24,000 → 25,028: + the Today tile from the owner's calendars (page.js), measured
  // 23,588 → 25,028 bytes.
  // (2026-11-04, the report card) 25,028 → 28,700: + the night's report tile, its lines and Undo
  // (report.js, 3,600 bytes), measured.
  // (2026-11-04, settings depth) 28,700 → 28,722 measured: the hold's tap back follows Haptics.
  // (2026-12-15) +843 measured (33,809 → 34,652): a tile's place in Music or Podcasts opens in its layer over the
  // Briefing, so what plays in the island plays on (openTile).
  ['briefing JS bytes', sum(/^th\/briefing\/.*\.js$/), 34_652], // (2026-11-22) the report tile shows the morning note
  // (2026-10-31) + the menu as a page with day cards, the ring's layers, the docked card, the pinned
  // line and time chip, the Briefing's hero and the 44 px hit areas.
  // (2026-11-02, T1a) 68,000 → 76,000: every motion and type value now goes through a token
  // (`var(--fs-small)/var(--lh-body)` in place of `13px/1.4`), which costs 6,929 bytes raw and
  // 1,253 bytes gzipped against 5f7cdd9. The site is served uncompressed (ARCHITECTURE.md §5, the
  // brotli proposal); when compressed uploads land, this budget moves to compressed bytes.
  ['settings CSS bytes', sum(/^apps\/settings\/.*\.css$/), 11_484], // Task B: never exceed the measured pre-redesign CSS.
  // (2026-11-02, night chat) 76,000 → 77,400: the working card and the line under the ask bar, less
  // the thinking words' shimmer (chat.css 12,025 → 14,807, +2,782 over main's 74,591): measured
  // 77,373 bytes.
  // (2026-11-02, shell feel) → 79,237 measured: the menu's and Settings' opaque fill and frost layers,
  // the ring's face, lift and name layers (+1,864 bytes net of comments trimmed in home.css).
  // (2026-11-03, schedules) +16 measured (79,253): a plan line's Undo shares Retry's look (chat.css).
  // (2026-11-04, the report card) +970 measured (80,223): the report tile's head, lines and Undo (home.css).
  // (2026-11-04, show) +882 measured (81,105): "How I got this" under a reply (chat.css).
  // (2026-11-04, settings depth) +2,658 measured (81,105 → 83,763): tokens.css follows the owner's
  // appearance (accent, glass, corners, ring size, reduced motion), compact turns, the mic off, the bar.
  // (2026-11-11, settings) +2,324 measured (83,763 → 86,087): ui/prefs.css, one rule for each of the
  // owner's drawing settings (22 attributes), inert while none is set.
  // (2026-11-24) +1,297 measured (86,192 → 87,489): the code block's box, head and Copy button.
  // (2026-11-25) +1,111 measured (87,489 → 88,600): a pick's Play button and its line in a reply (chat.css).
  ['home CSS bytes', sum(/^(apps\/home|ui)\/.*\.css$/), 88_600],
  // Styles home loads just after its first paint (th/reply/tools.css, th/attach/attach.css).
  // (2026-11-02) + the island capsule's details: +1,003 measured bytes of th/island/island.css (4,816 → 5,819).
  // (2026-11-04) + the mind's line in the capsule: +470 measured bytes of island.css (21,003 → 21,473).
  // (2026-11-04) + the apps' arrangement card, th/ported/arrangement.css (loaded by the apps, not home): +2,991 measured (21,485 → 24,476).
  ['later CSS bytes', sum(/^th\/.*\.css$/), 24_476],
  // One face since 2026-10-31: Switzer, variable 100–900 (43.2 KB, the official file, never subset:
  // its licence forbids changing it; Quicksand was 28.2 KB, Fraunces and Inter 133 KB).
  // (2026-11-09) The editor test page (photos/) carries its own Inter, as designed (docs/design/EDITOR.md):
  // loaded only by that page, never with the shell, so it has its own budget below. (2026-11-20) Less look/ too: Ink and Lamp's faces load only with it on (look font bytes).
  // (2026-12-22) Less worlds/ too: the faces of Worlds Without Number load only with that look on (worlds font bytes).
  ['shell font bytes', list.filter(f => shellFile(f) && !/^(photos|look|worlds)\//.test(f.path) && /\.woff2$/.test(f.path)).reduce((n, f) => n + f.size, 0), 92_000],   // (2026-12-01) Switzer 43,220 and Photos' Satoshi 42,588
  // (2026-12-09, PR 5 Photos showstoppers, persistence & isolated background export) 2,110,077 measured (~15 KB room):
  // isolated background export + per-group OPFS bands + batch crop sizing + IDB close (app/save.js, ui/export/deps.js,
  // ui/export/runner.js), atomic writeAll + pagehide/visibilitychange flush + Process 2->3 history migration + real shot
  // WB Match + OPFS path locking & RAF header validation + async host mount race & deferred bitmap close (app/doc/*,
  // app/store.js, app/router.js, ui/shell/host.js, ui/library/*, ui/settings/storage.js), and gesture/drafting/session/
  // viewer/tool/layer photo-switch guards & error recovery (app/pace.js, app/session.js,
  // ui/viewer/*, ui/editor/*, ui/tools/*, ui/layers/*).
  ['editor lab bytes', sum(/^photos\//), 2_460_000],   // (2027-01-02, Photos in the owner's own mix) 2,445,756 measured, from 2,127,966: the film rolls' picture 63,380 (ui/looks/roll.webp), our own lettering, a sign for every control, a room for each tool (levels, the shift grid, the wheel's rim, black and white's glasses), finding a tool, dragging on the photo and upright.   // (2026-12-10) +8,000: a graphics reset noted and waited out instead of the photo opened again (app/session.js, app/reset.js), the backdrop read back at rest (viewer/graph-draw.js), kept copies bounded by room (app/copy-kept.js), the self-test's frame (boot.js, session/graph.js); 2,126,401 measured.   // (2026-12-02, colour side) +30,000: app/hdr.js (Ultra HDR, 10,921), viewer/swipe.js (6,581), tools/bw-auto.js (4,247), ~8 KB of B&W, Brightness, Auto mask, Starfish-at and export.hdr controls.   // (2026-12-02, wave 3 phase 1) 1,862,901 measured with the old layout gone (its boards, dc.js, legacy.css, the compare page, the old per-tool pages and Inter: 46 files, about 1.04 MB of source), about 8 % of room; (2026-12-01) raised to 3,100,000 while the old boards and the new screens both shipped //   // (2026-12-02, wave 1) 2,591,885 measured with every wave-1 package in the tree, 28 KB of room: WP6's shell (app/router.js, app/settings.js, ui/shell, ui/motion, ui/settings, the tokens: about 175 KB, its settings catalogue and screen most of it), the rest the other packages' new modules as they stand (app/doc, ui/library, ui/editor, ui/controls, ui/layers, ...), to be lowered as wave 3 deletes the old boards; (2026-11-30, wave 0) +25,227 measured (1,597,792 with the zoom fix's files as they stand): the rebuild's foundations (docs/design/EDITOR-ARCHITECTURE.md §7.1): IndexedDB opened in one place (app/db.js), the event bus (app/bus.js), the base path (app/where.js), the edit document's types (app/doc/types.js), the editor tokens and each package's CSS file (ui/**, legacy.css), each board's template registered from its own module (boards/*.js, index.html now the skeleton), with 28 KB of room for the zoom fix under way; (2026-11-30) 1,568,805 measured, with 6 KB of room for the quality pass under way: the old Photos app's preset reader moved in (app/xmp-read.js, 9 KB: it was counted under apps/photos/ before), drafts while a finger is down (app/pace.js), the photo opened again from its kept copy (app/copy-kept.js, session.js), the decoder's watchdog, queue and rest (app/decoder.js), the dial's knurl moved by a transform and no blur over the photo while drafting (index.html, editor.css), the Drive backup gone (app/backup.js); (2026-11-27) +5,522 measured: streaming RAF import & singleton IDB (app/store.js), seamless Starfish zoom overlap & view release (app/zoom-fine.js, zoom.js, save.js), GPU histogram & draft drag wiring (app/scope.js, session.js, boards/DialPlate.js, CurveOverlay.js), cached Barrel height & multi-touch pointerId guards (boards/Barrel.js, MaskPlate.js, HealPlate.js, CropPlate.js, EditPlate.js), empirical HDR bracket stacking (app/stack.js); (2026-11-27) +1,006 measured: balanced Starfish zoom tiling (app/zoom-fine.js), cached gesture rect & opaque mini-map (app/zoom.js), GPU-rotated ToolDial knurl (boards/ToolDial.js), deferred WB scan (boards/EditPlate.js), Ultra 4× ETA normalization (app/save.js, app/eta.js); (2026-11-27) +2,497 measured: capped Starfish zoom VRAM & center-outward tiling + cooldown badge guard (app/zoom-fine.js, app/zoom.js), legacy export preset migration (app/save.js); (2026-11-27) +768 measured: Capture One Luma curve pill (boards/CurveOverlay.js, EditPlate.js, app/adjust.js), Export Ultra 4× TTA toggle (boards/ExportPlate.js, app/save.js), lazy clipping PNG (app/scope.js, boards/ViewTools.js), and bitmap close (app/session.js); (2026-11-18) +1,861 measured: dc.js matching each node to the template node it came from, a click as the panel slides landing it (boards/Barrel.js); (2026-11-18) +3,255 measured: the panel's slide rebuilt, copies of it in a window cut to its place, the photo's room held to the fraction, one swipe-taker a panel, a swipe and a turn of the tool dial reported (boards/Barrel.js, ToolDial.js, app/zoom.js), the row's rise and the old tools bar's keyframes gone (editor.css); (2026-11-18) -1,006 measured: the panel's flat slide and the dial slid straight, for the barrel and the swing round the corner; (2026-11-18) +3,074 measured: the panel's barrel (boards/Barrel.js, a section chosen from its list rolled to) and the tool dial (boards/ToolDial.js) for the drum, the tools key and its dock; // (2026-11-17) +382 measured: the copy's steps heard and recorded (app/timings.js), Starfish waiting its day (app/zoom-fine.js); // (2026-11-17) +1,658 measured: the editor's timings to the flight recorder, its heavy jobs begun and ended, the compare page's verdicts (app/timings.js, compare/controls.js: th/report/); // (2026-11-17) +6,887 measured: after a reset the photo opened again with nothing left off, what was being made blamed and gentler (app/reset.js), Starfish's view in its own file with its gentle pieces (app/zoom-fine.js), the full detail waiting for the dial to rest (app/zoom.js, boards/DialPlate.js); // (2026-11-16) +8,760 measured: the editor safe on a small phone: no crash loop and a light open (app/session.js), the copy kept for the next open (app/copy-kept.js), the zoom's bands, tiles kept for a pan back and the badge's note (app/zoom.js, zoom-tiles.js, zoom-note.js), the starting values on their own (app/values.js), the zoom's rest told to the tests, the name sheet over the boards (app/name-sheet.js); (2026-11-16) +5,272 measured: the fitted photo's full resolution drawn at rest (app/zoom.js), Display P3 on screen (app/session.js), the export's CPU parts said (boards/ExportPlate.js, app/save.js), what ran in a gesture's worst gap (app/moved.js, dc.js), the photo gliding by its transform (app/flip.js); (2026-11-16) +30 measured: a photo opening waits for a frame begun while its first picture was read (app/session.js); (2026-11-16) +131 measured: a zoomed edit's fitted photo drawn once the engine is free (app/session.js); (2026-11-16) +2,834 measured: the photo at the screen's own pixels when fitted (app/session.js, app/zoom.js), the photo gliding to any board's window, zoom's layers fading in and crisp from 200 % (editor.css), headers on one line, the curve's readout, a focus ring, the white balance menu shutting under the dock, Heal's size; (2026-11-16) +7,177 measured: the audit's fixes: small Library tiles (app/store.js, boards/LibraryPlate.js), the editor's own name sheet (app/name-sheet.js), a zoomed edit drawing the view alone (app/session.js, app/zoom.js), Auto level, before with its crop, the decoder let go after a failed decode, less motion; (2026-11-16) +1,156 measured: the dial stays where the finger left it, its keys step every control (boards/DialPlate.js); (2026-11-14) +6 measured: a Display P3 export's Exif is told so (app/save.js); (2026-11-14) +2,011 measured: a pack as one card on the Looks strip, walked by its groups (boards/LooksPlate.js); (2026-11-14) +6,562 measured: a pack of looks as one .zip, none kept twice, a pack deleted whole (app/pack.js, app/looks.js, boards/LooksPlate.js); (2026-11-14) +899 measured: an export's Color space, Display P3 (app/save.js, boards/ExportPlate.js); (2026-11-14) +642 measured: how the page kept up while the dial was turned (boards/DialPlate.js, app/moved.js); (2026-11-14) +3,555 measured: full-size views made a part at a time and left for a touch (app/zoom.js), and how each gesture went (app/moved.js, 1.9 KB); (2026-11-14) +399 measured: boot.js has the pictures checked on the phone once for each release (lab/engine/checked.js); (2026-11-14) +396 measured: boot.js takes a new release as the editor opens (lab/engine/fresh.js); (2026-11-12) +40,000: the compare page (photos/compare/, 39 KB measured); (2026-11-12) +14,755 measured: the editor's UI faults fixed (app/shown.js, app/told.js, empty and opening states, touch room, row fades); (2026-11-12) +77,245 measured (1,431,902): the Weekly Fuji recipes (their list, 77 KB for 394 recipes, read only when the card is opened; its mapping and card); (2026-11-12) +218 measured (1,432,218): the network's first view is timed, and the setting is passed to the engine so it compiles behind the photo; (2026-11-12) +2,115 measured (1,434,333): an export can be cancelled (the Export board's Cancel key, save.js); (2026-11-12) +9,923 measured (1,444,256): ticks under the finger, a zoomed photo's fling, two and three fingers tapped to undo and redo (app/haptic.js, fling.js, taps.js); (2026-11-13) +1,000 measured (1,445,256): Chrome, Chrome blue and Grain size on the Edit board, and the recipes laid on them; (2026-11-13) +8,845 measured (1,454,101): the edit's own picture kept and shown first when a photo is opened again (app/kept-view.js, store.js), and Export many's Cancel key; (2026-11-13) +1,784 measured (1,455,885): Auto white balance, and Auto saying what it changed; (2026-11-13) +11,771 measured (1,467,656): from the owner's phone: an export's estimate and time left (app/eta.js), BEST AGAIN, the note each export carries (app/export-note.js), the recipes' NR and grain; (2026-11-13) +468 measured (1,468,124): an export by the network times its passes apart once a week (app/save.js); (2026-11-13) +4,410 measured (1,472,534): an export's bands kept so one that stops carries on (app/export-kept.js), and what the board says of it; (2026-11-13) +222 measured (1,472,756): the timings carry the network's passes each way (app/save.js); (2026-11-13) +37 measured (1,472,793): a shot's film simulation is found by family (app/session.js); (2026-11-13) +66 measured (1,472,859): an edit made before the RAF's own push was read keeps its brightness (app/session.js); (2026-11-13) +91 measured (1,472,950): a recipe's Weak Color Chrome is 60, fitted, and says why (app/recipe-map.js); (2026-11-14) +66 measured (1,473,016): an export's timings say what the network was given, of the photo (app/save.js)
  // (2026-12-25) 3,000,000 to 3,150,000: 3,108,123 measured, the growth all the room's code (its own budget, below).
  // (2027-01-01) 3,150,000 to 3,600,000: 3,448,863 measured, of which 3,148,918 before; the growth is the look St Paul's
  // (pauls bytes, below), so that the church opens without a signal and is never half of one release and half of another.
  ['precache bytes', list.filter((f) => precached(f.path)).reduce((n, f) => n + f.size, 0), 3_600_000],
  // (2026-11-04, Photos) 30,000 → 30,722 measured: star, star-fill, flag and prohibit for rating and culling.
  // (2026-11-04, Photos' editor) +2,000 measured (32,722): sun, triangle, magic-wand and circle-half.
  // (2026-11-05, Photos: the shelf's stacks and culling, then Looks) 36,043 measured: heart, heart-fill, swatches.
  ['icon sprite bytes', sum(/^ui\/icons\.svg$/), 38_400],   // (2026-12-02) five icons the viewer's compare and menus use (eye, rows, swap, caret-down, x-circle)
  // (2026-11-09) The new engine's test page (lab/engine/): rawler in wasm, loaded only by that page.
  // (2026-11-09) Two builds of the RAW stage: pkg/ (one thread) and pkg-threads/ (a rayon pool, on the isolated page).
  // (2026-11-30) The decoder rebuilt and pinned (scripts/engine-raw-build.mjs): 8,386,674 measured for both builds, so the
  // limit falls from 11,500,000 to just above it.
  // (2026-12-02) The AI mask networks (lab/engine/seg/models/): U²-Netp 4,574,861 and DeepLabV3+ EdgeTPU 3,934,592, measured.
  // Outside the precache and the editor's kept list (site-config.mjs `segModel`): fetched once, when first asked for.
  // (2026-12-02, AI masks at reference level) The high quality's two added: IS-Net as half floats 90,611,926 and MediaPipe's
  // multiclass selfie network 16,371,837, measured: 115,493,216 in all. A phone downloads only the quality its owner picks.
  // (2026-12-02, best quality) ONNX Runtime Web 1.31.1 (28,871,937) and the best quality's networks: BiRefNet 489,666,272,
  // SAM 2.1 Small 92,289,100, face parsing 340,316,611, RF-DETR 55,235,811, LaMa 208,044,816, measured: 1,214,424,547,
  // with the standard and high 115,493,216 and the high sky network (skyseg as half floats) 88,034,839: 1,417,952,602 in
  // all. Raised to it, honestly: none is precached; each is fetched only when its owner downloads it in Settings › Storage.
  // (2026-12-02, deploy safety) Counted from the release's list of model files (.deploy/seg-models.json), which the
  // model store serves (/seg-models/), not from the release's own files: none of them is in it.
  // (2026-12-02, the phone's BiRefNet and the irises) BiRefNet general at 512 (473,498,113) and MediaPipe's face landmarks
  // (2,553,590): 1,894,004,305 in all, measured. None is precached; the store keeps each once.
  ['seg model bytes', segStore.reduce((a, e) => a + e.bytes, 0), 1_894_100_000],
  ['seg model files in the release', sum(/^(lab\/engine\/seg\/models|seg-models)\//), 0],
  // (2026-12-02) The AI masks' runner (lab/engine/seg/*.js: parsers, CPU and WebGPU kernels, worker, sheet), 80 KB measured, 10 KB of room.
  // (2026-12-02, later) Two qualities, half weights, the patch attention and people's parts, Background, masks made again: 120 KB measured.
  // (2026-12-02, best quality) ONNX Runtime's sessions, the best networks' asking and answers, Remove: 150 KB measured.
  // (2026-12-02, Remove at full size and a run's time limit) detail.js (the detail put back at full size), the store's
  // addresses, one network resident at a time, the watchdog and large files kept in pieces: 177,539 measured, 8 KB of room.
  // (2026-12-08, Photos Part 4) f16 bias flag (gpu.js), consumer-checked Relu folding (onnx.js), ORT tensor disposal
  // (ortrun.js), job serialization (worker.js), crop clamp + BiRefNet release-in-finally + strided LaMa scan (bestrun.js):
  // 186,323 measured, ~3.6 KB of room.
  // (2026-12-09, PR 4 AI seg memory & session hygiene) Always release ORT sessions in finally (bestrun.js), evict stale
  // sessions & revoke Blob URLs (ortrun.js), terminate crashed worker + transfer SAM embeddings + shrink graph GPU budget
  // before heavy seg runs (index.js), dispose worker runners/device on config reset (worker.js), pre-allocate model read
  // buffers (files.js), guard async raster load against photo switch (rasters.js), and Biome 120-char formatting:
  // 192,766 measured, ~3.2 KB of room.
  // (2026-12-10) +2,000: rasters-worker.js (a mask's PNG encoded and decoded off the main thread); 196,564 measured.
  ['seg code bytes', sum(/^lab\/engine\/seg\/[^/]+\.js$/), 198_000],
  ['engine lab wasm bytes', sum(/^lab\/engine\/.*\.wasm$/), 8_450_000],
  // (2026-11-10) libmedia as shipped: the player's chunks and 25 decoder builds, measured. Eleven were added that
  // day (MPEG-1/2, MPEG-4 ASP, MS-MPEG4, WMV, WMA, Motion JPEG, Theora, H.263, Speex, ADPCM, VVC): 7,055,442 bytes.
  // (2026-11-16) Three one-expression patches to the readers (H.264 in AVI, H.263 in 3GP, WMA in MKV) and their note in
  // licenses/libmedia-modifications.txt: 1,905 bytes more, measured.
  ['astra software decoder bytes', sum(/^assets\/libmedia\//), 18_982_396],
  ...lookBudgets(list),   // Ink and Lamp's folder, each part as measured (scripts/look-config.mjs)
  // (2026-12-22) The look Worlds Without Number (worlds/), in the place of Evening Chapel (chapel/, gone): loaded only on
  // home's document with that look on, so its own budgets, each as measured. Its pictures (about 109 MB) are never in the
  // release: the private bucket (API.md §11.31). JS 384,883 measured (Evening Chapel's was 435,130): the space (WebGL2, no
  // library: space.js, room.js, around.js, surfaces.js, path.js, gl.js and the shaders), the places and home's part in
  // them (places.js, home.js), the book on the desk (book.js, bookview.js, hours.js), the banner, the music sheet and the
  // painting. CSS 16,343 measured (20,019).
  // (2026-12-22, the third pass; the owner said yes to a higher limit first) JS 390,000 to 452,000, 451,900 measured: all of
  // the chat in the book (pages.js: the ribbons, the writing at the page's foot, the calendar and its search), the floor
  // plan in place of the list (plan.js), the night outside as it is now (night.js), the library's open book (reading.js),
  // and looking, holding and drawing nearer (space.js). CSS 17,000 to 23,000, 22,000 measured: the plate, the plan, and
  // the slip of vellum on which a decision waits.
  // (2026-12-25, the fifth pass's first part; the owner said yes to 650,000 first) JS 636,555 measured: the walk (path.js,
  // stride.js), the light and its developing (grade.js, shaders.js), drawing only what is needed and when (pace.js, keep.js,
  // pieces.js, smooth.js; compressed pictures in assets.js), and the month-books (binder.js, volume.js, months.js).
  // (2026-12-25, the book in strips and in print) JS 637,279 measured, the limit as it was: glide.js (how a page is thrown),
  // the strips and the full columns are new in it. Fonts 94,676 to 122,716, as measured: the book's own type in two weights
  // (Hours Print, 13,824 and 14,216), chosen by the owner because the pen's letters were too thin to read. They are cached
  // with the rest of the look's code, only on a phone that has it on.
  // (2026-12-25, the plus's menu) JS 647,763 measured, of which 643,141 before, the limit as it was: cloud.js (15,314) is
  // new; hours.js is 7,313 smaller (its old menu gone, its sheets made in one place, what it said twice said once), and the reader
  // for room/parts.bin (pieces.js, room.js: 3,379), a file no release has had, went. CSS 22,943 (22,746 before).
  ['worlds JS bytes', sum(/^worlds\/.*\.js$/), 650_000],
  ['worlds CSS bytes', sum(/^worlds\/.*\.css$/), 23_000],
  ['worlds font bytes', sum(/^worlds\/fonts\/.*\.woff2$/), 122_716],   // EB Garamond and its marks, Geist Mono, the four Hours faces (one in two weights)
  // (2026-12-25) The one look's pictures that are in the release: the clouds and the cards of the plus's menu (menu/CREDITS.txt),
  // fetched only once the book lies open, then kept on the phone; never in the precache. 247,216 measured (78,444 and 168,772).
  ['worlds menu picture bytes', sum(/^worlds\/menu\/.*\.webp$/), 250_000],
  // (2027-01-01) The look St Paul's (pauls/): the cathedral's own drawing code (church/: main.js 187 KB, shaders.js 93 KB,
  // written for it, no library), its page with the credits, and home's part (home.js, files.js, patience.js); loaded only with that look on.
  // Its pictures (267 MB) are never in the release: the private bucket.
  // (2027-01-02) From 310,000 to 326,000: rounder candle stands close up, and the page's side of light baked onto the walls
  // themselves (main.js, 16 KB more; asleep until the first baked part of the church is in the bucket). 319,870 measured.
  ['pauls bytes', sum(/^pauls\//), 326_000],
];
const over = budgets.filter(([, value, limit]) => value > limit);
for (const [name, value, limit] of budgets) console.log(`${name}: ${value} (limit ${limit})`);
if (over.length) throw new Error(`over budget: ${over.map(([n]) => n).join(', ')}`);
console.log(`staged ${list.length} files for ${sha}`);
