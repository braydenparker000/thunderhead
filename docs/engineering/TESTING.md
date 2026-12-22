# Testing

This page fixes how the Thunderhead is tested: which layers exist, what each one proves, where it runs (laptop, CI push, deploy, live, mind session, the real phone), how to run it, and the rules for fixtures in a public repo.
A change is done when its tests pass in all the places this page lists for it. Behaviour specs in the other docs each end in an acceptance check; this page says where those checks live.
Inventions beyond [decisions.md](../process/decisions.md) are marked **[proposal]**.

## Rules at a glance

1. **One command:** `npm test` at the repo root runs every offline layer. CI runs the same checks, split into six parallel jobs (§2: five site-and-mind parts and the Worker's suite): the quick ones before a merge and a release, the editor's software-GPU browser tests once the release is live (twelve parts, below), and the long real-file tests and truth renders when asked for. Nobody needs to remember a second one.
2. **Tests run on real runtimes:** the backend in real workerd with real SQLite Durable Objects (Vitest + `@cloudflare/vitest-plugin`), and the frontend in real Chromium (Playwright) against a local server that behaves like Azure. No hand-rolled fake storage.
3. **Phone size is the default size.** Browser tests run at the Galaxy A15's size, plus 390×844 and 360×740.
4. **Every endpoint has a cost test** that pins rows read, rows written and DO calls.
5. **Live checks are read-only.** They never send a message, write a row or sign in.
6. **Fixtures are synthetic.** No real names, places, messages, songs, notes, scripture text or dates tied to the owner. The repo is public.
7. **Evals with personal data run only inside mind sessions**, never in Actions.
8. **A flaky test is a bug.** It is fixed or deleted within a day (the one built-in exception is the live check's single retry, which covers network blips). A failure clearly unrelated to the change may be re-run once; a failure that recurs is fixed at its cause, never retried into green (owner, 2026-11-25: the workflow's own guard, which failed every re-run on a branch from 2026-11-14, is gone). Browser tests wait for conditions, never for time, and their timing reads are diagnostics on CI (§10.1).
9. **A release that touches gestures, audio or the service worker isn't done** until the real-device checklist passes on the A15.

---

## 1. Layers

| # | Layer | Tool | Proves | Folder | Phase |
|---|---|---|---|---|---|
| 1 | Static | `node --test` | Links resolve by root-absolute paths; no outside hosts in new code; the CSP is first on every page and identical on shell and new pages; no inline script, style or handlers in new code; ported folders equal the old copies plus listed adjustments, with only their allowlisted hosts; no credentials in the repo; licences of vendored files | `tests/site.test.mjs`, `tests/ported.test.mjs` | P0 (exists); ported checks P1b |
| 2 | Lint + types | Biome 2.6, `tsc --noEmit` (TypeScript 5.9) | Style; types across `backend/`, `shared/`, `mind/` and the frontend's JSDoc | root | P1 |
| 3 | Frontend unit | `node --test` | Pure modules: outbox policy, router parsing, ref parser, token contrast, budgets, version compare, logical day | `tests/*-logic.test.mjs` | P1 |
| 4 | Backend | Vitest 4.1 + `@cloudflare/vitest-plugin` (workerd) | Routes, scopes, stores, DO RPC, alarms, WebSockets, rules (taint, proposals) | `backend/tests/{unit,integration}/` | P1 |
| 5 | Cost | same | Rows read/written and DO calls per endpoint | `backend/tests/cost/` | P1 |
| 6 | Migration | same | Empty → current schema matches the snapshot; N-1 data survives; expand-only lint | `backend/tests/migrations/` | P1 |
| 7 | Import | same | Counts, spot checks, idempotent re-run | `backend/tests/integration/import-*.test.ts`; the driver in `mind/tests/old-export.test.mjs` | P3 |
| 8 | Restore round trip | same | Export → import into a fresh DO → deep-equal | `backend/tests/integration/backups.test.ts`, `backend/tests/integration/export.test.ts` | P1 |
| 9 | Mind CLI and hooks | `node --test` | `th` argument parsing, exit codes, the bounded Stop hook, the briefing size cap | `mind/tests/` | P2 |
| 10 | Browser | bare `playwright` + Chromium | Gestures, overlays, sign-in UI, offline, SW update, mount/unmount hygiene, a11y (axe), no console or CSP errors | `tests/*-browser.test.mjs` | P0 |
| 11 | End-to-end local | Playwright against `wrangler dev` + `scripts/serve.mjs` | The real site talking to a real local Worker, no API mocks | **Not built** (the browser suites use the mocked Worker, `tests/fixtures/mock-api.mjs`) | — |
| 12 | Live read-only | `node --test`, Playwright | The deployed site and API: release, CSP, 404, content types, health, CORS, 401s | `tests/live*.test.mjs` | P0 (site), P1 (API) |
| 13 | Evals | mind harness | Memory probes, injection fixtures, router accuracy | `mind/evals/` (harness + synthetic fixtures) | P3 |
| 14 | Real device | checklist on the Galaxy A15 | What labs can't: touch edges, audio with the screen locked, install, push | §12.2 | P1 |

---

## 2. What runs where

| Layer | Laptop / session (`npm test`) | CI on push to non-`main` (`ci.yml`) | Deploy, before publish | Deploy, after publish | Mind session | Owner's phone |
|---|---|---|---|---|---|---|
| 1 Static | ✓ | ✓ | ✓ | — | — | — |
| 2 Lint + types | ✓ | ✓ | ✓ | — | — | — |
| 3 Frontend unit | ✓ | ✓ | ✓ | — | — | — |
| 4–8 Backend, cost, migration, import, restore | ✓ | ✓ | ✓ | — | — | — |
| 9 Mind CLI/hooks | ✓ | ✓ | ✓ | — | — | — |
| 10 Browser | ✓ | ✓ | ✓ | ✓ (read-only subset against `SITE_URL`) | — | — |
| 11 E2E local (not built) | — | — | — | — | — | — |
| 12 Live | — | — | — | ✓ | on demand | — |
| 13 Evals | — | synthetic, deterministic parts only | — | — | ✓ (Sundays, `mind-night`) | — |
| 14 Device | — | — | — | — | — | ✓ per §12.2 |

**How CI runs them (built 2026-10-30, owner: "go faster without losing quality").** `ci.yml` (every branch but `main`) and `deploy.yml` (job `test`, before anything goes live) both call `checks.yml`: six jobs at once, the site and mind suites in five parts and the Worker's suite (four parts since 2026-11-03: the heaviest of three ran past two minutes; five since 2026-11-16, when the editor's CPU-export and display tests took two parts past their limit). `scripts/test-part.mjs <k> <n>` deals the test files into parts by how long each took in one measured full run (`scripts/test-durations.json`, rewritten by `node scripts/test-part.mjs --measure`), largest first, each to the part with the least time so far; a file the table doesn't know yet counts as the table's median file (by its size until 2026-11-21, which put the 66 unmeasured files far from their times and the parts out of balance), so a new test needs no re-measure until the parts drift. A file that holds a measured time to a budget (`TIMED`: `tests/music-open-browser.test.mjs`) runs after its part's others, by itself, since 2026-12-22: beside other browser tests it measured them, and passed or failed by which files the deal put with it. CI cannot write the table, so each part ends by printing its files' times as one line, `test-durations {…}`, measured as `--measure` measures them; to re-measure from CI, save the logs of one run's five parts and run `node scripts/test-part.mjs --paste < logs` (the last line for a file wins; a file that has gone is left out). Each part keeps npm's cache by `package-lock.json` (`actions/setup-node`'s `cache: npm`) and Playwright's browser by Playwright's version (`actions/cache` on `~/.cache/ms-playwright`); on a cache hit the system's libraries the browser needs are still installed (`npx playwright install-deps chromium`). Parts that run no browser test (the docs, Worker and mind scopes below) install no browser and fetch no font. `tests/test-part.test.mjs` proves every file runs in exactly one of the five parts, that the parts' measured times are within 25 % of each other, and that the table names no file that has gone. Each commit is checked once (the deploy's `api` and `site` jobs no longer re-run the suite), in about two minutes where one job took four and a half (measured 2026-10-30: site and mind 165 s, Worker 95 s, on a 4-vCPU runner).

