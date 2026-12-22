# Worlds Without Number

The third look (Settings › Appearance › Look; the owner, 2026-12-21 and 22), in the place of Evening Chapel, which is
gone. Home is a place of its own: a domed octagon of stone, gold and candles at night, English Gothic and Italian
in its bones, Orthodox and Catholic in its pictures, with a city of spires and the stars outside its windows. The
owner's words for it: "Combining medieval England and Italy architecture and orthodox and catholic cathedrals and
artwork"; "a real space all to myself". One glides from place to place in it and looks about freely.

It is modelled and lit in Blender (Cycles) and drawn live by the phone. The rest of the shell is Classic in its dark
theme. Built for a Galaxy A35 first.

## Where the app is

The owner's rule (2026-12-21): some of it stays in the space, some starts there and then fills the screen, some
leaves for its own page. On the way back one stands exactly where one stood, looking where one looked.

| Place | What is there | How |
|---|---|---|
| Your desk | the ask bar, the open book, the great window ahead | where one arrives |
| The book | the chat, the day's Briefing, the Table | in the space, written on its pages |
| The hall, outside the great doors | the menu and Settings, on a banner ("Settings can live on a stylized banner in a hall way outside the great doors") | in the space; a Settings page lies over it |
| The great window | Astra | its page |
| The window seat | My Media (its own window: "accessed through windows, but separate windows") | its page |
| The library | Study | its page |
| The organ | Music, Podcasts; the music sheet says what plays and works it | the island's players grow out of the sheet and fill the screen |
| The painting | Photos ("maybe a painting on the wall"); one of the owner's own photographs hangs in it, in oils | its page |
| The guitar | Guitar (an old flamenco guitar, beside the painting) | its page |
| The icons, Under the dome, The great clock, The gallery | nothing opens there; they are for looking (the clock keeps the phone's time) | in the space |

## Getting about (`home.js`, `places.js`, `path.js`)

- A drag looks around, and letting go keeps some of the turn. A tap on a thing goes to it, and at it, opens it. The name at the foot opens the list of places, every app by its own name; the button beside it
  opens what the place holds, or while walking says "Turn back".
- The walk follows the room (round the desk and the pillars, through the doors, up the stair), its corners rounded,
  slower in the bends. The great doors open for it.
- One entry in the history while away from the desk, one more for a leaf of the banner or the plain page: Back
  closes a leaf, then goes to the desk. A page opened from the banner closes onto the banner.
- With reduced motion there are no walks: one place dissolves into the next, and candles, dust and the leaf hold
  still. Still background (`appearance.still`) holds the candles and dust still and keeps the walks.
- The places, the book's pages and the banner's rows are also buttons, unseen until focused, for a keyboard or a
  screen reader.

## The book (`hours.js`, `book.js`, `bookview.js`)

A view of home's own conversation (`th/chat`), which still sends, keeps and retries everything: the chat says what it
shows after each paint (`th:chat`), and the book writes that on the vellum of the room's own book.

- The right page is today's conversation, under a rubric for each hour, or, before there is any, a painted letter and
  where to write; a reply that comes while the book is open is
  written by the pen; a wait shows the fleuron breathing. A drag reads back.
- One writes on the page's last line. Its seal, at the line's end, sends. With the keyboard up the page rises above it.
- Swiping right shows the left page, the Briefing; swiping left turns the leaf to the Table, the conversations by day.
- What a page cannot hold is on the plain page (home's own conversation, over the darkened room). The note at the top
  of every page goes back to the desk.
- Asked from the desk's bar, a message is sent and the eye goes to the book to read the answer.

## The banner (`standard.js`)

A crimson cloth with gilt rows: Now, Every conversation, Search everything; then Settings' own headings
(`apps/settings/pages.js`), each opening its leaf of pages. Look's leaf has its own controls. "Plain menu" at its
foot is home's own menu.

## The painting (`painting.js`)

One of the owner's photographs from Photos on this phone (those picked, rated or worked on first, then the newest;
"Another picture" hangs the next), painted by the phone itself: strokes along the picture's own edges, a varnish and
a fine crackle. Nothing of it leaves the phone, and none of it is kept. With no photographs, the painting that came
with the room stays.

## How it is drawn

- `space.js` is a small WebGL2 renderer, no library. The room (`room.js`, about 1.5 million triangles in @PARTS@ parts, only those in sight
  drawn) carries a baked light map, probes for what shines, its materials' textures, and each lamp's share of the
  light, so candles flicker on the walls near them.
- Standing still, one sees a path-traced picture: at each place six faces all round, sharpest where one faces, 2,832
  pixels at most (`around.js`). While walking, the pictures of where one was and where one is going are painted onto the live room
  from their own eyes, so the walk keeps their detail and there is no cut at either end.
- Live over both: flames, dust, stars, the clock's hands, the doors, the book's pages, the banner, the music sheet
  and the painting (`surfaces.js`), each lit by the light baked where it lies. Now and then a star falls across the
  great window or the window seat's (`room.js` `fall`; none with a still background or reduced motion).
- It draws 60 frames a second while walking, about 24 at rest (12 while one reads the book), and none while an app
  covers it or the page is hidden. The picture
  is made smaller by itself when frames come late. A lost GPU context builds it again, three times at most.
- `ui/theme.js` loads it on home's document only, and the renderer itself only once signed in. Signed out, without
  WebGL2, or when its pictures cannot be had, home is as it was, and says once a session that the room couldn't be
  drawn.

## Its pictures

About @MB@ MB in 16 packs (release `2026-12-22-b`, the second): `room/look.bin` (cameras, materials, the live surfaces),
`room/light.bin`, `room/tex.bin`, `room/room.bin`, and `still/<place>.bin` for each of the twelve places. They are
never in the repository or a release: they live in the private bucket under `chapel/<release>/` (the folder of the look
this one replaced; its older releases stand beside it) and the Worker serves them to the owner's devices only
(API.md §11.31). The phone keeps them in Cache Storage (`th-worlds`): the room and the place one stands at first, then
the rest. Signing out wipes them; a new release's files replace the old once whole, and what Evening Chapel kept
(`th-chapel`) goes then too.

A new render: the room's sources and the scripts that light, bake, photograph and pack it are in the private spaces
repository (`worlds/`, with its README). Upload the packs under a new release name and set `RELEASE` in
`worlds/home.js`.

## What stands in it

Besides what is modelled for it (the README beside its sources says how):

- Saints on the pillars, an altarpiece on two side walls, the lions by the banner: light copies of the Three D Scans
  project's scans of old carving (no copyright kept).
- The candlesticks, goblets, chess set, chest, commode, cushions and vase, and its stone, wood and cloth: Poly Haven
  (CC0). The sunstone capitals: Smithsonian Open Access (CC0).
- The icons, tapestries and the book's borders: the Cleveland Museum of Art's open access (CC0).
- The moon behind the temple: NASA's CGI Moon Kit; the stars and the Milky Way: NASA's Deep Star Maps 2020 (both
  NASA/Goddard Space Flight Center Scientific Visualization Studio).

## Type

EB Garamond and Geist Mono, and the four Hours faces (subsets of Felipa, Bilbo Swash Caps, UnifrakturCook and IM FELL
English, renamed because their licences reserve their names), each with its licence beside it (`worlds/fonts/`).

## Checks

`tests/worlds.test.mjs` (the places, the ways between them, what a tap lands on, the leaf, the painting, the sheet,
the sheet's scope, the fonts), `tests/worlds-hours.test.mjs` (what the book writes) and `tests/worlds-browser.test.mjs`
(the whole look in a browser with a small invented room, WebGL2 drawn in software). The size limits are in
`scripts/stage.mjs`. The real pictures are looked at by eye, and its speed on the phone itself.
