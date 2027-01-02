# The photo editor: design spec

The new Photos editor, designed with the owner on the design canvas (2026-11-08 to 11-09) and approved
screen by screen. It replaced the editor before (`frontend/apps/photos/edit/`, retired 2026-11-30); nothing here reuses the old editor's UI. The boards in
[editor/boards/](editor/boards/) are the exact reference: open one in a browser beside the build at the
same size. Sections marked **[open]** still need the owner's call.

Reference size is 412 × 915 css px (the Galaxy A35 in Chrome). Every layout must also hold at 390 × 844.

**Since 2027-01-02** the app looks as the owner mixed it themselves, part by part, in a working try-out, and then asked to
have finished ("I think everything needs a pro pass to look super high quality"): the next section. `ui/tokens.css` holds the
values that ship; the layout that ships is EDITOR-ARCHITECTURE.md §4. What is further below about metal, markings and the
boards' plates is the history.

## Photos' own drawings (2027-01-02)

The owner said what they like in award winners (Halide, Leica's cameras and apps, Hasselblad, Darkroom, (Not Boring) Camera,
a little Fuji), chose 52 of 54 parts of the whole app, and agreed to the finished look ("Yep that looks really good"). What
they chose, to keep to when a screen is added:

- **Black and one thin line.** The page is black (`--ed-plate`). What belongs together is one box: one hair line round it
  (`--ed-hl`, `--ed-line`), the same line between its parts, one family of corners (`--ed-r-*`, 8 to 14 px). No shadow, no filled card, no box
  in a box, no edge wider than the hair line.
