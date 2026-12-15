# Home

Home is the one screen the Thunderhead lives on: a quiet chat, the mind's cards in it when it has something, a decision card docked by the bar when something needs the owner, a status chip only when something is off, and a quiet ask bar.
This file specifies every element and state on it, with exact values and an acceptance check for each behaviour. Numbers come from the locked prototype (`proto/thunderhead-prototype.html`, v11) and the first build (`frontend/apps/home/`), unless marked **[proposal]**.
Sibling docs: [GESTURES](../design/GESTURES.md), [DESIGN-SYSTEM](../design/DESIGN-SYSTEM.md), [COPY](../design/COPY.md), [BRIEFING](BRIEFING.md), [MENU-AND-SETTINGS](MENU-AND-SETTINGS.md), [SIGN-IN](SIGN-IN.md), [mind BEHAVIOR](../mind/BEHAVIOR.md), [API](../engineering/API.md), [decisions](../process/decisions.md).

With the look **Ink and Lamp** chosen (Settings › Appearance › Look; [INK-AND-LAMP](../design/INK-AND-LAMP.md)) home keeps every behaviour below and is drawn differently: a header line with the day's name and the `rec` switch, the day's picture and verse opening the conversation, the decision as a slim strip with a dial that hides it on this phone for a while ("later"), and no hint line.

With the look **Evening Chapel** chosen ([EVENING-CHAPEL](../design/EVENING-CHAPEL.md)) home is a pre-rendered chapel at evening, drawn by the phone with living light, and its objects open the apps (a tap shows what one opens, a second tap or a hold opens it); the ask bar, the security notices and the docked cards keep their places over it, and the island never floats over the room: the organ shows what plays. The conversation is the Book of Hours on the desk, written in ink (today on its right page, the Briefing over the gutter, the Table of conversations under the leaf); its plain page is this one's conversation, for what a page cannot hold.

## Rules at a glance

1. **One screen** (owner ruling). Top to bottom: date line (with the status chip only when something is off), today's conversation with the mind's cards in it, hint (only while learning), the working card (docked, only while a reply is on its way, §4.13), decision card (docked, only when one waits), ask bar. Nothing else. **No chips on home** except the action chip under a reply (§4.5).
2. **Nothing stands on screen to say all is well** (owner, 2026-10-31). The status chip shows only while something is off (§2.1); the mind's lines are cards in the chat (§2.2).
3. A **decision** is one gold card with at most two buttons. Only one is shown at a time; the rest queue behind it.
4. The **conversation** is today's thread. It starts on its own each day (04:00, after 60 quiet minutes). The owner never starts or clears a daily one (owner ruling); a conversation **off the record** is the one they start (§4.12), and a conversation's Delete is in the menu.
5. The **ask bar** has no placeholder. `+` on the left folds up the options sheet; the mic on the right turns into send while typing (owner ruling).
6. **Presence is edge light** (owner ruling): calm glow, gold at the bottom when a decision waits, a pulse while thinking, brighter while listening.
7. **Everything works offline** that can: the last state paints from IndexedDB in < 1 s, messages queue with "Sends when you're back online".
8. **Nothing that needs the owner before 06:30** local (owner ruling): no new decisions shown, no sounds, no pushes in quiet hours.
9. Every gesture has a button equivalent ([GESTURES](../design/GESTURES.md) §9).

## 1. Layout

