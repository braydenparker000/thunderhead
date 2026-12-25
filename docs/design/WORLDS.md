# Worlds Without Number

The third look (Settings › Appearance › Look; the owner, 2026-12-21 and 22), in the place of Evening Chapel, which is
gone. Home is a place of its own: a domed octagon of stone, gold and candles at night, English Gothic and Italian
in its bones, Orthodox and Catholic in its pictures, with a city of spires and the stars outside its windows. The
owner's words for it: "Combining medieval England and Italy architecture and orthodox and catholic cathedrals and
artwork"; "a real space all to myself". One walks from place to place in it and looks about freely.

It is modelled and lit in Blender (Cycles) and drawn live by the phone. The rest of the shell is Classic in its dark
theme. Built for a Galaxy A35 first.

## Where the app is

The owner's rule (2026-12-21): some of it stays in the space, some starts there and then fills the screen, some
leaves for its own page. On the way back one stands exactly where one stood, looking where one looked.

| Place | What is there | How |
|---|---|---|
| Your desk | the open book, the great window ahead; a sealed letter when something new waits in the book | where one arrives |
| The book | all of the chat, the day's Briefing, past days, each month's book, search | in the space, written on its pages |
| The hall, outside the great doors | the menu and Settings, on a banner ("Settings can live on a stylized banner in a hall way outside the great doors") | in the space; a Settings page lies over it |
| The great window | Astra | its page |
| The window seat | My Media (its own window: "accessed through windows, but separate windows") | its page |
| The library | Study; the book open on its table is the one being read, and held, opens where one was | its page |
| The organ | Music, Podcasts; the music sheet says what plays and works it | the island's players grow out of the sheet and fill the screen |
| The painting | Photos ("maybe a painting on the wall"); one of the owner's own photographs hangs in it, in oils | its page |
| The guitar | Guitar (an old flamenco guitar, beside the painting) | its page |
| The icons, Under the dome, The great clock, The gallery | nothing opens there; they are for looking (the clock keeps the phone's time) | in the space |

## Getting about (`home.js`, `places.js`, `path.js`, `stride.js`)

- A drag looks around as a head turns: what is under the finger stays under it, up and down too, and letting go keeps
  some of the turn. Two fingers look nearer at what is between them, or take in a little more.
- A tap on a thing goes to it ("You should be able to tap on the place to go there and tap and hold once you're there to
  open it"). At it, a finger held opens it: a gold ring closes round the finger. Held from afar, one runs there while the finger stays down.
- A brass plate at the foot says where one is and what a touch does, and rests after a moment. A tap on it unrolls the
  floor plan (`plan.js`), an illuminated drawing of the building made from the model itself, each place with its picture
  and its app's own name: a tap walks there, a finger held goes in ("The list is super dumb and feels very cheap"). There
  is no other bar, and no chat box over the room: words begun anywhere go to the book.
- One walks as a person does ("Let's just have normal walking speed no fades or anything but tapping and holding starts a
  sprint"): 1.4 metres a second on the flat, slower in the bends and in the last pace before a shut door. The eyes turn first,
  the body after them; one looks where the way leads, at the goal once it can be seen, down a little before a stair, up under
  the dome. A walk is a glide ("the walking feels really bouncy", the owner, 2026-12-24): no more than 4 millimetres of rise and
  fall in all, 8 at a run, and no sway, no knock at the heel, no roll and no nod with the steps; a stair is one smooth slope.
  A finger held on the way runs (4.6 metres a second), until it is let go. A tap on another thing changes the way from the
  step one is on, and on the plate turns back.
- One comes to rest as the place asks (`come` in `places.js`): sitting down at the desk, looking up the great window and
  the dome, leaning to the books. A finger on the glass ends that.
- The way goes round the furniture (`path.js`): a land of points that lie open to each other, solids that stand about,
  levels, stairs, doors and zones (`HOME`); the shortest walk is drawn tight round the solids, kept off them and rounded. It
  leads through the great doors, which open as one comes to them and shut behind one, and up two winding stairs
  (`look.json` `ways`): one to the great window, one to the gallery. `join` puts another land beside this one: a point may
  have a height (a slope), a link a number of treads (a stair), a door may stand anywhere on it.
- An app opens out of the thing that holds it: the eye goes right into the open book, the painting, the dark of the
  guitar, or out through the glass until there is only the night, and coming back it draws out again. Music and Podcasts
  grow out of the organ's own sheet and go back into it; Music starts as one comes to the organ, so it is there by the
  time one opens it (not on a phone that saves data).
- One entry in the history while away from the desk, one more for a leaf of the banner or the plain page: Back
  closes a leaf, then goes to the desk. A page opened from the banner closes onto the banner.
- With reduced motion there are no walks: one place dissolves into the next, and candles, dust and the leaf hold
  still. Still background (`appearance.still`) holds the candles and dust still and keeps the walks.
- The places, the book's pages and the banner's rows are also buttons, unseen until focused, for a keyboard or a
  screen reader.

### Where the walk's numbers come from

The speeds and the order of turning are a person's. The rise, the sway and the unevenness of steps are not shown (they were
until 2026-12-24, at half to three quarters of what is measured): in a phone held in the hand they read as bouncing.

| What | Number | From |
|---|---|---|
| Walking | 1.4 m/s | Bohannon and Andrews 2011, *Physiotherapy* 97:182; Fujiyama and Tyler 2010 (1.40, sd 0.17, in the young) |
| Stairs | 2.1 treads a second up, 2.55 down | from the speeds in Fujiyama and Tyler 2010, *Transportation Planning and Technology* 33:177 (a 39 degree stair) |
| Steps | longer and quicker together as one speeds up | the walk ratio: Sekiya 1996; Murakami and Otaka 2017, *J. Phys. Ther. Sci.* |
| Rise and sway | 4 to 5 cm up and down, 4 to 7 cm to the side; shown: 3 mm up and down, 7 at a run, none to the side | Orendurff 2004, *J. Rehabil. Res. Dev.* 41:829 |
| Turning | eyes, head, trunk, feet; the head at most 172 degrees a second | *Applied Sciences* 2022, 12:5474; Imai 2001 and Sreenivasa 2008, *Exp. Brain Res.* |
| Slower in bends | speed with the third root of the radius | Hicheur 2005, *Exp. Brain Res.* 162:145 |
| Looking down | two steps ahead at a step or a stair, hardly at a flat floor | Patla and Vickers 1997, *NeuroReport*; Zietz and Hollands 2009, *J. Mot. Behav.*; Hayhoe and Matthis 2018 |
| Slopes | slower up, a little quicker down a gentle one | Tobler 1993 |

Judged by eye, not measured: the run at 4.6 metres a second (a brisk run, not a race), two treads at a time at a run, how the
doors swing, how one comes to rest at each place, and how much of it all is shown.

## The book (`hours.js`, `pages.js`, `book.js`, `bookview.js`, `glide.js`)

A view of home's own conversation (`th/chat`), which still sends, keeps and retries everything: the chat says what it
shows after each paint (`th:chat`), and the book sets that on the vellum of the room's own book. The painted
borders are the room's ("That part is beautiful"); all that is written inside them is the phone's. The whole page is
always in view with a little of the desk round it, on every height of screen; two fingers bring it nearer.

There are two hands. The book's own words are printed, in a bastard letter such as the first presses cut after the scribes
(`PRINT` in `book.js`, the one place where the type is chosen): upright on a straight line, black, in full columns. The
owner's are written, with a quill, in blue, and wander a little. Red is for headings, dates and what is stressed; brown for
what is said aside. There is no slanted print: such a letter never had one.

Both are ink, and it is alive: the edge of a letter is a little rough, the ink thicker here than there, and the vellum's
grain shows in it. But no stroke is ever thinner than it was cut or paler than its neighbours, and the ink's texture is the
letter's own: it lies still in the words while the page moves (`INK`, `shaders.js`). What is painted (the great letters,
the ribbons, the sprays, the seal, the month's letters, a pointing hand) comes from one sheet of painted pieces
(`room/hand.webp`, `room.js` `look.hand`), made after real leaves and laid on as what it does to the vellum under it. Until
the sheet is there (it is asked for again once the phone is online, or the book is opened) the pen draws plain ones.

The same ink writes the music sheet on the organ (`sheet.js`: painted M and P for Music and Podcasts; with something on, a
gold bead on the rail and a seal that plays and pauses) and the name of what is being read, on the library's open book
(`reading.js`).

- Four silk ribbons hang at the head of every page: Today, Briefing, Past days, Search. The page's edge leads back to
  the desk.
- Today is the day's conversation under its date and a rubric for each hour, or, before there is any, a painted letter
  and where to write. What one asked is in blue, the answer in black after a gilt initial, with its lists, code, pictures,
  voice notes, choices and sources in place. What one asks goes up to the head of the page, and its answer comes under it.
  New words of an answer come up as ink that takes on paper, from pale to black in less than a second, and are never
  behind what has arrived; a wait shows a spray being drawn. A quotation has one red mark, at its start. A drag reads back.
- One writes at the page's foot, as many lines as it takes. The wax seal beside them listens while the line is empty,
  sends once something is written, and stops the mind while it works; the roundel with the cross opens the menu (below).
- With the keyboard up, what is written moves up over it. The room does not move or change its size.
- The Briefing is the left-hand page: the sky there is now, in a painted miniature (`sprites/<sky>.webp`), with the hours to
  come, then the day.
- Past days is a calendar as books of hours have them: every month there is under its initials, each day with its letter,
  what was talked of beside it. A month's days are read as one comes to them, and the room for them is there before. A day
  is its conversation's own (`day`), not when it was last touched. Search writes on a line at its head and lists what it
  finds in the book. A day opens in its month's book (below), at the leaf a search found.
- An answer that came while home was closed lies on the desk as a sealed letter until today's page has been seen
  (`letter.js`: the phone keeps when it was last read, a time alone).
- What waits for a yes or a no lies on a slip of vellum at the foot of the screen wherever one stands, and the open page
  moves up over it. A word about the account's safety is such a slip at the head. What an update brought is written at the
  end of Today, with a "Got it".
- What a page cannot hold is on the plain page (home's own conversation, over the darkened room).

**How a page is laid out.** What a page holds is a roll (`Roll`, `pages.js`): laid out whole when it changes, measured from
its own top. A column's lines are broken for the whole paragraph at once and drawn out to the margin by their spaces and,
unseen, by a hair in the letters' width (`evenly`, `GIVE`): no space grows beyond one and a half. A line that would want
more is left short, for a hole is worse than a ragged end. No word is broken: over 228 full lines that saved one short line
in twenty, for 2 to 9 KB of rules.

**How it moves.** The roll is written on strips of texture (1088 by 400 dots, 1.2 to a page unit), each once, and only again
when what stands on it has changed (`marks`, `changed`). A page scrolls by where its strips are drawn (`uOff`): no canvas is
painted and nothing uploaded for it but the next strip ahead of the finger, one or two to a frame. The head, the foot, the
seal and a wait's penwork lie still on strips of their own, and the words fade under the ribbons and at the foot in the
shader. What can be touched is kept by strip and goes with it. The page follows the finger by the events' own times, and a
throw is Android's own: its friction, its curve, one throw after another gathering speed; past its end a page gives a
little and comes back (`glide.js`).

Measured in a headless browser on a server, not on a phone (2026-12-25, 60 messages): a frame of scrolling costs 3 ms of
script and a fifth of a megabyte on average, where painting the whole page anew cost 70 to 96 ms and 7 to 11 MB; the pages
hold some 50 MB (2.3 a strip) where they held 60 to 93. Drawn by the processor in the graphics chip's place, a whole
frame of the open book took 206 to 225 ms, where it took 384 to 486.

## The menu of the plus (`cloud.js`)

The owner: "a little cloud zoomed out of the button in a fluid motion and glowed gold with a fittingly designed card for each
option on it". The cross on the button lights up, and in 0.6 s a small gold cloud pours out of it over the page, which goes
dim and takes the cloud's light, its gilding most; seven cards come up out of the cloud, each with a miniature and its name.
A tap beside it, the plus, Back or Escape sends it back into the button in half that time.

- The cloud is four cuttings from one photographed sky (`menu/cloud.webp`: light in grey, cover as alpha; `menu/CREDITS.txt`),
  laid fifteen times one over another, eleven behind the cards and four before them. Brightness goes through one ramp from
  amber to pale gold. While it pours, all the pieces go one bent way and their edges stream; a mist of its own shape holds
  them together, so that it is one body from the first picture.
- It is drawn by the room's own renderer over the still page, last of all (`space.extra`), with nothing kept in memory but
  its two pictures (9 MB with their smaller copies) and, while it is open, one copy of the screen, for the gilding. They are
  fetched when one has been at the book for a second and a half, not at the app's start, and kept on the phone in a cache of
  their own beside the room's files (`assets.js`; a changed picture needs `MENU.version` changed, which a test asks for). The
  graphics memory is given back when one leaves the book.
- At rest it drifts a pixel or two, twelve times a second, and stops with the room's own rest (`pace.js`), or at once with
  Still background on. Where motion troubles one it only fades. Closed, nothing of it is drawn.
- What one touches, and what a screen reader reads, are seven real buttons with their names, lying unseen over the cards. Until
  the pictures are there (the first tap on a slow line), or with nothing to draw on, those buttons are seen: plain vellum cards on
  a gold glow, which give way to the cloud as it comes.
- A sheet put up within a tap comes to lie under that tap's own click. The menu and every sheet over the book let that one pass
  (`deafen`): it used to press what appeared under the finger.

## The month-books (`volume.js`, `binder.js`, `months.js`)

Each month's conversations are a volume of their own, opened from its name in Past days: same vellum, borders, type, hand
and painted things as today's page.

- A title leaf (whose book it is, what is in it, where one stopped), a calendar of its days with the leaf each begins on,
  every conversation a chapter under its day's heading, and a last leaf that leads to the months on either side. The month
  that is not over says so; today is bound in once it is over.
- A leaf is turned, not scrolled: a swipe on or back, one leaf at a time, as the page of today turns; at once for whoever
  motion troubles. Back, or the Past days ribbon, shuts the volume. From a chapter's heading one goes on with it today, or
  reads it on the plain page.
- Words are set once and cut between lines (`rowsOf`, `cuts`): each stands on one leaf, a heading goes over with what it
  heads. A change to how they are set is a new `SET`, and the leaves are counted again.
- A page's number holds. It is counted from the first conversation on, one at a time while a volume lies open and nothing
  else is asked of the phone, and is not shown until every leaf before it is counted.
- Opening one reads its month's list and the open conversation's messages (200 at most at a time, a gathering), whatever
  its age; four gatherings are held, and a second sheet to paint on only while a volume is open.
- The phone keeps numbers and ids (`th-data` `vol:<month>`: leaves counted, where the silk lies; `convos.months`: how much
  each month holds), never a title or a word. What is off the record or deleted is in no volume: the Worker sends neither.
- A list that was on its way when something changed is read again before it is shown (`months.js` by `news`
  in `th/convos/data.js`, `binder.js` by its own count). An open volume is bound again after every change, and nothing stays held of a conversation that is
  gone: whoever was reading it is at the calendar. A volume that cannot be read again after three tries is shut, rather
  than left open at what may be deleted. Past days asks again, after longer each time, while one looks at them.
- With a Worker from before there were months (a rollback) no volume opens, and a past day has the plain page.
- For the shelf: `hours.volumes()` gives each month's year, spine, how many leaves (`sure` once counted) and whether it is
  still being written; `worlds:volumes` on the document says that changed; `worlds:volume` with `{ month: 'YYYY-MM' }`
  takes one down and opens it on the desk.

## The banner (`standard.js`)

A crimson cloth with gilt rows: Now, Every conversation, Search everything; then Settings' own headings
(`apps/settings/pages.js`), each opening its leaf of pages. Look's leaf has its own controls. "Plain menu" at its
foot is home's own menu. The writing is sewn: satin stitches of gold and cream thread, raised off the velvet, a
thin stroke one thread wide (`thread` in `surfaces.js`).

## The painting (`painting.js`)

One of the owner's photographs from Photos on this phone (those picked, rated or worked on first, then the newest;
"Another picture" hangs the next), painted by the phone itself: strokes along the picture's own edges, a varnish and
a fine crackle. Nothing of it leaves the phone, and none of it is kept. With no photographs, the painting that came
with the room stays.

## How it is drawn

- `space.js` is a small WebGL2 renderer, no library. The room (`room.js`, about 1.8 million triangles, only those in sight
  drawn) carries a baked light map, probes for what shines, its materials' textures, and each lamp's share of the
  light, so candles flicker on the walls near them.
  A walk draws only the pieces in view (`pieces.js`), the near ones first, so that what they hide costs nothing. The phone cuts the
  sections into pieces of about 420 triangles itself as it loads them. (`scripts/worlds/parts.mjs` makes some 3,500 finer pieces
  with coarser copies, `room/parts.bin`; no release has had it, and what read it was taken out on 2026-12-25.)
  Walls are modelled on one side only. Stone, trim and floor slabs are drawn from behind as well, dimly lit (`shaders.js`):
  one meets the wall over the great arch from behind on the way in from the hall, and the small stair to the window from
  under its steps.
- Standing still, one sees a path-traced picture: at each place six faces all round, sharpest where one faces, 3,328
  pixels at most (`around.js`). While walking, the pictures of where one was and where one is going are painted onto the live room
  from their own eyes, so the walk keeps their detail and there is no cut at either end: at each dot the one of the two that
  saw it nearer and straighter on, and the live light is worked out only where neither saw it (`shaders.js` `roomFrag`).
- The canvas has the phone's own dots and never changes its size. A walk is drawn at one to one and three quarter dots a point
  into a sheet made once (`smooth.js`), a hair's breadth aside in each picture, and mixed with the ones before it where they saw
  the same thing: that smooths the edges and quiets fine patterns without four samples a dot. It is laid on the canvas by a
  curve that keeps edges crisp.
- Everything is developed alike, as the last thing its shader does (`grade.js`): one small cube of colours takes the brown
  off pale stone, leaves gold and paper theirs, deepens the dark and takes what is too bright toward white. There is no film grain ("it can get super grainy"); a
  dither under one step of the screen's own, which never moves, keeps the dark from banding. Each place has
  its exposure, balance and corners in one table there (`PRINTS`). The far candles' light is let down at every hour, with
  the maps the small hours use, and the moon's brought up; flames glow of their own, and stir with the light they give.
- Live over both: flames, dust, stars, the clock's hands, the doors, the book's pages, the banner, the music sheet,
  the painting and the library's open book (`surfaces.js`), each lit by the light baked where it lies. Now and then a star falls across the
  great window or the window seat's (`room.js` `fall`; none with a still background or reduced motion).
- The night outside is the real one (`night.js`; the phone's own clock): the moon stands where the hour has it, in the
  phase it is in, and lights the clouds, which drift; the city's windows flicker and now and then one goes dark; small
  lights travel between the worlds. From eleven the candles go out one after another, and by one in the morning a few are
  left; they are lit again by half past six. The pictures carry what this needs: which of a face is sky and which cloud
  (`km`), how much of its light is left late (`kn`), and, at the desk, the sealed letter (`kl`).
- A walk goes at 60 frames a second or, on a phone that cannot, at an even 30. Which, and how many dots, is settled before a walk
  from how the ones before it went, and kept on the phone between visits (`pace.js`, `worlds-pace`); on the way only fewer
  dots are taken, a little at a time, if a quarter of the frames come late, as when the phone grows hot. The walk goes on by
  the screen's own even beat, not by the raw time between two frames, so a late one is a pause and not a jump. `space.report()`
  tells the last walks in plain lines (frames a second, late ones, the longest wait, the dots, the graphics chip), which the
  banner's Look leaf shows under "Your last walks"; nothing of it is sent anywhere.
- At rest 12 frames a second for 20 seconds after the last touch, for the flames, then one a minute (for the clock's hands and the
  night). None over the open book unless its page changes, none while an app covers the room or the page is hidden. Between two
  frames nothing runs, so the screen and the phone can rest too (the owner, 2026-12-23: "it heats the phone up a ton"). A lost
  GPU context builds it again; if two are lost within minutes of each other, the finished pictures stay and the live room
  does not come back.
- Once the eye has come to rest, what the place's pictures give is drawn once, made a little crisper over a few frames, and
  kept (`keep.js`); after that each frame lays it on the screen again with the candles' flicker over it, and only the night
  outside is drawn anew, every third frame. A turn of the head, the hour or the letter draws the pictures as ever until all is
  still again.
- What only a walk needs of the graphics memory (the places' small pictures it is painted with, and the sheets of
  `smooth.js`) is there from the first touch until nine seconds after the last; the light of the
  small hours only while the candles burn low. Of a place, the pictures one faces come first, and home shows once those in sight are there.
- A release may hold its pictures twice: as WebP, and as the graphics card itself reads them (ASTC, `<pack>-a.bin`, named in
  look.json's `pressed`). A phone that can (`gl.js` `presses`) takes the second: a ninth to a quarter of the memory and nothing to
  decode, for about twice the download. `scripts/worlds/astc.py` makes them; blocks of 6 by 6 dots for the places, 4 to 8 for the
  rest, by how near each stays to its source. What must be exact (which window a dot is, `km`) stays WebP, lossless.
- The files are kept in the phone's own store, `th-worlds` for this room and `th-worlds-<name>` for each further world, so
  each can be counted and removed by itself (`assets.js` `worldsKept`, `forgetWorld`); a new release drops only its own
  world's older files.
- `ui/theme.js` loads it on home's document only, and the renderer itself only once signed in. Signed out, without
  WebGL2, or when its pictures cannot be had, home is as it was, and says once a session that the room couldn't be
  drawn.

## Its pictures

About 114 MB in 18 files (release `2026-12-23-a`, the fourth): `room/look.bin` (cameras, materials, the live surfaces, the
moon, the treads of the stairs), `room/plan.webp` (the floor plan), `room/hand.webp` (the book's painted pieces),
`room/light.bin`, `room/tex.bin`, `room/room.bin`, and `still/<place>.bin` for each of the twelve places; and twelve small
painted skies in `sprites/`, of which the Briefing asks for the day's own. They are
never in the repository or a release (the menu's two, made from works free to all, are: `frontend/worlds/menu/`): they live in the private bucket under `chapel/<release>/` (the folder of the look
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
- The dark marble of the shafts: ambientCG (Marble016, CC0).
- The icons, tapestries, the book's borders, the two cassone panels on the walls, the marriage chest, the carved capitals
  and one carpet: the Cleveland Museum of Art's open access (CC0). The other carpets and the velvets: the Metropolitan
  Museum of Art's open access (CC0).
- The book's painted letters, sprays and borders: after leaves of the same museum's open access (CC0: 1952.227, 2011.57,
  2011.62, 1999.128, 1999.133).
- The cloud and the seven miniatures of the plus's menu: Poly Haven and the J. Paul Getty Museum's Open Content (CC0), leaf
  by leaf in `worlds/menu/CREDITS.txt`.
- The frescoes on the walls and in the hall, after Botticelli, Biagio d'Antonio and Luini: the National Gallery of Art,
  Washington's open access (CC0).
- The moon: NASA's CGI Moon Kit; the stars and the Milky Way: NASA's Deep Star Maps 2020 (both
  NASA/Goddard Space Flight Center Scientific Visualization Studio).

## Type

EB Garamond and Geist Mono, and four Hours faces, each with its licence beside it (`worlds/fonts/`). The painted letters are
drawn over Uncial Antiqua (OFL) in the pictures, never as a font.

- Hours Print, the book's own type: Grenze Gotisch (Omnibus-Type, OFL, no reserved name), which the owner chose "but like
  25% less bold". Cut from its variable font with fontTools: weight 358 for the text, 505 for what is stressed; its 232
  letters and marks, with the hyphens and dashes it lacks; the capital I drawn anew without its loops, which read as a J;
  kerning, ligatures and accents kept, hints dropped. 13,824 and 14,216 bytes.
- Hours Swash (Bilbo Swash Caps), the owner's hand; Hours Rubric (UnifrakturCook), headings and the ribbons; Hours Hand
  (Felipa), the music sheet and the floor plan. Subsets, renamed because their licences reserve their names.

A browser that has not read the stylesheet yet says at once that a face is loaded, and means none. The book asks until it
is given each (`allFaces`, `book.js`), writes meanwhile in what there is, and then sets everything again.

## Checks

`tests/worlds.test.mjs` (the places and the plan, the whole page in view, what a tap lands on, the hour and the moon, the
leaf, the painting, the music sheet, the stylesheet's scope, the fonts), `tests/worlds-walk.test.mjs` (the ways
between all places clear of what stands about, and that nothing jumps on them, walking, running or changing one's mind),
`tests/worlds-hours.test.mjs` (what the book writes), `tests/worlds-book.test.mjs` (that scrolling writes nothing, how a page
is thrown, how its lines are set, faces that come late), `tests/worlds-volume.test.mjs` (the month-books),
`tests/worlds-engine.test.mjs` (the pace, the files kept, taps and walls) and `tests/worlds-browser.test.mjs`
(the whole look in a browser with a small invented room, WebGL2 drawn in software). The size limits are in
`scripts/stage.mjs`. The real pictures are looked at by eye, and its speed on the phone itself.