- **Lettering.** Photos' own narrow face (`scripts/photos-type/cut.py` cuts it, `ui/fonts/`), light for what is large: the day in
  the Library, a value in hand. Words in sentence case; capitals only in a box (the tabs, the Library's quick filters).
- **Camera signs.** Every control has a sign (`ui/controls/signs.js`, drawn with `pen.js`) in one thin line: the marks cameras
  have always used where there is one (± for exposure, the half disc for contrast, the sun), else a drawing of what the
  control moves. Actions have glyphs in the same line (`glyphs.js`). A name nobody drew shows nothing, so
  `tests/photos-glyphs.test.mjs` holds the names the screens use and a sign for each control.
- **The strip** (`ui/tools/board.js`) is how a control is used: a tab's controls side by side in one box, the one in hand open wide
  with its name, its number and its track. A finger that comes down on any of them moves it in the same stroke.
- **More tools come out of the tab's own word** (`ui/editor/more.js`): a second tap on the tab in hand, or a hold on any, opens its tools
  above it, each with what is set in it. There is no second row of keys for them.
- **The photo is large in every tool.** A tool that needs room (curve, levels, mixer, grading, white balance) takes the strip's place, not the
  photo's. Two fingers zoom in any tool, also in the middle of a brush, a crop or a compare, up to the picture's own pixels.
- **Film rolls.** A profile is the roll of film it is (`ui/looks/roll.js`): one canister modelled and lit at nine turns
  (`scripts/photos-rolls/render.py`, Blender, writes `roll.webp`), each label drawn in code and printed round it, so a
  profile brought in tomorrow has its roll too. They turn as the shelf is pushed. The labels are ours: the film's name in
  colours that say what it does, no maker's mark. Recipes, Styles and LUTs are pictures of the photo wearing them.
- **Red is what is live**: the line under a tab, a value's tick and fill, the line between two pictures, a mask over the photo. What is
  chosen or on is white with dark words (`--ed-paper`): the tool in hand, a switch, the one key a screen is for.
- **A control follows the finger.** It moves by the finger's travel from where it stands, never to where the finger came down, and stops
  on its start with a tick; what is under the finger itself (a curve's point, a wheel's, the line of a compare, a page of a list) stays
  under it. A drag is one step for Undo; one that ends where it began is none. A list scrolled by a finger that came down on a
  slider changes nothing. What was let go in motion runs on and settles as on a spring. Nothing moves by itself; reduced
  motion keeps every change and drops the travel.
- **Whole photos.** The Library shows each photo in its own proportion, in rows that fill the width (`ui/library/rows.js`),
  by day, never a square cut from it. Marks (a drawn tick, a cross, stars) are small, in a corner, never over the picture.
- **Said once, and not explained.** A name, a value or a count stands in one place on a screen; a line under a name only
  where the name cannot say what will happen. Empty places show the key that fills them.

## The idea

The bottom of every screen is **the camera's top plate**: matte black, bead-blasted aluminium. A real
knurled **command dial** sits in a slot in it, like the X-E5's. Under the thumb, everything is metal
and engraved. Anything that floats over the photo is **liquid glass**: the curve, the
grading wheels, menus, sheets. Glass over the image, metal under the thumb.

1. **One value at a time, on the dial.** Every one-dimensional setting is turned on the dial. Two-
   dimensional controls (the tone curve, the grading wheels, crop corners, heal sources) are glass
   overlays on the photo, and the dial fine-tunes them.
2. **One accent: Fuji red.** It marks what is active, the value fill and the primary key. Nothing on
   the plate is blue.
3. **Engraved markings, not buttons.** Section names and adjustments are spaced capitals, paint-filled
   when active with a short red bar under them.
4. **The plate never moves the photo around.** Its layout is fixed per screen; only the rows change.

## Tokens

These become `--ed-*` tokens in `frontend/ui/tokens.css` (the feel test bans raw curves and times outside it).

| Token | Value | Use |
|---|---|---|
| plate | `#000`, flat (until 2027: `#232525` + `editor/assets/plate.webp`) | the page, every sheet and menu |
| tile | `#1c1c1c`; under a finger or filled `#3b3b3b` | every tile of a box |
| paper | `#f2f2f2` with `#111` on it | what is chosen or on |
| window | gradient `#050606` → `#0b0c0d`, inset shadow `0 2px 5px #000f`, 1 px light lip below | the value window |
| ink-on | `#f2f2f2` | active markings, numbers |
| ink-off | `#a6a6a6` **(boards: `#7d8187`, too low: 3.9:1)** | what is not chosen |
| ink-value | `#969696` **(boards: `#6a6e73`)** | counts and values beside a name |
| red | `#ff4322` (the owner, 2027-01-02: "red but a different shade"; `#e8202a` before) | what is live, the primary key (black on it, 6.1:1) |
| red-text | `#ff7355` | red words, 7.9:1 on black, 6.4:1 on a tile |
| primary | `#ff4322` | the one thing to do on a screen: Export, Import, Done |
| red-glow | none since 2027 (`rgba(232,32,42,0.55)` 8 px before) | the value fill |
| overlay | `rgba(255,67,34,0.5)` | mask overlays |
| glass | `linear-gradient(180deg, rgba(255,255,255,0.17), rgba(255,255,255,0.06))`, `blur(18px) saturate(1.8)`, 1 px `rgba(255,255,255,0.22)` rim, top highlight | dock, sheets, overlays |
| key | `#1c1c1c`, flat, radius 10; on or pressed `#3b3b3b` | keys |
| engrave | none since 2027 | |

**Type (2027-01-02).** Photos' own narrow face, 500 and 700, 13.5 px and up (it is narrow: 18 px of it is as wide as 13 px of Satoshi),
Satoshi where it has no letter. Before that (decided 2026-12-02): the boards use Inter. The built editor is set in Satoshi, Photos' own face, beside the shell's
Switzer (`ui/tokens.css`, fetched at build by `scripts/fonts.mjs`); the type sizes below are the boards' and were set in Switzer first. Markings 500 at 10 px with 0.14–0.16 em tracking, values 9 px, the window
number 12 px 600 with tabular figures, glass text 11–15 px. No 700: the boards' few 700s become 600.
The window's 8.5 px labels go to 10 px.

**Motion.** Fly-out: 440 ms `cubic-bezier(0.2, 0.9, 0.25, 1.15)`, 32 ms stagger. Look tiles: 360 ms,
24 ms stagger. Plate slide and dock morph: 480–520 ms `cubic-bezier(0.2, 0.85, 0.2, 1)`. The window's
number follows the value with 90 ms ease-out; nothing else in the window animates. Reduced motion: rows
and tiles appear in place, the plate fades, the dial still turns.

## Screen layout (412 × 915)

| Band | y (css px) | Holds |
|---|---|---|
| Header | 0–52 | back, file name and exposure line, histogram, history, Export (red) |
| Photo | 52–592 | the image, glass overlays |
| Plate | 600–915 | everything below |
| ↳ window | plate + 10, 372 × 44, x 20 | what the dial controls |
| ↳ dial strip | plate + 58, 412 × 150 | the dial in its slot; slot centre at plate + 112 |
| ↳ row | plate + 166, 36 tall | the current section's items, scrolling sideways |
| ↳ sections | the panel itself | swiped up or down, it rolls like a barrel to the next section (see below) |
| ↳ tool dial | the bottom-right corner, r 84 (open: r 160) | the tools (see below); the row runs from x 10 to its edge |

Hit areas: markings are drawn 34 px tall but take **44 px** touch targets; the dial takes its full
412 × 108 strip.

## The dial

- **Asset.** `editor/assets/dial-strip.webp`: 12 frames of 412 × 150 css px stacked (1648 × 7200 px,
  4×), dial and plate rendered together so they match `plate.webp` exactly. Regenerate with
  `scripts/editor-dial/render.py` (commands in its header).
- **Geometry.** Radius 240 css px, 72 knurl rows, so one knurl is 5°. The frame shown is
  `floor(frac(-angle / 5) × 12)`: the strip steps every 0.42°.
- **Drag.** Horizontal pointer travel turns the dial by `dx / 240` radians, so the knurl tracks the
  finger exactly. Pointer capture on down; keyboard arrows step the value.
- **Mappings.** Continuous values: full range over 180° (Exposure ±4 EV = 4/180 EV per degree; ±100
  sliders 100/180). Choices and integer recipe settings click every 10° (Highlight and Shadow in halves).
  Library culling: one photo per 9°. Export long edge: 64 px per 3°.
- **The window.** Label left, unit right, a track with a zero mark. ± values fill from the centre and
  0–100 values from the left end. The number sits in a red-ringed box riding the fill's end. It is
  always shown: it never collapses or recentres.
- **Index.** A 6 px red triangle on the plate above the slot's centre.


## Sections and tools (2026-11-18)

Designed with the owner on the design canvas and tried there on the phone, replacing the drum at the row's left end
and the round tools key with its glass dock (the old editor's `Barrel.js` and `ToolDial.js`, gone with its boards). Tried on the
phone in the app the same day, the first build (a 3D barrel, a dial swung round the corner) was made flat and straight.

- **Sections: swipe the panel.** Swiped up, the panel slides up under the finger, one for one, and the next section
  comes up from below; down, the one before. Let go past 40 css px (a quarter of the panel, if that is less) or
  flicked, it goes on; short of it, back. Round: past the last section comes the first. Each section stands at its
  own height on the screen's foot, so a taller one (the curve, a grading wheel) rises over the photo's foot as it
  comes in; the photo's room is held as it was, to the fraction, while it slides, and takes the new one at once as
  it lands, the photo gliding there once as for another tool. What slides are still copies of the panel, each cut to
  its section's height, in a window cut to the panel's place; the panel itself waits unseen and shows again as it
  lands (rebuilt after the owner's "a ton of glitches", 2026-11-18: the panel's height was held in whole pixels, so
  on the phone the photo was fitted and its detail made again at every swipe; a copy of the whole panel covered the
  coming section; a frame-stepped spring ran slow on a slow phone; the board, drawing a section anew, left a second
  swipe-taker on the panel). The board is asked for the coming section a frame after the panel moves, so it answers
  the finger at once; the slide keeps time (240 ms a section, eased) however the frames come; the photo's own work
  (its detail, Starfish) waits while it moves. A tick at each section, and the tool dial names a section only once
  it has landed. Sideways stays the panel's own (its dial, its row, its tiles); the curve and the grading wheels keep
  their drags, and the keys beside the curve act on a tap, so a swipe may begin on them. A finger on the panel as it
  slides catches it (let go still, it goes on where it was going); a click lands it at once and is the control's. The row stands still as its
  section comes in (no rise: a copy and the panel must look the same).
- **How it feels is reported.** Each swipe is noted by the flight recorder (`th/report/`, kind `swipe`): how long,
  the frames drawn and the worst gap, what ran in it, the sections passed and turned back, whether the photo was
  fitted again or its detail put away meanwhile (`refit`, `rebuilt`: both should be 0), and how it ended (`landed`,
  `returned`); each hold of the tool dial likewise (kind `tools`: notches, turns back, `chose` or `shut`). Read with
  `node scripts/reports.mjs`: the phone's numbers, not the software GPU's, say whether it is smooth.
- **Tools: one knurled dial in the corner.** A quarter of a dial in the bottom-right corner (r 84), its face naming
  the tool and the section. Held, it opens to r 160 with a ring of the tools (Looks, Crop, Edit, Masks, Heal,
  Versions), and the thumb sliding straight up or down turns it: a click every 40 css px, up the next tool, down
  (24 px is enough: there is little room under the thumb) the one before, in notches that hold until well past half
  way. The ring goes round, so every tool is reached sliding up. Sideways turns nothing. As it turns, the panel slides
  through the tools, each named with its sections. Let go: that tool opens on its own last section. A tap leaves it
  open to tap a tool or slide it; a tap outside shuts it. The photo dims under it.

## Screens

Each board is interactive; what follows is the behaviour to build, and what each needs from the engine.

**Edit** (`EditPlate`, `DialPlate`, `CurveOverlay`, `GradeTrio`). Sections LIGHT · COLOR · EFFECTS ·
DETAIL · OPTICS with edit counts. Tapping one flies its items out of its name into the row (each starts
at the name, scaled 0.35, and springs to place). Entries with an engraved outline open a sub-tool, and
‹ steps back. Curve: glass curve over the photo, monotone cubic, tap the line to add a point, R/G/B
channels; the dial moves the selected point. Mixer: HUE / SAT / LUM and eight colour dots. Grading:
Shadows, Midtones and Highlights wheels plus a smaller Global, all visible in one glass tray; touching a
wheel selects it and the dial sets that zone's luminance. Keys: AUTO and RESET; in Color the eyedropper
and WB with a glass preset menu. Closing slides the plate off and the photo grows. *Engine:* set a value
with a proxy preview inside a frame; a full-res region after idle; histogram; auto settings; WB from a
point.

**Crop** (`CropPlate`). STRAIGHTEN (±45°, 0.25° per dial degree, AUTO level) · ASPECT (Original, Free,
1:1, 4:5, 3:2, 16:9, 65:24, ⇄ swap) · ROTATE (90° each way, flips) · GEOMETRY (Upright, Vertical,
Horizontal, Scale on the dial). The photo turns under a fixed frame and zooms just enough to stay
covered. The thirds grid becomes a fine grid while the dial turns. Corner handles keep the ratio. The
output size shows in RAF pixels and MP. *Engine:* auto level, upright, a transformed proxy.

**Masks** (`MaskPlate`). A glass mask list (shape icon, name, edit count, + Add mask). The add sheet:
DETECT (Subject, Sky, Background, People, Object), DRAW (Brush, Linear, Radial), RANGE (Color,
Luminance). Detection shows a red sweep, then the red overlay. Sections LIGHT · COLOR · EFFECTS · MASK;
values are per mask; MASK holds Amount, Invert, Delete and the brush's Size, Feather, Flow and Erase. Keys:
OVERLAY, RESET MASK. *Engine:* on-device subject and sky segmentation [open: model choice, size,
licence], brush and gradient masks, range masks, mask × adjustment rendering.

**Looks** (`LooksPlate`). FILM SIMS · RECIPES · PRESETS · MINE; the row holds each section's
collections with counts (All, ★, recipes grouped by base simulation, presets by pack). A glass strip of
live thumbnails over the photo. A glass recipe card in Fuji's own terms, where any setting goes to the dial.
The dial sets Amount 0–150 %. Holding the photo shows it without the look. IMPORT takes .xmp, .lrtemplate,
.cube and .zip packs, recipe text, and each RAF's simulation as "As shot", then reports what came in and how
oddities were mapped. *Engine:* our own film simulations, fitted per simulation to this camera's RAF + JPEG
pairs; parsers for each format; a LUT stage; Adobe-profile references mapped to our simulations; looks
applied at an amount above 100 %.

**Library** (`LibraryPlate`; what ships since 2027 is EDITOR-ARCHITECTURE.md §4.6). Grid grouped by shoot with sticky headers. Tiles show simulation, stars, ⚑,
an edited dot, and rejects dimmed. A short plate holds the filters ALL · PICKS · RATED · EDITED · REJECTS
with counts, plus CULL, sort and size. Culling: a big photo, a neighbour strip, the dial scrubbing the
roll, and the window marking picks and rejects along the roll; ratings, PICK · UNFLAG · REJECT, SKIP
REJECTS, EDIT ›. Import: choose files, a card or the camera over USB-C (a DCIM folder through the
directory picker), or a watched folder. *Engine:* the embedded RAF preview for instant thumbnails, Exif
and maker notes (film simulation), a library store.

**Export** (`ExportPlate`). Two presets, Full and Small, each a glass card with a switch; both on by
default, saved together. Sections SIZE · FORMAT · OUTPUT · INFO; LOCATION is off by default. One red key:
SAVE BOTH, then counting as it goes. A red line sweeps down the preview band by band, and a glass card
confirms the save to Downloads with Share. *Engine:* banded full-resolution render, JPEG / PNG / 16-bit
TIFF encoders, output sharpening, metadata writer.

**Viewing** (`ViewTools`). Histogram (glass, top right; tap ▲ for clipping shown in red and blue).
Before/after split line; elsewhere, hold the photo for the original. Double-tap or pinch for 100 % (one
RAF pixel per screen pixel, about 7×) with a red-boxed minimap. A zoomed photo flung with one finger glides on, gives a
little at its edges and comes back inside; a touch stops it. Two fingers tapped on the photo undo a step, three redo one. What shows at each zoom (the owner, 2026-11-16): to a
third of the sensor's size (and a little over: 37 %), the editing copy (it has the screen's pixels), with Sharpening as an export
has it; from there to 100 %, once the photo rests, the sensor's own pixels a tile at a time (kept, so a pan back makes none again); from 100 %,
once the dial or the photo stops (the dial at rest: its run-on over, then 0.15 s), the full-size view, then Starfish's, however
long it takes. Moving, the copy shows. After a graphics reset the photo opens again with nothing left off; what was being
made goes gentler on that phone (smaller pieces, waiting out 2 minutes), never off (2026-11-17). While
something is made the zoom badge's red dot beats and a small note under it says what ("Loading full detail", "Loading
Starfish", "Preparing Starfish", "Building a sharper copy"). History (glass list; tapping a step
returns to it, the next edit branches). Versions (edits of one photo, no RAF copies). *Engine:* histogram
and clipping maps, 100 % tiles, an edit history and version store.

