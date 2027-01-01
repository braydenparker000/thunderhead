# Photos

The seventh app on the ring, and Settings › Photos. Since 2026-11-30 (the owner's decision) there is
one photo editor and one shelf: the editor at `/photos/` (`frontend/photos/`) and its **Library**. Its design is
[EDITOR.md](../../design/EDITOR.md); its engine is [engine/raw/README.md](../../../engine/raw/README.md) and
`frontend/lab/engine/`; how the editor is built is [EDITOR-ARCHITECTURE.md](../../design/EDITOR-ARCHITECTURE.md) (the layout below is its §3 and §4); where the engine stands is [ENGINE-STATUS.md](../../engineering/ENGINE-STATUS.md).

## 1. What it is

A RAW editor for the phone. The owner shoots a Fujifilm X-E5 and edits on a Galaxy A15. Nothing here has yet
been measured on a real phone GPU: the engine was checked on a software GPU, and the phone's own check is the
self-test page at `/lab/selftest/` (also reachable from Settings › Diagnostics).

- **Photos stay on the phone.** The originals are in the browser's private files (OPFS). Edits, history, styles,
  collections and settings are documents in IndexedDB (`th-editor-doc`; Settings › Account and data › On this phone
  shows them as "Photo editor"). The older database, `th-editor`, still holds the photo records and the edits an earlier
  release wrote; they are read to make documents when a photo first opens, and never changed or deleted. A stored
  document that cannot be read is copied aside before anything is written, and one made by a newer version is opened
  read-only with a note, never written over. Nothing about a photo goes to the Worker.
- **Timing reports leave the phone by default.** The editor records how long its steps took, what was running when the
  graphics chip reset, the phone model and its graphics chip, and sends these numbers to the owner's own storage; never a
  photo, its name, its edits or the settings. Settings › Privacy and data › Editor reports (on by default) turns the
  sending off; the reports are then kept on the phone only. The editor's Settings › Diagnostics › Record timings, off,
  leaves the step timings out of the reports.
- **Every way in lands in the Library.** The ring, a chip, a Briefing tile and the mind's `app.open` open
  `/photos/` (`APPS.photos` in `shared/contract/feed.ts`; `landing()` in `th/registry/apps.js` sends any old
  `/photos/?photo=…` link there too). `/lab/editor/` (the editor's address until 2026-12-02) only redirects to `/photos/`,
  keeping `?open=<id>`. `/photos/` opens on the Library; `?open=<id>` opens a photo with the Library beneath it, so Back
  reaches the Library.
- **The view is the export, with three exceptions.** For a RAF the picture on screen and the exported file are made by
  the same code (the render graph), and the app can check this itself (Settings › Diagnostics › Check the view now).
  The exceptions: while comparing, the view does not use Starfish; JPEGs and stacks are drawn and exported by the
  classic pipeline; and the render graph draws the screen in sRGB while an export may be Display P3.
- **One way of rendering.** An edit made in an earlier release opens in the current one: every value is kept, and the
  few controls whose range changed (Contrast, Sharpening Radius, the colour mixer's Hue and Luminance, grading's
  Saturation) are set to the number that looks nearest. An edit cannot be kept on an older version of the controls;
  the one older path you can pick is the Classic drawing pipeline (Settings › Rendering › Advanced › Drawing pipeline).
- The page is cross-origin isolated by the service worker (`sw.js`) so the engine can use threads, and is kept
  for offline use once opened (Settings › Storage › Keep Photos for offline use).

## 2. The screens

### Library

A grid grouped by day; pinch to change the tile size. Tiles show the edit. Badges: rating, flag, colour label, edited, variants,
and JPEG or stack. Find by name or shot data (camera, lens, ISO, shutter, aperture, focal length, date). Filter by
rating, flag, label, edited, camera and more; a filter can be saved as a smart collection, and albums are filled by
hand. Long-press a tile to select; then rate, flag, label, add to an album, copy and paste settings, apply a style,
export, compare, stack or delete. Deleted photos stay for 7 days (Settings › Storage › Keep deleted photos for, 1 to 30) and can be brought back from Storage. Import takes
RAFs and JPEGs from the phone's files or a card, shows what it found first, and leaves out photos already here.
Cull steps through the shown photos big: a filmstrip to jump along, five stars to tap, and wide Reject and Pick keys;
colour labels, Go on by itself and Info are behind its ⋯. Storage shows what Photos takes on the phone and
whether Chrome has promised to keep it. The Home arrow at the top left goes back to Thunderhead.

### Editor

The top bar has back, the photo's name, undo, redo, before/after, the histogram, a menu (⋯) and Export. The photo
fills the middle. Along the foot are five tools: Edit, Crop, Mask, Heal and Looks (2027-01-01; they were nine small
tabs). Edit holds Light, Color, Detail, Effects and Lens as words along its top, with Auto beside them. Above the tools
is a sheet that rises to three heights; the photo shrinks to fit above it. Tools and tabs change by tap only.

The picture below 100 % is Anvil's as well (2026-12-11). An X-Trans raw's small copy (each pixel the mean of one 3 × 3
cell of the sensor) is laid back on the X-Trans pattern, Anvil is run on it in six blocks, the middle first, a few
seconds after the photo opens, and the picture clears as each lands. Anvil's answer is then held to what the copy
measured: no colour may end further from the measurement than twice its noise. The cleaned copy is kept on the phone
in place of the plain one, so a photo opened again is clean from its first frame. A zoom to 100 % during it goes first.
JPEGs and stacks are as before.

| Tool or tab | What is in it |
|---|---|
| Edit › Light | Exposure, Brightness, contrast, highlights, shadows, whites, blacks, Auto; Texture, Clarity, Dehaze; curves |
| Edit › Color | White balance, vibrance and saturation, the colour editor, colour grading, Black & white (a mix for each colour, and Auto) |
| Edit › Detail | Sharpening and Noise, one slider each from 0 to 100 (Sharpening: 0 none, 35 where a photo starts, 100 unmistakable; Noise: 0 all of the photo's grain, 100 clean, a mark where this photo started by its ISO). The photo is shown at 100 % while either of these two is dragged, and no other slider zooms it. Moving Noise never runs Anvil again: the grain Anvil took is kept beside each pixel and a share of it put back. Noise works the same zoomed out: the picture below 100 % is made by Anvil too (see below). Where Supercell runs and its file holds a second end, Enhance is a slider of its own (0 to 100, 0 where a photo starts): it draws likely fine texture the sensor did not record, less of it the darker and noisier the place, and a line under it says so. The texture is a layer over the faithful picture, made once for each block that is looked at or exported, brightness only, so moving the slider never runs the network again, and Noise puts back the photo's own grain without taking away what was drawn. It is a setting of its own (`detail.noise.enhance`), copied, reset and undone with Noise's; an XD Detail set while Anvil ran draws nothing with Supercell. The picture below 100 % is always the faithful one. Under More: Radius, Detail, Masking, XD Detail (where Anvil runs), Hot pixels |
| Edit › Effects | Vignette and grain |
| Edit › Lens | Lens corrections (the lens profile and chromatic aberration each on or off), distortion, lens vignetting, defringe |
| Crop | Aspect, straighten, Auto level, rotate and flip, keystone |
| Mask | Masks, each a layer with its own adjustments; with none yet, tiles to start one |
| Heal | Heal, Clone, Remove (content-aware fill by the LaMa network: brush or lasso what to remove); tap a spot or drag across a scratch; Visualize spots with a threshold |
| Looks | Camera profiles, styles, `.cube` looks, Fuji recipes, import (`.cube`, `.xmp`, a pack, or the zip of camera profiles) |

Sliders move relatively under the finger. A long press gives fine mode; a double-tap on the label resets; a tap on
the value types a number. A red dot marks what you changed, in the control, its section and its tab. The dial
is still there as an input mode (Settings › Interface › Adjust with). On wide screens the sheet becomes a panel
on the right and the keys 1 to 9 pick the tabs.

The ⋯ menu holds Compare, Scopes, Copy and match (copy, paste, paste some of it, match another photo), Versions (History
with each step by name, Snapshots, Variants, Reset all), Presets (styles, XMP), Info, Settings and the keyboard shortcuts.

### Layers and masks

A layer has a mask and its own Light, Color and Effects adjustments (Noise reduction included), an opacity, and can be switched off, renamed,
duplicated, reordered and deleted. A mask starts as Brush, Linear gradient, Radial gradient, Luminance range,
Color range, Fill, Object (tap to select: tap to add, Subtract to take away, or draw a box, with a live preview), Subject,
Background, Sky, or People, Hair, Skin, Face skin, Body skin, Clothes, Eyebrows, Eyes, Irises, Eye whites, Lips and
Teeth. A brush has an Auto switch: a stroke then keeps to the colour and tone where it began, so it stops at an edge.

AI masks are found on the phone by open networks that the site serves itself (from its model store, never from
another host) and that the phone downloads once, after asking, the first time a mask needs them. There are three
tiers (`frontend/lab/engine/seg/nets.js`, `best.js`):

- **Standard** (U²-Netp for Subject and Background, DeepLabV3+ for Sky; 8.5 MB, a second or two a mask).
- **High** (adds IS-Net at 1024 px, which follows hair and fine edges, a sky network that keeps the sky between twigs, and
  MediaPipe's people network for People, Hair, Skin, Face skin, Body skin and Clothes; 195 MB more, 5–20 s for a Subject
  on a phone; about 380 MB of graphics memory while it runs). Settings › Storage › AI mask quality chooses between Standard and High.
- **Best**, one network at a time from Settings › Storage › AI models, each with its size, licence and what it enables:
  BiRefNet for Subject and Background (two sizes; the larger needs 8 GB), SAM 2.1 for Object, a face parser with MediaPipe's
  face landmarks for Eyebrows, Eyes, Irises, Eye whites, Lips and Teeth, RF-DETR to find each person, and LaMa for Remove.
  They run in ONNX Runtime Web, and each is offered only on a phone with the memory for it; a mask that needs one not yet
  downloaded offers it in place.

A mask made by a smaller network than asked says so. A mask whose picture is lost is made again from what it recorded.
A mask kind or mode the engine cannot draw is kept, marked, and drawn as nothing. Each network's licence is recorded
under `frontend/lab/engine/licenses/` and shown beside its download.

### Compare, versions and styles

Compare is a mode of the editor, not a page. Pick any two of: the original, the current edit, a variant, a
snapshot, a history step, or another photo. Layouts: split (vertical or across), side by side, hold to flip. Zoom
and pan move together, and 100 % works in compare. Editing in compare changes the current edit; the other side stays.
Variants are named edits of one photo. Snapshots keep a state to return to. A style is a named part of an edit that
can be laid on a photo whole or by group, at an amount. Lightroom `.xmp` presets and `.cube` looks come in through
Looks › Import (a `.zip` pack too).

### Export

Export is a screen of its own. Settings › Export recipes holds the recipes (size, JPEG, 8-bit PNG or 16-bit TIFF, colour
space, sharpening for screen or print, metadata, file name). A photo smaller than a recipe asks stays its own size. Turn on several to make several files at once. Export works for the open
photo or the Library's selection, keeps the screen awake while it runs (a setting), and offers to carry on if it was cut off. The screen shows the photos,
a switch for each recipe with what it makes of them, and by its key how big and how long the whole will be.
Starfish, the neural X-Trans demosaic (v0.2.0, open source, the network unchanged), is used where this phone can run it.
There is no export without the network to choose (the "Classic (Fast)" choice went on 2026-12-11: it was neither fast
nor clean). An export of a photo whose blocks the editor has already made reads them from the phone and runs no network.
Settings › Export › Starfish Ultra looks at each part of the picture four ways and keeps what agrees; it checks two
first and runs the other two only where those two disagree, so flat parts cost half as much. Settings › Export ›
HDR (Ultra HDR JPEG) adds a gain map to each JPEG, so an HDR screen shows the bright parts brighter and every other
viewer shows the ordinary picture.

### Settings

Settings are the editor's own page, in six groups: Rendering, Defaults, Interface, Export recipes, Storage and
Diagnostics. Rendering has Detail at 100 %, Starfish (Off or Auto), HDR preview, Starfish at (100 % and above, or Always, which
builds the fitted view from Starfish too), and under Advanced the drawing pipeline: the render graph, or Classic, the
older path. Storage can save every edit to one file and read it back (it adds what is missing and never deletes). The
editor's font is Satoshi, fetched at build time by `scripts/fonts.mjs` and never committed.

### Back

System Back, Escape and the on-screen arrows walk one ladder, top first: a menu or sheet, a sub-panel, the Library's
selecting, zoom (back to fit), compare or survey (back to editing), export, the editor (back to the Library at the photo just edited),
settings (back to where it was opened), and last the Library, whose Back goes to Thunderhead home. Nothing reloads.
Filters, sort, scroll and selection come back when you return to the Library; so do the tab, sheet height, zoom and
selected layer when you return to a photo.

### Not built yet

HDR sliders (Ultra HDR files can be exported). A live HDR view is built (Settings › Rendering › HDR preview, off by
default) but has never been checked on a real HDR screen.
Photos that are JPEGs or stacks are drawn by the classic pipeline (the graph has no source for them yet), and a
JPEG has no Starfish, Method, Hot pixels, noise Detail or Contrast, or sharpening Masking: those controls are
hidden for it.

### The rebuild, 2026-12-02 and 2026-12-03

- **Drawing.** The render graph draws every RAF by default. If it fails for a photo (it cannot open it, a step
  fails, the graphics chip is lost, or nothing is shown and nothing is getting on), that photo goes to the classic
  pipeline and the badge says why; three in a row put the rest of the session on classic. Settings › Rendering ›
  Advanced › Drawing pipeline picks Classic for every photo.
- **Light and colour.** Light › Brightness (a midtone lift that keeps black and white); Color › Black & white with a mix
  for each colour and Auto; wider Contrast, colour mixer and grading ranges; a highlight roll-off that keeps hue as a
  bright sky nears white, and a second, wider scale for Highlights and Shadows; grain that keeps its size as the
  picture does.
- **Detail.** Noise reduction rebuilt from the sensor's own noise, read from the photo (and, for a sensor of a
  different size, scaled to it); Hot pixels (Off, Auto, Strong); Sharpening from 0 to 100 (its halo guard widening past 35, so the top is plainly sharp), Radius over its whole travel
  and Masking; the demosaic's second look and a noise-aware floor for red and blue, which take out the single coloured
  dots at high ISO; Lanczos-3 resampling when a picture is straightened or corrected; the lens profile and chromatic
  aberration can each be switched off; Noise reduction on a layer.
- **Layers.** A brush's Auto mask; Object, People and face-part masks; a rebuilt Heal and a full-size Remove.
- **Moving about.** Swipe left or right on the photo to go to the next or the previous one.
- **Output.** Starfish at every zoom; Starfish Ultra that stops at two views where they agree; Ultra HDR JPEG.

## 3. What was retired, and what was kept

The Photos app before (the shelf at `frontend/apps/photos/`, its editor and RAW engine
`engine/photos/`, the Google Drive connection, From Drive import (Google's picker), Recently deleted, the
Worker's `/v1/photos/*` routes and its daily Drive pass) was removed on 2026-11-30.

- **No stored data was deleted.** The Core object's tables `photos`, `photo_versions`, `photo_looks`
  and `photos_gone` (schema steps 41–46) and the Auth object's `drive_grant` and `drive_states` (Auth
  step 4) stay exactly as they were; nothing reads, writes, prunes or purges them any more. The
  previews in the private bucket stay too, and the originals stay in the owner's Google Drive.
- **Kept for the editor:** its XMP preset import reads presets with the old app's preset reader, moved
  into the editor as `frontend/photos/app/xmp-read.js` with the recipe's ranges and panels it needs;
  `shared/contract/photos-recipe.ts` and `photos-paste.ts` keep only those tables, which
  `tests/lab-editor-xmp-read.test.mjs` checks the editor's copy against. Nothing is left in `frontend/apps/photos/`.
