# Repository guidance

The one page of rules for anyone, person or agent, working here. Commands are in
[README.md](README.md). The plan is [docs/process/PLAN.md](docs/process/PLAN.md); where things stand
is [docs/process/STATUS.md](docs/process/STATUS.md). Everything else in `docs/` is reference: read it
when it helps, update it when you change what it describes, but it is not law.

## Who decides, and how work goes (owner, 2026-12-02)

- **The owner decides scope, in chat.** What they say there outranks this file. The agent decides everything
  technical, builds it as well as it can be built, and keeps the owner's time free: short, plain updates; no
  questions it can answer itself. Talk to the owner in plain words; address them as "you"; otherwise use they/them.
- **One pull request per piece of work.** The owner tries it (a preview link when there is one) and merges what
  they like. Merging to `main` is what makes something live; agents never push to `main` or deploy unless the
  owner says so for that change.
- **An orchestrator may use sub-agents**, at most three heavy workers at once. Give each its own files. Machines
  are shared: browser tests on the software GPU time out when several run together.
- **Commits.** Small checkpoint commits may carry `[skip ci]`. A real commit runs CI, so it should be one you
  would stand behind.
- **Tests.** Run few tests locally: the ones for the files you changed, and `npm run preflight` before you push.
  Rely on GitHub CI for the rest. A change that touches the engine also gets the slow GPU workflow before it is
  merged (Actions › Slow › Run workflow, given the commit; the editor's software-GPU browser tests, which the
  normal checks leave out).
- **Image quality needs the truth harness** ([docs/engineering/TRUTH.md](docs/engineering/TRUTH.md)): real 40 MP
  RAFs, numbers against the last good release, and contact sheets. A change that alters the 100 % view is never
  merged on software-GPU tests alone. Say plainly what was measured and what was not, and that nothing was measured
  on a real phone GPU unless the self-test (`/lab/selftest/`) reports from one.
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
- **Every source file stays under 500 lines** (`backend/tests/unit/static.test.ts` counts a trailing
  newline, so 499 by `wc -l`): a change that adds to a file near the cap moves the new piece to its
  own module in the same area, since the mind's, the conversation's and the contract's files sit at it.
- **Schema steps** only ever add, and run in number order. Every step an object has not applied runs
  at its next start, also one numbered below a step already applied (since 2026-11-21), and health
  lists any still missing; two branches with new steps should still ship in number order.
- **The phone** (`frontend/`): plain ES modules, no build. `music/` `guitar/` `podcasts/` `astra/`
  `media/` came from the old site and are our code now: change them like any other file.
- **Photos** is the editor at `frontend/lab/editor/` (its engine `frontend/lab/engine/`); its photos and edits live
  on the phone only (no Drive, no Worker routes since 2026-11-30). Edits are documents in IndexedDB
  (`editor/app/doc/`). The render graph (`frontend/lab/engine/graph/`) is the default pipeline, with the classic one kept for one
  release as a per-photo fallback and a setting (`render.pipeline`); the view equals the export. Design:
  [docs/design/EDITOR-ARCHITECTURE.md](docs/design/EDITOR-ARCHITECTURE.md); state:
  [docs/engineering/ENGINE-STATUS.md](docs/engineering/ENGINE-STATUS.md). The AI-mask networks and the editor font
  are fetched at build time (`scripts/seg-model.mjs`, `scripts/fonts.mjs`) and never committed. The RAW decoder's wasm
  is committed: after a change in `engine/raw/`, rebuild it with `node scripts/engine-raw-build.mjs` (pinned
  toolchains; `tests/lab-engine-raw-build.test.mjs` fails until you do).
- **The mind** (`mind/`): the `th` CLI, the roles and the skills (`mind/skills/`, each ≤ 2,500 characters). Its laws are `mind/CONSTITUTION.md`; keep
  `mind/ROLES.md` under its 6,000-character cap (it is the mind's own prompt).

## Before a pull request

- `npm run preflight` passes, and the tests for what you changed.
- Read the whole diff for secrets and personal content.
- Changes to sign-in, keys, or what is stored get a second, independent read before the owner is asked to merge.
- A change the owner will notice gets a plain line in `frontend/whats-new.json`.

## How it ships (after the owner merges)

`npm run preflight` is the one command before you push, and again after merging `origin/main` into a
branch (about a minute): it rewrites the contract copies, then runs the type check, the contract check,
the site budgets, the Worker's static and line-cap tests and the mind's tests, the checks a merge most
often breaks. Merging to `main` runs Deploy: checks (skipped when Test already passed on exactly the
merged files, `scripts/tree-tested.mjs`), the Worker, then the site. Confirm the live `release.json` names
the commit. Rollback: Actions → Deploy → Run workflow with the previous commit. A line in `frontend/whats-new.json`
needs a new `id` and at most four lines: home shows it once as a card after the update.

## Design, briefly

The full system is [docs/design/DESIGN-SYSTEM.md](docs/design/DESIGN-SYSTEM.md). Home is one screen,
a chat; nothing stands on it to say all is well. Hold on an empty spot for the ring of seven apps.
Swipe right for the Briefing, left for the menu. Switzer in the shell, Satoshi in the photo editor. Quick, springy motion that respects
reduced motion. Apps that play (Music, Podcasts) open inside home and shrink into the island.
