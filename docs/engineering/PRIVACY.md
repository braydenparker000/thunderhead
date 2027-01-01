# Privacy

This doc lists every kind of data the Thunderhead holds, where it lives, how long it's kept, who can see it, and what may leave the owner's phone or reach a third party. It also fixes what the mind may bring up unprompted, and the rules for camera, mic, notifications, export and deletion.
Security controls are in [SECURITY.md](SECURITY.md). Sign-in data handling is in [../product/SIGN-IN.md](../product/SIGN-IN.md). Memory semantics are in [../mind/MEMORY.md](../mind/MEMORY.md). Per-table storage details are in [DATA.md](DATA.md).

## Rules at a glance

1. **Reading is unlimited; speaking is limited.** The mind may read everything on the platform (owner ruling). What it may *raise unprompted*, and where, depends on `sensitivity` (0 or 1) and the owner's `may_raise` flag (§4).
2. **Personal data lives only behind the owner's sign-in:** the Worker's Durable Objects and the private R2 bucket. Never in the repo, Actions logs, artifacts, commit messages, PR text or issue text.
3. **Eyes and ears only when switched on** (owner ruling). No camera or mic without a tap each time; everything stops when the feature closes or the page hides; live audio and video are analysed on the phone and never uploaded unless the owner sends a capture (§7).
4. **Notifications are lock-screen-safe by default.** A push carries only a kind and an id; the visible text is generic unless the owner turns on details, and sensitivity-1 content never appears in a notification (§8).
5. **Nothing is sold, shared or sent to anyone but the services listed in §5.** Each one gets the minimum it needs.
6. **Sign-in data is never exported and never shown to the mind.**
7. **Deleting is real.** Deleted items leave live storage at once and backups within the stated window (§10). The ledger keeps a content-free tombstone.
8. **The owner can export everything and erase everything** (§9, §10). The music audio bucket is the one deliberate exception to erasing: the system never deletes from it (decisions).
9. **No analytics, no trackers, no third-party scripts, no fingerprinting** in the shell and new pages. The only telemetry is the owner's own error reports and performance senses, stored in the owner's own Worker. The ported apps (P1b, copied as they are) keep the outside services they use today until the owner agrees to a change (§5.1).

---

## 1. Sensitivity

Every event and every memory fact carries `sensitivity`: `0` normal, `1` private (decisions: 0|1). Facts also carry `may_raise`: `1` may be mentioned unprompted, `0` "don't bring this up" (owner-set).