**Heal** (`HealPlate`). HEAL · CLONE · REMOVE. Tap a spot; a source is picked nearby and linked by a
dashed line, and you drag it to move. SIZE, FEATHER and OPACITY go on the dial; VISUALIZE shows a
high-contrast view for dust. Keys: UNDO SPOT, CLEAR ALL. *Engine:* heal (blended), clone, and remove
(content-aware fill).

## In the app (2026-11-11)

Since the owner's word later that day the editor **is** Photos: every way into Photos from the app lands in its Library (`APPS.photos` is `/photos/`; `landing()` in `th/registry/apps.js` sends an old `/photos/…` link there too; [PHOTOS.md](../product/apps/PHOTOS.md)), and its page is titled Photos. Since 2026-11-30 it is the only editor: the shelf and editor before (`frontend/apps/photos/`) are retired, so nothing hands a photo over any more (`?open=…&from=photos` is left unused). Opened on its own (`/photos/`), it starts at its Library. It still lives under `/lab/`, so it is not in the offline precache and its page reaches nothing outside this site; moving it to its own address is a later step.

## Mock-up shortcuts the build does properly

The fly-out start points are estimated from text length: use the real positions. The Edit board's dial
keeps one value across adjustments: each adjustment keeps its own. The curve's dial is not linked on the
board. On the board, tapping a grading wheel doesn't select it. Previews are CSS filters standing in for
the engine. Imports, detection and saving are simulated. Looks needs search and Save current.

## Assets

| File | What | Board blob id |
|---|---|---|
| `editor/assets/dial-strip.webp` | the dial in its slot, 12 frames | `a0c3786c44b0ef98460647f4fc2dbe4c` |
| `editor/assets/plate.webp` | the plain plate (out of the app since 2027-01-01) | `bc712267550fdecbb140e0d1d15fef3f` |
| (not kept) | the sample photo | `ebb81bda9f92b6c6da9428edc5304d7b` |

The boards load images by the canvas's `/_blob/<id>` paths and Inter from Google Fonts (the built editor uses neither; its font is Satoshi). They are
reference only: they're never served by the site, and the build self-hosts everything under the page's CSP.
