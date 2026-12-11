# Repository guidance

The one page of rules for anyone, person or agent, working here. Commands are in
[README.md](README.md). The plan is [docs/process/PLAN.md](docs/process/PLAN.md); where things stand
is [docs/process/STATUS.md](docs/process/STATUS.md). Everything else in `docs/` is reference: read it
when it helps, update it when you change what it describes, but it is not law.

## Who decides, and how work goes (owner, 2026-12-02)

- **The owner decides scope, in chat.** What they say there outranks this file. The agent decides everything
  technical, builds it as well as it can be built, and keeps the owner's time free: short, plain updates; no
  questions it can answer itself. Talk to the owner in plain words; address them as "you"; otherwise use they/them.
- **One pull request per piece of work.** The owner reads it and merges what they like, or tells an agent, in their
  own words, to merge that one: the agent (a mind session too) then merges it once its checks pass (2026-12-11).
  Merging to `main` is what makes something live; agents never push to `main` or deploy unless the owner says so for
  that change. **No preview
  deploys:** do not run the Preview workflow (it reads and writes the owner's real data); a release that goes wrong is
  rolled back (README.md).
- **An orchestrator may use sub-agents**, at most three heavy workers at once. Give each its own files. Machines
  are shared: browser tests on the software GPU time out when several run together.
- **Commits.** Small checkpoint commits may carry `[skip ci]`. A real commit runs CI, so it should be one you
  would stand behind.
- **Tests.** Run few tests locally: the ones for the files you changed, and `npm run preflight` before you push.
  Rely on GitHub CI for the rest. The editor's software-GPU browser tests are not in the normal checks: Slow
  (`slow.yml`) runs them in twelve parts after each release, and Actions › Slow › Run workflow, given a commit, also
  runs the long real-file tests (`tests/harness/`, locally `npm run test:harness`) and the truth renders
  (`.github/workflows/fan.yml`). A change that touches the engine gets that run before it is merged. One heavy part
  locally: `node scripts/test-part.mjs <k> 12 --slow`. A failing test is fixed, not retried into green.
- **The target is the best picture against the reference raw developers** (the camera's own JPEG, darktable,
  RawTherapee), not a match with an earlier render of ours. The last good release is a guard against accidents
  (`scripts/truth/gate.json`), and may be moved on purpose, with the measurement beside it.
- **Image quality needs the truth harness** ([docs/engineering/TRUTH.md](docs/engineering/TRUTH.md)): real 40 MP
  RAFs, numbers against the references and the last good release, and contact sheets (`scripts/truth/`). A change
  that alters the 100 % view is never merged on software-GPU tests alone. Say plainly what was measured and what was
  not, and that nothing was measured on a real phone GPU unless the self-test (`/lab/selftest/`) reports from one.
- **Look at the rendered picture, not only the numbers.** Open the crops and the sheet. Look at anything on screen
  at phone size (390×844).
- **Report honestly.** Say what you did, what you did not do, what failed, and what you are unsure of. Do not call
  something done that you did not see working.
- **Ask the owner only for:** spending money, deleting data or anything irreversible, giving access or keys to
  anything, and anything that reaches other people. Approval is the owner's own words.

## Privacy (this repository is public)

- Never commit secrets, tokens, keys, private URLs, the username, where the owner lives, or personal
  content: names, notes, messages, memory, scripture copies, PDFs, song titles, listening history.
- Personal data lives only behind the owner's sign-in (the Worker and the private bucket). It never goes
  into this repository, GitHub Actions logs, or artifacts.
- Examples in code, tests and docs are invented.
- **Never commit the owner's photos**: no RAF, JPEG, crop, contact sheet, EXIF, file name or log made from one, in the
  repository, a test fixture, an Actions log, cache or artifact. Tests and the truth renders use the public CC0 files
  listed in `scripts/truth/public.json` and made-up pictures; the owner's own files stay outside the repository
  (`/home/user/th-truth/`, TRUTH.md).
- Any licence is allowed for code, data and models (owner, 2026-11-09): use the best existing work, keep its
  licence and notices with it, and keep GPL/AGPL sources available (this repository does). Icons: Phosphor (MIT). Fonts: Switzer for the shell and Satoshi for the photo
  editor, fetched at build and never committed (`node scripts/fonts.mjs`).

## Never

- Delete from the `jarvis-music` bucket.
- Put a Cloudflare or Azure credential inside an agent session.
- Point a deploy at a storage account not named `thunderhead*` (the old site shares the identity).
- Use `wrangler dev --remote`, `pull_request_target` with a checkout, or long polls in Durable Objects.

## Facts that shape the code

- **The site** is an Azure Storage static website: no response headers, so every page carries its
  CSP as its first tag (`frontend/ui/csp.txt` for the shell); no SPA fallback, so paths are
  root-absolute and every route is a real `index.html`.
- **The Worker** (`backend/`, Cloudflare, Hono, SQLite Durable Objects) is on the Free plan: 5,000,000
  rows read and 100,000 written a day. Anything that reads or writes in bulk is chunked, measured
  (`backend/tests/cost`) and held by the rows guard from 85 %.
- **Formatting:** no line-count cap on source files (the Worker's 500-line cap was cut, owner 2026-12-11). Write
  readable, normal-width TypeScript and JS formatted and linted with Biome (`biome.json`, 120-char line width; never
  crush statements onto one line), and split a file when it stops reading as one thing. **Budgets** (the byte limits in `scripts/stage.mjs`, the Worker's row
  budgets) can be raised, never quietly: change the number and, beside it, write why and the measured size, in the same
  commit.
- **Schema steps** only ever add, and run in number order. Every step an object has not applied runs
  at its next start, also one numbered below a step already applied (since 2026-11-21), and health
  lists any still missing; two branches with new steps should still ship in number order.
- **The phone** (`frontend/`): plain ES modules, no build. `music/` `guitar/` `podcasts/` `astra/`
  `media/` came from the old site and are our code now: change them like any other file.
- **Photos** is the editor at `frontend/photos/` (`frontend/lab/editor/` only redirects to it; its engine is
  `frontend/lab/engine/`, the phone's self-test `frontend/lab/selftest/`); its photos and edits live on the phone
  only (no Drive, no Worker routes since 2026-11-30). Edits are documents in IndexedDB `th-editor-doc`
  (`frontend/photos/app/doc/`); the old `th-editor` database is only read and never changed. The render graph
  (`frontend/lab/engine/graph/`) is the default pipeline; the classic one is an automatic per-photo fallback and a
  setting (`render.pipeline`), and the view equals the export. There is one process version (`graph/process.js`):
  an older edit is mapped to it when it opens, so a change to how a control renders needs a mapping in
  `app/doc/process.js`, not a new selectable version. Design:
  [docs/design/EDITOR-ARCHITECTURE.md](docs/design/EDITOR-ARCHITECTURE.md); state:
  [docs/engineering/ENGINE-STATUS.md](docs/engineering/ENGINE-STATUS.md). The AI-mask networks (about 1.9 GB) are not
  in the repository or in a release: `scripts/seg-model.mjs` fetches them for local work, and the live site serves
  them from its model store, `/seg-models/<sha256>.<ext>`, filled by `scripts/deploy-models.sh` and never deleted by
  a deploy or a rollback (README.md). The fonts are fetched at build time (`scripts/fonts.mjs`) and never committed.
  The RAW decoder's wasm is committed: after a change in `engine/raw/`, rebuild it with
  `node scripts/engine-raw-build.mjs` (pinned toolchains; `tests/lab-engine-raw-build.test.mjs` fails until you do).
- **The mind** (`mind/`): the `th` CLI, the roles and the skills (`mind/skills/`, each ≤ 5,000 characters). Its laws are `mind/CONSTITUTION.md`; keep
  `mind/ROLES.md` under its 10,000-character cap (it is the mind's own prompt; each role section stays ≤ 5,300, so it
  prints with the voice page in one hook piece).

## Before a pull request

- `npm run preflight` passes, and the tests for what you changed.
- Read the whole diff for secrets and personal content.
- Changes to sign-in, keys, or what is stored get a second, independent read before the owner is asked to merge.
- A change the owner will notice gets a plain line in `frontend/whats-new.json`.

## How it ships (after the owner merges)

`npm run preflight` is the one command before you push, and again after merging `origin/main` into a
branch (about a minute): it rewrites the contract copies, then runs the type check, the contract check,
the site budgets, the Worker's static tests and the mind's tests, the checks a merge most
often breaks. Merging to `main` runs Deploy: checks (skipped when Test already passed on exactly the
merged files, `scripts/tree-tested.mjs`), the Worker, then the site (which first adds any AI-mask model file the
live site lacks, then publishes). Confirm the live `release.json` names the commit. Rollback: Actions → Deploy → Run workflow with the previous commit. A line in `frontend/whats-new.json`
needs a new `id` and at most four lines: home shows it once as a card after the update.

## Design, briefly

The full system is [docs/design/DESIGN-SYSTEM.md](docs/design/DESIGN-SYSTEM.md). Home is one screen,
a chat; nothing stands on it to say all is well. Hold on an empty spot for the ring of seven apps.
Swipe right for the Briefing, left for the menu. Switzer in the shell, Satoshi in the photo editor. Quick, springy motion that respects
reduced motion. Apps that play (Music, Podcasts) open inside home and shrink into the island.