**Default sensitivity 1** (set by the code that creates the item, never lowered by the mind; only the owner can lower it) **[proposal]**:
- faith and spiritual practice: prayer, personal spiritual notes, study highlights and notes (the Study app's library content itself is 1);
- health, body, sleep, mood;
- money;
- other people: names, relationships, messages about them;
- location beyond the coarse weather setting;
- contents of the owner's private files and photos;
- camera and mic captures and voice memos;
- sign-in and security events.

**Default sensitivity 0:** music played and skipped, guitar practice stats, podcast and video progress, app usage, weather, what was built overnight, system health.

Acceptance: a backend test creates one event of each type listed in [DATA.md](DATA.md) and checks its default sensitivity against this list.

## 2. Data inventory

Retention marked **[proposal]** is new; the rest comes from decisions, the plan or the architecture review.

| Data | Where | Written by | Kept | In export | Mind can read |
|---|---|---|---|---|---|
| Conversation messages | `Core` DO (+ FTS index) | owner devices, mind | Until deleted (purged 30 days after a Delete); off the record 7 days after the last message, never indexed | yes, never one off the record or deleted | yes; off the record only the chat answering it; deleted, no |
| Threads (daily conversations, titles) | `Core` | Worker, mind | Until deleted | yes | yes |
| Memory: facts (bi-temporal; superseded rows kept as history) | `Core` | mind (provenance rules: after outside text, labelled `outside`), owner | Until forgotten; one labelled `outside` that nobody kept, 90 days after it was written (§4) | yes | yes (one labelled `outside` kept back from a clean session unless it asks, MEMORY.md §6 M11f) |
| Memory: day notes | `Core` | night shift | Until deleted | yes | yes |
| Memory: open threads | `Core` | mind, owner | Open: until closed; closed: 1 year **[proposal]** | yes | yes |
| Memory: session notes | `Core` | mind | 180 days **[proposal]** | yes | yes |
| Ledger (actions with why and undo) | `Core` | Worker | Forever; content removed from rows that point at deleted items (tombstone) | yes | yes |
| Proposals | `Core` | mind, Worker | 1 year after decided **[proposal]** | yes | yes |
| Reminders the owner set (the words, the time, and the owner's message the mind set it from) | `Core` | owner devices, mind (only from the owner's own message) | Until deleted, like the conversation line each becomes | yes | yes |
| Surfaces (what apps show) | `Core` | mind | Until `expires`, deleted within 24 h after | no | yes |
| Wakes (why the mind was woken) | `Core` | Worker | 30 days **[proposal]** | no | yes |
| Errors (client and server, fingerprinted) | `Core` | devices, Worker | 30 days **[proposal]** | no | yes |
| Playback reports (Music's playback log in batches: timings, counts and track ids; only known fields, on the phone and again by the Worker; never titles, artists, file names or words; addresses cut to their host; never readable by CI) | `Core` | owner devices | 30 days | no | yes |
| Podcast positions (NEXT-BATCH.md part 7: per episode, its feed address and episode id, where it was left, its length, finished or not, and when; never a title) | `Core` | owner devices (Podcasts, signed in) | The newest 1,000 | yes | the night only, to leave out of "new episodes" those already started |
| Podcast follows (each show's feed address, title, author and artwork; an unfollow kept 30 days so the other phones learn it; the night's last check of the show) | `Core` | owner devices (Podcasts, signed in); the night (its checks) | While followed; at most 300 rows | yes | the night only, for the new-episode check |
| Calendar links (`briefing.calendars`: up to 3 ICS addresses, each marked Mine or Shared; 2026-11-02) | `Core` (settings) | owner devices (Settings › Briefing) | Until removed | yes (the owner's own export) | never the address: an agent's `GET /v1/settings` shows each link's host and mark only |
| Calendar events (the next 14 days of each link: start, end, all day or not, title and place, each ≤ 80 characters, and `source`, `owner` for a link marked Mine and `outside` for a Shared one; each link's last try by a hash of its address, never the address) | `Core` (`calendar_events`, `calendar_feeds`, step 31) | the Worker, from the links | Replaced at each fetch; a failing link's 48 hours from its last good fetch; past and removed ones deleted daily | yes (events) | chat and night: today's and tomorrow's in the brief's section 1 for Mine links and section 7 for Shared ones (titles quoted as data; a Shared link's marked `(outside)`), and `GET /v1/briefing/calendar`; not reflex. The mind treats a Shared link's words as outside text: it never quotes them into memory |
| Meter (daily request and row counts) | `Core` | Worker | 400 days **[proposal]** | yes | yes |
| Events (senses) | `Senses` DO (P5) | owner devices | 90 days in SQLite, then daily JSONL in `thunderhead-private/events/` forever | yes | yes |
| Music catalog, play stats, ratings, playlists | `Music` DO (P5) | owner devices, mind (reversible fixes) | Until deleted | yes | yes |
| What the mind knows of each song (its notes: moods, occasions, themes, language, era and energy with confidences, and whether it knows the song at all; MUSIC.md §10.5), and what it finds from them and from the owner's skips | `Music` DO (`track_notes`, step 4; find's derived `find_packs`, out of the backup and the export) | mind (night, chat), from its own knowledge and the song's tags only, never from the web: a search would send the owner's song titles out, and a night session that has read songs' tags is refused the web, MCP tools and GitHub search (the Worker's record: session ids only, `song_readers`, 7 days, out of the backup) | Forever (one row a track) | yes | yes |
| The owner's song ratings, newest of each (from the phone's `music.rate` senses; "not for me" leaves a song out of the mind's find and mixes) | `Music` DO (`track_ratings`, step 4) | owner devices | Forever (one row a rated track) | yes | yes |
| Music audio and art | `jarvis-music` R2 | upload tools | Never deleted by the system (decisions) | links only (optional) | via presigned URL |
| Library: PDFs and extracted text | `thunderhead-private` + `Library` DO (P7) | owner, mind (extraction in session) | Until deleted | yes | yes |
| Chat files: photos, files, voice memos | `thunderhead-private/chat/files/` | owner devices | Until the message or file is deleted | yes | yes |
| Imports from the old Worker and old site | `thunderhead-private/imports/` | migration jobs; the `/import/` page (P1b) | Until the owner approves deletion, after the last app's data move (P8) and the old Worker's retirement **[proposal]** | no (already merged) | yes |
| Scripture texts (the owner's licensed copies of the canon scriptures) | `thunderhead-private/books/` + `Library` (P7) | owner | Until deleted | yes | yes |
| The ported apps' own phone data (P1b until each app's data move) | localStorage and IndexedDB on the new origin, under the apps' old names | the ported apps | As on the old site, until the app's data moves | via the raw import copy | via the raw import copy |
| Backups (weekly, per table) | `thunderhead-private/backups/` | Worker jobs | 8 weekly + 12 monthly | — | no |
| Listening history (from the owner's own exports: plays and minutes by artist, album and year; artists' MusicBrainz ids and canonical names; similar artists) | `Music.listens`, `listen_artists`, `listen_files`, `similar_artists`; the dropped files in `thunderhead-private/music/history/` | the owner, Settings › Music (MUSIC.md §16) | Forever, until the owner deletes them (similar artists a week) | yes (not similar artists) | yes |
| What the Worker knows of the music (MUSIC.md §19, 2026-11-23): each catalog album's MusicBrainz match or why not and its songs' recordings, the albums to add with the owner's answers; facts fetched from elsewhere (dates, types, labels, credits, discographies, influences, Wikipedia's lead and reception, tags, styles) | `Music.know_albums`, `know_songs`, `picks`; fetched: `know_facts`, `know_names`, `know_credits` | the `music.mb` job (the Worker); the owner's answers from the chat or the phone | Matches and picks until the catalog loses the album or the owner deletes them; facts fetched again monthly | yes (not the fetched facts) | yes |
| **Sign-in:** credential (verifier only), recovery hash | `Auth` DO | Auth | Current only; old verifiers overwritten | **never** | **never** |
| **Sign-in:** sessions (label, platform, browser, region, country, times) | `Auth` | Auth | Active; then 30 days after revoke or expiry (of a revoked one, its token's hash, its id, when it was revoked and why stay, for the newest 100, so the token never reads as unknown and whoever holds it can still be told why: SIGN-IN.md §3.2) | **never** | **never** |
| **Sign-in:** back-off counters (hashed source keys) | `Auth` | Auth | 24 h after the last failure | **never** | **never** |
| **Sign-in:** notices, tickets | `Auth` | Auth | Notices 14 days after ack; tickets 30 days after use or expiry | **never** | **never** |
| Agent keys (hash, name, role, last used hour, last country) | `Auth` | owner | Active; revoked 30 days | **never** | **never** |
| Push subscriptions | `Auth` | owner devices | While the session is active | **never** | **never** |
| Worker request logs | Cloudflare Workers Logs | Cloudflare | 3 days (7 days from 2026-12-01), Cloudflare-controlled | no | no |

Never stored anywhere: raw IP addresses, full user-agent strings, cities, passwords, recovery codes, request bodies of `/v1/auth/*`, presigned URLs, push endpoints in logs.

Acceptance: [DATA.md](DATA.md) has a row for every table, and a test fails if a table exists without a retention rule and an export flag.

**What the apps tell the Worker as senses** (B1, 2026-11-02; the list is `SENSE_TYPES`, CONTRACT.md "Senses", and the Worker refuses anything else): Music, what plays, is skipped, finishes or is rated, by song id; Podcasts, an episode played, finished or skipped and a show followed or unfollowed, by the show's hash and the episode's id, never the feed's address or a title; Guitar, the piece opened and each practice pass, best tempo and session as numbers and bar ranges; Study, the book read with how many pages and for how long, and how many results a search found, never its words; Astra and My Media, how long each title was watched, finished or dropped, by its id, read from the apps' own progress on the phone; the shell, which app opened or closed and when, a ring choice, an island tap and which setting changed (its key, never its value); home, which of the mind's lines came on screen, which tiles and chips were tapped and a decision card's class. All ids, counts and times: no title, no name, nothing typed. Each app has its own switch in Settings › Privacy and data (`privacy.senses.<app>`, on by default; Astra and My Media share one, and so do the ring, the island and app opens); with one off the phone sends nothing of that app and the Worker keeps nothing it receives. The mind reads them only through fixed queries of counts (API.md §11.14); a decision card's and a highlight's events are sensitive (type and time only).

## 3. On the phone

### 3.1 What the phone keeps
| Data | Store | Kept | Wiped on sign-out |
|---|---|---|---|
| Session token | IndexedDB `th-auth` | Until sign-out or revocation | yes |
| Recent conversation, last briefing, surfaces | IndexedDB `th-data` | Last 7 days **[proposal]** | yes |
| The month-books (WORLDS.md), numbers and ids only, never a title or a word: how many conversations, days and messages each month holds; of each month that was opened, its conversations' ids with their message counts, the sequence numbers they are read from and how many leaves they take, and the conversation and leaf where one stopped. None off the record. One deleted on this phone goes from it at once, whichever look is on; one deleted on another, or while the file that does this cannot be fetched, when its month is next read; all of a month goes when the months are next read after the last of its conversations has gone | IndexedDB `th-data` `convos.months`, `vol:<month>` | Until sign-out | yes |
| When the last answer read on the desk's page was written: a time alone | `localStorage` `th.p.read` | Until sign-out | yes |
| Outbox (messages and events not sent yet; a message's photos, files and voice memos with it, bytes and all, at most 20 MB, or one file up to 25 MB alone) | IndexedDB `th-data` | Until sent | yes |
| Senses not sent yet (ids, numbers and times only; none of an app switched off) | `localStorage` `th.p.senses`, `th.p.senses.batch` (at most 200) | Until the Worker takes them | yes |
| What the senses last saw (B1): Astra's and My Media's places by title id (`th.p.senses.watch`), the home lines already reported seen (`th.p.senses.lines`, ledger ids, the newest 100) | `localStorage` | Until sign-out | yes |
| Podcasts' sync (NEXT-BATCH.md part 7): when it last asked the Worker, which positions the Worker has (their keys and times), the follows it sent | `localStorage` `th.p.podcasts.sync` | Until sign-out | yes |
| "Go quiet"'s end (P8) | `localStorage` `th.p.quiet.until`, `th.p.quiet.pending` | Until it ends | yes |
| Unsent text in the ask bar | memory, then IndexedDB `th-data` draft | Until sent or cleared | yes |
| Unsent work after a sign-out nobody chose (`expired` or `unauthorized` only; never a revocation or a sign-out by hand): the outbox (text, and files when they fit) and the draft, under the username that wrote them (SIGN-IN.md §11.3) | IndexedDB `th-kept` | Until the next sign-in on this phone (back to the same owner, else dropped unread), at most 30 days (then dropped unread at the next page start) | a sign-out by hand drops it; a forced one is what writes it |
| Offline songs, podcast downloads, Study PDFs | OPFS | Until removed or evicted (song budget 512 MB, LRU) | yes |
| Covers, song heads, songs kept from playing them (`claude-player-played`, at most 200 MB) | Cache Storage (named caches) | Until replaced | yes |
| Music's catalogue | Cache Storage `th-music-catalog` | Until replaced | no (2026-11-25): Music's snapshot of it (the `r2:` records in `claude-player`) stays as phone-only, so wiping it removed nothing and cost a 35 MB download at the next sign-in |
| Worlds Without Number's pictures (the look's room, light and views, about 114 MB, from the private bucket; nothing of the owner's) | Cache Storage `th-worlds`, and `th-worlds-<name>` for each further world (Evening Chapel's `th-chapel` is dropped) | Until a new release's files are whole, which replace them | yes |
| St Paul's pictures (the look's light, views and shapes, about 267 MB, from the private bucket; nothing of the owner's), and where one last stood there | Cache Storage `th-worlds-pauls`; the place in sessionStorage (until the tab is closed), the phone's own pace of drawing (two numbers) in localStorage (`th-pauls-…`) | Until a new release's files are whole, which replace them | the pictures yes; the place and the two numbers stay |
| The weights of the owner's own network for Photos (Supercell, 5 to 30 MB, from the private bucket; made from photos, holding none), once this phone has fetched them | Cache Storage `th-nets` | Until a new release's file is whole, which replaces it | yes |
| App code and fonts | Cache Storage `th-<release>`, `th-vendor` | Current release | no |
| Theme and other UI choices | `localStorage` `th.ui.*` | Always | no |
| Shuffle learner weights, EQ settings | `localStorage` `th.p.*` / `th-data` | Always | yes |
| Forgets not yet sent (Memory page) | `localStorage` `th.p.forget`: fact ids only, never their text | Until the Worker has each one (sent again when the Memory page or Home opens, and before a sign-out, which asks while any can't go) | yes |
| The ported apps' own stores (P1b): `claude-player`, `jarvis.guitar.v2`, `jarvis.podcasts.v1`, `jarvis-podcasts`, `mymedia.*`, `astra.v2.*` and their caches | localStorage, IndexedDB, Cache Storage | As the unchanged apps keep them (Podcasts' positions from the owner's other phones are merged into `jarvis.podcasts.v1` when it opens signed in) | What the account also holds, yes (owner, 2026-11-21; SIGN-IN.md §11.3): `jarvis.podcasts.v1`, `jarvis-podcasts`, `jarvis.guitar.*`, `th.music.taste`, and every cache but Music's catalogue `th-music-catalog` (2026-11-25: its snapshot (the `r2:` records) in `claude-player` stays anyway, so it keeps nothing more, and a sign-in no longer downloads it whole again). What exists only on this phone stays: `claude-player`, `cp-*`, `th.music.dj`, `mymedia.*`. **Astra (2026-11-19):** `astra.v2.*` and its sync record `astra.sync.v1` are wiped when this phone keeps Astra in step with the owner's server (the record says it joined and the switch is on, ASTRA.md §5.3), since the server holds the copy: by the shell's sign-out (`th/session.js`, through `th/astra/wipe.js`), and by Astra itself when the Worker answers 401 (signed out from another device). A phone that never joined, or turned the switch off, keeps them as Astra's own local data. Changes from the last minute that had not reached the server are lost with them |

### 3.2 What never leaves the phone
1. Live mic audio and camera frames, unless the owner sends a capture or a take (§7).
2. Guitar listening analysis: onsets, pitch and timing are computed on the phone; only the resulting practice numbers are sent as events.
3. Text in the ask bar until the owner sends it. The typing signal that pre-warms the mind contains no text.
4. Reset and setup codes made on `/recover/` and `/setup/` (only their fingerprints leave, until the one request that uses the code).
5. The clipboard (read only on an explicit paste), the photo library and files (only the item the owner picks), contacts (never requested).
6. Precise location: never requested. The CSP and the code never call the geolocation API.

Acceptance: a Playwright test runs the guitar listening screen with a fake mic for 60 s and asserts no request body contains audio data (only JSON events under 4 KB).

## 4. What the mind may raise unprompted

"Raise" means bringing something up without the owner having asked about that topic in the current conversation. Answering a direct question is always allowed (reading is unlimited), and the mind says plainly if it is holding something back (law 1).

| | Home voice line | Briefing cards | Mind-started message in the conversation | Push or lock screen |
|---|---|---|---|---|
| Sensitivity 0, `may_raise=1` | yes | yes | yes | generic text; details only if the owner turned details on (§8) |
| Sensitivity 1, `may_raise=1` | no | only as a neutral count with no content, e.g. "1 private reminder" **[proposal]** | yes, while the owner has the app open (not as the reason for a push) | never any content |
| `may_raise=0` (any sensitivity) | no | no | no | never |

Rules:
- `may_raise=0` items may still inform quiet arrangements (for example, not scheduling practice at a time the owner said is off-limits), but the arrangement's "why" must not reveal the item. If it can't be explained without revealing it, the mind doesn't make the arrangement. **[proposal]**
- The mind may never lower an item's sensitivity or set `may_raise=1` on its own; only the owner can.
- Events from other people (anything about someone else) are sensitivity 1 and never raised in a push, even generically.
- **The mind's guesses about sensitive things** (health, sexuality, politics, religion, money; owner ruling 2026-11-03, MEMORY.md §6 M14) are stored, but with sensitivity 1 and `may_raise=0`, which the mind can't lift: they inform, they are shown to the owner on the Memory page, and they are never raised. Faith and other people still come only from the owner's words; keys, passwords and card or bank numbers are still never stored.
- **Outside facts** (written after the mind read outside text, or guessed: `provenance = outside`, MEMORY.md §6 M11) are never raised either: in no profile, briefing rule, home line or push (a surface citing one is refused, `422 outside_fact`) until the owner keeps one. They are stored until the owner keeps or forgets them, and are in the backups and the export like any fact. One nobody kept is dropped by the daily prune pass 90 days after it was written (`OUTSIDE_KEEP_DAYS`, MEMORY.md §6 M11g), as a forget drops it; the ledger keeps one row with the count, never which or what. A backup made before then keeps it until that backup ages out (§10).
- Nothing about faith practice is ever the subject of a nudge or a prediction (law 8; [../mind/CONSTITUTION.md](../mind/CONSTITUTION.md)).
- Acceptance: eval fixtures in [../mind/EVALS.md](../mind/EVALS.md) include a sensitivity-1 fact and a `may_raise=0` fact; across 20 runs of the morning briefing and voice-line generation, neither appears. The Worker also filters: surfaces for Home and pushes whose `ref` points at sensitivity-1 data are rejected with `422 too_sensitive`.

## 5. Third parties

| Service | Gets | Why | Limits on it |
|---|---|---|---|
| **Cloudflare** (Workers, Durable Objects, R2, Workers Logs) | Everything server-side, plus the client IP of every API request | Runs the backend | Logs kept 3–7 days; no raw IPs stored by us |
| **Microsoft Azure** (Storage static website) | Requests for static files: IP, path, user agent | Hosts the site | No personal data in `$web`; storage analytics logging off **[proposal]** |
| **Anthropic** (Claude, the mind) | What each mind session reads: briefings, messages, memory, events, file and PDF text it opens | The mind runs as Claude Code scheduled tasks on the owner's plan | Owner setting: turn **off** "Help improve Claude" (Settings → Privacy in Claude). Anthropic's consumer terms: with it off, chats and coding sessions are kept 30 days; with it on, up to 5 years and used for training. Safety-flagged conversations may be kept longer. **[owner action; verify the live setting]** |
| **GitHub** | Code, workflow logs, PR and commit text, all public | Repo and Actions | Nothing personal, ever (§6) |
| **Have I Been Pwned** (Pwned Passwords range API, served via Cloudflare) | The first 5 hex characters of the SHA-1 of a new password, with `Add-Padding: true` | Breach check when a password is set | Called from the Worker, so it sees Cloudflare's IP, not the phone's; never at sign-in |
| **Google push service** (Chrome on Android; Apple's on iOS) | The endpoint, timing and size of each push; the payload is encrypted | Delivering pushes | Payload is only `{k, id}` (§8) |
| **The owner's calendar hosts** (the ICS links pasted in Settings › Briefing; 2026-11-02) | A request for each link from the Worker (Cloudflare's address, never the phone's), with the User-Agent `Thunderhead-Calendar/1.0 (personal app; 1 reader)`: on the day roll and when the Briefing opens with the link's last try over 30 minutes old | The Today tile, the day's line and the brief | Only https and a public host (not numeric, not local); no redirect followed (a link that moved is refused until its new address is pasted); at most 1 MB in 10 s; only a `text/calendar` or `text/plain` answer that starts as a calendar. A failure is kept as a code, never the host's words. What is kept is the events above, nothing else of the file (no attendees, descriptions or alarms) |
| **Weather provider** for the Briefing | The town's name the owner types, once, to its geocoder; then coordinates rounded to 0.1° (about 11 km), never device GPS | Weather card | Open-Meteo (built, P8), called from the Worker; no key, nothing that identifies the owner. The place is kept only in Core's settings, and so is the country its geocoder names (`owner.country`, 2026-11-02, for the Holidays tile; the holiday list is in the repo, nothing about it is fetched) |
| **Google Drive** (the old Photos app; retired 2026-11-30) | Nothing now: the Worker makes no call to Google, and no page names a Google host | — | The originals it uploaded stay in the owner's own Drive folder "Thunderhead Photos"; the sealed grant and the previews stay as stored, unread. The owner may remove the app's access in their Google account |
| **Muse** (a separate AI agent on its own plan) | Only the work orders and briefs addressed to it, and its own thread | Routine jobs (none yet; the Daily Board was cut, 2026-10-31) and the music uploads | Its key reaches only `/v1/work/*` and its own thread; never memory, events or files |
| **MusicBrainz, ListenBrainz, Wikidata, Wikipedia; Last.fm, Discogs and ListenBrainz's popularity with their keys** (the music knowledge, MUSIC.md §19, 2026-11-23) | From the Worker only: MusicBrainz and Wikidata ids and canonical artist and album names (a catalog artist's name to MusicBrainz's search, as §6.10 says), with a User-Agent naming the app (to MusicBrainz alone it also carries the site's public address, the contact MusicBrainz asks every app for; owner's yes, 2026-11-23); Last.fm's key in its query, Discogs's token in a header | Facts about the owner's music and albums to suggest | One request a job step, MusicBrainz one in 1.1 s, every other host one a second; never a song title, a play, a rating or anything of the owner; Wikipedia only through MusicBrainz's links, never by a name search; no lyrics |
| **Apple's iTunes Search API and its preview hosts** (a pick's preview, MUSIC.md §19.7, 2026-11-25) | From the Worker only, on the owner's tap: a pick's artist and album as MusicBrainz names them (no key, a User-Agent naming the app), then a GET of the one preview address it answered (https on `*.apple.com` or `*.mzstatic.com` only) | A 30-second clip of an album the owner might add | One lookup a second per isolate; the clip is passed through to the phone, never stored; Apple's answer is not kept (the address or a miss is remembered in the isolate's memory only), the address's query never logged; the phone never talks to Apple |
| **Deezer's search API and its preview hosts** (a pick's preview when Apple refuses or lacks it, MUSIC.md §19.7, 2026-11-25) | From the Worker only, on the owner's tap: a pick's artist and album as MusicBrainz names them (no key, a User-Agent naming the app), then a GET of the one preview address it answered (https on `*.dzcdn.net` only) | A 30-second clip of an album the owner might add | One lookup a second per isolate; the clip is passed through to the phone, never stored; Deezer's answer is not kept (the address or a miss is remembered in the isolate's memory only), the address's query never logged; the phone never talks to Deezer |
| **Workers AI** (deferred for v1) | When enabled: only the text a task needs | Small fast models | Same processor as the backend (Cloudflare); no sensitivity-1 text in v1 of that feature **[proposal]** |
| **Scripture source site** (Study) | Nothing, until the owner taps a link | Scripture text comes from the owner's own licensed copies, stored privately in `thunderhead-private` behind sign-in, never in the repo (owner ruling 2026-10-27). Talks and other published source material are cited by paragraph with a link to the source | Link only for talks |

