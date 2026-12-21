# Evening Chapel

The third look (owner, 2026-12-15: "It can be a third look for now in the settings"; Settings › Appearance ›
Look). Home is a chapel at evening: a medieval stone room with Orthodox stillness and Latter-day Saint heritage,
a Tabernacle-style organ, a brass Liahona, open scriptures, a starry mountain night outside. It is pre-rendered
(Blender Cycles) and drawn by the phone, which makes it live: each candle group's light flickers on its own,
each wick has a moving flame, the stars twinkle, dust drifts, a faint grain moves, and the eye moves a little
with the phone's tilt, by the render's own depth. The rest of the shell is Classic in its dark theme, for now.

## The objects

| Object | Opens | How |
|---|---|---|
| The north window | Astra | its page |
| The lectern | Study | its page |
| The Liahona | Settings › The mind | over the room |
| The organ | Music, Podcasts | over the room (the island's players, grown out of the organ's screen); its gilt band and console screen show what plays, with its cover, and the screen's keys and the band's line work the player |
| The guitar | Guitar | its page |
| The Alpine print | Photos | its page |
| The south doors | the cloister: the menu and Settings, on its board | the doors open and the eye walks to the board |
| The chest | My Media | its page |
| The Book of Hours | the chat, the Briefing, the Table | in the room: the book opens on the desk |

A tap shows an object's card (what it is, what it opens); a second tap, a hold (a brass ring fills under the
finger) or the card's button opens it. The eye moves into the object on a rendered film, and the app arrives
over the film's last part. An app over the room leaves the room waiting at the object; the eye moves back when
it closes. N, E, S and W over the ask bar turn to a wall, and carry no mark (the owner: "No indicator."). The
island never floats over the room: the organ shows what plays. For a screen reader or a keyboard, the objects
are also a list of buttons, unseen until focused.

## The organ

The owner (2026-12-15): the keys "need to actually work … even just tapping twice in the organ can open music",
"the seek bar on the top screen of the organ should work by tapping too", "album art and podcast art isn't showing
up", and opening and minimizing "looks like it's going to the old island still". From the room the screen is small
(about 93 CSS pixels across on an A15), so:

- While something plays, a tap anywhere on the screen, or just off it, works the player by the nearest key's
  column (back, play or pause, skip; for a podcast −15 s and +30 s), lights that key, and never opens Music; nor
  does a hold. With nothing playing, the screen opens Music. A tap on the gilt band's line moves the song or the
  episode there. The rest of the organ opens Music and Podcasts as before.
- The screen shows the cover, fetched in its app's window as the island does (a cover from a host that does not
  allow it is left out, so the screen's picture can always go up to the GPU).
- Music and Podcasts grow out of the screen's place on the phone's screen and go back into it (`island.st.at`;
  the middle of the screen when the organ is out of sight).
- Since release `2026-12-16` the screen is three panes across the console's width (the owner, 2026-12-15: "the
  screen needs to be bigger to be able to hit pause or skip"): the one before (or fifteen back) on the left, the
  cover, the title and play or pause in the middle, the next (or thirty on) on the right, each pane a fingertip
  across from the room (`oled.js`, 1440 × 448; `oledKey`).

## The Book of Hours

The owner's idea (2026-12-15, round 3's Felipa hand): the conversation is a book on the desk, written in ink.
It is a view of home's own conversation (`th/chat`), which still sends, keeps and retries everything; the chat
says what it shows after each paint (`th:chat`) and `hours.js` writes that:

- The right page is today's conversation: an hour's rubric in red ("At six of the clock") before each hour's
  first line, the owner's words after the versicle ℣, each reply with its painted initial, the mind's own lines
  (its home lines, plans, a failed search) in red. A reply that comes while the book is open is written by the
  pen from when it came (at least 22 letters a second, about ten seconds for a long one); a wait shows the
  fleuron ❧ breathing. Paragraphs and list items run on after a pilcrow, as a scribe saved the page. Dragging the
  page reads back; the newest line rests on the writing line.
