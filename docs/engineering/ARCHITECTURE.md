# Architecture

This page shows the whole Thunderhead on one page: its parts, where each part stops, how requests move between them, and the rules every change must keep.
Read it before you touch more than one folder. Exact data shapes are in [DATA.md](DATA.md); the wire contract is in [API.md](API.md).
Fixed decisions come from [decisions.md](../process/decisions.md). Where this page goes further than a decision, the text is marked **[proposal]**.

## Rules at a glance

1. **Five places run code:** the phone (a static site on an Azure Storage static website), the Worker `thunderhead-api`, its Durable Objects, GitHub Actions, and the mind (Claude Code scheduled tasks). Nothing else of ours runs code. Until it retires (after P8), the old Worker `jarvis-hub-api` also still answers the ported apps (§11).
2. **The site is static files only.** No server code, no response headers, no rewrites. Security policy lives in a `<meta>` tag. Every app route is a real file. Every asset path starts with `/`.
3. **All private data lives behind the Worker.** It is stored in Durable Object SQLite or in the R2 bucket `thunderhead-private`. It never lives in `$web`, the repo, Actions logs or Actions artifacts.
4. **Everything on the API is under `/v1/`.** Only `GET /v1/health` and the sign-in routes answer without a token.
5. **Bearer tokens, never cookies.** Device tokens stay in IndexedDB on the phone. The server stores only their SHA-256.
6. **Two Durable Object classes in v1: `Core` and `Auth`.** `Senses`, `Music` and `Library` each arrive in their own phase, each in its own deploy.
7. **No timers or long polls inside a Durable Object.** Live updates use hibernatable WebSockets. The mind waits through `GET /v1/live/wait`, which the Worker holds for at most 25 s.
8. **Media bytes never pass through the Worker.** The phone gets presigned R2 URLs from `POST /v1/media/sign`.
9. **API changes inside `/v1` are additive.** Every client request carries `TH-Client`. `/v1/health` publishes `min_client`.
10. **Home is the one shell document; the ported apps are their own pages at first.** In P1b each existing app (Music, Guitar, Podcasts, Astra, My Media) is ported **as it is** (owner ruling 2026-10-28) and runs as its own page in its own folder, unchanged; only the new home (with the Briefing, menu, settings and sign-in) is the shell. New apps (Study) are lazily imported shell modules. Folding a ported app into the shell (so audio keeps playing across screens) is a later evolution the owner must agree to first (§7, §11).
11. **One hand-written service worker** precaches each release as a whole and never applies an update mid-song.
12. **Heavy work goes to its proper place** (see [JOBS.md](JOBS.md)): audio CPU work was to run in Actions, addressed by sha256 only (the listening pass; cut 2026-11-04, [SETUP.md N6](../process/SETUP.md)). Personal text runs in the mind's session. Row-heavy work runs as chunked DO alarm jobs. Reasoning runs only in mind sessions.
13. **No Cloudflare or Azure credential is ever inside a Claude session.** Deploy credentials live only in GitHub Actions secrets.
14. **$0 extra.** Every design must fit the free tiers in [PERFORMANCE.md](PERFORMANCE.md). Anything that would cost money is asked first.
15. **Ported apps keep calling the old Worker until their data moves** (Music P5, Guitar P6, Astra, Podcasts and My Media P8). They reach it because the new site's origin is added to the old Worker's allowed origins, a one-line old-Worker deploy that is asked first (§11, [MIGRATION.md §6](../archive/MIGRATION.md#6-cors-the-new-site-on-the-old-worker-p1b-temporary)).

---

## 1. The system on one page

```
                         ┌─────────────────────────── the owner's phone (Galaxy A15, Chrome) ───────────────────────────┐
                         │  shell: /index.html  ─ home (chat, ring, briefing, menu, + sheet)                            │
                         │          apps/settings (on demand)   island: Music, Podcasts in frames   sw.js (one SW)       │
                         │  IndexedDB: th-auth (token), small kv stores (th/idb.js)   OPFS: offline songs, PDFs          │
                         └──────┬───────────────────────────┬────────────────────────────────┬───────────────────────────┘
                 static files   │ HTTPS GET                 │ HTTPS + Bearer, WSS (ticket)   │ HTTPS GET (presigned, Range)
                                ▼                           ▼                                ▼
   ┌───────────────────────────────────┐   ┌────────────────────────────────────────┐   ┌──────────────────────────────┐
   │ Azure Storage static website      │   │ Cloudflare Worker  thunderhead-api      │   │ R2 (S3 endpoint)             │
   │ <acct>.zNN.web.core.windows.net   │   │ Hono app: cors → auth → scope → route   │   │  jarvis-music   (audio, art)  │
   │ $web: frontend/ + stubs +         │   │ cron */15 → Core.tick()                 │   │  thunderhead-private          │
   │ release.json   (public, no hdrs)  │   │ fires mind tasks (text "wake")          │   │  thunderhead-jobs             │
   └───────────────▲───────────────────┘   └──────┬──────────────┬───────────────┬───┘   └──────▲───────────▲───────────┘
                   │ az storage blob (OIDC)       │ Workers RPC  │ RPC           │ R2 bindings  │           │
                   │                              ▼              ▼               └──────────────┘           │ S3 API (scoped
   ┌───────────────┴──────────────────┐   ┌──────────────┐ ┌──────────────┐                                 │ tokens: read
   │ GitHub Actions (public repo)     │   │ DO Core       │ │ DO Auth      │   later: DO Senses (P5),       │ music, write
   │ ci.yml  deploy.yml (site + api)  │   │ "owner"       │ │ "owner"      │          DO Music  (P5),       │ jobs)
   │ (listening pass: cut 2026-11-04) ├───┤ chat, ledger, │ │ password,    │          DO Library (P7)       │
   │ wrangler deploy / rollback       │   │ proposals,    │ │ sessions,    │                                 │
   └───────────────▲──────────────────┘   │ verbs, memory │ │ agents, push │                                 │
                   │ git push (proxy)     └──────▲────────┘ └──────────────┘                                 │
   ┌───────────────┴──────────────────────────────┴──────────────────────────────────────────────────────────┴──┐
   │ The mind: Claude Code scheduled tasks on the owner's subscription                                             │
   │  mind-chat (fired by the Worker)   mind-night (fired by the day roll, 06:07 fallback)   mind-reflex (P4)      │
   │  th CLI → HTTPS + agent token → /v1/mind/brief, /v1/live/wait, /v1/messages …     PDFs extracted here (P7)    │
   └───────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Not drawn: the ported app pages (`/music/`, `/guitar/`, `/podcasts/`, `/astra/`, `/media/`, from P1b). Each is its own document with its own meta CSP and, where it had one, its own service worker. Until its data moves, it calls the old Worker `jarvis-hub-api` over HTTPS (allowed by the old Worker's origin list), and reaches the outside hosts it uses today ([SECURITY.md §4.4](SECURITY.md#44-ported-app-pages-p1b)).

Acceptance: an agent can name, for any box above, which folder holds its code (§3) and which credentials it holds (§2.2).

## 2. Components and boundaries

### 2.1 Components

| Component | Runs where | Code | Holds | Talks to | Phase |
|---|---|---|---|---|---|
| Site | Azure Storage static website, `$web` container of a `thunderhead*` account | `frontend/` | Public code only, plus `release.json` | Worker (HTTPS, WSS), R2 (presigned GET) | P0 |
| Service worker | The phone's browser, scope `/` | `frontend/sw.js` | Release caches `th-<build>`, `th-vendor` | Site only; never the API | P1 (shipped) |
| Worker `thunderhead-api` | Cloudflare `workers.dev`, Free plan | `backend/src/` | No state. Isolate caches only (session lookups ≤ 60 s) | DOs (RPC), R2 bindings, mind fire URLs, push services | P1 |
| DO `Core` | Cloudflare, one instance named `owner` | `backend/src/objects/core.ts` + `areas/*/store.ts` | Conversation, ledger, proposals, verbs, surfaces, memory, wakes, errors, settings, changes feed | Worker (RPC, WS) | P1 |
| DO `Auth` | Same, instance `owner` | `backend/src/objects/auth.ts` | Credential, recovery, sessions, throttle, notices, tickets, agents, push subscriptions | Worker (RPC). `Core` reads push subscriptions over RPC | P1 |
| DO `Senses` | Same | `objects/senses.ts` | Events (90 days hot), batches, rollups | Worker | P5 |
| DO `Music` | Same | `objects/music.ts` | Catalog, track stats, catalog log | Worker | P5 |
| DO `Library` | Same (shardable by name) | `objects/library.ts` | Books, pages + FTS5, verse refs, highlights | Worker | P7 |
| R2 `jarvis-music` | Cloudflare | — | Existing audio and art. **Never deleted from.** | Read by presigned GET, Actions (read-only token) | exists |
| R2 `thunderhead-private` | Cloudflare | — | Backups, events archive, books, files, imports, indexes, validated job results | Worker binding only; phone by presigned GET | P1 |
| R2 `thunderhead-jobs` | — | — | Not made: Actions results come through the Worker into `thunderhead-private/jobs/incoming/` ([JOBS.md §3](JOBS.md)) | — | — |
| GitHub Actions | GitHub-hosted runners (public logs) | `.github/workflows/` | Deploy secrets only | Azure (OIDC), Cloudflare (API token), R2 jobs | P0 |
| Mind | Claude Code cloud sessions | `mind/` | One agent token per task environment | Worker (HTTPS), GitHub (git proxy) | P2 |
| Muse | The existing external helper | — | A `muse`-scoped agent token | `/v1/work/*` only | P4 |
| Ported app pages (Music, Guitar, Podcasts, Astra, My Media) | The phone's browser, each its own document at `/music/`, `/guitar/`, `/podcasts/`, `/astra/`, `/media/` | `frontend/<folder>/` + the old shared files they load under `frontend/assets/` (copied as they are) | Their own phone storage under their old names (localStorage, IndexedDB, caches); no new-site token | The old Worker until their data moves; the outside hosts they use today | P1b |
| Old Worker `jarvis-hub-api` | Cloudflare, same account | old repo | The old data; exported once (P3) | Ported pages and old pages (CORS allowlist `FRONTEND_ORIGINS`) | until after P8 |

### 2.2 Who holds which credential

| Credential | Lives in | Can do | Never in |
|---|---|---|---|
| Device session token `th1_…` | Phone IndexedDB `th-auth`; server keeps only its SHA-256 in `Auth` | Everything the owner can do | Logs, URLs, localStorage |
| Agent keys `thm_…` (roles `mind:chat`, `mind:night`, `mind:reflex`) and `thc_…` (role `ci`) | The matching Claude environment's network secret `TH_TOKEN`, or the GitHub environment secret `TH_CI_TOKEN`; hash in `Auth.agents` | That role's scopes ([API.md §3](API.md#3-principals-and-scopes)) | The repo, Actions logs |
| Muse key `ths_…` | Muse's environment; hash in `Auth.agents` | `/v1/work/*`, its own thread | Anywhere else |
| Azure OIDC (the old site's app registration, Storage Blob Data Contributor on the `thunderhead*` account) | Federated trust; IDs as GitHub secrets | Write `$web` | Claude sessions |
| `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit, one account) | GitHub secret | Deploy, roll back, set Worker secrets | Claude sessions |
| R2 sign key (Object Read on `jarvis-music` + `thunderhead-private`) | Worker secrets `R2_SIGN_ACCESS_KEY_ID`, `R2_SIGN_SECRET` | Presign GETs | Actions, sessions |
| R2 Actions key (read `jarvis-music` only) and the `jobs-audio` `ci` key: **cut 2026-11-04** with the listening pass (SETUP.md N6 says what to remove) | GitHub environment `jobs` | Read audio bytes by sha256; send job results through the Worker | The Worker, sessions |
| Mind fire secrets `ROUTINE_CHAT_URL` + `ROUTINE_CHAT_TOKEN`, `ROUTINE_NIGHT_URL` + `ROUTINE_NIGHT_TOKEN`, `ROUTINE_REFLEX_URL` + `ROUTINE_REFLEX_TOKEN` (P4) (names as in [RUNTIME.md §2](../mind/RUNTIME.md)) | Worker secrets | Fire `mind-chat`, `mind-night`, `mind-reflex` with text `wake` | Everywhere else |

The full inventory, with rotation steps, is in [SECURITY.md](SECURITY.md) and [OPERATIONS.md §6](OPERATIONS.md#6-secret-rotation).

Acceptance: `tests/` grep checks that `backend/src` reads no `env.X` that is missing from `wrangler.jsonc` vars or the secrets list in SECURITY.md (test name `env-inventory`).

### 2.3 Boundaries that code must never cross

| Boundary | Rule | Enforced by |
|---|---|---|
| Site ↔ private data | `$web` is always world-readable. Nothing personal is ever staged. | `site.test.mjs` (no outside hosts, no secrets); review of the diff |
| Actions ↔ private data | Actions never hold a credential for `thunderhead-private` or any Worker token above `ci`. | Secrets inventory test; no binding of that bucket in any workflow |
| Session ↔ cloud credentials | No Cloudflare or Azure credential inside a Claude session. Break-glass and token rotation are Worker endpoints. | Decision (2026-10-28). PreToolUse hook denies `wrangler deploy`, `wrangler secret` and `wrangler dev --remote` in mind roles |
| Worker ↔ `jarvis-music` | No delete. `put` only in the reviewed `backend/src/areas/music/upload.ts`. | `no-music-delete` test greps `MEDIA.delete` and `MEDIA.put` |
| DO ↔ time | No `setTimeout` or `setInterval` in `backend/src/objects/` or any `store.ts`. | `no-timers-in-do` test |
| Route ↔ scope | Every route declares a scope. Unlisted means deny. | `route-scopes` test: each route without a token returns 401 |

---

## 3. Repository layout

```
thunderhead/
  AGENTS.md  CLAUDE.md  README.md      rules, entry point, commands
  package.json  package-lock.json      npm workspaces: ".", "backend", "mind"; one `npm test`
  biome.json  tsconfig.json            one lint/format config; tsc checks backend, shared, frontend JSDoc, mind
  .github/workflows/                   checks.yml (the tests, in 6 parallel jobs), called by ci.yml (non-main pushes) and deploy.yml (test → api → site); live-watch.yml (the deeper live checks; the Worker's cron looks at the site every 15 min)
  .github/dependabot.yml               monthly, grouped
  .claude/settings.json                mind hooks: SessionStart, Stop (bounded), PreToolUse per TH_ROLE
  shared/contract/                     the contract: types (api.ts refs.ts errors.ts …) and the runtime data and code the Worker, the phone and th share: the route table (routes.ts), zod schemas (verbs, surfaces, proposals, reader), the phrase lint (lint.ts), the report cleaner (reports-clean.ts); index.ts feeds scripts/contract.mjs
  frontend/                            the site: plain ES modules, no build, // @ts-check + JSDoc
    index.html 404.html                the shell (home) and the not-found page
    manifest.webmanifest sw.js sw-kill.js config.js whats-new.json
    ui/                                tokens.css, shell/plain/forms/auth CSS, theme.js, launch.js, errors.js, icons.svg, csp.txt, csp-signin.txt
    th/                                shared modules: api.js client.js session.js idb.js motion.js contract.js (generated), and one folder per feature: chat/ island/ briefing/ convos/ decide/ commands/ dictate/ music/ podcasts/ guitar/ ported/ push/ news/ …
    th/registry/                       apps.js verbs.js surfaces.js memory.js: what the ring, device verbs, surfaces and the Memory page read (EXTENDING.md rule 3)
    apps/home/                         home: home.js (the ring, swipes, menu), boot.js (sign-in, Settings, cards), pinned.js, its CSS
    apps/settings/                     Settings and its pages, imported by home on demand
    apps/study/                        Study, loaded by its own page study/index.html
    signin/ setup/ recover/ import/    the sign-in pages and the phone-data import page, each its own index.html
    lab/                               test pages: feel/, island/, stream/
    music/ guitar/ podcasts/ astra/ media/   ported apps (P1b), each its own page; Music and Podcasts also open inside home in a frame (th/island)
    assets/                            old shared files the ported pages load, at the same paths (config.js, error-report.js, libmedia/, …; listed in ported.json)
    ported.json                        per ported folder: old source path, allowed adjustments, outside-host allowlist (written by scripts/ported.mjs)
    vendor/<lib>-<version>/            pinned third-party ESM with LICENSE and a recorded sha256
  backend/                             the Worker: TypeScript, Hono, zod, aws4fetch
    wrangler.jsonc  vitest.config.ts  worker-configuration.d.ts (generated)
    src/index.ts src/app.ts            entry; middleware order
    src/http/                          cors auth scope errors validate paging client-version
    src/lib/                           ids time refs log r2sign wake push hash
    src/objects/                       base.ts auth.ts core.ts (with core-*.ts) senses.ts music.ts library.ts, each with its *.migrations.ts
    src/areas/<area>/                  routes.ts store.ts schema.ts — one folder per API area
    tests/                             unit/ integration/ cost/ migrations/ import/ restore/ fixtures/
  mind/                                CONSTITUTION.md ROLES.md README.md bin/ cli/ hooks/ evals/ jobs/ tests/
  scripts/                             serve.mjs stage.mjs site-config.mjs deploy.sh contract.mjs ported.mjs fonts.mjs test-part.mjs eval-diff.mjs icons.mjs, music/
  tests/                               site + browser + live checks for the frontend; budgets.json
  docs/                                product/ design/ engineering/ mind/ process/ archive/ (this suite)
```

One line per root:

| Folder | What lives there | Never there |
|---|---|---|
| `frontend/` | Everything served from `$web`. What is in Git is what runs on the phone. Ported folders are the old apps as they are, plus only the adjustments listed in `ported.json` | Secrets, personal content, build output |
| `backend/` | The Worker and its Durable Objects, with their tests | Frontend code |
| `mind/` | The mind's CLI, hooks, laws, skills, and the eval harness with synthetic fixtures | Private probes (they live in the Worker) |
| `shared/` | The contract: request/response, event, ref and error types checked from all three sides, and the runtime data and code they must agree on (route table, zod schemas, phrase lint, report cleaner), read directly by the Worker and copied for the phone and `th` by `scripts/contract.mjs` | Anything that touches storage, the network or the DOM |
| `scripts/` | Maintained tools that run on a laptop or a runner | One-off scripts |
| `tests/` | Frontend static, unit, browser and live read-only checks | Real data |
| `docs/` | This suite. Owner rulings in `process/decisions.md` | Personal data |

Acceptance: `tsc --noEmit` from the root passes over `backend/`, `shared/`, `mind/` and the frontend's JSDoc. Changing a field in `shared/contract/api.ts` without updating its users fails CI.

---

## 4. Request paths

### 4.1 Phone → Worker → Durable Object (every API call)

1. The page calls `api(path, …)` in `frontend/th/api.js`. It adds `Authorization: Bearer th1_…`, `TH-Client: <build>.<sha7>` and `Content-Type: application/json`. The default timeout is 15 s.
2. Chrome sends a CORS preflight. The `Authorization` header always triggers one. The Worker answers it with `Access-Control-Max-Age: 7200`, so it repeats at most every 2 h per URL.
3. Worker middleware runs in this fixed order: `requestId` → `cors` → `clientVersion` → `bodyLimit` → `auth` → `scope` → route → `onError`.
4. `auth` hashes the token (SHA-256), then looks it up in the isolate cache (60 s TTL). On a miss it calls `Auth.verify(hash)` (1 DO request). The result is a `Principal`, or 401.
5. The route validates input with zod, then calls one RPC method on the DO that owns the data, e.g. `env.CORE.getByName('owner').postMessage(input, principal)`.
6. The DO method runs its SQL in one `transactionSync`, appends a row to `changes` if anything changed, and returns. It never awaits a timer.
7. The Worker returns JSON with `Cache-Control: no-store`.

Cost per call: 1 Worker request, plus 1 preflight at most every 2 h, ≤ 1 `Auth` request per isolate-minute, and 1 data-DO request. Acceptance: the cost test for `PUT /v1/messages/:id` asserts exactly 1 `Core` RPC and the row budget in [PERFORMANCE.md §4](PERFORMANCE.md#4-backend-budgets).

### 4.2 Live updates on the phone

1. `POST /v1/live/ticket` returns `{ticket, expires_at}`. The ticket is valid 30 s and single-use.
2. The phone opens `wss://<worker>/v1/live?ticket=…`. The Worker checks the ticket and forwards the upgrade to `Core`, which calls `ctx.acceptWebSocket(ws, ['device:<session_id>'])`.
3. On every committed change, `Core` sends `{"t":"changed","seq":N,"kinds":[…]}` to every socket. Sending is free. `Core` then hibernates.
4. The phone fetches `GET /v1/changes?after=<last seq>` and applies the result.
5. The phone sends the text `ping` every 50 s. `Core` answers it through `setWebSocketAutoResponse('ping','pong')`, which does not wake the object.
6. If the socket closes, the phone reconnects with a new ticket after 1 s, 2 s, 4 s … capped at 60 s. On `visibilitychange → visible` it reconnects at once.

Acceptance: an integration test with two sockets sees one `changed` frame per committed write. A Playwright test kills the socket and sees the client catch up through `/v1/changes` within 5 s.

### 4.3 Mind → Worker (wake, brief, listen, reply)

```
owner sends a message ─► PUT /v1/messages/:id ─► Core stores it, bumps seq
     │                                            │ is a mind-chat lease live? ── yes ─► the waiting /v1/live/wait returns
     │                                            └ no ─► Core writes a wakes row; the Worker POSTs the fire URL, text "wake"
     ▼
mind-chat session starts ─► SessionStart hook: `th brief --claim` ─► POST /v1/mind/brief {claim:true}
     ─► Core binds the session to the oldest open wake and returns the briefing core (≤ 9,500 chars) + full text
     ─► the model replies: `th say` ─► PUT /v1/messages/:id (role mind, reply_to […])
     ─► `th wait`: loops GET /v1/live/wait?after=<seq> (each take ≤ 25 s; renews the lease)
     ─► ends after the idle cutoff or on `day_closed`: `th note` ─► POST /v1/mind/notes
```

- `GET /v1/live/wait` is held by the **Worker**. The Worker opens a WebSocket to `Core`, which accepts it with the hibernation API. The Worker waits up to 25 s for a `changed` frame, then returns. `Core` holds no timer, and the Worker's wall-clock wait is not billed on Free. Gate: test X1 in [OPERATIONS.md §10](OPERATIONS.md#10-open-questions--tests). The fallback is a 15 s short poll of `/v1/changes`.
- Wake caps, retries and the honest "isn't waking" line are specified in [RUNTIME.md](../mind/RUNTIME.md).

### 4.4 Actions → R2 jobs → Worker

**Cut 2026-11-04** with the listening pass ([SETUP.md N6](../process/SETUP.md)): there is no `jobs-audio.yml`; the steps below are kept for the record.

1. `mind-night` asks `GET /v1/jobs/next?kind=audio.analysis`. It receives a spec `{job_id, kind, v, shas[]}` with sha256 keys only.
2. It dispatches `jobs-audio.yml` with the single `workflow_dispatch` input `job_id`. The workflow fetches the spec with `TH_CI_TOKEN`, so no hash ever shows on the public run page.
3. Actions reads `jarvis-music/native/audio/<sha256>.opus` with a read-only key. It uploads its results through the Worker (`PUT /v1/jobs/:id/files/:name`, the `ci` key), which keeps them under `thunderhead-private/jobs/incoming/<job_id>/` until collected. Logs print counts and durations only.
4. `POST /v1/jobs/:id/collect` (scope `mind:night` or `ci`) makes the Worker check the manifest and queue a chunked DO job that validates every result, applies the valid ones to `Music.analysis` under the bulk lane, deletes the raw files and rebuilds the phone's file.

Details and validation rules are in [JOBS.md](JOBS.md).

### 4.5 Cron

- One cron, `*/15 * * * *`, calls `Core.tick()`.
- `tick` runs the watchdogs ([OPERATIONS.md §8](OPERATIONS.md#82-watchdogs-coretick-every-15-min)), checks the day roll (04:00 local after 60 quiet minutes), and calls `ensureAlarm()` on each DO class that exists. That is ≤ 5 DO requests per tick, or 480 a day.
- Each DO keeps one alarm, set to its earliest due job. `setAlarm` runs only when that time changes, because each call costs 1 row written.

---

## 5. Consequences of hosting on an Azure Storage static website

The owner ruled out Static Web Apps and Cloudflare hosting (decisions, 2026-10-28). These rules follow from that.

| Fact about the host | Consequence | Where it is enforced | Acceptance check |
|---|---|---|---|
| No custom response headers | The CSP is a `<meta http-equiv>` placed right after `<meta charset>`. On the shell and every new page it is byte-for-byte equal to `frontend/ui/csp.txt` (no outside hosts). Each ported page keeps its own meta CSP, allowing exactly what that app loads today (per-app list in [SECURITY.md §4.4](SECURITY.md#44-ported-app-pages-p1b)). `frame-ancestors`, HSTS, `nosniff`, `X-Robots-Tag`, COOP/COEP and reporting are impossible. A JS frame guard (`if (top !== self)` → hide and stop) replaces `frame-ancestors`. `securitypolicyviolation` events are posted to `/v1/ops/errors`. | `site.test.mjs` "every page carries the CSP…" | Static test passes for every `*.html` |
| `connect-src` must name the API | When the API lands (P1), `csp.txt` adds `https://thunderhead-api.<sub>.workers.dev wss://thunderhead-api.<sub>.workers.dev`. In P5 it adds `https://<account>.r2.cloudflarestorage.com` to `connect-src`, `img-src` and `media-src`. | `csp.txt` is the one source; the test compares every page with it | The browser test has zero CSP console errors |
| No SPA fallback | Every app route is a real file. `scripts/stage.mjs` copies `index.html` to `<route>/index.html` for each route in `APP_ROUTES` (`scripts/site-config.mjs`: `settings`, `settings/<page>`, `share`, …), and `serve.mjs` answers the same routes locally. A folder that already holds its own `index.html` (a ported app, Study) is never overwritten. App URLs have exactly one path segment (`/music/`); deeper state goes in the query or hash (`/music/?album=…`). | `stage.mjs`; a stage test checks every stub exists and is byte-equal to `index.html` | A shell route stub returns 200 with the shell, and `GET /music/` returns 200 with the ported player's own page, on the live site |
| `/dir` serves `index.html` with no redirect | Relative URLs break on `/music` (no slash). Every `src`/`href` is root-absolute, including inside ported pages (one of their allowed adjustments). | `site.test.mjs` root-absolute test | Loading `/music` (no slash) shows no 404 assets |
| Missing files return `404.html` with status 404 | `404.html` is a plain page with "Nothing here." and a home link, on the shell's field (theme, fonts, tokens, `plain.css`, `shell.css`). It needs the storage account's error document set to `404.html` (SETUP.md step 7); without it Azure answers with its own page, still 404. | `live.test.mjs` "missing files get a 404" | `GET /no-such-file.js` → 404 |
| HTTPS only; `http://` returns 400 | No HTTP links anywhere | No-outside-hosts test | — |
| `$web` is world-readable | Never stage personal data. `release.json` holds only `{commit, build, staged_at}`. | Diff review; secret scan | — |
| No compression | Files are served as uploaded. Option **[proposal]**: stage brotli-compressed copies of `.js .css .html .svg .json` and upload them with `Content-Encoding: br`. Adopt only after a live check shows Chrome and the test runner decode them. | Open question O3 | `curl -sI` shows `content-encoding: br` and the page loads clean |
| Blob uploads are not atomic | `deploy.sh` uploads `ui/*`, then `apps/*`, then everything else, then `release.json` last. It waits until the live `release.json` names the commit, then prunes stale blobs (at most 50; soft delete keeps them 7 days). | `scripts/deploy.sh` | The Deploy run reads back the commit |
| Content types come from the CLI's `mimetypes` | `.js` arrives as `application/javascript`, which browsers accept for modules. `.woff2` as `font/woff2`. | `live.test.mjs` content-type checks | — |
| Cache headers are per blob | Every blob is uploaded with `Cache-Control: no-cache`. Browsers revalidate with ETag; the service worker makes repeat loads instant. Vendor paths are versioned and the SW treats them as immutable. | `deploy.sh` | — |

---

## 6. Version skew between the phone and the API

A cached shell can be days old when it calls a newer Worker. Rules:

1. **Build number.** `stage.mjs` stamps `build` = `git rev-list --count HEAD` on `main`, a monotonic integer because force pushes are blocked. It writes the build into `release.json`, `config.js` (`export const RELEASE = {build, commit}`) and `sw.js` (`const BUILD = …`).
2. **Header.** Every request sends `TH-Client: <build>.<sha7>`, e.g. `TH-Client: 412.1a2b3c4`. The mind's CLI sends `TH-Client: th/<version>`, and Actions sends `TH-Client: ci/<build>`.
3. **Minimum.** `GET /v1/health` returns `min_client` (an integer build). Every response also carries `TH-Min-Client: <int>`, so the shell learns it without polling.
4. **Below the minimum.** The Worker answers `426 client_outdated` for **writes only**. Reads keep working, so an old shell can still show data. The shell shows the update line from [COPY.md](../design/COPY.md) and applies the waiting service worker update by the safe-update rule (§8.3).
5. **Additive only.** Inside `/v1`, fields are only added. A removal or a change of meaning needs a new path (`/v2/<area>` for that area only), and `min_client` rises only when an old client would corrupt data.
6. **Events and payloads.** An event `type` is never repurposed; a new shape gets a new type (`music.skip.v2`). JSON columns and payloads carry `"v": n`. Surfaces and verbs carry a `schema` integer, and a client ignores a payload whose `schema` is higher than it knows.
7. **Test.** CI keeps one N-1 client fixture: the previous build's `frontend/th/api.js` request shapes, replayed against the new Worker in vitest. Every one must succeed.

Acceptance: an integration test sets `MIN_CLIENT=500`, sends `TH-Client: 499.abc1234` and gets 426 on `PUT /v1/messages/:id`, but 200 on `GET /v1/changes`.

---

## 7. The frontend: the shell, its apps, and the ported apps

0. **Ported apps (P1b) are their own pages.** Music, Guitar, Podcasts, Astra and My Media are their own documents in their own folders (§11), our code now (AGENTS.md). Home opens Music and Podcasts as a layer inside itself: each runs in a retained frame (`th/island/frames.js`) that grows from the ring and shrinks into the island, so it keeps playing behind the chat ([HOME.md §12](../product/HOME.md)). The others open by a normal navigation to `/<folder>/`, the app's colour growing from where it was chosen (`ui/launch.js`).
1. **The shell** is `/index.html`: home (the chat, the ring, the Briefing, the menu, the + sheet) from `apps/home/home.js` and `apps/home/boot.js`, the island (`th/island/`), and the toast and sheet layers. It stays loaded while the owner is on home or in an app opened inside it.
2. **Shell apps** live in `frontend/apps/<id>/`: `home`, `settings` and `study`. They share no mount interface. Settings is imported by home on demand (`import('/apps/settings/settings.js')`, preloaded once the menu is ready) and opens full screen over the shell. Study is its own page: `/study/index.html` loads `apps/study/main.js`. Routes without a page of their own (`settings`, `settings/<page>`, `share`, …) get a copy of the shell at stage time, from `APP_ROUTES` in `scripts/site-config.mjs` (§5).
3. **Shared code** lives in `frontend/th/`: the API client (`api.js`, `client.js`), the session (`session.js`), motion (`motion.js`), the generated contract (`contract.js`, from `scripts/contract.mjs`) and one folder per feature (`chat/`, `island/`, `briefing/`, `convos/`, `decide/`, `commands/`, `dictate/`, `music/`, `podcasts/`, `guitar/`, `ported/`, `push/`, `news/` …).
4. **Registries** in `frontend/th/registry/` are how the phone answers the contract: `apps.js` (each app's colour and icon; the ring, reply chips and deep links derive from it), `verbs.js` (device verb executors keyed by verb and schema version; an unknown one answers `unsupported_verb`; an executor returns its result and, for `undo: 'reported'` verbs, its inverse), `surfaces.js` (renderers; an unknown kind becomes the generic card with its `why`) and `memory.js` (how the Memory page names fact kinds, sources and refs). [EXTENDING.md](EXTENDING.md) rule 3 has the steps; `tests/registries.test.mjs` checks them against the contract.
5. **Styles** come from one token file (`ui/tokens.css`) and the shell's CSS (`ui/shell.css`, `plain.css`, `forms.css`, `auth.css`); each shell app adds its own (`apps/home/*.css`, `apps/settings/settings.css`, `apps/study/study.css`).
6. **Routing.** The storage website has no rewrites, so every route is a real file and deeper places are queries (`/study/?book=…`). Overlays and opened apps are history entries created only from a user gesture, so system Back closes them; Back at the home root leaves the app as normal and is never trapped. Exact gestures are in [GESTURES.md](../design/GESTURES.md).
7. **Heavy engines** (pdf.js in Study; each ported app's own libraries) load only in their app.
8. **Code rules** for the shell and its apps: ES modules; files of 400 lines or fewer; logic without DOM in its own module with a `node --test`; `// @ts-check` on every file; no globals except `window.th` in development.

Acceptance: `tests/registries.test.mjs` checks the registries against the contract; the browser suites (`tests/*-browser.test.mjs`) open home, the ring, the island, Settings and Study at phone size.

---

## 8. Service worker

### 8.1 Strategy per request

| Request | Strategy |
|---|---|
| Navigation inside scope `/`, except the ported folders (`/music/`, `/guitar/`, `/podcasts/`, `/astra/`, `/media/`) and `/assets/` | The cached `/index.html` from `th-<build>`; the network if it is missing. Offline still opens the app. |
| Anything under a ported folder or `/assets/` | **Not intercepted** by the shell worker (network, or the ported app's own service worker, which keeps its own folder scope, e.g. `/music/`, as on the old site) |
| Same-origin code, CSS, fonts, icons, and `/config.js` | Cache-first from `th-<build>`. Everything is precached at install. `config.js` is written by the same deploy as the release and is in its precache, so a start never waits on the network for it (it is the first import of the first module). |
| The new photo editor's own files (`/photos/`, `/lab/engine/`: 13 MB, most of it the RAW decoder) | Not precached (every release would fetch them again on every phone). Kept in `th-lab-<build>` once the editor has been opened with a signal (`sw.js` `keepEditor`, from `/lab/offline.json`: each file with its size and hash, so a later release fetches only what changed and takes the rest from the release before). Served from this release's kept copy, else the network, else, with no signal, the newest release kept whole. The owner's `photos.offline` turns the keeping off. |
| `/vendor/<lib>-<version>/…` | Cache-first from `th-vendor`, shared across builds (paths never change content). |
| `/release.json` | Network-first with a 3 s timeout, then cache. |
| Worker API, WebSocket | **Not intercepted.** |
| R2 presigned URLs | Not intercepted by the shell's worker. The ported player's own worker (`music/sw.js` with `th/music/bridge.js`, P5) fetches them for the player's library requests and passes the bytes through unchanged ([MUSIC.md](../product/apps/MUSIC.md), [SECURITY.md §4.4](SECURITY.md)). |
| `GET /share/?title=&text=&url=` | The share target (P8, built): the shell, which puts "Shared: …" in the ask bar for the owner's words and sets the address back to `/`. Images (a `POST` the worker would take) wait. |

### 8.2 Install and activate

1. `install`: fetch `/precache.json` (written by `stage.mjs`, mirrored by `scripts/serve.mjs`: every file except `vendor/`, the route stubs, the ported folders and `/assets/`, each with its size and SHA-256 hash) with `cache: 'no-store'`. A file whose path and hash match the list of the newest earlier release kept whole (`th-<n>` holding its own `/precache.json`) is copied from that cache once its byte length equals the listed size; every other file is fetched with `cache: 'reload'` and checked against its size. The list goes into `th-<build>` last, saying the release is whole. If any file fails or is short (a half-uploaded release), the install fails and the old worker stays.
2. `activate`: delete only caches named `th-<n>` where `n` ≠ the current build. It never deletes `th-vendor` or any cache an app created (offline audio, PDFs).
3. Precaching all app code (not just the shell) is what stops an old shell from lazily loading a new app module.

### 8.3 Safe update

1. The shell calls `registration.update()` on `visibilitychange → visible`, at most once an hour.
2. A new worker installs fully, then waits.
3. The shell applies it only when **all** hold: nothing is playing, the ask bar is empty, no sheet is open, nothing the owner is making is under way, and the visible screen is home or an idle app. Under way (`th/update.js` `BUSY`): a voice memo recording (`#ask.recording`), files or a stopped memo picked and not sent (`#ask.hasfiles`), dictation (`#ask.listening`, `#ask.finishing`), the Remind sheet (`.remind`), an old conversation (`#home.pastview`), or any place but home, such as the Briefing (`#home[inert]`). It then posts `{type:'skipWaiting'}`, waits for `controllerchange`, and reloads behind a 150 ms fade. The page going out of view is the safest moment: a waiting worker is applied then, by the same rule except that the owner need not be looking and a focused but empty field holds nothing to lose (`update-rules.js` `safeWhenHidden`), and the page reloads at once.
4. If that moment never comes, the update applies at the next cold start.
5. `TH-Min-Client` above the running build makes the update "wanted". The shell shows the update line and applies at the next safe moment.
6. The editor's pages (`/photos/`, `/lab/engine/`) do not wait for the shell. The worker in charge serves the editor it kept, the release before's, so a phone that goes straight to them would stay on old code. When one opens with a signal it calls `registration.update()`, applies a waiting worker once nothing is open that a reload would lose (`frontend/lab/engine/fresh.js`), and reloads. Their own label is `lab/engine/build.js`, one of the kept files, so it names the code that ran; `/config.js` comes from the release in charge, not the kept editor, and cannot.
7. When the worker in charge changes under a shell page that did not ask (rule 6), that page reloads at its own next safe moment by rule 3.

### 8.3a Push subscription

The worker handles `pushsubscriptionchange`: it subscribes again with the old subscription's key (or takes the browser's new one) and sends it to the Worker (`PUT /v1/push/subscription`) with this phone's stored session, as `th/push/phone.js` does. At each start `recheck()` also sends the current subscription again when it was last sent more than 24 hours ago (`th/push/due.js`; the time is kept in `localStorage` `th.push.sent`), so a subscription the Worker dropped comes back within a day. Settings' "Send a test" that reaches no phone while the switch reads On sends the subscription again and tries once more; it never asks to turn the switch off and on.

### 8.4 Kill switch

`frontend/sw-kill.js` clears every `th-*` cache and unregisters itself. The runbook [OPERATIONS.md §3.3](OPERATIONS.md#33-emergency-service-worker-kill-switch) publishes it as `/sw.js`.

Acceptance (Playwright, local server): serve build A, then B. While a fake `audio.playing` flag is set, no reload happens. When it clears, B is active within 2 s, and the `th-A` cache is gone while `th-vendor` remains.

---

## 9. Key conventions

| Area | Convention |
|---|---|
| Names | snake_case on the wire, in SQL and in client objects; no mapping layer |
| IDs | UUIDv7 strings, generated by whoever creates the thing (the client for messages and events) |
| Time | `*_at` = integer ms UTC. `day` = `YYYY-MM-DD` in the owner's logical day ([DATA.md §2.2](DATA.md#22-time)) |
| Pointers | `ref` strings `<kind>:<id>[#<fragment>]` ([DATA.md §2.3](DATA.md#23-refs)) |
| Errors | `{error:{code, message, details?, request_id}}` with stable snake_case codes ([API.md §6](API.md#6-errors)) |
| Backend structure | All SQL in the area's `store.ts`. DO classes are thin RPC facades. Migrations are expand-only. Every bulk job is chunked and resumable. |
| Frontend structure | Shared code in `th/`, one folder per feature; device verbs in `th/registry/verbs.js` return their result and, for `undo: 'reported'` verbs, their inverse; no inline script or style blocks |
| Logs | One JSON line per request: `{evt, route, status, ms, cpu_ms?, rows_w, rows_r, do_calls}`. Never bodies, tokens, titles, refs to personal items, or push endpoints. |
| Dependencies | Exact versions, lockfile committed. No GPL, AGPL or non-commercial licences, with one named exception: libmedia stays in Astra (owner ruling 2026-10-28; its licence files sit beside it, and it may not be used outside `/astra/`). Ported apps keep the libraries they load today (Songsterr stays Guitar's tab source; owner ruling). Runtime deps of the Worker: `hono`, `zod`, `aws4fetch` only. |
| Owner time zone | Stored as the `Core` setting `owner.tz` (IANA name), sent by home whenever the Worker's differs (2026-11-01), **not** as a `wrangler.jsonc` var, so the public repo holds no location |

---

## 10. What ships in which phase

| Phase | Architecture added |
|---|---|
| P0 | Site on the storage website, deploy with auto-rollback, meta CSP, self-hosted fonts |
| P1 | Worker, `Core` + `Auth`, sign-in, devices, agents, `/v1/health`, deploy job `api`, service worker, `config.js` |
| P1b | The five ported app pages, copied as they are (§11); per-page CSPs; the old Worker's origin list gains the new site (ask first); phone-local data restored on the new origin |
| P2 | Threads, messages, FTS5, live WebSocket, `/v1/live/wait`, mind wakes, `th` CLI, `mind-chat` |
| P3 | Import from the old Worker, memory v1, ledger undo for memory, `mind-night` |
| P4 | Proposals approved by a device tap or the owner's own words, role enforcement, `mind-reflex`, watchdogs, weekly backups, restore drill, export, Muse work orders |
| P5 | `Senses` and `Music` (two deploys), presigned media, R2 CORS, `jobs-audio.yml` (cut 2026-11-04); the ported player switches to the new Worker. Router + view transitions only if the owner agrees |
| P6 | Guitar's data moves to the new Worker (Songsterr stays the tab source) |
| P7 | `Library` + Study |
| P8 | Briefing data (weather and app tiles); Astra, Podcasts and My Media data moves; push. Then the old Worker can retire (zero callers for 7 days, then an owner-approved proposal) |
| P9 | The meter |

---

## 11. The as-is port (P1b)

Owner ruling 2026-10-28: the existing apps come over **as they are** first. Each later change is an evolution the owner agrees to first ([ROADMAP.md](../archive/ROADMAP.md) rule 6). The full plan, with the data move and the checklist, is in [MIGRATION.md §5](../archive/MIGRATION.md#5-the-as-is-port-and-phone-local-data-p1b).

| Item | Rule |
|---|---|
| What is copied | From the old repo's `frontend/`: `claude-player/` → `music/`, `guitar/` → `guitar/`, `podcasts/` → `podcasts/`, `astra/` → `astra/` (with libmedia, owner ruling), `mymedia/` → `media/`, plus every old shared file they load, at the same path under `/assets/` (today: `config.js`, `error-report.js`, `file-save.js`, `shell.css`, `premium.css`, `ui.js`, `pip-diagnostics.js`, `libmedia/`; never `drive-config.json`, which holds private Drive IDs). Found by following every `src`, `href`, `import` and `fetch` path from each app's pages; the list is recorded in `frontend/ported.json`. Songsterr stays Guitar's tab source (owner ruling). |
| Allowed adjustments (nothing else) | 1. Asset and link paths made root-absolute and moved to the new folder name (`/claude-player/…` → `/music/…`). 2. Real route folders: each app's `index.html` sits in its folder, so `/music/` is a real file. 3. The API address, only where an app derives it from its own site (`location.origin` or a relative URL); an address that is already the old Worker's absolute URL (`/assets/config.js` `API_ORIGIN`, the player's library URL) stays as it is. 4. The page's meta CSP keeps its old content plus only what those three changes need. Every adjustment is a line in `ported.json`. |
| How a ported page reaches the old Worker | Unchanged code calls `https://jarvis-hub-api.<sub>.workers.dev` as before. The old Worker answers only allowed origins (its `FRONTEND_ORIGINS` set in the old repo's `backend/origins.js`), so the new site's exact origin is added there: a one-line old-Worker deploy, asked first, with the old version id recorded as its rollback target ([MIGRATION.md §6](../archive/MIGRATION.md#6-cors-the-new-site-on-the-old-worker-p1b-temporary)). The routes used are the ones the old pages use today ([MIGRATION.md §2.5](../archive/MIGRATION.md#25-callers-of-the-old-worker)). No new-site token is sent to the old Worker, and the old sign-in does not come over. |
| Phone-local data | Browser storage is per origin. The owner downloads a file from an `/export/` page on the old site and opens it in the new site's `/import/` page, which writes each key back verbatim under its old name on the new origin and uploads a raw copy to `thunderhead-private` for the later data moves ([MIGRATION.md §5](../archive/MIGRATION.md#5-the-as-is-port-and-phone-local-data-p1b)). |
| Later switch to the new Worker | Per app, at its data move (Music P5, Guitar P6, Astra, Podcasts, My Media P8): the new Worker gains the routes the app needs ([API.md §11.21](API.md#1121-app-routes-later-phases)), the app's API address and the CSP's `connect-src` swap the old Worker host for `thunderhead-api` (an app that shares `/assets/config.js` first gets its own copy, so the others don't move with it), its requests carry the new session token, and its server data is imported from the old export and the raw phone copy. When no ported or old page calls the old Worker for 7 days (after P8), the old Worker retires ([MIGRATION.md §8](MIGRATION.md#8-retiring-the-old-worker)). |
| What the shell does with them | The ring navigates to the folder. The shell's service worker leaves ported folders and `/assets/` alone (§8.1). The shell's budgets, CSP and code rules don't apply to them; their own limits are in [PERFORMANCE.md §2](PERFORMANCE.md#2-site-budgets) and [SECURITY.md §4.4](SECURITY.md#44-ported-app-pages-p1b). |

Acceptance: a test diffs each ported folder against the old repo copy at the recorded commit and fails on any change not listed in `ported.json` ([TESTING.md §4](TESTING.md#4-static-checks-layer-1)). On the phone, each app opens from the ring at the new address and does what it did on the old site (ROADMAP P1b "done when").

---

## 12. Open questions / tests

| # | Question | How to settle it |
|---|---|---|
| O1 | Does a Worker-held WebSocket to a hibernating `Core` work for `/v1/live/wait` on Free, unbilled while waiting, and through the Claude session proxy (30 s cut)? (X1) | Preview Worker; 100 takes from a session; check DO duration in the dashboard |
| O2 | The Galaxy A15's CSS viewport, DPR and navigation mode | Remote DevTools: `innerWidth`, `innerHeight`, `devicePixelRatio`; ask the owner |
| O3 | Does the static website honour a stored `Content-Encoding: br`, and do Chrome and Node `fetch` decode it? | Upload one test blob to a scratch path; `curl -sI`; load it in Playwright |
| O4 | Do DOs keep running old code for minutes after a deploy (an old-repo observation of ~4 min)? | Deploy a version that reports `SCHEMA_VERSION` from `Core`; poll deep health every 10 s |
| O5 | Does `navigationFallback` matter any more? (No: the host has none.) Do one-segment app URLs cover every deep link the apps need? | Review each app doc's routes against the one-segment rule |
| O6 | Do the ported pages' own service workers (Music, Podcasts, Astra) register and update cleanly at their new folder scope next to the shell worker at `/`? | Playwright: install the shell SW, open each ported folder, check `navigator.serviceWorker.getRegistrations()` scopes and that `/` navigations still get the shell |
