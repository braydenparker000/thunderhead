# Thunderhead

One personal app: a quiet chat home that knows everything on the platform, with the
apps (Music, Guitar, Podcasts, Astra, My Media, Study, Photos) one hold away.

## Layout

| Path | What it is |
| --- | --- |
| `frontend/` | The site. Plain HTML, CSS and JavaScript, no build step. |
| `backend/` | The Cloudflare Worker `thunderhead-api` (TypeScript). See [backend/README.md](backend/README.md). |
| `shared/` | The API contract: its types, checked from the backend and the frontend, and the data and code all sides must agree on (the route table, zod schemas, the phrase lint, the report cleaner), copied for the phone and the mind by `scripts/contract.mjs`. |
| `scripts/` | Tools: `serve.mjs` (local server, behaves like Azure), `stage.mjs` (release folder + budgets), `deploy.sh` (publish to Azure); `music/upload.py` (the owner's music upload tool, signed with a key that stays on the owner's computer; needs Python 3 with mutagen, openssl, and ffmpeg for `--analyze`; SETUP.md N4); `workshop.mjs` (lists and fetches the files the owner sent from Settings › Files for the workshop, for a session the owner gave the Cloudflare account to; it only reads). |
| `tests/` | `node --test` suites: static checks, the contract check, phone-size browser checks. `tests/harness/` holds the long real-file tests of the editor (`npm run test:harness`). |
| `scripts/truth/` | The truth harness: real RAFs rendered and measured against references (docs/engineering/TRUTH.md). |
| `frontend/photos/` | The photo editor (Photos). Its engine is `frontend/lab/engine/` (the render graph in `graph/`); `frontend/lab/selftest/` is the phone's own check; `frontend/lab/editor/` only redirects. |

## Commands

```sh
npm ci                                  # install (workspaces: root + backend)
node scripts/fonts.mjs                  # fetch Switzer and Satoshi from Fontshare (not kept here: their licence forbids a public repository)
node scripts/seg-model.mjs --standard   # the AI-mask networks for local work (all of them, about 1.9 GB: drop --standard)
npx playwright install chromium         # once, if Chromium isn't installed
npm run serve                           # the site: http://127.0.0.1:8080
npm run dev                             # the Worker, local workerd: http://127.0.0.1:8787
npm test                                # everything (site, contract, backend on workerd)
node scripts/test-part.mjs 1 5          # one of CI's five site-and-mind parts (checks.yml)
node scripts/test-part.mjs 1 12 --slow  # one of Slow's twelve parts: the editor's software-GPU browser tests (fan.yml)
npm run test:harness                    # long real-file tests (tests/harness/) on windows of the public RAF; TH_FULL=1 for whole files
node scripts/test-part.mjs --measure    # re-time every file into scripts/test-durations.json (the parts' deal)
SITE_URL=https://<site> node --test tests/home-browser.test.mjs   # check the live site
```

## Before you push

`npm run preflight` is the one command (about a minute): it rewrites the contract copies, then runs the
type check, the contract check, the site budgets (`stage.mjs`), the Worker's static and line-cap tests
and the mind's tests. Run it again after merging `origin/main`: those are the checks a merge most often
breaks. `npm test` stays the full suite.

## Release and rollback

The Worker deploys from the same workflow (job `api`, before `site`; off until
`WORKER_DEPLOY_ENABLED=true`), with a smoke check and `wrangler rollback` on failure; see
[backend/README.md](backend/README.md). The site:

- **Release:** push to `main`. The Deploy workflow tests (once, in six parallel jobs: five site-and-mind parts
  and the Worker's suite; skipped when Test already passed on exactly the merged files with every suite), fills the model store
  (below), publishes `frontend/` to the storage account's `$web` container, waits until the live `release.json` names the
  commit, and runs the browser checks against the live site. Slow (`slow.yml`) then runs the editor's software-GPU tests on the
  live commit: a red mark there is fixed next, or the release is rolled back.
- **Automatic rollback:** if the live check fails, the workflow builds the previous live
  commit with its own `frontend/`, `scripts/` and `shared/`, puts it back up, checks that
  `release.json` names it, and marks the run failed.
- **Manual rollback:** Actions → Deploy → Run workflow, with the commit to put live.
  Or revert the bad commit on `main`.
- **AI mask models (the model store):** the networks and ONNX Runtime Web (about 1.9 GB) are not part of a
  release. They live at `/seg-models/<sha256>.<ext>`, a folder the deploy only ever adds to. Before Publish,
  `scripts/deploy-models.sh` lists that folder, fetches only the files this release names that it lacks
  (`scripts/seg-store.mjs`: the pinned upstream, size and SHA-256 checked) and uploads them; `deploy.sh`
  refuses to publish until every file is there, and its cleanup never removes one. A release that changes no
  model transfers nothing and does not need Hugging Face or npm. A rollback leaves the folder alone (an older
  `deploy.sh` runs with an `az` that will not delete under it); the older release's models are already there.
  The first release fills it: about 1.9 GB down and up, a few minutes, about 1.9 GB of hot blob storage
  (cents a month), growing by the size of each changed model. To prune, by hand only (no workflow runs it):
  `node scripts/prune-models.mjs --releases 10` (or `--commits <sha,…>`; `--ref` another branch) lists the store files that none of the last 10 releases on
  `main` (nor this checkout) names; it is a dry run unless given `--delete` (soft delete keeps them 7 days). A
  rollback further back than the N kept would need that release's models uploaded again (its `deploy-models.sh`).
- **Photos edits across a rollback:** edits are documents in the phone's `th-editor-doc`; the older editor reads the
  `th-editor` database, which the new one never changes. After a rollback the older editor shows each photo's edit as it was
  before the update, and does not see edits made since; they are still on the phone when the new release is back.
- **What's live:** `<site>/release.json`.
- **Between releases:** `live-watch.yml` runs the read-only live checks every 30 minutes and opens
  one issue, "The live site check is failing", after two failed runs in a row.

**Rolling the Worker back across Core step 32 (memory provenance, 2026-11-03).** The schema stays (steps
only add), but a Worker from before it ignores the `provenance` column: its profile and briefing then
take facts labelled `outside` (written after reading outside text, waiting for the owner's Keep) in as
the owner's, and a confirm or supersede it writes leaves a `user` row with no label, which reads as the
owner's own once the newer Worker is back. Roll back across it only for a real outage, keep it short,
and after rolling forward review Settings › Memory (Learned from outside, and the facts written while
the older Worker ran); [MEMORY.md §6](docs/mind/MEMORY.md#6-provenance-and-taint-rules-worker-enforced).

Deploys need these repository settings: secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
`AZURE_SUBSCRIPTION_ID`; variables `AZURE_STORAGE_ACCOUNT`, `SITE_URL`,
`AZURE_DEPLOY_ENABLED=true`.

The Azure app registration trusts this repository through a federated credential
(issuer `https://token.actions.githubusercontent.com`, audience
`api://AzureADTokenExchange`). Repositories created after July 15, 2026 sign in with
GitHub's ID-based subject, `repo:<owner>@<owner_id>/<repo>@<repo_id>:ref:refs/heads/main`,
so the credential uses that exact subject. If sign-in ever fails, the Deploy run prints
the subject Azure has to trust.