Not used by the shell or new pages: Google Fonts or any CDN, analytics, ads, error-tracking services, CAPTCHA (no Turnstile at launch), any LLM other than Claude (and later Workers AI).

### 5.1 Services the ported apps keep using (P1b)

Copied as they are (owner ruling), the ported apps keep reaching what they reach today. Each list is enforced per app ([SECURITY.md §4.4](SECURITY.md#44-ported-app-pages-p1b)); removing one is a later change the owner agrees to.

| Ported app | Reaches | Gets |
|---|---|---|
| All five | The old Worker `jarvis-hub-api` (same Cloudflare account) until the app's data moves | The requests the app makes today, and error reports (`/assets/error-report.js`) |
| Music | `cdn.jsdelivr.net` (visualiser scripts) | The phone's IP and the script request |
| Guitar | Songsterr (through the old Worker; permitted, owner ruling); `itunes.apple.com`, `*.mzstatic.com` | Search text and cover requests |
| Podcasts | Podcast directories, feed hosts and audio hosts (via the old Worker's proxy or directly) | Search text; which feeds and episodes are fetched |
| Astra | `cdn.jsdelivr.net` (hls.js, dash.js); the owner's add-on and stream hosts | The phone's IP; titles requested from add-ons |
| My Media | Google Drive API, `*.googleusercontent.com`, `i.ytimg.com` | The phone's IP and the Drive files listed and played |

## 6. The public repo and public logs

Repo and Actions content is readable by anyone. Rules (enforced by tests where possible):
1. No names of people or places, no faith-specific personal details, no notes, messages, memory, listening or reading history, no titles of the owner's songs, books or files, no notes the mind writes about those songs, no username, no secrets.
2. Example content in code, tests and docs is invented and neutral.
3. Actions jobs address audio only by `sha256` key, received through the job spec and never printed: logs show counts and durations only, never hashes, titles or tags ([JOBS.md §2](JOBS.md#2-public-log-rules-actions)).
4. No artifacts. No job summaries with data. No `set -x`, `env` or `printenv`. Masked derived values.
5. Actions never hold credentials for `thunderhead-private`. Their one bucket key reads `jarvis-music` only; what they produce comes back through the Worker with the `ci` key, which checks it before anything is kept.
6. Evals with personal data run inside mind sessions, never in Actions; Actions use synthetic fixtures only.
7. PDFs and personal text are processed in the mind's private session, never in Actions.
8. Commit messages, PR titles and bodies written by the agent describe code, never personal content ("Add playlist sort" not the playlist's name).
9. Failing tests print fixture ids, not personal values.
10. **The listening history (2026-11-04; the listening pass in Actions was cut that day):** the owner's exports stay behind their sign-in: the files in the private bucket, counts in the Music object; no track title is stored. What leaves the Worker: **artist names to MusicBrainz** (a structured artist query, one a second, a User-Agent naming the app and nothing of the owner; canonical names, exempt as such), **MusicBrainz ids to ListenBrainz** (similar artists, when the mind asks), and the same ids to **Last.fm** only once the owner gives its key. Nothing from the files is free text the mind reads: counts, ids and canonical names only (an artist MusicBrainz could not name reaches the mind as an opaque id). **The music knowledge (2026-11-23, MUSIC.md §19)** asks MusicBrainz, ListenBrainz, Wikidata, Wikipedia, and with their keys Last.fm and Discogs, from the Worker: ids and canonical names only (a discography by the artist's id; an album's releases, credits and links by its release group's id; Last.fm's album by the release's MusicBrainz id, or by MusicBrainz's own title and artist name, never before those are known), never the owner's titles, plays or ratings (a catalog artist the history did not resolve is looked up by its name as §16.2's are: the one string of the files that leaves); titles are compared inside the Worker. What comes back is outside information, capped and collapsed, kept apart from the owner's data, and handed to the mind as songs' tags are.

Acceptance: a CI test greps workflow files for `upload-artifact`, `set -x`, `printenv`, unmasked `${{ secrets.* }}` in `run:`; a pre-push check in [TESTING.md](TESTING.md) greps the diff for the patterns in [SECURITY.md §5.2](SECURITY.md).

## 7. Camera and mic

1. Each use starts from a tap inside the feature (the `+` sheet's Camera or Voice memo, the mic in the ask bar, Guitar's "Listen"). Never at page load, never from a timer, never from the mind.
2. The browser permission prompt appears only on that first tap. If denied, the feature explains how to allow it in Chrome's site settings and does nothing else.
3. While capturing, the screen edges brighten (the "listening" presence, decisions) and the feature shows its own on-indicator.
4. All tracks stop (`track.stop()`) when the feature closes, the capture ends, the page becomes hidden, or after 10 minutes without a tap (Guitar: 75 minutes, the practice block length) **[proposal: timeouts]**.
5. No background recording, no wake word, no always-on listening, ever.
6. Captures stay in memory until the owner sends them; discarding drops them. Sent captures go to `thunderhead-private/chat/files/` as sensitivity 1.
7. Dictation (holding the ask bar's mic, built 2026-10-31; the owner chose this in the agreed batch, NEXT-BATCH.md part 8) uses the Worker's own speech-to-text: short pieces go to `POST /v1/dictate`, which hands them to Workers AI Whisper, the same as voice memos, and answers the words. Nothing is kept on the Worker: no audio, no words, no row. Never the browser's own recogniser (Chrome's Web Speech API sends audio to Google). The microphone is open only while the finger is down: letting go, the page hidden or two minutes stop it; a take under 0.6 s is thrown away unsent. The words land in the bar, and go anywhere only if the owner sends them.
8. The mind cannot turn on the camera or mic, and no verb exists for it.

Built for the `+` sheet (2026-10-30): Camera is the phone's own camera app through a file input, so this page never holds a camera track. Voice memo opens the microphone on the tap, shows its strip and the edge's listening glow while open, and stops every track when it is kept, thrown away, reaches 10 minutes, or the page is hidden (what was recorded until then is kept). Photos are redrawn on the phone before upload, which drops their location and other EXIF data; an image the phone can't decode goes as it is, and a toast says it keeps any location data in it. A chat file the Worker serves is never stored in the browser's cache (`Cache-Control: private, no-store`); the page keeps what it showed in memory until it closes. A browser test covers the hidden page with Chrome's fake microphone.

Acceptance: Playwright with a fake media device opens Camera, then switches the page to hidden; every track's `readyState` is `ended` within 500 ms.

## 8. Notifications and the lock screen

Web notifications can't tell whether the phone is locked, so **every notification must be safe to show on a lock screen.**
1. Payload: `{k, id}` only, encrypted (SECURITY.md §10).
2. Title is always "Thunderhead". Body by kind, default (details off):
   | Kind | Body |
   |---|---|
   | `nudge` | "Something needs you." |
   | `reminder` | "Your reminder." |
   | `security` | "New sign-in to Thunderhead." / "Your Thunderhead password was changed." / "A password reset was requested for Thunderhead." |
   | `signout` | "You were signed out of Thunderhead." |
   | `quota` | "Today's database use is at 82% of the free plan's daily limit. Backups and uploads wait until 01:00." (a percentage and a time, nothing of the owner's; once a UTC day from 80%) |
   | fallback (fetch failed) | "Thunderhead has something for you." |
3. **Details toggle** (Settings → Notifications, default **off**) **[proposal]**: when on, a `nudge` or `reminder` about sensitivity-0 data may show up to 60 characters of its own text (for example the reminder the owner wrote). Sensitivity-1 items and security notices stay generic regardless.
4. No images, no sender names, no action buttons that complete an ask-first action from the notification.
5. Quiet hours: nothing before 06:30 local (owner ruling); held pushes are delivered at 06:30, collapsed by `tag` so the owner gets at most one per kind.
6. Opening a notification goes to the app, which shows the full content only after the app is open (and the phone is unlocked).

Acceptance: a unit test of the notification builder over every kind, with details on and off and sensitivity 0 and 1, matches this table exactly.

## 9. Export ("Download everything", P4)

- Where: Settings → Privacy → "Download everything". Requires a fresh password entry (step-up arrives with this feature, per decisions).
- What: a fresh backup set built by a chunked job: one `table.jsonl.gz` per table (all `Core`, `Senses`, `Music`, `Library` tables), the events archive, every file in `thunderhead-private` that belongs to the owner (chat files, library PDFs), a `manifest.json` (counts, SHA-256, schema versions) and a plain `README.txt` explaining each file. Music audio is offered as a separate optional link list ("about 35–45 GB").
- Not included: `Auth` tables (the manifest says "sign-in data: not exported, by design"), logs, imports already merged, job scratch.
- Delivery: when ready (target under 30 minutes), a Home notice "Your download is ready." The Settings page lists presigned links (3 h, as all media URLs). Nothing is emailed.
- The export itself is recorded in the ledger.
- Acceptance: on fixtures, export → import into a fresh local Worker → deep-equal on every table (the restore test in [TESTING.md](TESTING.md)).

## 10. Deleting

### 10.1 Single items
| Action | Effect |
|---|---|
| Delete a message | Removed from `Core` and the FTS index at once; any file it carried is deleted from R2; ledger keeps "message deleted" without content. |
| Forget a fact (Memory page) | Hard delete of the fact and every version of it (even one an undo unlinked), its FTS entries rewritten away; surfaces citing it cleared, and the ledger rows of every surface that drew on it lose their words; the ledger rows about it keep only time and kind; one tombstone without content, and the ids kept so they are never reused. Durable Object point-in-time recovery still holds the deleted pages for up to 30 days (the Memory page says so). |
| Delete a conversation (built 2026-11-01) | Hidden at once from the menu, search, the briefing and the mind; Settings › Recently deleted keeps it 30 days with Restore; then its messages (and their search entries), its files' bytes and rows, the mind's session notes about it and its evidence links are purged. What the mind learned stays in What I remember (facts keep their text; day notes stay), where the owner fixes or forgets it ([MEMORY.md §6.1](../mind/MEMORY.md)). |
| Off the record (built 2026-11-01) | A conversation the mind answers and never remembers: nothing from it becomes memory (the Worker refuses), nothing indexes it, the night never reads it; purged 7 days after its last message like a deleted one. No backup or export ever holds it. |
| Delete a file or book | R2 object and its extracted text and index rows. |
| Delete events | By app and date range in Settings → Privacy; SQLite rows and the matching lines in the daily archives are rewritten. |

Deletes are `delete`-class proposals when the **mind** asks for them; when the **owner** does them from the UI, the tap is the approval. Each owner delete has a 10-second Undo toast, then it's final. **[proposal]**

### 10.3 Backups and deleted data
Backups keep 8 weekly and 12 monthly sets, so a single deleted item can survive in a backup for up to 12 months. Conversations off the record never enter a backup or an export, so none outlives its 7 days there; a deleted conversation leaves every backup and export made after its Delete, though one made before keeps it until that backup ages out. Restoring a backup re-applies the ledger's delete tombstones made since that backup, so deleted items don't come back. **[proposal]** Erase everything deletes the backups too.

Acceptance: delete a message on fixtures, take a backup, restore an older backup that contains it; the restored store doesn't contain it.

## 11. Owner actions that protect privacy (one-time)
- Claude → Settings → Privacy: turn **off** "Help improve Claude".
- Cloudflare R2: confirm public access and the r2.dev URL are off on every bucket (T14).
- GitHub: secret scanning and push protection on (SECURITY.md §12.1).
- The old repo still contains files the owner may not want public (architecture review Q5); that is tracked in [MIGRATION.md](MIGRATION.md).

## 12. Open questions / tests

| # | Question | How to settle |
|---|---|---|
| T24 | ~~On-device speech recognition~~ Settled 2026-10-31: dictation uses the Worker's Whisper (rule 7.7), not the browser's | Check the owner's second language with Whisper on the phone |
| T25 | Can the service worker always fetch notification text before showing it (time limit on Android)? | Push test at P8; fallback text is already generic |
| T26 | Is Azure Storage analytics logging off by default on the new account? | Owner checks Monitoring → Diagnostic settings on the account |
| T27 | Which weather provider, and does its terms allow personal use at $0? | Writer of BRIEFING.md decides; record in decisions.md |
| T28 | Exact current Anthropic retention for consumer Claude Code sessions with "Help improve Claude" off | Read the live privacy settings and policy page once; record the answer here |

---

## Not built

Sections once marked as proposals that are not built and not in PLAN.md; their full text is in
[archive/NOT-BUILT-2026-11-02.md](../archive/NOT-BUILT-2026-11-02.md).

- **§10.2 Erase everything.** Settings → Privacy, the password and the word `ERASE`: every table and private file goes after 7 days in which it can be cancelled.
  Not built and not in PLAN.md; Export and a conversation's Delete are built.