**Built 2026-10-31 (the owner's look round; home is a chat, so what the owner acts on sits by the ask bar, never at the top of the thread):** the decision card docks just above the ask bar while one waits (§3, option C), and an older conversation's card with Back to now docks there too (§4.9); the conversation ends above whichever is shown (`--dock-h`, `--past-h`, and `--about-h` for the Ask about quote). Toasts sit just above the bar. While scrolling back, a chip says when the topmost turn was said (`apps/home/pinned.js`); the conversation fades out at its top edge. The date line's "· 1 waiting" is gone (the card is always in view). The voice line went the same day (§2): offline is said by the status chip and on each waiting message.

Measured in Chromium at 390×844 (the A15's CSS viewport is likely ~384×832, unverified).

| Element | Position and size | Scrolls? |
|---|---|---|
| Field + grain | Full screen, behind everything | No |
| Date line | `top: 14px`, left inset `max(24px, safe-area)`, Inter 600 11 px caps | No |
| Conversation column (`.convo`) | `top: 56px`, `bottom: 98px`, side padding 24 px, `flex-direction: column` with a growing spacer on top (min 40 px), so content sits **low** | Yes (vertical) |
| ↳ Voice line | First item after the spacer | With the column |
| ↳ Decision card | Docked just above the ask bar (§3) | Fixed |
| ↳ Working card | Docked just above the ask bar, above a decision card when one waits (§4.13) | Fixed |
| ↳ Turns | 22 px between turns (8 px before the first) | With the column |
| ↳ Hint | 22 px under the last item | With the column |
| Ask bar | `bottom: 24px + safe-area`, `left/right: max(16px, safe-area)`, 54 px tall | No |
| `+` sheet | Above the ask bar, `bottom: 90px + safe-area`, left 16 px, min-width 220 px | No |
| Edge light | Full-screen inset glow, above content, `pointer-events: none` | No |
| Toast | Centred, `top: 58px + safe-area` | No |

The app is at most **460 px** wide and centred on wider screens.

## 2. The status chip and the mind's cards

**Built 2026-10-31 (owner: "the voice line itself is dumb … something always telling me that things are okay isn't useful. It's pretty easy to just assume things are okay if he hasn't told me anything").** There is no standing voice line. Home says something only when something is off, and the mind's own lines arrive as cards in the chat when it has one. (Until then the voice line said "Nothing needs you." most of the time, at the top of the thread where a long day scrolled it out of sight; its rows are in git history.)

### 2.1 The status chip

A small chip at the top right, beside the date (`#status`, `th/chat/model.js` `status()`), hidden while all is well. One at a time, in this order:

| # | Situation | Chip (icon, words) | A tap |
|---|---|---|---|
| 1 | The owner said "go quiet" ([BEHAVIOR.md §8](../mind/BEHAVIOR.md#8-go-quiet)) | moon, *Quiet until 06:30* (*Quiet until Monday 06:30* over a day away), accent | Toast "I'll hold everything until then." with **End now** |
| 2 | Offline | wifi off, *Offline* | Toast "Messages send when you're back online." |
| 3 | The mind can't wake (presence `failed` or `limited`), and the Worker's "isn't waking" line isn't already in the thread (§4.4) | warning, *Can't wake just now*, alarm red | Toast "I'll answer when I'm back." |

The owner's own order comes first (it shows at once, even offline); offline outranks the mind because nothing reaches it then. Waiting decisions are never counted here: the docked card says so itself (§3). Words: short, no full stop, no exclamation mark. Not shown: thinking (the edge and the reply slot), asleep (the normal state), waking ("Waking up…" in the reply slot).

### 2.2 The mind's lines as cards

A `line` surface in app `home` (slots `line.1`–`line.4`, ≤ 80 characters, ending in a full stop, `lang` for a second-language line) is a card in today's chat, among the messages in time order (`th/registry/surfaces.js` `homeLines()`, `th/chat/model.js` `withLines()`):

- **The night's lines** (placed after the day began at 04:00 and before the quiet hours end) are **one card** headed **Overnight** (moon icon), its lines in slot order with a hairline between them, held until the quiet hours end (06:30, or the owner's later `quiet.end`, never earlier; Law 13) and placed in the chat as of then.
- **A line placed later in the day** (by a chat session) is its own card, at its time, with no heading.
- Lines from before today's 04:00 are not shown: each day starts clean.
- How many: at most the owner's **Lines on home** (Settings → The mind, `mind.home_lines`, 0–4, default 4): the Worker refuses a line in a slot past it (2026-11-04).
- Look: tinted as the mind's (accent 7% fill, accent 16% border, radius 16), never a bubble like the owner's; heading 500 12 in the accent; lines 400 15.5/1.45 `--ink`. Not tappable; not a reply.
- A surface kind or version this phone can't draw still shows as the generic card with its `why` (EXTENDING.md rule 3).

### 2.3 Empty and first run

An empty day is an empty column: the date, the hint while learning (§10), and the ask bar, whose placeholder is **Ask anything**. Nothing welcomes or reassures; the first run is the same.

Acceptance (tests/chat-browser, chat-logic, registries): the chip is hidden while all is well and shows each row's words; the night's two lines show as one Overnight card in slot order, held before 06:30 and before a later `quiet.end`, never before 06:30 whatever the setting; a day line is its own card in time order among the messages; nothing remains of `#say`.


**What's new** (built 2026-11-01, `th/news/news.js`): after an update, one card by the ask bar, "New in
this update", with the release's few plain lines from `/whats-new.json` (an `id`, the date, at most four
lines, each with an optional button that opens its app) and Got it. Once per release on each phone (the
id is kept in `localStorage`), only on a phone signed in before the release's date (one signed in since
has it all already), never for lines over 14 days old, and never while a finger is down (it would move
the conversation mid-swipe); nothing leaves the phone.

## 3. The decision card

A decision is a proposal or question from the mind that needs the owner's answer (data model: [API](../engineering/API.md), `proposals`). Ask-first classes (delete, money, access, reaching other people) are approved by a tap on this card on a signed-in device, or by the owner's own words in the conversation, which the Worker verifies (owner ruling; [BEHAVIOR](../mind/BEHAVIOR.md) §4).

### 3.1 Anatomy

| Part | Content | Limit |
|---|---|---|
| Why line | Gold dot · `<source> · <reason>`, Inter 500 12, `--ink-3`. For ask-first classes, the class label is appended: "Can't be undone", "Costs money", "Changes access", "Reaches someone else". With more than one waiting: "1 of 3" right-aligned [proposal]. | ≤ 60 characters before the class label |
| Question | Inter 500 16/1.42, `--ink`. A plain question that can be answered yes or no. | ≤ 80 characters |
| Target | Inter 500 13, `--ink-2`, under the question: what a Yes changes, in the Worker's words, never the mind's ("key ci-deploy (CI)", "preference: Likes calm music in the evening"), so a question worded otherwise can't hide it (P4 stage A.5). | the Worker's line |
| Yes button | Gold fill, `--gold-ink` text, Inter 600 14. Label from the proposal (e.g. "Yes, take it"). | ≤ 18 characters |
| Secondary button | Neutral. Either **"Not yet"** (snooze) or **"No"** (reject), as the proposal's `safe` says; the label never comes from the proposal's words. | fixed |

### 3.2 States and behaviour

| State | Looks like | Happens when |
|---|---|---|
| Rising | `rise` 800 ms after a 300 ms delay; its buttons take a tap only 500 ms after the rise ends, so a tap never lands on a card the owner hasn't seen | First render of a waiting decision |
| Waiting | Card visible; bottom edge turns gold (§7) | Proposal `status=waiting` and not inside quiet hours |
| Deciding | Pressed button shows a 16 px spinner; both buttons disabled | Tap sent, waiting for the Worker (timeout 15 s) |
| Folded | Opacity 0, scale .97, height and padding → 0 over **450 ms** (+120 ms delay); removed at 650 ms | Worker confirmed |
| Error | Card stays; a line under the buttons: "Didn't go through. Try again." (`--alarm`); buttons re-enabled; haptic `[30,60,30]` | Worker error or timeout |
| Offline | Buttons look normal; a tap shows the toast "Needs a connection. Nothing was decided." and nothing else | No network |
| Expired | Folds as above; toast "That one expired. Nothing was done." | `expires` passes while visible |

**Yes:** sends the approval with the device's session. On success: the card folds; the gold edge fades over 1.4 s (unless another decision waits); a toast shows the proposal's confirmation line in the mind's words (e.g. "I'll run that job tonight.", ≤ 40 characters); haptic `[12,40,12]`. The action itself runs on the server (ledger entry with its undo where one exists).

**Not yet:** snoozes. The proposal comes back the next day at the first open after 06:30, at most **3** times, then it expires. Toast: "I'll ask again tomorrow."

**No:** rejects. Nothing is done. Toast: "Okay. I won't." The mind sees the rejection in its next briefing.

Answering in chat ("no, don't") can **reject** or snooze a decision (the mind calls reject); it approves an ask-first one only when the owner's words clearly answer this card and the Worker verifies them (`th decide --by-message`, [BEHAVIOR](../mind/BEHAVIOR.md) §4 rule 4); otherwise the card stays.

### 3.3 Several decisions

1. Only **one card** is visible (one gold element at a time).
2. Order: soonest `expires` first, then oldest `at`.
3. After one is answered, the next rises **300 ms** after the fold finishes, never sooner (not even when the feed brings the list back first), so a second tap of the same finger lands on nothing.
4. The card's "1 of N" counts the waiting decisions; nothing else does (no standing line, §2).

### 3.4 Expiry and quiet hours

- Every decision has an `expires`: **7 days** after creation ([BEHAVIOR](../mind/BEHAVIOR.md) §3.5, [API](../engineering/API.md) §11.10).
- Decisions created during quiet hours are **held**: not shown, no gold edge, no push, until the first open after 06:30 (or 06:30 itself for the push). A decision already visible before quiet hours began stays visible.

### 3.5 Finding the card

When a decision waits but the card is scrolled out of view, the date line gains a gold-text suffix "· 1 waiting" (44 px tall hit area); tapping it scrolls the card into view and pulses its border once (300 ms). The briefing's "Waiting on you" tile does the same from the briefing. (Built in P4 stage B: `frontend/th/decide/card.js`, its logic in `model.js` with `tests/decide-logic.test.mjs`, the browser checks in `tests/decide-browser.test.mjs`. The why line's source is "From our chat", "Night shift", "Watchdog" or "Safety check" (the Worker's own cards, such as the laws pin); the card also shows the proposal's why, its odds and what happens if ignored, in small type under the question. Yes toasts "Done." and, if the Worker's executor refused, "That didn't work. Nothing changed.")

Acceptance: with two mocked proposals, the first card shows "1 of 2"; tapping Yes calls the approve endpoint once, folds within 700 ms, and the second card appears; with the network offline the tap shows the toast and makes no request.

## 4. The conversation

### 4.1 What is shown

- Today's thread only, from the last day roll. Older days live in the menu ([MENU-AND-SETTINGS](MENU-AND-SETTINGS.md)).
- Rendered from IndexedDB first, then reconciled with the server. The last **40 turns** are rendered; scrolling to the top loads 40 more (instant from cache, then server).
- Above the first message of today, once scrolled to the very top: a quiet line "Earlier conversations are in the menu" (Inter 12, `--ink-3`) [proposal].

### 4.2 Owner messages

- Glass bubble on the right: max-width 80%, padding 9/14, radius 19 19 6 19, Inter 400 15/1.4.
- Text is shown exactly as typed (`textContent`, line breaks kept). Never parsed as markup.
- A meta line under the bubble (Inter 12, `--ink-3`) appears only when something is not normal:

| Meta | When |
|---|---|
| (none) | Sent and acknowledged |
| "Sending…" | Not acknowledged after 2 s |
| "Sends when you're back online" (with a clock icon) | Queued in the outbox while offline |
| "Didn't send · **Retry**" (`--alarm`, Retry is a 44 px text button) | Three automatic retries failed (2 s, 5 s, 15 s) or a non-retryable error |
| "Too long to send" | Over the length limit (§6.3) |

### 4.3 The mind's replies

- **Upright** Fraunces 400, 17.5/1.5, `--ink`, left-aligned, no bubble, `text-wrap: pretty` (owner, 2026-10-30: "the Thunderhead text is always italic"; replies were italic 340 at 20/1.4). Serif still means the Thunderhead said it; italic is kept for his short lines (the voice line) and, inside a reply, for emphasis and quotes.
- **Rich text** (`th/chat/rich.js`, the same on home and in an older conversation): `###` headings (600, 18.5), "- " "• " "* " "– " bullets shown with an en dash, "1. " numbered lists, "> " quotes (italic, a thin accent rule), **bold** (600), *italic*, `code` and fenced code (monospace), `| tables |` (Inter 14: data reads in Inter), `---` rules, `https://` links and cited blocks of the owner's books. Lines without a blank line between them stay one paragraph, broken where they were; a "– " straight after a full stop, question mark or colon starts a list item, so a list never runs into the sentence before it. Text is set as text, never markup.
- **Shown, not only told:** a reply may carry up to four blocks in `meta.blocks` (prose, stats, chart, timeline, comparison, perspectives, agenda, explanation, quote, callout), drawn under the words by `th/chat/blocks.js` (it was the Board's code until the Board was cut, 2026-10-31), in Inter, loaded only when a reply has them. The mind finds the format in `th help say`. It does not choose fonts: one set of type styles keeps the voice consistent.
- **Links:** underlined, `--accent-text`, open in a new tab with `rel="noopener noreferrer"`. Only `https:` URLs become links. Long URLs show the host plus "…".
- **Length:** the mind's default is ≤ 3 sentences ([COPY](../design/COPY.md)). The **latest** reply is always shown in full. Older replies taller than **14 lines** collapse to 10 lines with a fade and a "Show all" text button (built 2026-10-30; a reply is measured when drawn, so the one being read never folds under the owner, and one unfolded stays open).
- **Tap a reply** (not a link, a chip or a block) and a row slides out under it: **Copy**, **Shorter**, **Say more**, **Ask about this** (built 2026-10-30, `th/reply/actions.js`, loaded on the first tap; a second tap closes it). Shorter and Say more go at once as the owner's message ("Shorter, please.", "Say more about that.") answering that reply (`reply_to`); Ask about this puts "About: …" over the ask bar with ✕, and the next message answers it.
- **Follow-ups:** a reply may offer up to two short next asks in `meta.followups` (≤ 40 characters), drawn as outline pills under the newest reply only, while its turn is the last (a third is never shown); a tap sends the words as the owner's message answering that reply.
- **A choice** (built 2026-11-02): when the mind asks the owner to pick, a `choice` block in `meta.blocks` (`{"type":"choice","options":["Calm","Upbeat"]}`, 2 to 4 options of ≤ 40 characters; `shared/contract` `ChoiceBlock`, `CHOICE_LIMITS`) is drawn as filled accent pills under the reply, never as a block. A tap sends the option's words as the owner's own message answering that reply (`reply_to`), so the mind decides from the owner's words and the Worker does nothing special. Like follow-ups, it shows under the newest reply only, and follow-ups don't show beside it. The mind finds it in `th help say`.
- **The time over a turn:** a turn that starts the day or comes an hour or more after the one before carries its time (`09:40`, Inter 11.5, `--ink-3`), centred above it.

### 4.4 A reply's life

| Time after send | Shown in the reply slot | Edge |
|---|---|---|
| 0 | The owner bubble rises (500 ms). Hint fades out for the session. | starts `think` pulse |
| 0–1.2 s | Nothing yet (most instant-tier answers land here) | think |
| at once, once the mind gives a title | **The working card** docks above the bar (§4.13) with the mind's title, its live line and chips. (Until 2026-11-02 the slot under the turn showed rotating thinking words here: "Thinking about your music…", "Working it out…", "Putting it together…".) | think |
| ≥ 1.5 s, the mind live | The working card, titled with the mind's note, else words from what the owner asked ("Thinking about your music", "…guitar", "…your books", "…your day", "Thinking back", or "Thinking"; `model.topic`) | think |
| ≥ 3 s, the mind not live yet | The working card says **Waking up**, its dot pulsing, until the mind's own title replaces it | think |
| ≥ 60 s, still unclaimed | The card's line: "This can take a minute." | think |
| 240 s, still unclaimed | The Worker posts a system line: "The mind isn't waking (likely a usage limit or an outage). I'll answer when it's back." While that line stands in the thread with no reply after it, the status chip stays hidden: home never says the same thing twice. The chip's *Can't wake just now* shows when the mind can't wake and the thread doesn't say so (opening home during the back-off, §2.1). | error (§7) |
| ≥ 2 min, the mind live but busy (it hasn't taken the message) | The line under the message: "Finishing up, your message is next" | think |
| ≥ 3 min with no sign of life (no new note or title) | The working card goes; the line under the message: "Still working on it" | think |
| Reply arrives | Text reveals (§4.4.1); then any action chip fades in (400 ms) | back to calm |

**Why no reply yet (built 2026-12-11).** While the Worker holds a reply (presence `failed` or `limited`), one line under the waiting message says why, when it tries again and which try that is: "Usage limit · trying again at 15:40 (try 2)" (`model.whyLine`; the causes: *Usage limit*, *Service error*, *Wake refused*, *Didn't wake*, *Hourly limit*, *Didn't finish*; "(try N)" from the second try; with no time known, "will try again"). The status chip names the same cause in place of *Can't wake just now*. The time is the Worker's (`retry_at`), which it keeps current, so the line never promises a time that has passed.

The wake timings come from the mind's loop: the page fires a pre-warm on the first keystroke, the Worker retries an unclaimed fire once at 120 s and gives up at 240 s ([RUNTIME](../mind/RUNTIME.md)). Cold replies are expected to take 20–60 s and are not yet measured.

**Reveal (built 2026-10-31):** a new reply's words fade up one after another, at most 1.2 s in all, the text whole for a screen reader (`th/chat/view.js` `words()`); a message just sent rises out of the ask bar into its place. Before: the reply is delivered whole (the mind posts complete messages; there is no token streaming). The client reveals it at **160 characters per second**, capped at **1.2 s** total (longer replies reveal faster), then shows it all. Built time-based (a CSS animation of `--reveal-ms`), on an ease-out curve (2026-10-30) so the first lines come quickly and the end settles. Reduced motion: no reveal. A screen reader gets the whole reply at once (`aria-live="polite"` on the turns list, text set in one go, the visual reveal done with a clip mask, not by changing the text).

**Stop (built, P2; on the working card since 2026-11-02).** While the mind works on an answer (presence `working`), the working card carries a quiet **Stop** text button (Inter 600 13, accent, 44 px hit area) at the end of its title line. A tap sends `POST /v1/mind/stop`; it reads "Stopping…" until the mind's reply ("Stopped. Done: … Not done: …", [BEHAVIOR.md](../mind/BEHAVIOR.md)), which folds the card. Stop ends the work, not the session. The ask bar does not change.

**Not connected yet (built, P2).** Until the owner connects the mind-chat task (SETUP.md K), the reply slot reads "Saved. I'll answer once I'm connected." instead of the waking lines, and the edge stays calm; messages wait and are answered once a session runs.

**Progress posts.** For long work the mind may post a short status ("On it. About 5 minutes.") and keep working. The edge keeps pulsing while the session reports `working`, for at most **30 min**, then returns to calm. [proposal]

### 4.5 Action chips under replies

- A reply may carry **one** action chip (prototype v11). It is the only chip on home.
- Glass chip: 17 px app-coloured icon + label (Inter 500 14), ≤ 28 characters, e.g. "Open in Music", "Open bars 9–12".
- Tap runs a verb on the phone (open an app at a place). It fades in 400 ms after the reply finishes revealing.
- If the verb's app is not available yet: toast "That app isn't here yet."
- Action chips in filed conversations still work.

### 4.6 Attachments

| Kind | In the owner bubble |
|---|---|
| Photo | Thumbnails above the text, 2 columns, 120 px tall, radius 14. At most 4 attachments per message; the picker stops at 4. |
| File | A row: file icon, name (ellipsis), size ("2.4 MB") |
| Voice memo | A row: play button, waveform, duration ("0:42") |
| Uploading | A 2 px progress ring on the thumbnail / row icon |
| Failed upload | The bubble's meta: "Didn't send · Retry" |

Attachments go to private storage behind sign-in (R2 `thunderhead-private`), never to the public repo, and only the Worker hands their bytes out, to a signed-in caller (decisions.md 2026-10-30; this replaced the short-lived signed links first planned). Photos are resized on the phone to **2,048 px** on the long edge, JPEG quality 0.85, with location data stripped.

**Built (2026-10-30, `th/attach/`).** What is picked waits in the bar (§6.2) and leaves with the next message; a message may be only its files. When it goes, each file is uploaded first under the id it got when picked (`PUT /v1/files/:id` with its SHA-256; XHR, so a 2 px ring fills on the photo or row as it uploads), then the message names them (`attachments: ['file:<id>', …]`), so a retry repeats nothing. Photos are redrawn on the phone to at most 2,048 px on the long edge as JPEG 0.85, which drops their location and all other EXIF data; a GIF, or an image the phone can't decode, goes as it is (for the latter, a toast says it keeps any location data, so the owner can take it out of the bar). In the conversation: photos above the owner's words (or under a reply's), two to a row at 132×120 px, one alone 220×165 px, radius 14; a tap opens it full screen (× or Escape closes). A file is a row (icon, name, size); a tap saves it to the phone. A voice memo is a row (play, its real waveform, drawn as soon as the row is in view, and its length), with its words under it when the Worker could write them down (two lines, a tap shows all); play and pause go through Web Audio. Bytes come from the Worker with this phone's token (`GET /v1/files/:id`, never stored by the browser), or from the phone itself while its message is on its way, are kept in memory while the page is open, and are shown as `data:` images, so the page's CSP is unchanged; a file is saved from a blob typed `application/octet-stream`, never its own type. Not built: the "Uploading" progress on a server copy after a reload (the outbox shows "Sending…" instead).

### 4.7 Offline outbox

1. A message sent offline is written to the IndexedDB outbox at once and shown with "Sends when you're back online". It is drawn before the ask bar empties, one outbox key per message; if IndexedDB can't write, the message still sends from memory.
2. On `online`, on `visibilitychange → visible`, and through Background Sync where Chrome allows, the outbox sends in order, one message at a time; a message waiting on a retry holds the ones after it, and a failed one waits for Retry without holding them. Each has a client id, so a retry never duplicates. A queued or failed message shows only its meta line: no reply slot under it.
3. On acknowledgement the meta disappears.
4. If the day rolled while a message waited, it is filed into the thread whose day matches the message's own time if that thread is still open, otherwise into today's thread with the meta "Written yesterday, 23:40" [proposal].
5. When the Worker answers `429 budget_exhausted` (the day's free limit is used up), the message and the ones waiting behind it stay in the outbox with the time it sends (`held_until`, kept across a reload), their meta reads "Today’s limit is used up · Sends at 01:00" until then, and one toast says it once; at that time the outbox sends again (2026-11-23).
6. Limits: 200 queued messages or 20 MB of attachments (a single file, up to 25 MB, may still wait alone); beyond that, the send button shows the toast "Too much waiting to send. Connect to send the rest." (built 2026-10-30). A message's files wait with it in the outbox, bytes and all (IndexedDB keeps Blobs), so a photo sent offline survives the app being closed and goes when the phone is back.

### 4.8 Scrolling

- New owner messages always scroll to the bottom.
- A new reply scrolls to the bottom only if the owner is within **80 px** of the bottom; otherwise a small "New reply ↓" pill appears 8 px above the ask bar, and tapping it scrolls down [proposal].
- Returning from an app restores the exact scroll position. Returning after **≥ 30 min** away scrolls to the bottom.
- `overscroll-behavior: contain`; no scrollbar is drawn.

### 4.9 Viewing an older conversation

Opened from the menu (prototype v11; built, `frontend/th/convos/past.js`). The thread loads its newest 200 messages, with "Show earlier" above for the rest; a search hit further back is found by reading back up to 1,000. Messages show as on home, without chips, Retry or Stop. If it can't load, a line says why with **Retry** ("You're offline. This conversation shows once you're back." offline).

- The status chip and the decision card hide. A glass card at the top of the column holds the title (two lines at most), "<when> · <N> messages" under it (the day left out when the title is the day; an imported one tagged gold "Old Chats"), and a **Back to now** button (accent fill, Inter 600 12).
- The mind's short replies keep the voice. A reply of an imported old chat, one of 280 characters or more, or one written in Markdown reads as text instead (Inter 16, `frontend/th/convos/prose.js`): headings, bullet and numbered lists, bold, `code`, fenced code, tables and https links, built as elements with text only.
- The filed thread shows read-only, scrolled to the bottom (or to the search hit, highlighted for 2 s).
- Typing and sending returns to now first, then sends.
- Back, the pill's button, or a menu tap on "Now" returns to today.

### 4.10 Find in today

Built 2026-10-30 (`th/reply/find.js`, loaded on first use). At the top of the conversation, pull down: a "Find in today" hint follows the finger and turns accent at **64 px**; letting go there opens a search pill at the top (a shorter pull does nothing). Every match in today's turns is marked with the CSS Custom Highlight API (the text itself never changes), the current one in gold, scrolled to a third of the way down; the count says "2 of 5"; Enter or ↑ steps to the earlier match, Shift+Enter or ↓ to the later, newest first; ✕ or Escape closes it. The menu's Search everything still searches every conversation.

### 4.11 The daily split

Decided: the day rolls at **04:00 local**, but only after **60 quiet minutes** (no message from either side). A new conversation starts; the old one is filed and titled automatically.

| Owner's view | What they see |
|---|---|
| App closed through the roll | Next open: an empty column (the night's Overnight card once the quiet hours end, §2.2). Yesterday is the top row under "Yesterday" in the menu, with a provisional title. |
| App open and idle at the roll | The turns fade out over 300 ms, the date updates. No toast. |
| Mid-conversation at 04:00 | Nothing: the roll waits until 60 quiet minutes have passed. |
| First three days after first run | Once, at the top of the empty column on the first open after a roll: "Yesterday is filed in the menu." (Inter 12, `--ink-3`) [proposal] |

Memory carries context across days ([MEMORY](../mind/MEMORY.md)); the owner never has to repeat themselves.

Acceptance: with a mocked clock, a thread with its last message at 03:30 rolls at 04:30, not 04:00; a message at 04:20 pushes the roll to 05:20; after the roll, home shows no turns and the menu lists the old thread under "Yesterday".

### 4.12 Off the record

Built 2026-11-01 (NEXT-BATCH.md part 8; `th/record/record.js`; the Worker's rules in [MEMORY.md §6.1](../mind/MEMORY.md)). A conversation the mind answers but never remembers, gone 7 days after its last message. The owner starts one from the + sheet's **Off the record**, or by saying "off the record" (also "go off the record"; "Off the record: <words>" starts it and leaves the words in the bar to send there, so they never go on the record), a phone command (§6.3).

- Home shows that conversation in place of today's: a quiet line at its top, an `eye-slash` and **Off the record · gone in 7 days** (Inter 12.5, `--ink-3`) with **End** (accent, 44 px); the bar reads *Off the record*. Messages go to it by its id; the mind's answer lands in it; Stop and the working card work as on today's.
- **End**, "back on the record" (or "on the record") returns to today; so does the conversation's own end (deleted, or its time up), with "That conversation off the record is gone."
- This phone keeps only which conversation it is in (`th.p.otr`, wiped at sign-out); it never caches its messages, and the mind's home lines and the catch-up line stay with today's.
- In the menu it is a row under Now tagged **Off the record** (the date as its title); opened, its card reads "Off the record" and "2 messages · gone in 7 days". The menu's search never finds it.

### 4.13 The working card

**Built 2026-11-02** (owner: "Better chat interface. Think intelligent UI. Don't overdo it. Also better live readouts. I wanna see what the Thunderhead is working on while busy."; `th/chat/working.js`, its logic in `th/chat/model.js` `work()`). While a reply is on its way, one card docks above the ask bar in the decision card's place and style (§3; the docking is shared, `th/decide/dock.js`): what the owner acts on, and what is working for them, sits by the bar.

| Part | Content |
|---|---|
| Dot | 7 px, `--accent-text` (the mind's blue; gold stays the decision card's). While the mind is waking it pulses softly (opacity and a ring, every 1.4 s; not under reduced motion). |
| Title | One line, Inter 500 15, `--ink`, ellipsis: the mind's own words for what it is doing (`th status working --title`, ≤ 60). Until it gives one: its note, else words from what the owner asked (§4.4), or **Waking up** while the mind isn't live. |
| Live line | One line under the title, Inter 13, `--ink-2`: the mind's note (`--note`, ≤ 140), which moves on as it reports (a Bash call's description becomes it, `mind/hooks/post-tool.mjs`), while the title and chips stand. "This can take a minute." after a minute of waking. |
| Chips | Up to 6 small pills (Inter 500 12, `--tint`, a 14 px Phosphor glyph) for what the mind draws on (`--using kind:id:label`), showing the label only (≤ 40, capped by the Worker). A **fact** (`brain`) opens Settings › Memory at it (`th:open` with `{name:'memory', focus:<id>}`); a **song** (`music-notes-simple`) opens Music at its path; a **page** (`book-open-text`, a `book:` cite ref or a path in Study) opens Study there; a **source** (`newspaper`) says only its host, in a toast; an **app** (the app's own glyph) opens it; a **file** (`file-text`, its id) saves it to the phone; a **day** (`calendar-blank`, `YYYY-MM-DD`) opens that day's conversation (today's is the one on screen); a **search** (`magnifying-glass`, no id) only says what was looked for. The chips live in `th/chat/using.js`, shared with the fold below. |
| Stop | At the end of the title line (§4.4). |

- **When:** only while a message the Worker has waits for a reply: at once once the mind gives a title or chips for it; 1.5 s after it was sent to a live mind (`working`, `listening`); 3 s after it was sent to one still waking ("Waking up"). Never for a mind not connected (the slot's "Saved. I'll answer once I'm connected." stays), nor one that can't wake (the Worker's line says so).
- **Never stale:** a title or chips count only when given after the first owner message the mind hasn't answered yet (`title_at`), and a note only when reported after it; what the mind said for an earlier answer is not shown for this one.
- **Never raw:** a title or note that looks like a command, a flag or a file path is not shown (`model.plain`); a chip never shows anything but its label. No tool names, no file paths, no avatars, no typing theatre.
- **A decision waiting** comes first: the working card sits above the decision card, folded to its title line (with Stop), and opens again once the decision is answered.
- **The reply** folds the card up into it: height, padding and opacity to 0 over `--d-base` on `--settle`, while the conversation slides down into its place (`--dock-h` follows the card's height each frame).
- **Only one card.** Gone from an older conversation's view (`.pastview`).
- **"How I got this"** (built 2026-11-04, owner decision 17): when the reply lands, the chips the mind gave while working on that message stay with it, folded into one quiet line under the reply: "How I got this" (Inter 500 12, `--ink-3`, a 44 px tap height) with a caret. A tap opens it to the same chips, each a tap to its place as above; another folds it again (`aria-expanded`; the chips are inert while folded). It opens on `--d-base` with `--settle` (rows from 0 to their height, opacity, the caret turning a quarter), so reduced motion snaps it. It fades in with what else sits under the reply, after the words have revealed, and shows only when there is at least one chip of a known kind: silence otherwise. The Worker copies the chips onto the reply as `meta.using` (API.md §11.7 rule 11); the mind does nothing new.
- **The data:** `POST /v1/mind/status` takes, besides `state` and `note`, an optional `title` (≤ 60) and `using` (≤ 6 of `{kind: fact|song|page|source|app|file|day|search, id?, label ≤ 40}`; a source's id is its https URL, a day's its date, a file's its id, a search has none; an id has no spaces), checked by the Worker (zod). While the session stays `working`, a report that leaves out the title or chips keeps them; another state drops them. The Worker takes one report per 3 s from a session (a `working` or `listening` report inside that, in the same state, is answered 204 and changes nothing the phone sees; the lease and the acknowledgement still happen), and the presence reaches the phone as the existing `mind_status` change (`mind.status`, with `title`, `using`, `title_at`). `th status working --title "…" --note "…" --using fact:<id>:<label>` sets them (it waits out the 3 s for a title or chips); the old note-only form is unchanged. ROLES.md chat step 1 asks for a title and chips when the work takes more than a moment.

Acceptance (tests/chat-browser, chat-logic, backend mind): the card appears on a `mind_status` report with its title, line and chips, docked 16 px from each side just above the bar with the conversation ending above it; its line moves on while the title stands; a fact chip asks for Memory at that fact and a source chip toasts only its host; the reply folds it away and `--dock-h` returns to 0; Stop asks once and reads "Stopping…"; a cold mind gets "Waking up" at 3 s with a pulsing dot, replaced by its own title; under a decision it shows its title line only, above the decision card; the Worker refuses a title over 60, a seventh chip, a label over 40, an unknown kind, a source that isn't https, and keeps the first of two reports inside 3 s. The fold (tests/mind-show-browser, backend mind-show): a reply with `meta.using` shows "How I got this" folded (no height), a tap opens it to its chips, a fact chip asks for Memory at it and a day chip reads that day's conversation; a reply with none shows nothing; the Worker attaches the chips given since the owner's message to the reply that answers it (never to a progress line) and clears them, refuses `meta.using` from the mind, and keeps it when the reply is amended.

## 5. Edge cases in the conversation

| Case | Behaviour |
|---|---|
| Owner sends while a reply is pending | Allowed. Both messages go to the mind together; one reply may answer both. |
| Two devices | Messages sync through the live channel within 1 s; the outbox on each device is independent. |
| The same message arrives twice | Deduped by client id; shown once. |
| Reply arrives while viewing a filed conversation | Not shown there; the "Back to now" button gets a small accent dot [proposal]. |
| Reply contains a link to the app itself | Rendered as an action chip if the mind supplied one, else as a plain link. |
| Message from the Worker (system) | Inter 13, `--ink-3`, centred, no bubble; e.g. the not-waking line, "New sign-in on another device · Sign it out" ([SIGN-IN](SIGN-IN.md)). |

## 6. The ask bar

### 6.1 Anatomy

| Part | Values |
|---|---|
| Bar | 54 px tall pill, radius 27, live glass (`--bar`, blur 18 px saturate 1.6), 1 px `--bar-line`, E2 shadow; padding-left 7 px; gap 6 px |
| `+` | 40 px disc (44 px hit area), `--tint` fill, 20 px plus icon, `--ink-2`. Rotates 45° (into an ×) while the sheet is open, 320 ms `--ease-pop`. `aria-expanded` mirrors the sheet. |
| Input | Inter 16, `--ink`, no border, no placeholder (owner ruling), `aria-label="Message the Thunderhead"`. [proposal] An auto-growing `<textarea>` up to **6 lines**, the bar growing upward (max 160 px), `enterkeyhint="send"`. |
| Mic / send slot | 42 px; the mic (`--ink-2`, no fill) and send (accent fill, white arrow-up) share it. While the input has non-space text, send scales in (220 ms `--ease-pop`) and the mic scales out. |

### 6.2 The `+` sheet

Folds up out of the bar like iMessage (owner ruling): scales from 0.5 at its bottom-left corner with `transform .34s cubic-bezier(.34,1.3,.64,1)`; items fade up bottom-first, 28 ms apart. While it is open the conversation blurs (8 px) and fades to 30%.

| Item (top to bottom) | Icon colour | Does |
|---|---|---|
| **Camera** | `#8b5cf6` | Opens the phone's camera app through `<input type="file" accept="image/*" capture="environment">`. The photo comes back as an attachment preview in the bar (40 px thumbnail with ×). The camera is used only for that one photo (ears and eyes only when switched on). |
| **Photos** | `#2f7df6` | Opens Android's photo picker (`accept="image/*" multiple`), up to 4 photos. |
| **Files** | `#14a39a` | Opens the file picker (any type), up to 4 files, ≤ **25 MB** each [proposal]. |
| **Voice memo** | `#e0457b` | Turns the bar into a recording strip: pink dot, timer, live level bars, **Stop** (send-slot) and **×** (cancel, in the `+` slot). Stop attaches the audio (Opus in WebM) to the next message; the owner can add text and send. Max **10 min**; at 9:30 the timer turns `--alarm`. The Worker transcribes it so the mind can read it; the audio is kept with the message. |
| **Remind me** | `#e08a1e` | Opens a small sheet: "What" (prefilled with the bar's text), then **In 1 hour** · **This evening** (19:00; hidden after 18:30) · **Tomorrow morning** (08:00) · **Pick a time**. Saving creates a reminder (a reversible action with undo). Toast: "I'll remind you at 19:00." At that time: a push (not counted against the push budget) and a line in the conversation. A time inside quiet hours moves to their end (06:30 unless the owner set a later one, never earlier), and the toast says so. |
| **Off the record** (2026-11-01) | `#64748b` | Starts a conversation off the record (§4.12): `eye-slash`, the sixth item. |

Closing: tap `+` again, tap anywhere outside, pick an item, Back, or Escape. Before sign-in, every item shows its "comes with sign-in" toast (first build).

**Built (2026-10-30, `th/attach/`, loaded while the sheet opens so a picker opens straight from the tap).** Camera, Photos and Files use a file input each (`capture="environment"` for Camera; Photos and Files take several); what is picked shows inside the bar, above the words, as 40 px thumbnails, file chips (icon and name) and memo chips (length), each with × (a 44 px target); the send button shows while anything is there. A fifth file gets "Up to 4 at a time."; a file over 25 MB gets "<name> is over 25 MB." Voice memo: the strip described above, with the level as 28 bars on a decibel scale (−60 to −10 dB, so soft speech moves them), the edge light's listening glow while the microphone is open, Escape as ×; leaving the page stops it and keeps what was recorded; under a second it is not kept ("Too short to keep."); a denied microphone gets "Allow the microphone to record a memo." Remind me: a sheet over the bar (What, then the quick times, Pick a time with a day-and-time field and Set); a time is saved with `PUT /v1/reminders/:id`, the toast says when ("I'll remind you at 19:00.", "tomorrow at 08:00", "on Monday at 09:00", or "That's in quiet hours. I'll remind you tomorrow at 06:30.") with Undo (`DELETE`, "Reminder cancelled."), and words taken from the bar leave it. At its time the reminder is a line in the conversation: an amber alarm icon and the owner's words, on a soft amber pill.

### 6.3 Sending

- **Off the record** (2026-11-01): "off the record" starts a conversation off the record (§4.12) and "back on the record" ends it, with a line under the bar saying so first.
- **The phone's own commands** (built 2026-10-31, `th/commands/commands.js`; NEXT-BATCH.md part 5): a few plain orders are carried out on the phone at once, with no mind and no wait, as "go quiet" is: "open guitar" (any app, by the name the owner calls it) and "remind me at 5 to call the bank", "remind me to stretch in 20 minutes", "remind me tomorrow at 8 to …", "remind me tonight to …". Under the bar, while typing, one line says exactly what it will do ("A reminder at 17:00: Call the bank", "Opens Guitar."); the reminder's toast has Undo. Only the plain order counts: a question, or a time it can't read, goes to the mind as words, unchanged. Playback orders ("pause", "skip", "play Evening") come with the island (part 3).
- Send by the send button, the keyboard's Send/Enter key, or Ctrl/Cmd+Enter on a hardware keyboard (Shift+Enter is a new line).
- Whitespace-only input never sends.
- Limit: **8,000 characters** [proposal]. From 7,500 a counter "500 left" shows at the bar's top-right; over the limit send is disabled and the toast reads "Too long to send. Try sending it as a file."
- On send: the input clears, the bubble appears at once (optimistic), haptic none (typing is not a gesture). **The first moment** (built 2026-11-02, `th/chat/working.js`): a 2 px accent line just under the ask bar (8 px below it, inset 26 px) fills to 70 % while the message goes, to 100 % once the Worker has it (the send's answer), then fades; it fades unfilled when the message waits offline or fails. Not shown for a message queued offline.
- **The draft** (built 2026-10-30): what is in the bar is kept on this phone as it is typed (`th.p.draft`), comes back after the app is closed or reloaded, and goes once sent; signing out clears it with the rest of `th.p.*`.
- **What a command will do** (built 2026-10-30): while the text is an order this phone carries out itself, an accent line over the bar says what will happen before it is sent: "Quiet until 06:30. No notifications until then." or "Ends quiet now." Requests the mind decides (play, remind) get no promise here.
- Pre-warm: the first keystroke after ≥ 90 s of no typing tells the Worker the owner is typing, so the mind can start waking ([RUNTIME](../mind/RUNTIME.md)). No text is sent with it.

### 6.4 The mic (dictation)

**Built 2026-10-31 (NEXT-BATCH.md part 8; `th/dictate/dictate.js`, `POST /v1/dictate`).** A **tap** on the mic records a voice memo (the + sheet's Voice memo, §6.2). A **hold** (longer than 280 ms) dictates: the words appear in the bar as they are said; let go and they stay there to edit, then send. The mic shows only on an empty bar (once there are words it is send), so a take starts empty.

| State | Looks like | Notes |
|---|---|---|
| Off | Mic icon, `--ink-2` | `aria-label` "Voice memo, or hold to dictate" |
| Listening (finger down) | The mic filled `--accent-text`, white icon, breathing (a soft ring every 1.6 s; still under reduced motion); placeholder "Listening…" in accent; edge light **listening**; haptic 18 ms; send stays hidden while the words arrive | The words so far replace the bar's text every ~2 s |
| Finishing (finger up) | The mic pulses faster at 70 %; placeholder "…" | The last piece goes once more, whole; its words are the ones kept |
| Done | The words in the bar, the caret in it; send shows | Nothing is sent until the owner sends it |

How it hears: the voice goes in pieces of at most **15 s**, each its own recording (so each is a whole file). While a piece grows, it goes to the Worker every 2 s for the words so far; when it ends (at 15 s, or on letting go) it goes once more, whole. The Worker hands it to the same Whisper that writes up voice memos and answers the words, keeping nothing (API.md §11.7 rule 8; PRIVACY.md §7.7). An answer that comes back after a newer one for the same piece is ignored.

Limits and rules:

- Max **120 s** per take; at 120 s it stops by itself (haptic 8 ms).
- Let go under **0.6 s** after listening began: nothing is sent, "Too short. Nothing was kept."
- A refused microphone: "Allow the microphone to dictate." No piece came back with words (the Worker couldn't hear): "Couldn't hear that. Try again, or tap the mic for a voice memo."; the bar keeps what it had.
- Leaving the page, locking the phone or opening another app **stops** listening immediately; the words heard so far stay.
- Offline: the pieces fail, so the take ends with "Couldn't hear that…"; a tap's voice memo still works offline (it waits in the outbox).

### 6.5 Keyboard on Android

- The viewport meta includes `interactive-widget=resizes-content`, so the layout shrinks above the keyboard and the ask bar stays visible, 24 px above the keyboard (built 2026-10-30; to verify on the A15).
- When the keyboard opens or the ask box grows, the conversation keeps its bottom anchored if it was at the newest turn (built 2026-10-30: a resize observer on the bar and the conversation).
- Tapping empty space closes the keyboard (blurs the input). The ring does not open while the keyboard is up.
- System Back closes the keyboard first.
- The input never auto-focuses on load (the keyboard would cover the conversation). It focuses after "Ask about this" and after picking Remind me.

Acceptance: in Playwright with a mobile Chrome emulation, typing "hello" swaps mic → send within 250 ms; Enter sends; the input is empty afterwards; `#q` has no `placeholder` attribute except while listening.

### 6.6 Mentions: `@muse`

A message that starts `@muse ` or `@Muse,` asks Muse, not the mind (built 2026-11-03; `th/commands` reads it, the line under the bar says "Asks Muse. It shows in the menu under Tasks."). It goes through the outbox like any message, marked `mention: 'muse'`, so it waits offline and keeps its place; past 500 characters it stays in the bar with "Too long for Muse". The Worker makes it a task under the owner's own authority, answers with a system line ("Asked Muse. I'll tell you when it lands."), and wakes no mind, so no working card shows. Each state after that is one line in today's conversation (picked up, working, then done or failed), posted by the Worker, so it lands while the mind sleeps; done is Muse's own reply-style line, "Muse added 41 songs from 3 artists.", in plain words with an Open chip. Off the record, or with a file picked, the words go to the mind as usual. The task and Muse's progress lines are in the menu's Tasks ([MENU-AND-SETTINGS.md §3.4](MENU-AND-SETTINGS.md)); the routes in [API.md §11.7 rule 10, §11.19](../engineering/API.md).

## 7. Edge light

The Thunderhead's presence (owner ruling): light rising from the **bottom** of the screen, behind the ask bar (owner, 2026-10-30: "the pulsing is too much. It should only be at bottom"; it was an inset glow on all four edges with a 1.5 s pulse). One layer `#edge`, the bottom 40% of the screen, `pointer-events: none`, above the conversation (z 6), with two bands: the **glow** (`::after`, its colour by state) and the **gold** (`::before`) under it while a card waits, so the gold stays under a thinking pulse. Each band is a radial gradient from the bottom centre; only their opacity animates, so the compositor moves them and nothing is repainted (the old box-shadow pulse repainted the whole screen every frame).

| State | Glow | Gold | Motion |
|---|---|---|---|
| **Calm** | `--glow` at 30%, opacity .6 | off | steady |
| **Gold** (a card waits) | opacity .3 | `--gold` at 38%, opacity 1 | steady |
| **Thinking** | `--glow` | as it was | `think`: opacity .45 ↔ 1 over **3.2 s**, ease-in-out |
| **Listening** | `--glow`, opacity 1 | as it was | steady |
| **Error** | `#ff6b5e`, opacity .8 | as it was | steady |
| **Offline** | opacity .2 | as it was | steady |

- Changes between states crossfade over **1.4 s** (opacity, and the glow's colour through the registered `--edge-c`).
- **Priority** when several apply: listening > thinking > error > calm; **gold** is drawn under all of them whenever a decision is shown.
- Error is shown while: the mind can't wake, the session is signed out, or a message failed to send (until retried or 60 s pass).
- Reduced motion: no pulse; thinking shows a steady .85.

Acceptance: the state classes on `#edge` per state (mocked, `tests/chat-browser.test.mjs`); with reduced motion nothing on home animates (`tests/shell-look-browser.test.mjs`).

## 8. Day and night

- Settings → Appearance: **Auto · Day · Night** (owner ruling: a day theme and a pure-black night theme).
- **Auto** follows the owner's hours: day from **07:00**, night from **22:00** local unless they set others in Settings › The mind (`mind.day_start`, `mind.night_start`; `ui/theme.js`, built 2026-11-04, from `th.p.settings`, which home's read of the settings keeps). It is set before first paint, so night never flashes white, and flips at each hour while the page stays open.
- Auto flips at the owner's hours while the page is open and re-checks on `visibilitychange`. A change of theme, by hand or at the hours, cross-fades the whole screen (built 2026-11-19, `ui/theme.js`: a view transition, the browser's 250 ms, about `--d-base`); at once before the first frame, while hidden, with reduced motion, or without view transitions.
- **More of Appearance** (built 2026-10-30, Settings → Appearance in the menu, kept on this phone and applied by `ui/theme.js` before the first paint): **Text size** Smaller · Default · Larger (replies 16 / 17.5 / 19.5 px, bubbles 14 / 15 / 17), **Accent** Blue · Green · Violet · Rose (each passes 4.5:1 as text on the lightest field and on black, and under white text as a fill; gold is not offered, it means "needs you"), and **Still background** (a switch that stops the field's drift).
- Day or Night stick until changed. The choice is kept in `localStorage` (`th-theme`) on this device [proposal: also sync it to the account so a new device starts with it].
- `theme-color` follows the theme (`#eef1f7` / `#000000`).
- [proposal] Auto by sunrise and sunset at the weather location, once the briefing knows it.

## 9. The date line

- Top-left, Inter 600 11 px, uppercase, +0.14em, `--ink-3`.
- `toLocaleDateString(undefined, {weekday: 'short', day: 'numeric', month: 'short'})` in the phone's locale, e.g. "TUE, 28 OCT".
- Updates at local midnight and on `visibilitychange`.
- Suffixes, in this order, separated by " · ": **"1 waiting"** (gold text, when the card is off-screen; §3.5) and **"Offline"** (when there is no connection).
- It is a calendar date. The conversation's day rolls at 04:00, so between midnight and the roll the date reads tomorrow's date while yesterday's thread is still open; this is accepted.

## 10. The hint

Built 2026-10-31: the counters below are kept on this phone (`th-hint`); the hint retires once they are met.

- "Hold for apps · swipe for more", with a 14 px ring icon, Inter 500 12, `--ink-3`, 22 px under the last item, rises 600 ms after load.
- Shown until the owner has opened the ring **3** times and opened both the briefing and the menu once by swiping [proposal]. Counters are kept per device.
- Hidden for the session once the owner sends a message or opens the ring.
- Settings → About → "Show gesture hints again" resets the counters.

## 11. Whole-screen states

| State | What home shows |
|---|---|
| **Cold start, cache present** | Paints from IndexedDB within 1 s on the A15 (warm start budget). Voice line rises; edge calm. Live data reconciles silently: changes under 400 ms after paint are applied without animation. |
| **Cold start, no cache** (first visit after sign-in) | Field, date, hint, ask bar ("Ask anything"). No skeletons. |
| **Loading older turns** | Nothing visible; they appear above. |
| **Offline** | Last state; "· Offline" on the date line; edge offline; messages queue (§4.7); decisions can't be answered (§3.2); the briefing shows its cached tiles with "as of" times. A Briefing kept from another day keeps today's date in its head, says one quiet line, "From yesterday" ("From Tuesday", "From 3 November"), and leaves out what was about that day (the weather now, Due, Today, Holidays, the day's counts); today's that could not be refreshed says "Couldn’t refresh just now" (2026-11-21, `th/briefing/age.js`). |
| **Server error** (5xx, timeout) | Same as offline for sending (auto-retry); a toast only when the owner's own action failed. |
| **Signed out or token rejected** | Sign-in replaces home ([SIGN-IN](SIGN-IN.md)). Queued outbox messages stay and send after sign-in. |
| **Mind can't wake** | Voice line row 3, error edge, system line in the conversation (§4.4). The instant tier still answers what it can. |
| **Quiet hours** | Voice line row 9 if nothing waits; new decisions held; no sounds; the page itself works normally. |
| **Update ready** | Nothing visible. The new version applies only when it is safe, behind a 150 ms fade: nothing playing (Music between two songs counts as playing), the ask bar empty, nothing open or under way, no app in front; and no song or episode Music or Podcasts could play on (one loaded in its frame that has played, paused, which the lock screen's card and the headset's Play still reach) unless it has been quiet 10 minutes (the owner, 2026-12-15: a reload takes that card and those buttons with it). Out of view it applies at once, but never while something plays or could play on, however long it has been paused: with the screen off the lock screen and the headset are all there is. A reload in view that drops such a frame names its app for the page after it, which makes its frame again at idle, so it is ready when opened (`th/update.js`, `th/update-rules.js`, `th/island/island.js` `warm`). |
| **404 / unknown path** | `404.html`: "Nothing here." and a "Back home" link. |

## 12. Opening apps from home

- From the ring ([GESTURES](../design/GESTURES.md) §3), an action chip, or a plain request in the chat.
- **Plain requests** (owner ruling 2026-10-27): the chat opens apps and completes requests from normal text. "An anime I'd like, 20 min, under 200 MB" → the mind picks a fitting title from the Astra add-ons using past favourites and opens it in Astra; the owner picks the stream ([ASTRA](apps/ASTRA.md) §4). "A nostalgic playlist" → the mind builds it in the Music player and sends the owner there ([MUSIC](apps/MUSIC.md) §4.2). The reply carries the action chip; anything an app can't do yet is said plainly.
- The ported apps (Music, Guitar, Podcasts, Astra, My Media) first open **as they are**, each at its own page (owner ruling 2026-10-28). Later, only if the owner agrees, an app module loads lazily into the shell (decisions.md), so audio keeps playing. [proposal] The chosen ring bubble morphs into the app's header icon with a same-document View Transition (`view-transition-name`), 300 ms; Astra, which is its own page at `/astra/`, uses a cross-document transition.
- **The launch** (built 2026-10-30, `ui/launch.js`): a circle in the app's colour over the page background grows from the chosen bubble or chip to the whole screen (300 ms, an ease-out), and the app loads under it; reduced motion fades it in (120 ms). **The app's page uncovers from it** (2026-11-19, `ui/arrive.css`, `ui/arrive.js` in each app page's head): one cross-document view transition whose old picture is the colour; the colour holds while the page builds and the page fades in over it (300 ms, `--d-base`; 150 ms with reduced motion) once its first words or pictures are painted or it has loaded (at once when it was loaded ahead), 1.2 s at most, so no dark or empty frame shows. With Opening an app set to none there is no colour and no transition. Back to a home the browser kept (below) shows that colour first, so home uncovers from it in the same 300 ms; if the app never loads (offline) it is gone after 8 s.
- **Ahead of the finger** (built 2026-11-11, `apps/home/prewarm.js`): the moment the finger rests on an app in the ring (70 ms, so a slide across loads nothing), home asks the browser to load that app's page out of sight (a prerender, by a speculation rule); when the finger lifts and the launch circle has covered the screen, the page is already built and is shown as it is. Sliding to another app drops the first and loads the next, so one page at most is held; closing the ring without a choice drops it after 2.5 s. Music and Podcasts, which open inside home, are not loaded ahead here (the island warms Podcasts at idle; Music loads when opened). Nothing is loaded ahead on data saver, in a browser without prerendering, or with **Open apps ahead** off (Settings → Ring and gestures, `gestures.prewarm`); the app then loads after the launch, as before. A page loaded ahead senses nothing until it is seen (`th/senses/send.js`). Measured on the test pages at a quarter of this machine's speed, from the finger lifting (`scripts/open/ring.cjs`): before, the first paint at 436 to 470 ms and the page loaded at 428 to 519 ms; after, the page shown already loaded at 343 to 345 ms and painted by 370 to 389 ms. The launch circle's own 300 ms is the floor.
- While the module loads (> 400 ms), the bubble's icon pulses once; on failure: toast "Couldn't open Music. Try again." and home stays.
- Back from the app's root returns to home at the same scroll position.
- **Back is home as it was left** (2026-11-11): home is kept whole by the browser's back/forward cache while an app's page is open, so Back shows it at once with no reload and no turns rising again. The chat lets its live socket go as home is left (`pagehide`; a page with an open socket is refused by that cache) and takes it up again, with a catch-up, when home is shown from it (`pageshow`, `th/chat/index.js`). Measured signed out (`scripts/open/back.cjs`): home comes back from the cache, nothing refused. Signed in (measured 2026-11-19 with a stubbed Worker) home is refused that cache today: `th/senses/send.js` sends its outbox on every `pagehide`, and the work it starts (a lock, the session read, the upload) runs while the page is put away, which the browser counts as script running in a cached page (`JavaScriptExecution`), so Back reloads home. Sending only on a `pagehide` that is not into the cache (`!e.persisted`; what waits is sent on the next open) makes home eligible: Back then shows it at once, the chat where it stood, a song in the island paused where it was.
- **What the screen shows between the circle and the app** (measured 2026-11-11, `scripts/open/frames.cjs`, Guitar, a quarter speed): without loading ahead, the launch's tint holds until 376 ms after the lift, then one nearly empty dark frame (the app's background before its content, 486 to 502 ms), then the app at 553 ms. Loaded ahead, the app follows the tint directly at 411 ms with no empty frame. Since 2026-11-19 the app's page fades in over the tint instead of cutting in (above), with or without loading ahead.

### 12.1 Apps inside the Thunderhead, and the island

Music and Podcasts open inside home. The island is one black capsule that changes shape, with
its controls inside the same element (`th/island/`). The owner's **Island behaviour** (Settings → Island,
`island.mode`, 2026-11-04): Capsule (the default), Bar (the same element across the top, 12 px
from each side, its clip following the measured box), or Off (Music and Podcasts open as their own
pages, with no island). Track names and artwork stay on this phone.

- **Compact:** 36 px tall, at least 124 px wide and at most 60% of the viewport, centred at
  `calc(10px + env(safe-area-inset-top))`. The left lobe is the current artwork, 24 px with 7 px
  corners (the 22 px app-colour dot when there is none, or until it has loaded), then the title in
  small semibold white type and five 3 × 14 px level bars. The 2 px progress line runs along the
  bottom, inset 16 px, in the app colour at 60% opacity. Swipe sideways for next or previous.
  Music's bars read its engine; without a meter they move only while playback runs.
- **Long titles:** the capsule grows with its title up to 60% of the viewport. Past that, the title's
  last 16 px fade out. Only once the capsule has rested, compact and untouched, for 2 s, the title
  scrolls once to its end at 40 px/s (16 px past it, so the last letter clears the fade), holds
  1.5 s, snaps back on `--pop`, and rests 8 s before the next pass. A touch stops it and brings the
  title back; a hold alone neither scrolls nor expands. There is no continuous marquee. Expanded,
  the title may take two lines at `--lh-tight` before an ellipsis.
- **Expanded:** tap the capsule, or a visible home line naming its app. The same capsule grows to
  `min(360px, 100vw - 24px)` × 180 px with a 28 px radius. A 16 px app glyph in the app colour sits
  top left, and the sleep timer's moon top right. Below them, the 72 px artwork with 16 px corners,
  and beside it the title and subtitle. The progress line, now 3 px over a faint track, sits under
  them; elapsed and remaining time (tabular numerals) sit under its ends, and three controls with
  44 px hit areas sit between the times (Podcasts shows 15 s back and 30 s on). Tap the artwork or
  title to open the app. Tap outside, swipe up, press Escape, or leave it untouched for six seconds
  to collapse it.
- **The morph** (remade 2026-11-19; `th/island/shape.js`, `capsule.js`, `hand.js`): capsule, expanded
  card and the app's full screen are one shape, a continuous-corner outline drawn as a clip on a
  fixed box, so no layout is animated. It moves on `springs.island` from wherever it is: about 4%
  past its size when growing, never past it when shrinking. The app zooms out of the island and back
  into it. Leaving content blurs and shrinks while the new content comes into focus, so text never
  stretches; the artwork is one node that travels from the lobe to the card and on to Music's cover.
  Nothing inside the capsule uses `backdrop-filter`.
- **Under the finger:** the app dragged down shrinks towards the island and the capsule dragged up
  or down follows; letting go completes or springs back by distance and speed. A sideways swipe on
  the capsule follows the finger with a rubber band and skips; the new title and art slide in from
  that side with a small nudge of the pill. Play or pause breathes at once and the bars settle to a
  line. Press, long-press expand and skip each give a haptic tick (Settings → Haptics).
- **Named for the feel report** (`ui/feel/log.js`): `island:expand`, `collapse`, `open-app`,
  `close-app`, `back`, `skip`, `pause`, `press`, `alert`, `art`.
- **Artwork:** it comes from the app: Music's track art (fetched through its worker, which signs the
  bucket link), Podcasts' media-session artwork or, before an episode plays, its player's episode or
  show image. It is fetched inside the app's window, under its CSP, only once the capsule shows,
  decoded off the main thread (`createImageBitmap`; a `data:` image through `img.decode()`), centre-
  cropped once into a 144 px canvas, and drawn only while the capsule rests, so it never holds up a
  morph. Home's CSP allows only its own and `data:` images, hence the canvas; an image host without
  CORS falls back to the app's own already-decoded `<img>` (drawn, never read back). A failed load
  keeps the dot.
- **Alert:** a visible home line naming the active app, or a waiting decision card, makes the
  capsule's inner line gold for that item's life; the gold line fades in over `--d-base`, never
  pops. Once per changed item, it widens by 24 px and shows a 16 px gold dot for 1.2 seconds, then
  returns on the spring. No repeating pulse. Alerts use the cards already visible in home, so
  quiet-hour holds stay in force.
- **The mind's line** (built 2026-11-04, owner decision 18; `th/island/line.js`): the verb
  `island.show` puts one sentence in the capsule while Music or Podcasts plays there: at most 80
  characters, never a question, under the phrase lint (the Worker refuses the rest). Compact, it
  takes the title's place, in 500 rather than 600 weight, growing, fading and scrolling once like a
  long title; expanded, it sits in the top row beside the app glyph, two lines at most, at 78% white,
  with the song's title and subtitle in their usual place. The next line replaces it; its undo
  (`island.clear`) takes away only that line; and it goes when its app leaves the island: opened full
  screen, or another app taking the capsule. Nothing playing in the island answers `not_playing`.
  Kept in memory on this phone, so a reload drops it; the speech setting at Silent holds it back.
- **Reduced motion:** shape changes are 150 ms cross-fades with no following of the finger (thresholds
  only). No title scroll, pulse or moving bars. Motion Off (Settings → Appearance) lands everything
  at once.
- **Sleep timer:** when set, a moon and the remaining minutes sit at the expanded capsule's top
  right, level with the app glyph. Tap it to cancel, with Undo. Set it with “sleep timer 20 minutes” or “play until I fall
  asleep” (30 minutes). Music uses its own timer, which waits while paused; Podcasts uses the
  island's timer.

**The app grows from the capsule.** Opening from the ring, a chip or the island uses the capsule's
exact current rect and radius as the full-screen frame's clip origin. The app-colour cover and
three waiting dots appear immediately if the app has not finished booting. The capsule scales
down and fades by 30% of the growth. Back, the app's own way home (Podcasts' top-left arrow, a link
to `/`, which would otherwise load home inside the frame), or a downward swipe reverses the clip, and
the capsule returns from 70% of the shrink. The swipe starts on Music's mini player, when it is on screen
(a song loaded, no window, menu or sheet over it: Music says where, `__cp.miniBox()`), or on Podcasts'
mini player or tab bar (its page scrolls, so its list is left alone). Touch is read from touch
events: a page that pans gets its pointer stream cancelled after a few pixels. Interrupting either direction
preserves the spring's velocity. Completion waits for `whenResting()`, not a guessed timeout.

**Places in Music and Podcasts open in the island too** (the owner, 2026-12-15): a reply's chip or a verb that opens
Music's or Podcasts' own page, or a place in it by its hash only (a playlist, `/music/#pl=<id>`), search's Go to and a
Briefing tile whose place is theirs all open the layer, never the app's own page, which would end what plays in the
island (`island.js` `openLink`). The hash is given to the frame once the app has started, in place of the frame's own
(`location.replace`: a same-document step, so Back still shrinks the layer at once; cleared first when the frame has
it already, so the app hears it again). From search and the Briefing the layer opens over them (the search field lets
its keyboard go), so Back comes back there with the island. A deeper path or a query (a song's page, a search in the
app) still loads the app's own page in home's place, as does every place with the island off.

**Warm frames:** after the chat's first successful sync, an idle callback (three-second fallback)
boots Podcasts (`island.js` `WARMED`). Music is not warmed (the owner, 2026-11-25): its boot asks the
catalogue and its own files, data paid for without opening it, so its frame is made when it is first
opened (cold, under its cover) and stays from then on like a warm one. This happens only when signed in and never with `saveData` enabled.
Warming waits for the home service worker, so it cannot bypass the frame-session handshake.
The warm frames are off-screen, `visibility:hidden` and inert. Closing hides a frame; it never
unloads it or stops playback. If the app just visited is quiet while another retained app plays,
the island returns to the playing engine. A failed boot offers Retry in the same frame; a late
successful boot still clears the cover. An app's own reload reattaches its gestures and readiness
watcher. Home shown again from the browser's back/forward cache brings its frames back as they were, without a load:
each is ready again at once and watched for its next going (`frames.js`, the frame's `pageshow`), never left under its
cover with Retry (the owner, 2026-12-15).

**Readiness:** the current apps have no bridge ready message. Music's completed `__cp.player`
startup and removed boot cover, and Podcasts' post-handler chrome measurement, are watched from
home. The next frame emits `th:app-ready` with only app id, elapsed milliseconds and cold/warm
state, and a `th:island:<app>:ready` Performance measure. The browser test logs cold and second
opens using `performance.now()`; Chromium traces qualify the local result. These are not A15
measurements. The phone acceptance remains under 1,500 ms cold and under 300 ms on the second open.

The phone's playback commands still reach the retained engine: pause, play, next, previous, sleep,
and Music's “never play this again” with Undo. The island's Previous is the headset's (Music's own command): the song
from its start after its first 5 seconds, else the one before. One sound at a time: an app's player starting pauses
the other's, and Music counts as playing between two songs too (its player's state), so a podcast started in that
moment does not play over the next song (the owner, 2026-12-15). Podcasts preserves its existing 30-second forward
and 15-second back behavior. The three-control capsule replaces the old separate wide card; its
“Who is this?” and “More like this” actions remain ordinary requests in the chat.

The session boundary is unchanged: home gives the app worker a one-time token before navigation;
only the exact retained frame windows can request a fresh claim after a reload. Another site's
framed copy gets no session. Updates still wait while any retained frame plays, and while one holds a song or an
episode to play on (§11, Update ready). Lock-screen and headset controls remain the app's own media session.

**A notification's tap finds home as it is** (the owner, 2026-12-15): the worker brings home's own window to the
front, never an app's frame inside it (a place loaded there would end its music), and one of home's own places (home,
or a page it opens by its route, such as Settings › Devices) opens in place, over whatever is open, as the route does
at boot, with its own address and Back step (`sw.js` `openAt` asks, `apps/home/boot.js` opens and answers); an app in
front goes down into the island first. Home silent for 1.5 s, or any other place, loads there as before.

Left for later: a Thunderhead menu item inside Music, Guitar in a layer, and Astra/My Media
picture-in-picture. The old `/lab/island/` prototype does not demonstrate this version.

### 12.2 Home's flight recorder

Home keeps the editor's flight recorder too (the owner, 2026-12-15: "extensive automatically saving logging";
`th/report/journal.js`: IndexedDB `th-report`, 14 days on the phone, sent as Settings › Privacy and data says). A
visit is a session from boot (`apps/home/boot.js`, after the first paint) with its faults, the page hidden and shown,
and the scripts that held it; not the look for controls drawn over each other (`start(build, { layout: false })`),
which home's layers are by design. What home does about the music in its frames is a `shell` event, its `act` one of
`th/report/fields.js` ACTS:

- **Updates** (`th/update.js`): `update-found`, `update-wait` (once each time its reasons change: playing, resumable,
  typing, overlay, busy), `update-apply`, `update-reload` (with the app whose frame it drops), and `rewarm` after it.
- **Frames** (`th/island/frames.js`): `frame-load`, `frame-ready` (with the time since the frame began), `frame-reset`
  (its page going, and whether into the back/forward cache), `frame-restore`, `frame-retry`.
- **The island** (`th/island/island.js`): `island-cmd` (the command), `hush` (the app paused for the other), `back`.
- **Ways in and out:** `open-app` (as a layer or a page; who asked: the ring, the chat, search, the Briefing),
  `deep-link` (a place inside an app, opened as a layer or a page), `route-open` (a page opened by its route, at boot
  or for a notification), `notify-open` (a notification's tap: in place, loaded, or only brought to the front),
  `leave` (home left for an app's page, at most 300 ms after asking, under the launch's colour).

Each holds only fixed words and numbers (`app`, `reason`, `by`, 0/1 flags, times): never a title, a name or an
address.

## 13. Accessibility

| Need | How |
|---|---|
| Ring, briefing, menu without gestures | Visually hidden "Apps", "Briefing", "Menu" buttons first in the focus order ([GESTURES](../design/GESTURES.md) §9) |
| Opening an app announced | `aria-live`: "Opening Music" |
| New replies announced | (2026-11-21) Only a reply that arrives while home is open is said, once, whole, through one polite hidden line (`th/chat/view.js`); the conversation painted at start, the owner's own messages and a redrawn reply are not. The turns list is not a live region. |
| Who speaks | Each of the owner's messages starts with a hidden "You", each reply with a hidden "Thunderhead" (CSS generated text with alternative text, `apps/home/home.css`; nothing is drawn) |
| The ring by ear | The ring itself is hidden from a screen reader; the app the finger or the arrows are on is said in one polite line (`#ringsay`, `apps/home/heard.js`), empty again once the ring closes |
| The + sheet | Closed, it is `inert` (out of the reading and Tab order); open, it is not (`apps/home/heard.js`) |
| Pages and focus | The Briefing's date (a level-1 heading) or the menu's "Conversations" takes the focus as the page opens; the ask bar takes it back as the page closes, if the focus was in it. After a touch the bar takes it without raising the keyboard (`inputmode="none"` until the next tap on the bar), so a swipe home never opens the keyboard (`apps/home/heard.js`). |
| Voice line changes announced | `#say` is `role="status"` [proposal]; announced only on change, not on load |
| Decision card | `role="group"` with `aria-labelledby` the question; buttons are real `<button>`s |
| Edge light meaning | Never the only signal: gold ↔ the docked card; thinking ↔ the reply placeholder; listening ↔ the mic state; error ↔ text |
| Targets | All ≥ 44 px hit areas |
| Focus | `:focus-visible` 2 px `--accent-fill` outline, offset 2 px; focus returns to the opener when a sheet closes |
| Text size | rem-based type follows Android's font size; layout tested at 200% |
| Motion | [DESIGN-SYSTEM](../design/DESIGN-SYSTEM.md) §8.4; "Still background" setting |

## 14. Acceptance summary

| # | Check |
|---|---|
| H1 | The status chip's words fit one line at 360 px beside the date; an 80-character home line wraps in its card (≤ 3 lines at 360 px) |
| H2 | Voice line text matches §2.1 for each mocked state |
| H3 | Decision: yes / not yet / no / error / offline / expiry flows as §3.2 |
| H4 | Reply lifecycle: the working card at once for the mind's title, at 1.5 s for a live mind, "Waking up" at 3 s for one still waking, folded by the reply; the honest line at 240 s |
| H5 | Offline send → meta → reconnect → sent once (no duplicate) |
| H6 | Day roll timing with a mocked clock (§4.11) |
| H7 | `+` sheet opens/closes by each route in §6.2; conversation blurs while open |
| H8 | Mic: listening state, 120 s auto-stop, < 0.6 s discard, stops on `visibilitychange` |
| H9 | Edge light values per state; paused when hidden; static under reduced motion |
| H10 | Axe: no violations on home in day and night |
| H11 | Warm start to interactive ≤ 1.0 s on the A15 (device check) |

## Open questions / tests

| Question | How to settle it |
|---|---|
| "No chips on home" vs the prototype's one action chip under a reply. This doc keeps the reply chip (max one). | Owner confirms. |
| Is a 72 h default expiry right for decisions? | Look at how long real decisions wait in the first month; set the default at the 90th percentile. |
| Cold-reply latency (estimated 20–60 s) and the "Waking up…" timings | Measure 10+ cold wakes (mind research test 1) and tune 8 s / 60 s. |
| Does `interactive-widget=resizes-content` keep the bar above the keyboard in the installed app on the A15? | Device test. |
| Should the night shift's home line rotate during the day (several lines) or stay one line? This doc allows one per day. | Owner preference after a week. |
| Speech-to-text: Workers AI Whisper (free tier) vs Chrome's on-device recognition | Settled 2026-10-31 (owner, NEXT-BATCH.md part 8): the Worker's Whisper, never Google's. Still to check: the second language on the A15. |