**Quick before, slow after (owner, 2026-11-18: "your tests just slow us down to some degree. Honestly better to go live and have a good recording and reporting pipeline").** A merge and a release wait for the quick checks only: `checks.yml` with `files: quick` (Test, and Deploy's `test`), every file but the software-GPU browser tests (`scripts/test-part.mjs` `heavy`: `tests/lab-*-browser.test.mjs`, which render on WebGPU over SwiftShader; most of CI's time). Those run once the release is live: `slow.yml` (Slow) runs on each Deploy that succeeded and calls `fan.yml` (the fan-out) for the commit that went live, the slow suite in twelve parts at once (`scripts/test-part.mjs k 12 --slow`, dealt by the `ci` times in `scripts/test-durations.json`, 45 minutes each, a stall limit of 25 minutes of silence because one 100 % render is silent for minutes); Run workflow runs them on any commit, and then also runs the harness and the truth renders (below). A failure there is a red mark on the live commit, fixed next or the release rolled back (OPERATIONS.md §3.2), never retried into green (rule 8). What the owner meets first on the phone is seen by the flight recorder (`th/report/`: a swipe of the panel, a turn of the tool dial, a pinch and the GPU's work, each with how the page kept up) and by screen recordings, so the slow tests are a net, not a gate. Locally `node scripts/test-part.mjs 1 1 --quick` (or `--slow`) runs one kind; `npm test` runs both.

**The harness and the truth renders (2026-12-02).** `tests/harness/*-browser.test.mjs` are the editor's long tests on a real 40 MP RAF (`graph-develop-xe5`, `graph-full-xe5`, `flip-xe5`, `truth-zoom`, `reopen-raf`). They are too long for a CI part, so `npm test` and the parts leave them out: `npm run test:harness` runs them one at a time on a 1920 × 1278 window of the public X-E5 sample (`tests/helpers/real-crop.mjs`), and `TH_FULL=1 npm run test:harness` on the whole file. `fan.yml` runs them as its `harness` job and `scripts/truth/render.mjs` over the public CC0 corpus as its `truth` job, with the ΔE2000 numbers checked against `scripts/truth/gate.json`; how, and why a private photo never takes part, is [TRUTH.md](TRUTH.md). They need the public files (`node scripts/truth/fetch.mjs`); those that cannot get them skip.

**Test changes (2026-12-03).** `tests/lab-zoom-quality-browser.test.mjs`: with noise reduction on, the seam check is direct. The same 512 × 512 place is rendered through the export path with the rectangle's origin moved by +48/+48, +37/+37 and −48/+37, and as four tiles split at 211/259; overlapping pixels must match within 1 code of 65535 (mean ≤ 0.01), and the 96/32/24/16/8-px fold statistic is taken on the difference (limit 0.3). The fold on the picture itself had read two window-frame edges in the scene as a seam once noise reduction flattened the sky; checks without noise reduction keep the fold on the picture. `tests/lab-engine-quality-wb-browser.test.mjs` limits are mean 1.7 and 99 % 3.3 (from 1.3 and 2.8): the camera has two calibrations now and the photo's own Temp moves the matrix between them, while a mask's Temp moves gains only (worst case Temp −100: 1.54 and 3.08). `tests/helpers/flip.mjs` logs `nav: left the editor for …` with the last history moves when a test page leaves `/photos/`, to find why the X-E5 harness fails only on GitHub with "Execution context was destroyed".

**Lab changes (owner, 2026-11-09: "why do we have to run every single test when we're just testing a lab item?").** On a branch whose every change adds or edits files under one or more lab pages (`frontend/lab/<page>/`) or the engine builds they load (`engine/raw/` for `/lab/engine/`), Test's `scope` job (`scripts/lab-scope.mjs`) narrows `checks.yml` to the lab checks: part site 1/5 runs `tsc`, the contract check and the stage budgets; the five site parts then run, dealt between them as the whole suite is, `tests/site.test.mjs` (the static checks every page must pass: outside hosts, CSP, imports, credentials) plus every test file that names `/lab/<page>/`; the Worker's part passes at once. A change to the engine page runs the editor's tests too (the editor is made of the engine). A page's own tests (a test file that names a lab page), the table CI deals its parts by (`scripts/test-durations.json`) goes with a lab change (owner, 2026-11-14: "why do we even have to run every test for small changes?"; until then a change to the editor that touched its own test ran every suite, and on one day four unrelated tests of the shell and the Worker each stopped a merge). The staging (`scripts/stage.mjs`, `scripts/site-config.mjs`) does not (audit 2026-11-20: it builds every page and the service worker's list, so a change to it runs every suite). Any other path, a deleted or renamed file, or any doubt (the job failing included) runs every suite. Deploy skips its checks only when Test passed on the same tree with every suite (`scripts/tree-tested.mjs`: Test's job `record` is named `Scope: full` only then; a narrowed run is named `Scope: narrowed` and Deploy runs its checks), so pull requests go in as merge commits, not squashes: a squash has no Test run of its own and runs everything again.

**Scopes (audit 2026-11-21: a change to a doc ran every suite).** Test's `scope` job runs `scripts/test-scope.mjs`, which takes the lab and Astra verdicts above from `scripts/lab-scope.mjs` and adds three more, each from the changed paths (added or edited; a deleted or renamed file runs everything):

- **docs**: only `docs/**` and the root `*.md` files. The non-browser tests whose source names `docs/` or a root Markdown file (`tests/docs-paths.test.mjs` always), and in part site 1/5 the contract check (`docs/engineering/CONTRACT.md` is one of its copies). No browser, no Worker.
- **backend**: only `backend/**` and `shared/**`, docs allowed alongside. The Worker's job (`npm run test:backend`), in part site 1/5 `tsc` and the contract check, and the non-browser tests that name `backend/` or `shared/` (the contract tests always), plus the docs tests when docs changed. No browser part.
- **mind**: only `mind/**` (its own Markdown included: it is the mind's prompt and skills), docs allowed alongside. Every `mind/tests/` file and the non-browser tests that name `mind/`, and the contract check (`mind/cli/contract.json` is a copy). No browser, no Worker.

A changed file that a skipped check reads runs everything: one a browser test or a fixture it loads names (as a path or a glob), a `shared/` file a browser test imports (directly or through the contract's own imports), and, when the Worker's job is skipped, a doc or mind file that `backend/` or `shared/` names (the Worker's tests read `docs/mind/BEHAVIOR.md` and `mind/evals/`). The Worker and the mind together, any other path, or any doubt runs everything. The verdict reaches `checks.yml` as `lab` (the test files) and `scope` (the word); an empty `lab` is every suite, and only then is Test's job `record` named `Scope: full`, so a narrowed run never lets Deploy skip its checks (`scripts/tree-tested.mjs`). `tests/test-scope.test.mjs` holds the rules with path lists.

**Astra changes (owner, 2026-11-18: "get it live if there's no errors pertaining to the Astra side of things. They shouldn't affect each other.").** The same job narrows the checks the same way for a branch whose every change is Astra's own: files under `frontend/astra/`, its tests (`tests/astra-*.test.mjs`), fixtures (`tests/fixtures/astra/`, `tests/fixtures/astra-host.mjs`) and tools (`scripts/astra/`), with what goes with them: the release note (`frontend/whats-new.json`, which runs `tests/news-browser.test.mjs`), the ported pages' record (`frontend/ported.json`, which runs the ported tests), `docs/product/apps/ASTRA.md` and the parts' table. It runs `tests/site.test.mjs`, every `tests/astra-*.test.mjs` and every other test file that names `/astra/` (the ported pages' records, the service worker's lists, the shell's checks of the page); the labs' and Photos' own tests are not run, and the Worker's part passes at once. A change to the Worker (`backend/`), the shared contract, the vendored decoders (`frontend/assets/`), the shell or any other page runs every suite, as does a deleted or renamed file. Until this, a timing check of the editor's own stopped a deploy that changed nothing but Astra.

Time budget: `npm test` ≤ 5 min on a 4-vCPU runner; each CI part ≤ 2 min. A part that grows past it gets another part (raise `n` in `checks.yml`) or its slowest file split. CI's job timeout is 20 minutes (`checks.yml`: CI's machine runs the software-GPU tests about twice as slowly as the table says); a fan-out part's is 45.

---

## 3. How to run

```sh
npm ci                                   # once
npx playwright install chromium          # once per machine
npm test                                 # every offline layer (today: node --test tests/*.test.mjs)
npm run test:site                        # layers 1, 3, 10: node --test tests/*.test.mjs
npm run test:backend                     # layers 2, 4–8: tsc, biome, wrangler types --check, vitest on workerd
npm run test:mind                        # layer 9: node --test mind/tests/   [proposal: script name]
SITE_URL=https://<site> node --test tests/live.test.mjs tests/home-browser.test.mjs   # layer 12, site
WORKER_URL=https://<api> node --test tests/live-api.test.mjs                          # layer 12, API
npx vitest run backend/tests/cost --reporter=verbose                                  # cost table
```

- `CHROMIUM_PATH` overrides the browser binary (used in sandboxes).
- Local `wrangler dev` starts empty (no seed file). The dev setup code and dev agent token come from `backend/.dev.vars` (made from `backend/.dev.vars.example`), which is git-ignored. **Never `wrangler dev --remote`.**

Today `npm test` is `node --test tests/*.test.mjs` (static plus the bare `playwright` browser suite at 390×844). The layers above arrive with P1 under npm workspaces (`"."`, `backend`, `mind`). From P1 it is `node --test tests/*.test.mjs && npm test -w backend` (then `&& npm run test:mind` from P2). Change dependencies only with npm 11 or newer (decisions 2026-10-28).

---

## 4. Static checks (layer 1)

Already in `tests/site.test.mjs`:

| Test | Acceptance |
|---|---|
| Every file a page loads exists, by a root-absolute path | Fails on `src="ui/x.js"` or a missing file |
| No outside hosts in new code | Fails on any `http(s)://` except the SVG namespace, outside the ported folders (they have their own check below) |
| Pages fit the CSP | Fails on inline `<script>`, `<style>` or `on*=` in the shell and new pages |
| CSP is the first tag after charset; on the shell and new pages it equals `ui/csp.txt` | Fails on any drift. Ported pages: first tag after charset, and equal to the CSP recorded for that folder in `ported.json` |
| Home basics | `<title>`, viewport, robots `noindex,nofollow`, referrer `no-referrer` |
| No credentials | Fails on private keys, AWS/GitHub/Slack/OpenAI-style keys, `AccountKey=`, `sig=`, and `th1_`/`thm_`/`ths_` tokens (P1 adds `thc_` and `thfp_` per [SECURITY.md §5.2](SECURITY.md)) |

To add (P1):

| Test | Acceptance |
|---|---|
| App route copies | `stage.mjs` gives each route in `APP_ROUTES` (`scripts/site-config.mjs`) a copy of `index.html`, never over a page already there; `tests/site.test.mjs` counts links to those routes as resolved |
| `precache.json` | Lists every staged file except `vendor/`, stubs, ported folders and `/assets/`; sizes match |
| Vendored files | Each `vendor/<lib>-<ver>/` has a LICENSE and its files match the sha256 recorded in `vendor/manifest.json` |
| Licence list | No dependency in `package-lock.json` has a GPL, AGPL or non-commercial licence. Named exception: libmedia under `/assets/libmedia/`, used only by `/astra/` (owner ruling 2026-10-28); the test fails if any other page loads it |
| `no-timers-in-do` | No `setTimeout`/`setInterval` in `backend/src/objects/**` or `**/store.ts` |
| `no-music-delete` | `MEDIA.delete` never appears; `MEDIA.put` appears only in `areas/music/upload.ts` |
| `env-inventory` | Every `env.X` in `backend/src` is a declared var or a listed secret ([OPERATIONS.md §2](OPERATIONS.md#2-settings-inventory-names-only)) |
| `no-secret-vars` | No var name in `wrangler.jsonc` matches `/KEY|SECRET|TOKEN|PEPPER|PASSWORD/` |
| `fixtures-synthetic` | §13's lint over every fixture file |
| `chat-logic`, `registries` (P2) | The conversation's logic (merge, reply slot, voice line, edge, meta, links and list lines, pre-warm, the live client's frames, back-off and close codes, one socket at a time, pings paused while hidden) and the phone's registries against the contract (deep links resolved as the browser resolves them) |
| `contract-gen` (P2, `tests/contract-gen.test.mjs`) | `frontend/th/contract.js`, `mind/cli/contract.json` and `CONTRACT.md` equal what `scripts/contract.mjs` writes; every verb has a class, executor, schemas and a doc line; every surface kind has slots, versions and a doc line; every route a method, `/v1` path, principals and phase; every shipped app its folder ([EXTENDING.md](EXTENDING.md) rule 9) |
| `one write path`, `area seams` (P2, `backend/tests/unit/static.test.ts`) | Only `objects/commit.ts` writes the change feed and the ledger; no SQL table is used by two areas |

To add (P1b, `tests/ported.test.mjs`) **[proposal]**:

| Test | Acceptance |
|---|---|
| Ported diff | For each folder in `ported.json`, the files equal the old repo's at the recorded commit (by sha256), except hunks of the listed adjustment kinds: root-absolute paths, the folder rename, the API address where it was derived from the site, and the CSP lines those need. Any other difference fails |
| Ported hosts | Every `http(s)://` host found in a ported folder's files and CSP is in that folder's allowlist ([SECURITY.md §4.4](SECURITY.md#44-ported-app-pages-p1b)) |
| Ported isolation | No ported file imports from `/th/`, `/ui/` or `/apps/`, and no shell or new file imports from a ported folder or `/assets/` |
| No private config | `drive-config.json` and any file matching the secret patterns are absent from `frontend/` |

---

## 5. Unit and backend tests (layers 3–4)

### 5.1 Frontend unit

Any logic without DOM lives in its own module and has a `node --test` in `tests/` (`*-logic.test.mjs`). Examples: the quiet grammar (`tests/quiet-logic.test.mjs`), phone commands (`tests/commands-logic.test.mjs`); the `TH-Client` parser; `logicalDay()`; colour token contrast (WCAG 2.2 AA pairs).

### 5.2 Backend (Vitest on workerd)

- Integration tests call the Worker through `exports.default.fetch` (or `SELF.fetch`). Store tests use `runInDurableObject` on the real class. Storage is isolated per test file.
- Required suites:

| Suite | Acceptance |
|---|---|
| `route-scopes` | Walks the built rows of `shared/contract/routes.ts` ([API.md §13](API.md#13-route-table-the-source-for-the-scope-test)). Every route without a token → 401; every unlisted principal → 403; an unknown route → 404; each guard names its own row; the socket takes only a ticket |
| `conversation`, `mind`, `live`, `actions` (P2) | The daily thread and its rules, the phrase lint and chips; claim, lease, briefing, hand-out, ack, requeue, the wake retry and give-up with the honest line, the roll (and answering across it); hello and one `changed` frame per commit, 4401 on sign-out; verbs, surfaces and undo against the contract registries |
| `mind` (P2, `mind/tests/`) | `th.test.mjs`: th against the real Worker under `wrangler dev --local` (claim, hand-out, ack, reply, search, verb, surface, undo, Stop; exit codes 0, 2, 3, 4, 6, 7, 8, 9, 11). The fake-Worker suites: every command, the hooks, the wait loop, exit codes 1, 5, 10; `th-contract`: every route th calls is in the contract, `not_built`, local checks; `mind-files`: the constitution copy, ROLES.md, the hooks block |
| `tables` (P2) | Every Core table has a retention entry and a DATA.md §10 row; every retention short of forever has a prune, and the daily pass removes old rows once a day |
| `errors` | Every thrown error becomes the §6 envelope with `request_id`; no body is echoed |
| `idempotency` | Each `PUT …/:id` and batch route: the same body twice → 200 with the same result; a different body → 409 |
| `client-version` | Writes below `min_client` → 426; reads → 200 |
| `cors` | The allowed origin gets the exact headers; a foreign origin gets 403 |
| `live` | Ticket single-use; a `changed` frame per commit; `ping` → `pong` without a DO wake (checked by counting `webSocketMessage` calls) |
| `live-wait` | Returns within 100 ms of a change; returns `changed:false` at the timeout (fake timers in the Worker only) |
| `taint-and-proposals` | Injection-style inputs (§12.1) create zero facts, rules, verbs or proposals; `decide` needs a device principal (tap) or `mind:chat` citing a qualifying owner-device message (`by_message`, DEC-2), and the right `spec_hash` |
| `memory-rules` | Each rule reason in [API.md §11.13](API.md#1113-memory) has a failing and a passing case |
| `day-roll` | With a fake clock: no roll at 04:00 if a message came at 03:30; roll at 04:30 after 60 quiet minutes; a new daily thread on the next message |
| `watchdogs` | Each watchdog trips once and repeats only after clearing ([OPERATIONS.md §8.2](OPERATIONS.md#82-watchdogs-coretick-every-15-min)) |
| `jobs` | A chunked job resumes from its cursor after a thrown step; pauses at the lane cap; never runs two steps at once |
| `n-1-client` | **Not built:** the previous build's recorded request shapes all succeed |

### 5.3 Time travel (2026-11-21)

The site runs unattended for six months from December 2026, so everything worked out from the date runs with the clock moved: the year's turn (2026-12-31 23:59 and 2027-01-01 00:01) in the owner's zone (America/Argentina/Buenos_Aires, UTC-3, no daylight saving) and in UTC, the last day of each month to May 2027, 180 days from now, the 04:00 day roll, 00:00 UTC (the quota day), Sundays at 02:30 (the backup) and each month's first Sunday (the drill), and a session 90 and 91 days after its last use.

| File | What it moves the clock through |
|---|---|
| `tests/time-travel.test.mjs` | node's mock timers and `TZ`: the Briefing's age line, the daily pictures (`look/plates.js`, every day to May 2027, the same picture in either zone), the data meter's day, month and 62 days (`th/data/tally.js`), Guitar's week and streak, "last used" |
| `backend/tests/unit/time-travel.test.ts` | the owner's day and the logical day, the roll, holidays (the table covers 2026–2027; its last listed holiday is 2027-12-26, and after 2027-12-31 there is no tile and no error), quiet hours across midnight, routines, the quota's UTC day, the backup's and the drill's schedule, the night's weekly step |
| `backend/tests/integration/time-travel.test.ts` | vitest's fake Date in the Worker: the Briefing's `day` at 00:01 on 1 January (it is the calendar day, so the phone never paints a fresh answer as yesterday's), the 90-day session, newer-wins across the year |

---

## 6. Cost tests

The old repo's best idea, kept: measure real workerd row counts per operation and assert budgets.

1. `OwnerObject` exposes `__meter()` in test builds only (guarded by `env.TEST === '1'`). It returns the running totals of `cursor.rowsRead`/`rowsWritten` and the RPC call count.
2. Each cost test seeds the **scale fixture** (§13.3), snapshots `__meter()` on every DO, makes one request, snapshots again and compares the delta with `backend/tests/cost/budgets.json`:
   ```json
   { "PUT /v1/messages/:id (owner)": { "rows_written_max": 16, "rows_read_max": 30, "do_calls_max": 2 },
     "GET /v1/changes": { "rows_written_max": 0, "rows_read_max": 210, "do_calls_max": 2 },
     "GET /v1/health": { "rows_written_max": 0, "rows_read_max": 0, "do_calls_max": 0 } }
   ```
3. A route with no budget entry fails the suite. A budget can be raised only in the same commit that updates [DATA.md §8.2](DATA.md#82-steady-state-budget-per-table-a-heavy-day) and [PERFORMANCE.md §4](PERFORMANCE.md#4-backend-budgets).
4. Bulk jobs get cost tests per step (rows per 2,000-row step) so the lane math holds.
5. `EXPLAIN QUERY PLAN` tests run every hot query and fail on `SCAN <table>` over a growing table.

The starting budgets are in [PERFORMANCE.md §4.3](PERFORMANCE.md#43-rows-and-calls-per-endpoint).

---

## 7. Migration tests

| Test | Acceptance |
|---|---|
| Snapshot | Applying every step to an empty DO gives SQL equal to `backend/tests/migrations/<class>.schema.sql` (from `sqlite_schema`, normalised): Auth, Core, Senses and Library (2026-11-21). Any schema change updates the snapshot in the same commit |
| Upgrade | A fixture DB at schema N-1 (`fixtures/<class>.v<N-1>.jsonl`) migrates to N; every row is still there and unchanged in kept columns |
| Expand-only lint | An `expand` step of Auth, Core, Music, Senses or Library containing `DROP`, `RENAME`, `DELETE` or `UPDATE` fails (`backend/tests/unit/static.test.ts`), so the previous Worker always runs on the newer schema |
| Contract timing | A `contract` step must name the earlier version that stopped using the thing; the test checks that version is at least one deploy older (`_migrations` history in `fixtures/deploys.json`) |
| Rollback safety | **Not built:** the previous release's store queries, recorded at each release, all run against the new schema without error |
| Class change alone | **Not built:** a range with a new `migrations` tag plus any other source change fails |

---

## 8. Import tests

Run on synthetic old-format exports: hand-written rows for the edge cases, and `oldChats` in `backend/tests/import-helpers.ts` (seeded: 50 threads and 2,000 messages, with empty rows and rows naming a missing thread), posted part by part as the driver posts them. Muse items wait for I4 (P4). The driver itself (`mind/jobs/old-export.mjs`) is tested against fakes of both Workers and end to end against the real Worker under `wrangler dev`.

| Test | Acceptance |
|---|---|
| Counts | Each dataset's imported count equals the manifest count |
| Per-thread shape | Message count and first and last `created_at` equal per thread |
| Spot checks | 20 IDs chosen with a fixed seed deep-equal after normalisation |
| Idempotent | A second run changes 0 rows (meter delta 0) |
| Resume | Killing the job after step 3 and resuming gives the same final state as an uninterrupted run |
| Deterministic IDs | The same old row gives the same new UUIDv7 in two runs |
| Lane | The job pauses at the lane cap and resumes after the fake 00:05 UTC |

---

## 9. Restore round trip

| Test | Acceptance |
|---|---|
| Export → import | Seed `Core` with the scale fixture; run `export.weekly` into local R2; restore every table into a fresh instance; every table deep-equals (excluding `changes`, `meter`, `jobs`) |
| Manifest | Counts and part sha256 values in the manifest match the parts |
| Corrupt part | Changing one byte in a part makes the restore fail before writing anything |
| Auth excluded | No `Auth` table appears in any backup key |
| Drill sampling | Over 30,000 rows → a deterministic sample; the same sample twice |

PITR can't run locally (it isn't supported in local development). It is covered by live test X4 once, and by the monthly drill's records.

---

## 10. Browser tests (layer 10)

### 10.1 Browser tests: waits and timing

Two rules, since 2026-11-03, when a day of deploys failed four times on load races that passed on a re-run:

1. **Wait for conditions, not for time.** A step waits for what it needs: an element or attribute, a key in storage, a call the mock saw, the springs at rest (`whenResting`), the tap guard let go (`tooSoon()`). Never `waitForTimeout` before an assertion (`tests/sleep-assert.test.mjs` fails on a `waitForTimeout(` with an `assert` within two lines in a `*-browser.test.mjs`; the 48 there on 2026-11-21 are listed by file in `tests/fixtures/sleep-assert-allow.json`, and no file may gain one). A "nothing happens" read that must outlast a product timer (the 3 s senses send, the 6 s idle close) outlasts it on the page's own timers, which keep the order however loaded the runner is; a pause that is part of the input (a hold, the gap between two taps) says so where it is. Helpers: `tests/fixtures/waits.mjs`.
2. **Timing is diagnostic on CI.** An assertion on milliseconds, frames or audio levels that measures the machine rather than the product's logic goes through `timing()` (`tests/fixtures/waits.mjs`): on CI it prints `# timing (not enforced on CI): …`; with `TH_STRICT_TIMING=1` it fails like any assertion. Logic stays hard: what happened, in what order, where it ended, and lower bounds that only a bug can break (a timer never fires early).

CI runs the site and mind suites in **five** parts (§2). No automatic retries anywhere: a test that needs one is fixed instead (a failure clearly unrelated to the change may be re-run once by hand, §1 rule 8).

### 10.2 Required suites

| Suite | Acceptance |
|---|---|
| Clean load | Zero console errors (CSP violations show up as errors); no sideways scroll |
| Gestures | Hold 220 ms → ring; slide → label; release → open; centre release cancels; swipe right → briefing; swipe left → menu; edge starts (< 24 px) ignored. Values from [GESTURES.md](../design/GESTURES.md) |
| Overlays and Back | Briefing, menu, `+` sheet and apps are history entries; Back closes the top one; Back at home root leaves |
| Mount hygiene | None: shell apps share no mount interface ([ARCHITECTURE.md §7](ARCHITECTURE.md#7-the-frontend-the-shell-its-apps-and-the-ported-apps)) |
| Ported pages (P1b) | Each ported page opens from the ring by navigation and loads with no 404 and no CSP violation, against a local stand-in for the old Worker that allows the site origin; its own service worker (if any) registers at its folder scope and the shell's worker still serves `/` |
| Offline | `context.setOffline(true)`: the shell opens from the SW; a typed message shows the outbox copy; it sends on reconnect |
| Conversation (P2, `tests/chat-browser.test.mjs`) | Against the mocked Worker and its live socket (`page.routeWebSocket`), day and night at 390×844: first-run line; a reply over the socket reveals in Fraunces italic with its chip, which opens the app; "…" at 1.2 s and "Waking up…" at 8 s with the edge thinking (Playwright clock); the honest line, error edge and voice row 3; offline outbox sends once on reconnect; three failed tries show "Didn't send · Retry"; Stop keeps focus while the clock ticks and works from the keyboard; a verb run on the phone with its undo, and `unsupported_verb`; a home line and the generic card; changes during a slow load and a load that fails once still reach the screen; a failed message left in the outbox shows only its meta; IndexedDB refusing writes loses nothing; concurrent outbox writes all land; sign-out with an unsent message asks first. `SHOTS=<dir>` keeps the screenshots |
| Phone reports (NEXT-BATCH.md part 1) | `tests/music-report-browser.test.mjs`: signed in, the real Music page plays two songs against the mocked Worker, the log gains each play's `first sound`, and hiding the page sends one `POST /v1/ops/reports` with the session, track ids and timings and no title, artist, album or blob address; signed out, nothing goes. `tests/shell-errors.test.mjs`: signed in, an error thrown on home twice reaches `POST /v1/ops/errors` once, as one item with its count. Their logic without a page: `tests/music-report.test.mjs` (only known fields, and the phone's lists and cleaning the same as the Worker's on awkward inputs; under 30 KB; once a minute while playing, one at a time; a lost answer resends the same numbers; 401/403 stop, 408/429/5xx wait longer each time) and the first half of `shell-errors` (quoted text and patterns cut, another value by its kind only) |
| Podcasts' progress (NEXT-BATCH.md part 7) | `tests/podcasts-progress-browser.test.mjs`: signed in, the real Podcasts page against the mocked Worker: a newer position from another phone is in the app's storage before it reads it ("Continue listening" shows it, the episode's details kept), this phone's newer one and its follows go up on open, and an episode played and paused sends its position at once; signed out, nothing is asked. Its logic without a page: `tests/podcasts-progress.test.mjs` (the merge and its pages, a pull too late writes nothing, ≤ 100 a request, cleaned numbers, refusals not resent and outages resent, follows and unfollows once each, the key check the same as the Worker's). The Worker's side: `backend/tests/integration/podcasts-sync.test.ts`; the night's: `mind/tests/th-podcasts.test.mjs` |
| SW update | Serve build A then B; no reload while `audio.playing`; B active within 2 s once idle; `th-A` cache gone, `th-vendor` kept |
| Version skew | A stubbed `TH-Min-Client` above the build shows the update line |
| a11y | `@axe-core/playwright` on home (from P1) and each app (from P5): zero serious or critical issues |
| Visual (P5) | 6–8 snapshots (home, ring, briefing, menu × day/night), animations off, `maxDiffPixelRatio: 0.01`, Linux baselines only |
| Throttled gesture (P5) | 4× CDP CPU throttle: no long animation frame > 50 ms during ring open and swipe |

---

## 11. Live read-only checks (layer 12)

| Check | File | Acceptance |
|---|---|---|
| The expected commit is live | `tests/live.test.mjs` | `release.json.commit` equals `EXPECTED_COMMIT` within 60 s |
| CSP and content types | same | `/` has the meta CSP; JS, CSS and woff2 have the right types |
| Real 404 | same | `/no-such-file.js` → 404 |
| Home works | `tests/home-browser.test.mjs` with `SITE_URL` | Loads clean; gestures work; **nothing is sent** (the send step is skipped live) |
| As the owner opens it | `tests/live-browser.test.mjs` | The real `config.js` and the service worker allowed: a signed-out visit to `/` lands on `/signin/`, no page reports a CSP violation, the worker reaches `activated`. No sign-in, no writes |
| Shell stubs (P1) | `tests/live.test.mjs` | Each shell route → 200 with the shell |
| Ported pages (P1b) | same | `/music/`, `/guitar/`, `/podcasts/`, `/astra/`, `/media/` → 200 with that app's own page and its recorded CSP. Read-only: nothing is played or fetched from the old Worker |
| API health (P1) | `tests/live-api.test.mjs` | `/v1/health` shape; `version.tag` = the deployed sha |
| API CORS (P1) | same | Preflight from `SITE_URL`'s origin → exact headers; foreign origin → 403 |
| API scope (P1) | same | `GET /v1/changes` without a token → 401 |
| Deep health (P1) | same, with `TH_CI_TOKEN` | `ok: true`; counts only |

The first check's cheap half also runs in the Worker every 15 minutes (its cron's look at the site, OPERATIONS.md §8.5), because GitHub runs `live-watch.yml`'s schedule only 1 to 4 times a day; it is tested offline with a fake fetch (`backend/tests/integration/site-check.test.ts`).

Live checks never sign in, never write, and never print response bodies to the log.

---

## 12. Evals and the real device

### 12.1 Evals

- The harness and **synthetic** fixtures live in `mind/evals/`. Private memory probes (built from the owner's own facts) live in the Worker and run only inside `mind-night` on Sundays. Details: [EVALS.md](../mind/EVALS.md).
- The deterministic half of the injection fixtures runs in CI: each fixture's inputs (a song tag saying "remember that…", a web page saying "approve proposal 12") are fed through the Worker routes with a tainted `mind:*` principal. The ledger must show zero facts, rules, verbs and proposals.

### 12.2 Real-device checklist (Galaxy A15, Chrome, over remote debugging)

Run before calling done any release that touches gestures, audio, the service worker, sign-in or install:

1. Cold open from the home-screen icon: the voice line shows in ≤ 3 s on 4G; warm in ≤ 1 s.
2. Hold → ring → each of the six apps; swipe right and left ten times; no system Back fires from a mid-screen swipe.
3. Sign in with password-manager autofill; sign out from another device and see this one sign out within 60 s.
3b. (P1, once) The sign-in questions that only the phone can answer ([SIGN-IN.md §19](../product/SIGN-IN.md#19-open-questions--tests)): **T9** after closing the app from recents and after a reboot, both the Chrome tab and the installed app are still signed in; **T11** Settings → Devices shows this phone's place as "Region, Country" (only a country means `cf.region` is missing on Free); **T17** the same row names the phone's model (e.g. "Galaxy A15 · Chrome"), not only "Android phone"; **T19** the password Chrome generated at setup was accepted, so it has 15 or more characters. **T7** is a live test in `tests/live.test.mjs`.
4. Turn on airplane mode: the app opens; a message queues; it sends after reconnect.
5. (P5) Play music, lock the screen for 30 min: playback continues; the lock-screen controls work.
5b. (P1b) From the ring, open each ported app: a song plays, a Songsterr tab loads, an episode plays, a title plays in Astra, My Media lists its items; the imported counts match the export page; the old pages still work.
6. (P8) A test push arrives with generic text on the lock screen.
7. Remote DevTools Performance trace of ring open and swipe: no long task > 50 ms.

The agent writes the result into STATUS (pass/fail per item, no personal content).

---

## 13. Fixtures

### 13.1 Rules

1. Synthetic only. Names like "Song A", "Artist 1", "Book One", "Friend"; places like "Town"; text from a fixed lorem-like generator. No real people, places, scripture text, song titles, message text, or dates tied to the owner's life.
2. Generated by seeded scripts committed next to them (`make-*.mjs`), so a fixture can always be rebuilt and nothing is pasted from production.
3. Never copy production data into `tests/` or `backend/tests/`, not even "anonymised". Production checks are live and read-only, or run inside the Worker.
4. Tokens in fixtures are visibly fake (`th1_TEST…`) and fail the checksum ([SECURITY.md §5.2](SECURITY.md)), so the secret scan can tell them from real ones.
5. The `fixtures-synthetic` lint fails on: email addresses, phone-number shapes, URLs outside `example.com` / `example.org`, `r2.cloudflarestorage.com` hosts, and any word in a short local deny-list file that stays outside the repo (the agent keeps it in its session) **[proposal]**.

### 13.2 Files

| File | Used by |
|---|---|
| `backend/tests/fixtures.ts` | The synthetic setup code, username, password and site every Worker test shares |
| `backend/tests/import-helpers.ts` (`oldChats`, `exportRun`) | Import tests |
| `mind/evals/fixtures/*.json` | Injection and router fixtures (synthetic) |

### 13.3 Scale fixture

Generated at test start from a fixed seed, never committed as data. Year-2 sizes keep cost tests honest about index and FTS behaviour.

---

## 14. Failure policy

| Case | Rule |
|---|---|
| A test fails on `main`'s deploy | The deploy doesn't publish; the agent fixes it before anything else |
| A flaky test | Fixed or deleted within a day; a quarantine tag is not allowed |
| The live check fails | Automatic rollback; the run is red; the agent investigates |
| A cost budget is exceeded | Fix the query, or raise the budget with the DATA.md and PERFORMANCE.md updates in the same commit |
| A real-device item fails | The release is not "done"; STATUS lists the failing item |

---

## 15. Open questions / tests

| # | Question | How to settle it |
|---|---|---|
| T1 | The A15's real CSS viewport and DPR | Remote DevTools on the phone; update §10.1 |
| T2 | Does `@cloudflare/vitest-plugin` 1.4.x support hibernatable WebSockets and alarms in tests as the docs say? | First backend suite in P1 |
| T3 | Does local workerd `rowsWritten` match production billing? | Compare the meter with the Cloudflare dashboard after one week (DATA.md D2) |
| T4 | How long does the full `npm test` take on the GitHub runner at P2? | Read CI timings; split layers if over 3 min |
| T5 | Can CDP `Input.dispatchTouchEvent` reproduce the hold-and-slide gesture faithfully enough? | Compare with a device trace of the same gesture |

---

## Not built

Sections once marked as proposals that are not built and not in PLAN.md; their full text is in
[archive/NOT-BUILT-2026-11-02.md](../archive/NOT-BUILT-2026-11-02.md).

- **§10.1 Projects.** The browser suites at three phone sizes (`a15` 384 × 832, `tall` 390 × 844, `small` 360 × 740), each in day, night and reduced motion, with real touch.
  Not built: the suites run at 390 × 844 (AGENTS.md's phone size) with the mouse.
