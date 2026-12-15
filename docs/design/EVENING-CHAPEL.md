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
| The organ | Music, Podcasts | over the room (the island's players); its gilt band and console screen show what plays, and the screen's three keys work the player |
| The guitar | Guitar | its page |
| The Alpine print | Photos | its page |
| The south doors | the menu | over the room |
| The chest | My Media | its page |
| The Book of Hours | the chat, the Briefing, the Table | in the room: the book opens on the desk |

A tap shows an object's card (what it is, what it opens); a second tap, a hold (a brass ring fills under the
finger) or the card's button opens it. The eye moves into the object on a rendered film, and the app arrives
over the film's last part. An app over the room leaves the room waiting at the object; the eye moves back when
it closes. N, E, S and W over the ask bar turn to a wall, and carry no mark (the owner: "No indicator."). The
island never floats over the room: the organ shows what plays. For a screen reader or a keyboard, the objects
are also a list of buttons, unseen until focused.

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
- The ask bar's words appear on the writing line, and the seal (or the bar's own send) sends them. From the room,
  the bar opens the book first and sends once it lies open.
- Swiping right glides over the gutter to the left page, the day's Briefing (`GET /v1/briefing`, this phone's
  copy first): the weather, then its tiles in order (the night, what waits on the owner, the day's events,
  things due, the night shift's tiles, holidays), what is not working last. Swiping left turns the leaf: under it
  is the Table, the book's conversations by day with their folios (the menu's own list, `th/convos`, off the
  record left out). A tap on an entry opens it over the book as home does (`th/convos/past.js`).
- What a page cannot hold (a picture, a reply's actions and follow-ups, a plan's Undo, sending again) is on the
  plain page: Plain, over the ask bar, shows home's own conversation over the darkened room. The decision card,
  the working card, the status chip and security notices stay over the book as they are. Back, or ‹ Room,
  closes the book.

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
  Two decoded end pictures are kept at most, and one film ahead of a tap.
- A lost GPU context (the phone took the memory back) builds the room again from the phone's copy, three
  times at most.
- `home.js` puts the room under home's own layer (the ask bar, security notices and docked cards stay over
  it), `home.css` dresses home around it; `ui/theme.js` loads both on home's document only (home, its Settings
  pages, share), and the renderer itself only once signed in. `book.js` is the book's hand and pages,
  `bookview.js` lays them on the book's mesh (the turning leaf carries the conversation up with it), `hours.js`
  binds them to home.

Signed out, without WebGL2, or when the renders cannot be had, home is as it was, and says once a session
that the chapel couldn't be drawn.

## The renders

About 63 MB (release `2026-12-15`: 128 files): the room (13 MB), the eleven end pictures with their maps
(11 MB), thirteen moves (39 MB; H.264, 1080×2340, a keyframe every two seconds), the clock's sprites,
`scene.json` (cameras, picking, the live surfaces) and `live.json` (the maps' scales). They are never in the repository or a release: they live in the private bucket
under `chapel/<release>/` and the Worker serves them to the owner's devices only
(`GET /v1/look/chapel/:release/…`, API.md §11.31). The phone keeps them in Cache Storage (`th-chapel`): the
room's at once, the moves in the background on Wi-Fi only (on cellular data, a move comes down when its
object is first tapped). Signing out wipes them; a new release's files replace the old once whole.

A new render: render and bake it with the scripts in the spaces repository (`chapel/blender/`: `render_v4.py`,
`bake_live.py`, `export_scene.py`), upload it to the bucket under a new release name, and set `RELEASE` in
`chapel/home.js`.

## Type

EB Garamond and Geist Mono (OFL). The Book of Hours' hands are subsets of Felipa, Bilbo Swash Caps,
UnifrakturCook and IM FELL English, whose licences reserve their names, so the subsets are renamed Hours Hand,
Hours Swash, Hours Rubric and Hours Initials, each with its licence beside it (`tests/chapel.test.mjs` reads
the fonts' own names). The organ's screen uses the shell's Switzer.

## Budgets

The folder has its own (`scripts/stage.mjs`: chapel JS, CSS and font bytes), out of the shell's font budget,
since it loads only with the look on. Its code is precached with the shell's.

## Not checked here

WebGL is not drawn in the test browser this repository's checks use, so the room's picture, its flicker, its
moves and the book's ink on its pages are checked on the phone; the tests cover the loading, the fallback, the
sheet's scope, the fonts' names and licences, the leaf's geometry against the render's rig, what the book
writes: the conversation, the Briefing and the Table from their data (`tests/chapel-hours.test.mjs`), and the
frame loop's pace and the canvas's size, on a stand-in for WebGL that draws nothing
(`tests/chapel-frames-browser.test.mjs`).