- The owner writes on the page (2026-12-15: "it should have the chat box be on the actual paper not hovering above
  it"). A tap on the writing line takes the keys; what is typed is written there in the asker's hand, with the pen (a
  stroke of blue-black) where the owner writes, lit like the paper; while the keyboard is up the eye leans to the
  page's foot so the line stays above it (`chapel.lean`: the part of the still on screen moves down, and the
  projection with it). A tap elsewhere on the page lets the keys go. Home's ask bar rests unseen
  under the open book and still holds the words. From the room, the bar opens the book first and sends once it
  lies open.
- The words go with the wax-seal stamp (the owner, 2026-12-15: "the send button should be a detailed stamp that you
  click on and wax stamps the page sending off your message"): a turned rosewood handle, a brass collar and a brass
  die (29 mm) cut with an eight-pointed star, lying along the page's foot under the writing line in the reading still
  (`stamp.js`). It was rendered from that still's own camera with its shadows, every other thing in the room only
  taking them (36 frames, 1.2 s; 19 poses, the rest repeated; on one sheet, those in motion at half size:
  `scene.press`), and lies over the still as a live surface, lit as the desk's candle flickers. A tap on it (or on
  the line's end) plays the press: it rises, turns die-down, presses the line's end and lies back; on the frame the
  die meets the page the seal (some 35 mm of red wax) is laid into the paper, the phone taps once (the Haptics
  setting's) and the words go. The seal stays until other words are begun. With nothing written, a tap on the stamp
  gives the line the keys. The writing line was raised for it (the words written on it stop short of the seal).
  Until the stamp's pictures come (or in an older release) a seal drawn at the line's end sends at once.
- Swiping right glides over the gutter to the left page, the day's Briefing (`GET /v1/briefing`, this phone's
  copy first): the weather, then its tiles in order (the night, what waits on the owner, the day's events,
  things due, the night shift's tiles, holidays), what is not working last. Swiping left turns the leaf: under it
  is the Table, the book's conversations by day with their folios (the menu's own list, `th/convos`, off the
  record left out). A tap on an entry opens it over the book as home does (`th/convos/past.js`).
- What a page cannot hold (a picture, a reply's actions and follow-ups, a plan's Undo, sending again) is on the
  plain page: the red note in the corner of this day's page ("the plain page") shows home's own conversation, with
  its ask bar, over the darkened room; Back closes it. The decision card, the status chip and security notices
  stay over the book as they are. The working card does not (the owner, 2026-12-16: "get rid of the glass thinking
  card that comes up over the book"): the page shows the mind at work, its fleuron breathing, and the plain page
  shows the card with its Stop.
- The open book has no bar of buttons (the owner: "the weird navbar should go away"): Back closes it, the swipes
  turn it, and the catchword at the foot of the Briefing and of the Table ("This day ❧") goes back to this day. The
  note at the top of every page, a hand drawn pointing back and "the room" in red, goes back to the room (the owner,
  2026-12-16: "add a button to leave the book view"). For a keyboard or a screen reader the same are buttons, unseen
  until focused.

## The cloister

The owner (2026-12-15): "make the cloiste or menu a stylized live element like the book is that you walk up to when
you open the doors, which has all the same options and the normal menu and settings"; of three designs (2026-12-16):
"A is the most usable and 3 has the best design". So the south doors open and the eye walks the cloister (a timbered
walk under hanging lanterns, its own night sky in the arches, the moon high behind the chapel), looking up at the
roof and an arch's stars as it goes, to a triptych on the pier opposite: its wings open, painted with a gilt sun and
a silver moon on starry lapis; a crocketed gable whose lunette shows the cloister under a crescent; a predella of the
moon's phases in quatrefoils; a gilt frame set with blue and red glass; two candles on iron prickets before it. In the
middle is a vellum, 0.49 by 1.2 m, that is the board (`cloister.js`). Its ink is the phone's, drawn like the book's
(the same hands and inks) and multiplied over the rendered vellum, so it lies in the cloister's light and flickers
with its candles. It comes onto the vellum late on the walk, as the eye comes back to it (never from the room, where
the doors are shut), and goes as the eye leaves.

- At rest, under the rubric Conversations ("A fresh one starts on its own each morning."): Now (today's page of the
  book, with the part of the day beside it), Every conversation (the Table under the book's leaf) and Search
  everything (home's menu with its search). Under the rubric Settings: Settings' own headings
  (`apps/settings/pages.js`), each with its painted roundel and its pages named under it.
- A heading opens its leaf: its pages, each a row that opens Settings' page over the chapel (`th:open`); About also
  has Settings' Check for update. Look's leaf has Look's own controls as Settings has them in this look (the theme
  is always evening here): Text size, Still background (kept on this phone, as Settings keeps them) and More
  appearance.
- At the foot of every page: "the chapel" goes back to the room, and PLAIN opens home's own menu over the board.
  Back closes a leaf, then leaves the board. A finger on a row washes it in gold; a tap does what it says.
- Rows are about 11.6 mm tall on an A15 (204 of the board's 2,400 units, half a millimetre of vellum each; at the end
  of the walk the vellum is 89 % of the picture's height), and the two notes at the foot take a finger over the gilt
  rail under the vellum too (about 16 mm). For a keyboard or a screen reader the board's places are buttons, unseen
  until focused.
- Without a board in the release (an older render) the doors open home's own menu, as before.

## How it is drawn (`frontend/chapel/`)

- `chapel.js`: a small WebGL2 renderer, no library. The room is a cube of six rendered faces; each face carries
  light maps (`_a`, `_b`, `_c`: each candle group's share of the light, and nearness; `_t`: how the picture
  brightens with light). With each group's gain `g_k` the phone adds `S · ln(1 + Σ share_k (g_k − 1))` to the
  picture, which is the change Blender's own display transform makes for that much more or less light
  (checked against true relights of the render: within about one display step on average, for a flicker of
  20–30 %). `flicker.js` moves the gains, `flames.js` draws the flames, `dust.js` the motes.
- A move is a real full-screen film (`moves.js`): it starts only once its file is whole on the phone and its
  first frame is up, so it never shows black; the still where it ends is the same view, living.
- It draws only while something moves, 60 frames a second at most, and asks the browser for one frame at a
  time; at rest (the phone's tilt included), the flames at most 24 times a second; nothing while an app covers
  it or the page is hidden. The canvas is at most twice the CSS pixels: held upright, a phone shows about 850 of
  a face's 2,080 pixels across, so the phone's own density (2.6 and up) would add pixels to fill, not detail.
  Two decoded end pictures are kept at most (three while the book is in use: its leaves, among which it turns), and
  one film ahead of a tap.
- A lost GPU context (the phone took the memory back) builds the room again from the phone's copy, three
  times at most.
- `home.js` puts the room under home's own layer (the ask bar, security notices and docked cards stay over
  it), `home.css` dresses home around it; `ui/theme.js` loads both on home's document only (home, its Settings
  pages, share), and the renderer itself only once signed in. `book.js` is the book's hand and pages,
  `bookview.js` lays them on the book's mesh (the turning leaf carries the conversation up with it), `hours.js`
  binds them to home, and `stamp.js` plays the wax-seal stamp over the reading still. `cloister.js` is the
  cloister's board. A live surface may show one cell of a sheet (a clip's frame) and follow a light group's
  flicker (`surfaces.js`).

Signed out, without WebGL2, or when the renders cannot be had, home is as it was, and says once a session
that the chapel couldn't be drawn.

## The renders

About 69 MB (release `2026-12-16`: 131 files): the room (13 MB), the eleven end pictures with their maps
(11 MB), thirteen moves (44 MB; H.264, 1080×2340, a keyframe every two seconds; the walk to the cloister is
90 frames), the sprites (0.7 MB: the clock's hands and moon, the stamp's press and seal, the board's roundels),
`scene.json` (cameras, picking, the live surfaces) and `live.json` (the maps' scales). They are never in the repository or a release: they live in the private bucket
under `chapel/<release>/` and the Worker serves them to the owner's devices only
(`GET /v1/look/chapel/:release/…`, API.md §11.31). The phone keeps them in Cache Storage (`th-chapel`, each under
`/chapel-kept/<release>/<path>`; `assets.js`): the room's at once, the moves in the background on Wi-Fi only (on
cellular data, a move comes down when its object is first tapped). A file (or a list) not had for want of a
connection or of a Worker able to answer (429, 5xx) is asked for twice more, half a second and then two seconds later
(or as long as a busy Worker asks, if that is no more than ten seconds; a longer wait is taken at its word), and then
given up; any other answer is final, and so is a timeout (it has waited long enough). Signing out wipes them all.

A new release carries over what it did not change. At the first file the new release does not keep yet, or in the
background once the room shows, the phone looks for an older release's files in its cache; finding some, it asks
the Worker for the lists of both (`GET /v1/look/chapel/:release`: each file's path, size and the bucket's etag) and
moves every file whose size and etag are the same in both under the new release's name, on the phone, with no
network (a copy cut short is fetched instead). Only the files the new release changed come down. Once every older
release kept here has been weighed (its list had, or the bucket holding none of it), its other files go, on any
connection; a pass cut short drops nothing, and the next visit finishes it. A file the phone has no room to move
stays where it is (it is the only copy; a visit that has the lists reads it from there), and goes only once a later
pass has moved it; a tap and the background pass reaching one file move it once. Lists that could not be had when the
room began (offline a moment, the Worker busy) are asked for once more by the background pass. Without the lists it is
as it was before them, and every file comes down; while they cannot be had nothing older goes (a visit that has them
weighs it), and from a Worker without the route the older files go after a whole pass on Wi-Fi (a pass whose files the
phone had no room to keep is not whole, so they stay). This holds because a release in
the bucket is never changed in place (a fix is a new release), and because the release before stays in the bucket
while phones may still hold it. A file put in one piece has its
bytes' MD5 for its etag, one put in parts a hash of its parts' MD5s; so the same bytes put in another way may differ,
and are then only fetched again, never wrongly kept.

A new render: build, render and bake it with the scripts in the spaces repository (`chapel/blender/`:
`v5_scene.py`, `render_v4.py`, `bake_live.py`, `export_scene.py`; the stamp's press with `v5_previews.py`), pack
it with `chapel/release/` (`pack_press.py`, `make_release.py`), upload it to the bucket under a new release name
(leaving the earlier ones as they are), and set `RELEASE` in `chapel/home.js`.

## Type

EB Garamond and Geist Mono (OFL). The Book of Hours' hands are subsets of Felipa, Bilbo Swash Caps,
UnifrakturCook and IM FELL English, whose licences reserve their names, so the subsets are renamed Hours Hand,
Hours Swash, Hours Rubric and Hours Initials, each with its licence beside it (`tests/chapel.test.mjs` reads
the fonts' own names, and checks that the room's sheet declares every face the book writes in: until 2026-12-15 the
four were never declared, and the pages were written in EB Garamond). The organ's screen uses the shell's
Switzer.

## Budgets

The folder has its own (`scripts/stage.mjs`: chapel JS, CSS and font bytes), out of the shell's font budget,
since it loads only with the look on. Its code is precached with the shell's.

## Not checked here

WebGL is not drawn in the test browser this repository's checks use, so the room's picture, its flicker, its
moves and the book's ink on its pages are checked on the phone; the tests cover the loading, the fallback, the
sheet's scope, the fonts' names and licences, the leaf's geometry against the render's rig, what the book
writes: the conversation, the Briefing and the Table from their data (`tests/chapel-hours.test.mjs`), the frame
loop's pace and the canvas's size, the organ's screen and band under a finger, and the open book under a finger
and its writing line, the wax-seal stamp's press and send, and the cloister's board under a finger (its rows,
leaves and Look's controls), on a stand-in for WebGL that draws nothing (`tests/fixtures/chapel-stand-in.mjs`;
`tests/chapel-frames-browser.test.mjs`, `chapel-organ-browser.test.mjs`, `chapel-book-browser.test.mjs`,
`chapel-stamp-browser.test.mjs`, `chapel-cloister-browser.test.mjs`), the stamp's place over the still
(`tests/chapel-stamp.test.mjs`), and the lean's projection against the screen shader's
(`tests/chapel-lean.test.mjs`).
