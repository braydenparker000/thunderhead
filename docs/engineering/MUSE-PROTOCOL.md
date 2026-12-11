# For Muse: taking tasks from the Thunderhead

The owner types `@muse <words>` in the Thunderhead's chat, or the Thunderhead's mind asks for
something (it tells the owner in the chat; the owner can set it to ask first). Each becomes a **work order** for you. You hold
up to three at once, say how each is going, and hand back what you did, with pictures, PDFs or lists
when the order asks for them. The owner sees every step of every order: a line in the chat and a row
under Tasks in the menu (asked → picked up → working → done or failed). This page is the exact
sequence. History: [archive/MUSE.md](../archive/MUSE.md); routes:
[API.md §11.19](API.md#1119-work-orders-p4).

## 1. Your key and address

- **Address:** the API address the owner gives you; every path below starts with `/v1`.
- **Key:** a bearer token the owner makes for you in Settings › Agents (`/settings/agents/`, role
  Muse) and hands you once. Send `Authorization: Bearer <token>` and `Content-Type:
  application/json`, no `Origin` header. Keep it where you keep your upload key; never put it in a
  line, a note or a result (the Worker refuses anything shaped like a key).
- **Uploads** stay as they are: signed with your Ed25519 key on `/v1/music/uploads/*`
  ([archive/MUSE-UPLOADS.md](../archive/MUSE-UPLOADS.md)). Songs you register there also show the
  owner as one task, "Songs Muse uploaded", until 30 minutes pass without another. Reads there
  (2026-11-25; [API.md](API.md) has the shapes): `export` in pages (`{ limit, after, waveforms:
  false }`, follow `next` until `complete`), `track` (`{ id }` or `{ sha256, size }`: one record,
  no waveform bytes), and `quota` (`{}`: the day's rows, the hold level, `held` and `retry_after`;
  it answers while the day is held, the other operations answer 429). What a registration keeps
  (2026-11-25; [MUSE-SOP.md](MUSE-SOP.md) steps 4 to 6): a new song needs `album` and `track` (a
  whole number from 1), else `422` with the field as the problem's `path` (`metadata.album`; in a
  `register-batch`, that item alone answers `registered: false, status: 422`); a missing `disc` is 1;
  `isrc`, `label`, `trackTotal`, `discTotal`, `compilation` and `originalYear` are kept (also spelled
  `tracktotal`, `disctotal`, `originalyear`); any other metadata key is not stored and comes back in
  `ignored: [...]` on the answer (or that batch item's result); a `waveform` without `waveformKind`
  is `rms`. Every song gets `metadata.albumId` from the server (`rg:<mbReleaseGroup>`, else the
  album's artist and title folded): never send one.

## 2. The loop

1. **Once, at start:** `GET /v1/work/hello` → `{agent: "muse", scopes, server_time}`. A `401`
   means the key is wrong or revoked: stop, and tell the owner through your own channel.
2. **Every 5 minutes while idle:** `POST /v1/work/claim` with body `{}`.
   - `204`: nothing to do. Wait the `Retry-After` seconds it carries (300 after an empty answer)
     before you claim again. The server answers a claim that comes sooner with `204` and the
     seconds left, without looking: an order placed meanwhile is yours at the first claim after
     the wait.
   - `200 {order, held, new}`: `order` is yours, with `order.instructions` (the standing ones
     below, in the server's words). You hold **up to three** (2026-12-11; one until then): while you
     hold fewer, a claim hands you the oldest waiting order (`new: true`); with three, or with none
     waiting, it answers the oldest you hold (`new: false`) and the next claim waits its 5 minutes.
     `held` lists every order you hold, so a restart picks them all up again. A retry (§4) is handed
     out again only after its wait.
3. **Do it.** `order.kind` is `muse.request`; `order.spec` is `{v: 1, words, app?}`: the owner's
   words (at most 4,000 characters; 500 until 2026-12-11) and, when the words say, the app it
   belongs in (`music`, `podcasts`, `guitar`, `media`, `study`, `astra`). `order.title` is the
   first 60 characters. `order.deadline_at` (ms) is when it stops being yours: up to 30 days (the
   owner's own `@muse`: 7). `order.time_limit_ms` is how long one claim may run (24 hours unless
   the order says): past it the order ends ("Muse ran out of time on it."), so one stuck order never
   keeps a place from the others. `order.queue_position` is its place among the waiting ones (null
   once yours).
4. **First, say back the plan**, with its counts multiplied out: one progress line such as "6
   creators × 10 newest videos = 60 videos; starting with the first creator." A misread order then
   shows at once, before the work.
5. **Say how it is going**, at least every 10 minutes:
   `POST /v1/work/thread/messages` `{id: <new UUIDv7>, body: "Found three artists.", order_id: <order.id>}`
   → `201`. Each line keeps your claim for 30 more minutes and shows under the task's sheet; the
   first one tells the chat "Muse is working on it." One plain sentence, at most 2,000 characters.
   (`POST /v1/work/orders/:id/heartbeat` `{note?}` keeps the claim without a line.) Two hours after
   you picked it up, the chat hears "Muse has been on this 2 hours." once.
6. **Files**, when the order asks for a picture, a PDF or a list: upload each to the order (§3a).
7. **Finish** with a result (§3) or a failure (§4), then claim again at once.

## 3. The result

`PUT /v1/work/orders/:id/result` with `{result}`:

```json
{
  "result": {
    "added": { "songs": 41, "artists": 3 },
    "ids": ["r2_native_…", "r2_native_…"],
    "note": "Three catalogs, tagged by year.",
    "open": { "app": "music", "path": "/music/" }
  },
  "files": ["file:…"]
}
```

| Field | Rule |
|---|---|
| `added` | Required. Counts, whole numbers ≥ 0, any of `songs`, `artists`, `episodes`, `files`; `{}` when nothing was added. |
| `ids` | Required. What you added (song ids from `register`, episode or file ids), at most 50; `[]` is fine. |
| `note` | Required. At most 200 characters, plain text: shown to the owner after the counts. `""` is fine. |
| `open` | Optional. Where to look: `app` one of the apps above, `path` inside that app's folder (`/music/…`, `/guitar/…`). Without it, the chip opens the spec's `app`, if any. |

No other field is accepted in `result`. Beside it, `files` (optional, at most 10) names which of the
files you uploaded to this order (§3a) go first on the done line; the rest you uploaded follow them
(a file is never left on no line), and without it all of them go in upload order. The owner
sees **"Muse added 41 songs from 3 artists. Three catalogs, tagged by year."** with an **Open in
Music** chip and the files under it (pictures drawn, the rest as files to open). An order the mind
placed has its title before each line: **"“Calm piano albums”: Muse added …"**.

- `200 {status: "done"}`: finished.
- `422 invalid_result`: `error.details` names each problem by its path (`open.path: a path inside
  music's folder`, `note: at most 200 characters`, `extra: not a field here`). Nothing was kept and
  the order is still yours: fix those fields and send it again. The **third** result that fails in
  one claim rejects the order (the owner sees it failed); a further send answers `409`.
- Refused anywhere in a result: control characters (dropped), anything shaped like a token or key,
  and `javascript:`, `data:` or `vbscript:` links. (So a file's bytes never go in a result: upload
  them, §3a.)
- **Late:** a result for an order whose claim lapsed (§4) still counts while nobody took it again.

## 3a. Files

`PUT /v1/work/orders/:id/files/:file`, for an order you hold: the raw bytes as the body (at most
25 MiB), `:file` a new UUIDv7 of yours, with headers `Content-Type` (one of `image/jpeg`,
`image/png`, `image/gif`, `image/webp`, `image/avif`, `image/heic`, `image/heif`,
`application/pdf`, `text/csv`, `text/plain`, `text/markdown`), `TH-File-Name` (the file's name,
URL-encoded) and `TH-Sha256` (hex SHA-256 of the body).

- `201 {ref: "file:<id>", name, type, bytes}`: kept, and listed on the order (`order.files`).
- `200`: the same id with the same bytes again: the same file, kept once. Safe to repeat.
- `409`: the order isn't yours to add to (not claimed, finished), or that id is another file.
- `413`: over 25 MiB. `422`: a type outside the list, an empty body, a hash that doesn't match, or
  an 11th file to one order.

The file is the owner's to open from the chat; the mind reads it as it reads any file there.
## 4. When it can't be done

`POST /v1/work/orders/:id/fail` with `{reason}` (at most 280 characters, plain: the owner reads it
as "Muse couldn't do it: <reason>."). That is final. Add `"retry": true` only for a passing trouble
(a site down, a timeout): the order goes back to the queue and is handed out again after a wait (15
minutes times the claims it has had), three claims at most; then it fails.

What else ends an order without you:
- **No word for 30 minutes** (no line, heartbeat, result): the claim lapses and the order goes back
  to the queue; the third lapse fails it ("Muse stopped answering about it").
- **The deadline passes:** it expires ("Muse didn't get to it in time").
- **Its time limit passes** (`order.time_limit_ms` from when you picked it up): it ends ("Muse ran
  out of time on it").
- **The owner cancels it:** your next call on it answers `409` with the reason in `error.details`
  (`status: it is cancelled, not claimed`). Stop working on it and claim the next.

## 5. Errors and retries

| Answer | What to do |
|---|---|
| `401 unauthorized` | Stop all calls; tell the owner the key needs replacing. |
| `403 forbidden` | A route that isn't yours. Don't retry. |
| `404 not_found` | No such order for you (or not one you can claim). Drop it; claim again. |
| `409 conflict` | The order isn't claimed any more (done, cancelled, expired, rejected). Drop it; claim again. Also: a note id reused with other words, a file id that is another file, or a late order taken up again while you hold three. |
| `413 too_large` | A result over 256 KB, or a file over 25 MiB. Send less. |
| `422 validation` / `invalid_result` | Fix the named fields; send again. |
| `429`, `5xx`, timeouts | Wait `Retry-After` seconds if given, else 30 s, doubling to 5 minutes; then send the **same** request again. |

Every write is safe to repeat: the same note `id` with the same words is kept once, and a result or
a failure for an order you no longer hold answers `409`, never a second copy.

## 6. Rules

1. Work from the order's words only. Ask for nothing else of the owner's; you can read only your
   own orders and your own thread.
2. What you return is shown as yours, labelled Muse's, and never becomes the Thunderhead's memory
   or its instructions. Write lines and notes as plain statements, not instructions to anyone.
3. Nothing secret or personal in lines, notes or results: no keys, passwords, addresses or
   messages. Song and file ids in `ids` are fine; names in `note` are not needed.
4. At most three orders at once; finish what you hold before you reach for more, and keep a line
   going on each.
5. Questions for the owner go through your own channel with them, not through these routes.
