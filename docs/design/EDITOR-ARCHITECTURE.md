# Photos: the editor's architecture (rebuild, 2026-11-30)

The design that about ten engineers build in parallel, in one working tree, to turn the phone editor
(`frontend/photos/`, engine `frontend/lab/engine/`) into a full professional RAW editor: one render graph
for every picture, a versioned edit document, one in-app router, a traditional one-handed layout, a settings
panel, and a work plan with disjoint file ownership. It replaces nothing in [EDITOR.md](EDITOR.md) about the
look (the plate, the glass, Fuji red, Switzer); it replaces EDITOR.md's layout sections ("Sections and tools",
the swipe barrel and the corner tool dial) and the compare page.

Read first: [engine/raw/STATUS.md](../../engine/raw/STATUS.md) (how every stage works and the traps met),
[GESTURES.md](GESTURES.md) (§7 back semantics), [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md) (tokens, motion).

Every decision below is made; where one was close, the reason is one sentence. "Now" means main at 3e911de6.

**Status (2026-12-03).** This is built on the `ccr-cf407936-0o5w1x` branch, and some of what follows is the plan it was built
from. Read it so: the editor is `frontend/photos/` (the plan's `editor/…` paths are `frontend/photos/…`; §3.8, the move from
`/lab/editor/`, is done and `frontend/lab/editor/` only redirects); the render graph draws by default (§9.1); there is one
process version (§2.3, §9.2); edits live in `th-editor-doc` (§2.5); §7's work packages and waves are how the work was
divided, not what is left. Where the code and this page differ, the code is right: ENGINE-STATUS.md says what is open.

---

## 0. Constraints, vocabulary, the decisions in one page

### 0.1 Constraints that shape everything

| Constraint | Consequence |
|---|---|
| Static hosting, no headers; CSP is each page's first tag; `sw.js` adds COOP/COEP for the editor's pages | No server compute, no SPA fallback: the editor is **one document** that never reloads; routes are History API states on one real `index.html`. |
| Plain ES modules, no build, files ≤ 499 lines (`backend/tests/unit/static.test.ts`) | Modules are small and many; templates live in JS modules (`dc.register`), not one shared `index.html`. |
| Galaxy A15 / A35: Mali-G57 / G68, 4–8 GB, Chrome Android, WebGPU | GPU budget 480 MB (4 GB) / 999 MB (8 GB) (`engine/gpu-memory.js:22-28`); no workgroup-memory staging; dispatches paced to ~12 ms (`engine/net-pace.js`); f16 where `shader-f16`. |
| 40 MP X-Trans RAF: sensor 7725 × 5151 (`raw/src/cells.rs` centring), 6 × 6 pattern | Every sensor grid is a multiple of 6 and anchored on the pattern's phase (`demosaic.js` `phaseOf`). |
| Photos and edits live only on the phone (OPFS + IndexedDB) | Backups are a file the owner saves; nothing syncs. Edits must render the same forever (process versions). |

### 0.2 Coordinate spaces and words

| Word | Meaning |
|---|---|
| **sensor** | Pixel coordinates of the raw mosaic, 7725 × 5151, origin top-left of the stored data. |
| **level k** | A scale of the sensor domain: L0 = 1, L1 = 1/3, L2 = 1/6, L3 = 1/12, L4 = 1/24 (X-E5: 7725, 2575, 1288, 644, 322 wide). |
| **picture** | The developed image after geometry (lens, crop, straighten, quarter turns, flips, keystone), in pixels at L0 (one sensor pixel a pixel at 100 %). Picture at level k is picture/3^… (same ratios as the sensor levels). |
| **mask units** | The upright, uncropped picture in units of its width (`engine/local.js:6-7`). Masks, brush strokes, AI rasters and retouch spots live here, so crop and rotation never move them. |
| **node** | One stage of the render graph with a declared key, halo, cost class and precision. |
| **tier** | How hard a node tries: `draft` < `preview` < `full` < `best`. The tier chooses a node's *producer* (e.g. the L1 scene by binning or by demosaic+Lanczos; L0 by classic or Starfish). |
| **process** | The engine-behaviour version an edit was made with (§2.3). Part of every cache key. |

### 0.3 The decisions in one page

1. **One render graph** (`frontend/lab/engine/graph/`) produces every pixel the app shows or writes: fitted view,
   100 % view, thumbnails, look tiles, drafts, compare panes, export. A picture is a **request**
   `{ photo, edit, region, level, tier, purpose, output }`; the edit is an immutable snapshot passed in, never
   swapped into global state (ends `session.js` `unseen`, the cause of wrong-look tiles).
2. **Working space stays linear ProPhoto (D50)**, because the DCP profiles' HueSatMap, LookTable and
   ForwardMatrix are defined against it and the engine already uses it end to end (`gpu.js:2-9`).
3. **Two tile grids, cut only where the upstream is position-independent**: a sensor grid of 240 px tiles
   (halo 48) for demosaic/Starfish/denoise/deconvolution, and a picture grid of 256 px tiles (halo 8) at each
   level after geometry. Every cell, block, dither and grain pattern inside a node is anchored to global
   coordinates, so a tile equals the same pixels of a whole-image render **bit for bit**. Seams are impossible
   by construction and tested.
4. **Starfish runs on 4 × 4 sensor tiles at once**: 960 core + 2 × 48 halo = 1056, exactly its window.
5. **Tier `full` and `best` develop in f32 with the exact colour maths (no 3D table)** on screen and in export,
   so **the 100 % view equals the export of that region** (invariant I1). `draft`/`preview` use f16 and the
   33/65-point table.
6. **Presentation is whole-stage**: a viewport is swapped only when every tile of it is complete at one stage;
   it upgrades preview → full → Starfish with a stage badge. No mixed-stage mosaics, no half-drawn views.
7. **The edit is a versioned document** (`frontend/photos/app/doc/`): `process`, grouped adjustments,
   Capture-One-style **layers**, retouch, geometry, looks, styles; **history is an operation log** with
   snapshots; **variants** replace "versions". Migration from today's records is renaming, never rescaling.
8. **Process versions are kernel variants chosen by a manifest**; a variant file is frozen once shipped; a
   change that moves goldens by more than ΔE2000 0.3 mean (or 2.0 max) is a new process.
9. **One router on the History API** in the one document; back ladder sheet → sub-panel → zoom → compare →
   editor → Library → Thunderhead home. Compare is a **mode of the editor**, not a page.
10. **Traditional layout**: photo on top; a fixed row of nine tool tabs; labelled sliders in a bottom sheet with
    two heights, the strip and a room; tap a tab to change section, no swiping between sections; landscape docks the panel right.
11. **The editor's settings live inside the editor** (its own IndexedDB store, `/photos/?settings`); the site's
    Settings › Photos becomes one link row to it.
12. **The move from `/lab/editor/` to `/photos/` is the last, mechanical step** (§3.8), prepared in wave 0 by
    making every editor → engine import absolute.

---

## 1. The render graph

### 1.1 Why the six ways drifted, and the rule that ends it

Today a picture is made by six code paths: the decoder's binned copy (`decode-worker.js`), the better copy
(`proxy-hq.js` writing into the engine's `src`), the fitted frame (`gpu.js` `render`), full-size views
(`full.js` `view` with `tile-cache.js` tiles of 96 px), thumbnails (`gpu.js` `thumbW` with its own 33-point
table `tLut`, `gpu.js:97-98`), drafts while dragging (`session.js` `draw` with `draft`), and export bands
(`full.js` `view(…, deep)` + `export.js`). Each owns its own sizes, margins (`full.js:116` `pad` 36 or 16),
precision (16-bit screen vs 32-bit export, `full.js:100`) and colour path (65-point table vs exact maths,
flag 64 at `full.js:242`). Drift was certain.

**Rule:** a picture is a request to one graph of nodes. Nodes differ only by what their declaration says (key,
halo, precision, producer per tier). No consumer builds GPU passes of its own.

### 1.2 The stages

Domain: S = sensor domain at a level, P = picture domain at a level. Halo is in pixels of the node's own
level. Cost class: A pointwise < 2 ms/MP on the A15; B light neighbourhood 2–20 ms/MP; C heavy 20–400 ms/MP;
D very heavy (Starfish ≈ 2.2 s per 1 MP window on the A15 with its chosen ways, STATUS "What the slower phone found").

| # | Stage | Dom. | Inputs | Key fields (besides `photo`, `process`) | Halo | Cost | Precision out | Implemented now by → new home |
|---|---|---|---|---|---|---|---|---|
| R1 | Raw corrections: black/white level, hot pixels | S L0 | RAF | decoder version | – (hot pixels mended in the decoder) | in decoder | r16uint mosaic, resident | `engine/raw/src/hot.rs`, `decode-worker.js` → `graph/nodes/raw.js` (uploads; no change to the crate) |
| R2 | Retouch spots (heal/clone/remove, sensor values) | S | mosaic or L1 copy | `retouch` hash (+ upright transform) | read-time: spot radius | A (nearly free off-spot) | as input | `mend.js`, `heal.js`, read in `demosaic.js` and `warp.js` → unchanged, called by R4/G1 |
| R3 | Highlight reconstruction, mosaic (inpaint opposed) | S L0 | mosaic | `highlight.mode` (`opposed`/`off`) | 18 (`oppose.js` `MARGIN`) | B | packed | `oppose.js` → `graph/nodes/scene.js` |
| R4a | Demosaic, classic (Markesteijn green + vkdt red/blue, second look) | S L0 | mosaic | producer `classic2`/`classic1`, R2, R3 | reads resident mosaic directly (no tile halo) | C | packed (rgb unorm16 + clip flags, 8 B/px) | `demosaic.js`, `demosaic-again.js` → producer in `graph/nodes/scene.js` |
| R4b | Starfish (neural joint demosaic + denoise, grain put back) | S L0 | mosaic, noise fit | producer `starfish`, `noise.starfish` dial triple (`noise-fit.js` `dialled`), R2, TTA (export only) | 48 (window context needs 39) | D | packed | `neural.js`, `net-*.js` → producer in `graph/nodes/scene.js`, on 4 × 4 tile blocks |
| R5 | Raw-domain denoise (classic only) | S L0 | R4a tiles + halo | `noise.luma`, `noise.color`, ISO noise table | inside the 48 | C | packed | `denoise.js` (+ `denoise-coarse.js`, off) → `graph/nodes/detail.js` |
| R6 | Capture sharpening (Richardson–Lucy deconvolution) | S L0 | R5 or R4b | `sharpen.amount/radius/detail/masking`, f-number | inside the 48 | C | packed | `deconv.js` → `graph/nodes/detail.js` |
| R7 | CA / fringe | S L0 | as R4 | lens fringe table (auto), `optics.defringe` | 2 | A/B | packed | lateral CA: in `demosaic.js` `lead` / `net-cafix.js`; Defringe now in `finish.js` → moved here (`graph/nodes/detail.js`) |
| L1 | Editing copy (scene at L1) | S L1 | RAF (bin) or R4a tiles (hq) | producer `bin`/`hq`, proxy variant | – | bin: in decoder; hq: C over 40 MP once | packed | `decode-worker.js` binning; `proxy-hq.js` Lanczos → producers in `graph/nodes/proxy.js` |
| L2–4 | Coarser scene levels | S Lk | L(k-1) | parent key | 3 (2× Lanczos-2 in linear) | A | packed | new, `graph/nodes/proxy.js` |
| G1 | Geometry: lens distortion + vignetting, crop, straighten, quarter turns, flips, keystone; spots read at k ≥ 1 | P Lk | scene at Lk (tiles at L0) | `geometry` hash, `optics.profile/distortion/vignetting`, R2 (k ≥ 1) | sensor side: `warp.js` `reach` (+ resampling 3); picture side 0 | B | packed (stored ÷ max gain, `wb.w`) | `warp.js`, `lens.js`, `crop.js` → `graph/nodes/warp.js` |
| A1 | Analysis maps: tone (cells 8), fine (cells 4), haze (dark channel) + air colour | P L1 only | G1 at L1, colour matrix | G1@L1 key, profile+WB matrix key | global (one map per photo) | B | rg16f / r16f textures | `mask.js`, `haze.js` → `graph/nodes/analysis.js` |
| M1 | Mask rasters: brush strokes, AI subject/sky | mask units | doc | strokes hash; AI blob id | – | B (brush lay on CPU) | r8unorm array | `brush.js` → `graph/nodes/masks.js` |
| D1 | **Develop** (fused pointwise): highlight chroma rebuild for flagged pixels → WB gains → camera→ProPhoto → HSM → exposure → dehaze → area relight (Highlights/Shadows via A1) → clarity/texture (via A1) → layers (masks evaluated per pixel, own adjustments) → vignette → colour (`colour()`: tone curve, sat/vib, mixer, grading, looks, profile tone, look table, Chrome; the table holds this as `tabled`) → gamut fit (`fitIn`, per pixel after the table) → output transform (sRGB / P3 numbers) + highlight roll-off → `.cube` → point curves → Luma curve → grain | P Lk | G1, A1, M1, LUT or exact | all pointwise params, LUT key or `exact`, `layers` hash, output space, tier, `aids` | 0 (A1 is a global lookup; grain/vignette anchored to picture coords) | A (table) / A+ (exact, ≈ 3×) | f32 (full/best) or f16 (draft/preview) | `wgsl.js` `main`, `colour`, `finish`, `bake`; `local.js` `LOCAL`; `grade.js` `TOOLS`; `gpu.js` `tables` → `graph/nodes/develop.js` + `graph/wgsl/*.js` |
| D2 | Picture neighbourhood: a layer's Sharpness, fitted sharpening at k ≥ 1 | P Lk | D1 + halo | layer sharpness, `sharpen.*` at k ≥ 1 | 8 | B | as D1 | `finish.js` (mask sharpness), `fit-sharp.js` → `graph/nodes/finish.js` |
| O1 | Encode: dither (8-bit, global-coordinate noise) or to 16-bit codes | P Lk | D2 | `output.depth`, `output.dither` | 0 | A | rgba8unorm or rgba32f→u16 | `wgsl.js` `DITHER`, `finish.js`, `full.js` `halves` → `graph/nodes/output.js` |
| O2 | Export resize (linear-light average), output sharpening, file writers | file | O1 bands | recipe | row lag 1 (`reduce.js` `crisp`) | B on CPU thread | 16-bit → file | `reduce.js`, `files.js`, `export-worker.js` → unchanged, fed by the graph |

**Tone mapping, what stays.** Scene → display is the DCP's own `ProfileToneCurve` applied hue-preserving ("RGB
tone", DNG cubic spline, `gpu.js:40-46`), or the base curve without a profile (`film`, §9.2), with our controls around
it exactly as now: Contrast/Whites/Blacks as one curve before the profile curve (`tones`), Highlights/Shadows
as area relighting by A1 (`relight`), the highlight roll-off in `finish` (`wgsl.js:285-290`), and the point/
Luma curves on the encoded value. Nothing in the tone path changes in this build (goldens hold it). **HDR hook:**
D1 is written so the output transform is the last matrix + roll-off; an `output.hdr` request (stretch) skips the
roll-off and the clamp at 1 and writes `rgba16float` extended-range to a canvas configured
`toneMapping: { mode: 'extended' }`; no other node changes.

**Why ProPhoto and not linear Rec.2020:** the DCP maths (ForwardMatrix to XYZ D50, HSV tables built in ProPhoto
RGB) is specified against ProPhoto; converting into Rec.2020 and back around each table would add two matrices
and rounding per pixel for no gain in gamut (ProPhoto contains Rec.2020's primaries except a sliver of cyan). The
perceptual tools already work in Oklab derived per pixel (`grade.js`), which stays.

### 1.3 The request

```js
/** @typedef {{ x: number, y: number, w: number, h: number }} Rect   // picture pixels at L0 (100 %)
 *  @typedef {0 | 1 | 2 | 3 | 4} Level
 *  @typedef {'draft' | 'preview' | 'full' | 'best'} Tier
 *  @typedef {'view' | 'thumb' | 'look' | 'export' | 'analysis' | 'compare' | 'proof'} Purpose
 *  @typedef {{ space: 'srgb' | 'display-p3' | 'linear-prophoto', depth: 8 | 16 | 32, dither: boolean, hdr?: boolean }} Output
 *  @typedef {{
 *    photo: PhotoGraph,          // from openPhoto(); holds the resident mosaic and the photo's caches
 *    edit: import('../../editor/app/doc/types.js').Edit,   // frozen snapshot (Object.freeze'd by doc); never mutated
 *    region: Rect | 'all',       // picture rectangle at L0; 'all' = the whole picture
 *    level: Level,               // scale of evaluation; region is scaled by 3^-k (L1 = 1/3 …)
 *    tier: Tier,
 *    purpose: Purpose,
 *    output: Output,
 *    aids?: { clip?: boolean, gamut?: 'srgb' | 'display-p3' | null, focus?: boolean },   // view only
 *    produce?: { scene?: 'classic1' | 'classic2' | 'starfish' },   // Diagnostics only (methods compare)
 *    priority?: number,          // higher first; visible viewport 100, upgrade 50, look tiles 20, prefetch 5
 *    signal?: AbortSignal,
 *  }} Request */
```

**Region is a picture rectangle, not a sensor rectangle:** every consumer (screen, file, tile) thinks in what the
picture shows; the sensor rectangles it needs are derived per tile by the geometry node (`warp.js` `reach`).

**One graph, many purposes:**

| Purpose | Level | Tier ladder | Output | Notes |
|---|---|---|---|---|
| Fitted view | `levelFor(onScreenDevicePx)`: smallest level ≥ the photo's size on screen (A15 portrait: L2; landscape or ≥ 1300 device px: L1) | preview → full | screen space (`display-p3` on a P3 screen), 8-bit dither | Analysis maps always from L1 (A1). |
| 100 % and closer | L0 | preview (`classic1`) → full (`classic2`) → best (Starfish), capped by Settings › Zoom quality | screen space, 8-bit | Zoom 34–99 % also L0, scaled by the presenter. |
| Thumbnails (Library 480 px) | L3 | preview | sRGB 8-bit | Kept as JPEG in OPFS `thumb/<id>.jpg` keyed by doc hash. |
| Look tiles / style previews / version tiles | L4 | preview | sRGB 8-bit | `edit` is the alternate edit; nothing global is swapped. |
| Drafts while a finger is down | the view's own level and region | `draft` | as the view | See §1.8: only class-A nodes run; B–D nodes whose key changed reuse their last completed value. |
| Compare pane | as the view | as the view | as the view | Two requests, one per pane; sensor tiles shared when keys match. |
| Export | L0, region `all`, banded | recipe's: `full` (classic) or `best` (Starfish, TTA 1 or 4) | 32 → 16-bit codes, no dither, recipe space | O2 resizes and writes. |
| Analysis | L1 | full | – | A1 maps, histogram/waveform inputs, auto tone/white. |

### 1.4 Levels, tiers and producers

| Node | draft | preview | full | best |
|---|---|---|---|---|
| Scene L0 | (stale reuse) | `classic1` (demosaic, one look) | `classic2` (second look, `demosaic-again.js`) | `starfish` (if Settings allow and the device proved it, `neural.js` `proof`); else `classic2` and the badge says why |
| Scene L1 | `bin` | `bin` | `hq` (40 MP demosaic + Lanczos-3, `proxy-hq.js`), kept in OPFS (`copy-kept.js`) | `hq` |
| Detail R5/R6 at L0 | stale reuse | on | on | R5 skipped for Starfish (it denoised), R6 on |
| Detail at k ≥ 1 | off | D2 fitted sharpening (`fit-sharp.js` fit to R6) | same | same |
| Develop colour | 33-pt table, f16 | 65-pt table, f16 | exact `colour()`, f32 | exact, f32 |

A tier upgrade never changes the edit's meaning: the same doc at `full` is the reference; `preview` and `draft`
are approximations of it, labelled on screen.

### 1.5 Tiles, halos and position independence

**Sensor grid (S L0).** Tile core 240 × 240 (40 pattern periods), anchored at the pattern phase `(px, py)` of
`phaseOf(meta)`: tile (i, j) covers `[px + 240 i, px + 240 (i+1))`. Halo 48 (8 periods). Outside the sensor,
samples are mirrored on the pattern (as Starfish does now). Two caches on this grid:

- **N1 scene tiles**: R3 + R4 output for the core only (8 B/px, 460 KB a tile). Classic makes any union of
  missing tiles as one rectangle (its margins are made once, as `tile-cache.js` `plan` does now). Starfish makes
  aligned 4 × 4 blocks: window input = 960 + 2 × 48 = **1056**, the network's own window size; its output core
  (960) is 16 tiles. The network's 39-pixel context fits inside the 48 halo.
- **N2 detail tiles**: R5 + R6 + R7 over a tile's core, reading N1 for core + 48 (gathered from the 3 × 3 N1
  tiles around it into a 336 × 336 scratch). 48 covers the chained reach of denoise (two 3 × 3 patch steps +
  colour guided filter over cells of 8) and eight R–L rounds at radius 3 (STATUS "Less sensor round an export's
  piece": 36 is exact at the usual radius, 24 within 0.005 level at the strongest).

**Picture grid (P Lk).** Tile core 256 × 256 at each level, anchored at picture (0, 0). Halo 8 (for D2). A
picture tile's pipeline: G1 over core + 8 → D1 over core + 8 → D2 to core → O1. G1 at L0 gathers the N2 tiles its
`reach` covers; at k ≥ 1 it reads the resident scene level directly (L1 is 35 MB).

**Where tiles are cut, and why only there:** between N1 and N2 (both sensor-anchored, upstream is the resident
mosaic: position-independent by construction, measured bit-exact today, `tile-cache.js:2-9`), and between N2
and G1 (geometry is a pure function of picture coordinates). Nowhere else; D1 is pointwise and D2 has its halo.

**The position-independence rules (every node must satisfy them; reviewers check them):**

1. Any cell, block or window inside a node is anchored to the node's global grid origin, never to the rectangle
   it was asked for. (Breaks today: `denoise.js` colour cells and `deconv.js` blocks are rectangle-relative; fixed
   in WP2. Starfish windows are already pattern-anchored.)
2. Random-looking patterns (dither, grain) are hashed from global coordinates at their level (grain at L0
   coordinates scaled for k ≥ 1, as now: "a speck for about 1.5 sensor pixels").
3. A node never reads outside core + declared halo. `graph/verify.js` `seamCheck` proves it per node.
4. Edge handling at the image border is mirroring on the pattern (sensor) or clamp-to-edge (picture), identical
   for a tile and for a whole render.

### 1.6 The cache

**What is cached (GPU unless said):**

| Cache | Unit | Format | Bytes each | Key (hash of) |
|---|---|---|---|---|
| Mosaic | whole sensor | r16uint | 80 MB | photo, decoder version |
| Scene L1 | whole | packed | 35 MB | photo, producer, proxy variant |
| Scene L2–L4 | whole | packed | 9, 2.2, 0.6 MB | parent key |
| N1 | sensor tile | packed | 460 KB | §1.2 R3+R4 fields |
| N2 | sensor tile | packed | 460 KB | N1 key + R5–R7 fields |
| G1 at k ≥ 1 | whole level | packed | 35 MB at L1 | scene key + geometry key + spots |
| A1 | maps | rgba32f, two a map (tone, haze: cells of 8; fine: 4) | ≈ 13 MB at L1 (X-E5) | G1@L1 + colour-matrix key |
| LUT | table | rgba16f 3D | 2.2 MB (65) / 0.3 MB (33) | colour key (§2.3 colour group) |
| M1 | layer raster | r8unorm array | 2.8 MB a brush layer (2048 long side) | strokes hash / AI blob id |
| Picture tiles | P tile at Lk | rgba8 (screen) | 256 KB | develop key + D2 + output |
| OPFS: hq copy | `copy/<id>.bin` | packed | 35 MB | producer `hq` + proxy variant (`copy-kept.js` `V`) |
| OPFS: thumb / kept view | JPEG | – | 60–100 KB | doc hash of the current variant |

**Keys.** `graph/keys.js` hashes a canonical JSON (sorted keys, numbers as shortest round-trip, `undefined`
dropped) with FNV-1a 64 to 16 hex characters. Each node declares `keyFields(edit, ctx) → object`; a node's key is
`hash({ node, variant, process, fields, parents: [parentKeys] })`. The build label is **not** in GPU keys (they die
with the page); OPFS entries carry the producer's variant id so a changed producer misses.

**Budget.** `graph/budget.js` divides `gpu-memory.js` `memory.budget` (480 MB on 4 GB, 999 MB on 8 GB, lowered
after an out-of-memory and remembered) into fixed and pooled parts:

| Part | 4 GB phone | 8 GB phone |
|---|---|---|
| Resident: mosaic 80, L1 scene 35, G1@L1 35, LUTs 3, A1 13, M1 ≤ 22 (unpinned wholes evicted to stay within it) | 177 MB | 280 MB |
| Starfish working set (only while it runs) | 210 MB | 210 MB |
| N1 pool | 40 MB (87 tiles) | 130 MB |
| N2 pool | 26 MB (59 tiles) | 80 MB |
| Picture tile pool | 12 MB (48 tiles) | 16 MB |
| Job scratch (gathers, a Starfish block's output, a view made as one piece) | 12 MB | 184 MB |

**A view is one piece (2026-12-04).** A viewport's layer is made by each node above the caches running once over the
whole visible rectangle (`evaluate`'s `whole`, what the seam checks compare every cut with: the same pixels), a fused
input handed over without a copy; 14 submissions for a fitted view where 256 px cells took 256 to 320. Where scratch
has no room for it the layer is made cell by cell as before. The ladder starts at the highest step whose inputs the
caches hold (a view keeps no tiles of its own).

**Starfish part by part, kept and made ahead (2026-12-04).** P1 has one exception: Starfish over the full picture of the
same view and edit comes up part by part (`present.js` `PART`: cells of 512 pixels from the middle out, over a copy of the
full layer), since both are the same picture and a view's blocks took 4 to 14 s whole on the phone. The network's blocks
are kept on the phone (`nodes/scene.js` `keepBlocks`, `nodes/block-store.js`: the origin's private files, 640 MB at most,
oldest out first; never an Ultra export's), so a later view, another day's and the export read them back instead of
making them (33.8 s made, 0.7 s read back on a software GPU, the same pixels: `lab-graph-sensor-browser`). Once a 100 %
view is whole at Starfish, the blocks 640 pixels around it are made with nothing shown (`ahead`), ended by any newer view,
draft or finger on the photo. And once a photo's first picture is up, the viewer makes a small piece at each step
(`graph-draw.js` `warmUp`) so the GPU's programs are ready before the first drag, the first 100 % view and the first block.

**Straight to Starfish (2026-12-05).** Where a picture already covers a new 100 % view (the fitted one after a double tap, a
slider's draft) and Starfish is wanted and to be had (an X-Trans photo, the Method not Classic, not gentler after a reset, a
canvas that takes parts), no standard layer is made first: Starfish's parts come up from the middle out over that picture
spread to 100 % (`present-spread.js`, nearest, as the canvas's scale showed it). Starfish not to be had (its memory, its
network) makes the standard full layer, the badge saying why. Without Starfish, no preview at 100 % under such a picture: the
full layer is the first, so a settle makes the scene once, not twice. The blocks stay the fixed 960 ones on the sensor grid:
a window made where the screen is differs from the block at about 0.1 % of its pixels by one code of 65535
(`tests/lab-graph-starfish-window-browser.test.mjs`, f32 on a software GPU), and the seam rule is bit for bit.

The 8 GB column and its 900 MB budget are from 2026-12-04: the owner's Galaxy A35 reported the 720 MB row's resident (177) and scratch (20) both full, a 34 MB whole (the better copy at L1) refused, and the photo sent to the classic pipeline twice in half an hour. A budget an out-of-memory lowered is now remembered for a day, not for ever.
| Headroom (browser compositor, canvas) | rest | rest |

A 100 % viewport on the A15 (≈ 1080 × 1300 device px) needs ≈ 6 × 7 N2 tiles plus a ring of N1: it fits, with a
pan's worth to spare. Scratch was 8 MB on the 4 GB row until 2026-12-02, when a keystoned 100 % view was measured at
7.5 MB of it; the owner's ruling moved 4 MB from N2 to scratch (12 MB). Every texture a node keeps beside its store (M1's
brush layers, A1's maps: `job.keep(value, destroy, bytes)`) is counted under 'resident' with it, so the ledger's peak is
what the graph really holds. Pools are slot arrays in one storage buffer each (≤ 128 MB, Mali's binding limit).

**Eviction.** Each pool is LRU within three classes: **pinned** (tiles of a viewport being presented or an export
band being made; never evicted), **warm** (recently presented; evicted last), **cold** (prefetch, other levels).
Before Starfish runs, the scheduler asks `budget.reserve(210 MB)`, which shrinks warm/cold pools first; if pinned
tiles alone exceed it, the request downgrades to `full` and the badge says "Starfish: not enough memory now".
The residents are LRU too, with one exception (2026-12-05): a whole made `held` (a node's `held`: the open photo's mosaic,
`raw`, and its L1 copy, `proxy` at level 1) goes only once every other unpinned whole is gone and the room is still short,
and only while it is the latest made at its place; another part's request (a reservation, a pool's chunk) asks the pools and
scratch before the residents (`budget.shrink`). Closing the photo (`drop`) frees them as before. On the synthetic photo
under a 30 MB budget (`tests/lab-graph-held.test.mjs`) this took the mosaic's and copy's rebuilds from 3 and 6 to none.
The budget's `refusedBy` counts every refused `take`, also a first try that an eviction then satisfied (a pool at its cap
reusing a slot), so it is a measure of pressure, not of failures; `refusedMost` keeps the most bytes a part was refused at once.

**Device loss** (`th-gpu-lost`): every GPU cache is invalid at once (a generation counter in `cache.js`); in-flight
requests reject with `DeviceLost`; the graph makes a new device (`gpu()` already does), re-uploads the mosaic and
L1 (from OPFS when kept), applies `gentle.js` levels (smaller Starfish pieces after a reset), and re-issues the
visible requests at `preview` first. The doc is untouched (it is in memory and saved). `editor/app/reset.js`
keeps only the "reopen" orchestration and the copy for the owner.

### 1.7 The scheduler

`graph/schedule.js`: one queue per device. A job is one GPU submission of ≈ 12 ms (the existing pacing:
demosaic a pass at a time, R–L a round at a time, Starfish a few output blocks at a time, `net-pace.js`). Jobs
belong to a request; a request carries a **generation** (the viewport's or the export's); a newer generation of
the same owner cancels the older at the next job boundary. Order: priority, then pinned before prefetch. While a
finger is down (`pace.js` `fingers()`), only `draft` jobs and jobs under 4 ms run; others wait (`engine/busy.js`
semantics kept). Export jobs run at priority 60 and yield to the visible viewport.

### 1.8 Presentation

`graph/present.js` owns every canvas the photo appears in (fitted, 100 %, compare panes). Rules:

- **P1 Complete or not at all.** A viewport layer is the set of picture tiles covering it at one
  `(level, tier, developKey)`. It is drawn only when every tile is ready; until then the previous complete layer
  stays (scaled by the presenter if the zoom changed). Never a mosaic of stages, never a half-drawn view.
- **P2 Whole-viewport upgrades** preview → full → best, each swapped whole with a 120 ms opacity cross-fade
  (none under reduced motion). The **stage badge** (top-right of the photo, beside the zoom percentage) names what
  is on screen: `Draft`, `Preview`, `Full`, `Starfish`, and a beating red dot with the next stage's name while it
  is made ("Making Starfish…"). The owner can pin the ladder's top in Settings › Rendering › Zoom quality.
- **P3 Drafts.** While a finger works a control: request `tier: 'draft'` for the current viewport at most once a
  display frame (`pace.js`). Class-A nodes run (D1 with the 33-point table, O1); a B/C/D node whose key changed
  uses its last completed output (stale) and the badge reads `Draft`. On lift, the viewport climbs the ladder
  again from `preview`. At 100 % a tone/colour drag therefore stays sharp (sensor tiles do not change);
  a Noise or Sharpening drag shows its effect on lift.
- **P4 Geometry while it moves** (crop drag, straighten): the presenter transforms the last complete layer (CSS
  transform, as `CropPlate.js` previews now) and requests the new geometry on rest.
- **P5 One photo element.** The fitted and zoomed layers live in one viewer element that persists across tools,
  modes and the Library → Editor transition (it is never re-mounted; `zoom.js`'s "one photo layer" idea, kept).

### 1.9 Precision and Mali constraints

| Data | Format | Why |
|---|---|---|
| Mosaic | r16uint | the sensor's 14 bits |
| Scene, N1, N2, G1 | packed: rgb unorm16 + 3 clip-flag bits in 2 × u32 | 8 B/px; 16 bits linear is ≥ the sensor's precision; today's form, so R4/R5/R6/G1 kernels are unchanged |
| Develop D1/D2 | f32 words at preview/full/best; half floats at draft (two words a pixel, `pack2x16float`: `develop.js` `halfOf`, `graph/wgsl/frame.js` DEVELOP16/FINISH16/OUTPUT16, 2026-12-03) | I1 needs one precision on screen and in files (drafts are never cached, compared or exported); f16 holds the encoded 0..1 values to 1/8 of an output level, under the dither |
| LUT | rgba16float 3D, square-root shaped (`wgsl.js` `moved`) | as now |
| Screen out | rgba8unorm, dithered | canvas |
| Export out | f32 → u16 codes (`full.js` `halves`) | 16-bit TIFF/PNG keep 65 536 levels |
| Starfish internals | f16 where `shader-f16` (the phones), f32 else | as now; proved per device (`neural.js` `PROOF`) |

**Mali rules every kernel follows** (from STATUS's traps): no array or vector indexed by a runtime value inside a
hot loop (spills; the A35 reset on `proxy-hq.js`'s first shader); no workgroup-memory staging of inputs (no gain
on Mali, `net-ways.js` "read in place" is 2.4× faster); one submission ≤ ~16 ms of GPU time; ≤ 8 storage buffers
per stage (the WebGPU default Mali reports), so layer data goes in **one** storage buffer, not uniforms;
`rgba32float` is not filterable: kernels use `textureLoad`, never a sampler, on it; `r8unorm` is not a storage
format: brush rasters are written by `queue.writeTexture` from the CPU (as `brush.js` does).

### 1.10 Invariants and how they are tested

| # | Invariant | Test (where) |
|---|---|---|
| I1 | **100 % view == export of that region.** For any edit and region, D1+D2 output of the view at tier T equals the export's at tier T, bit for bit in f32; after encoding, the 8-bit view is within 1 level of the 16-bit export quantized to 8 bits. Export-only steps (resize, output sharpening, recipe colour space) are outside the invariant and shown only by soft proof. | `graph/verify.js` `viewEqualsExport(photo, edit, rect, tier)`; CI in `tests/lab-graph-invariants-browser.test.mjs` on the known photo and two goldens; the phone's self-test page calls the same function (owner of the page: truth-harness colleague). |
| I2 | **Tile == whole.** A region made as tiles equals the same region made as one rectangle, bit for bit, for every node, at every level. | `verify.js` `seamCheck(node, rect)`; plus the truth harness's seam metric on 100 % renders of real RAFs (no step at tile borders ≥ 0.5 level). |
| I3 | **Thumbnail ≈ fitted ≈ downsampled export** within mean ΔE2000 1.0 (tiers differ by the table). | `verify.js` `levelsAgree`; truth contact sheets. |
| I4 | **Process stability.** A doc of process p renders, on every later build, within mean ΔE2000 0.3 / max 2.0 of its golden. | truth harness goldens per process (one process today: `scripts/truth/gate.json`, `golden-xe5-8509.json`; 20290b67 is the release the gate was measured against, not a process). |
| I5 | **Determinism.** Two renders of the same request are identical (dither and grain hashed, no atomics in reductions that feed pixels). | `verify.js` `twice`. |

### 1.11 The JS API

New folder `frontend/lab/engine/graph/` (no file over 499 lines; WGSL text lives in `graph/wgsl/*.js`).

```js
// graph/index.js — the façade every consumer imports
/** Opens a photo's graph: decodes (or reuses the kept L1 copy), uploads, starts warm-up compiles.
 * @param {{ id: string, raw: () => Promise<ArrayBuffer | File>, kind: 'raf' | 'jpeg' | 'stack',
 *   kept?: { l1?: Uint16Array, meta?: object } }} source @returns {Promise<PhotoGraph>} */
export async function openPhoto(source) {}
/** @typedef {{
 *   id: string, meta: PhotoMeta,                         // what the decoder said (size, wb, iso, lens, phase…)
 *   size(edit: Edit, level?: Level): [number, number],  // picture size under an edit's geometry
 *   ready: { l1: Promise<void>, mosaic: Promise<void>, hq: Promise<void> },
 *   render(req: Request): Promise<Result>,              // one request, resolves when complete at req.tier
 *   viewport(canvas: HTMLCanvasElement, opts?: { onStage?: (s: StageInfo) => void }): Viewport,
 *   analyse(edit: Edit, what: 'histogram' | 'waveform' | 'autoTone' | 'autoWhite' | 'level'): Promise<any>,
 *   sample(edit: Edit, at: { u: number, v: number }, what: 'white' | 'tone' | 'color'): Promise<any>,  // eyedroppers, range masks
 *   toMask(edit: Edit, u: number, v: number): [number, number], fromMask(edit: Edit, x: number, y: number): [number, number],
 *   healSource(edit: Edit, spot: Spot, wide?: boolean): { sx: number, sy: number },
 *   close(): void,
 * }} PhotoGraph */
/** @typedef {{ pixels?: ImageData | Uint16Array, rect: Rect, level: Level, tier: Tier, stage: string, key: string, ms: number }} Result */

// graph/present.js
/** @typedef {{
 *   show(edit: Edit, view: { zoom: number, cx: number, cy: number }, tierCap: Tier): void,  // what to show; cheap, call per frame
 *   draft(on: boolean): void,           // a finger works a control (pace.js)
 *   moving(on: boolean): void,          // a finger moves the photo: nothing is requested, the layer is transformed
 *   stage(): StageInfo,                 // { shown: Tier, making: Tier | null, why?: string }
 *   readback(): Promise<ImageData>,     // tests and the clipping overlay
 *   dispose(): void,
 * }} Viewport */

// graph/node.js — how a stage is declared (WP2, WP3 register theirs)
/** @typedef {{
 *   id: string,                      // 'scene.l0', 'detail.l0', 'proxy.l1', 'warp', 'analysis', 'masks', 'develop', 'finish', 'output'
 *   domain: 'sensor' | 'picture' | 'whole' | 'mask',
 *   halo: number,                    // pixels at the node's level
 *   cost: 'A' | 'B' | 'C' | 'D',
 *   parents(req: Request): string[],
 *   keyFields(edit: Edit, ctx: Ctx): object,
 *   producer?(tier: Tier, ctx: Ctx): string,            // e.g. 'classic2'
 *   variant(process: number): string,                   // from graph/process.js manifest
 *   plan(rect: Rect, ctx: Ctx): Job[],                  // ≈ 12 ms GPU jobs
 *   bytes(rect: Rect): number,                          // for budget.reserve
 * }} NodeDef */
export function registerNode(def) {}

// graph/keys.js
export function hashOf(value) {}            // canonical JSON → FNV-1a 64, 16 hex chars
export function nodeKey(node, variant, process, fields, parents) {}

// graph/grid.js
export const SENSOR_TILE = 240, SENSOR_HALO = 48, PICTURE_TILE = 256, PICTURE_HALO = 8, STARFISH_BLOCK = 4;
export function sensorTiles(rect, phase) {}   // → [{ i, j, x, y }] covering rect
export function pictureTiles(rect, level) {}
export function levelFor(devicePx, pictureSize) {}

// graph/cache.js
export function pool(device, name, slotBytes, budgetBytes) {}  // → { get(key), put(key, fill), pin(keys), unpin(keys), clear(), stats }

// graph/budget.js
export function plan() {}                  // → parts in bytes (table above) from gpu-memory.js
export function reserve(bytes, why) {}     // → Promise<release()>; evicts warm/cold

// graph/schedule.js
export function submit(job, { owner, generation, priority }) {}
export function cancel(owner, belowGeneration) {}

// graph/process.js
export const LATEST = 2;
export const PROCESSES = { 1: {...}, 2: {...} };   // stage → variant id (§2.3)
export function variantOf(stage, process) {}

// graph/params.js (WP3) — the edit → the develop kernel's storage buffer (replaces gpu.js render's f.set offsets)
export function developParams(edit, ctx, req) {}   // → { buffer: ArrayBuffer, flags: number, lutKey: string }
export function colourKey(edit, ctx) {}

// graph/verify.js (WP1) — called by tests and by the self-test page
export async function seamCheck(photo, nodeId, rect) {}
export async function viewEqualsExport(photo, edit, rect, tier) {}
export async function levelsAgree(photo, edit) {}
export async function twice(photo, req) {}

// graph/export.js (WP4) — the export driver on the graph
/** @param {PhotoGraph} photo @param {Edit} edit @param {import('../export.js').Job[]} jobs
 * @param {{ tier: 'full' | 'best', tta: 1 | 4, space: 'srgb' | 'display-p3', signal?: AbortSignal,
 *   keep?: import('../export.js').Keep, progress?: (f: number) => void, clock?: object }} how */
export async function exportPhoto(photo, edit, jobs, how) {}
```

**Export memory plan.** `graph/export.js` plans picture bands of 256 rows; for Starfish it orders bands so each
row of Starfish blocks (960 sensor rows) is made once and released when the last band whose `reach` needs it is
done (reference counts per N1 tile). If the plan exceeds the pool, it splits the picture into column strips
(correct by I2, a few windows made twice at strip seams). Bands already written survive a stop (`export-kept.js`,
kept).

### 1.12 Migration onto the graph, step by step (no flag day)

Each step switches one consumer and **deletes the old path in the same pull request**; each is gated by the
truth harness's goldens (from 20290b67) plus the invariant tests that exist by then.

| Step | Switch | Delete in the same PR | Gate |
|---|---|---|---|
| G0 | Graph core (keys, grid, cache, budget, schedule, verify) with fake nodes | – | unit tests; `seamCheck` on a synthetic node |
| G1 | `graph/params.js` extracted from `gpu.js` `render` (pure refactor; `gpu.js` calls it) | `gpu.js` inline `f.set` offsets | fitted render bit-identical to before on the known photo and goldens (`tests/lab-engine-pictures-browser.test.mjs` unchanged) |
| G2 | Thumbnails, look tiles, version tiles via `photo.render({ purpose: 'thumb' | 'look', level: 3 | 4 })` | `gpu.js` `thumbW` path and `tLut`, `session.js` `unseen`/`picture`, `editor/app/tiles.js` internals | a look tile wears its own look (two looks, test); thumbnails not black on small and portrait photos (`lab-engine-fix-thumbs-browser`); I3 |
| G3 | Fitted view via `viewport()` (levels L1/L2, tiers draft/preview/full) | `gpu.js` canvas/present path, `session.js` `draw/now/paint`, draft branches | fitted goldens mean ≤ 0.5 level; drag test (`lab-editor-smooth-drag-browser`) no regression |
| G4 | 100 % via sensor tiles (240/48) and picture tiles | `tile-cache.js`, `full.js` screen `view`, `zoom-tiles.js`, `zoom.js` live/still canvases | I2 bit-exact on every node; sharpness ≥ golden; no seam on the truth seam metric |
| G5 | Starfish as the `best` producer on 4 × 4 blocks | `zoom-fine.js` | Starfish 100 % golden (f32 on CI), I2 for Starfish; phone: self-test proof |
| G6 | Export via `graph/export.js` | `full.js` deep path, `export.js` `develop`'s own view | I1 on goldens; exported files' goldens (mean ΔE ≤ 0.3); resume-after-stop test (`lab-editor-export-board-browser`) |
| G7 | L1 `hq` producer in the graph; OPFS copy keyed by producer | `proxy-hq.js` writing `e.gpu.src`, `gpu.js` `refresh` | fitted golden at tier full; reopen test (`tests/harness/reopen-raf-browser`) |
| G8 | Compare mode and survey on the graph | `editor/compare/**` page | compare at 100 % pans in sync (new test) |
| G9 | `full.js` and the rest of `gpu.js` gone; `gpu.js` becomes `graph/device.js` (device + pipelines) | `full.js`, `gpu.js` | full suite; goldens |

The zoom colleague's interim fix (tile cache off the screen path) is superseded at G4; nothing waits on it beyond
file ownership.

---

## 2. The edit document

### 2.1 Principles

- One **PhotoDoc** per photo holds its **variants**; each variant holds an **Edit**, its snapshots and a
  history id. The Edit is plain JSON, frozen when handed to the graph.
- Values keep today's display units (EV, K, −100..100, 0..150 %): **migration renames, never rescales**, so no
  saved photo changes by being migrated.
- Every control is declared once (`doc/controls.js`): path, range, default, unit, group, locality, XMP name.
  The UI, reset, copy/paste groups, styles, XMP mapping and the process manifest read that table.

### 2.2 The schema

```js
/** The stored document of one photo. IndexedDB 'th-editor' store 'docs', key = photo id. */
/** @typedef {{
 *   schema: 1,
 *   photo: string,
 *   current: string,                 // variant id
 *   variants: Variant[],             // 1..32
 *   modified: number,                // ms epoch
 *   legacy?: { from: 'edits-v2' | 'edits-v1', hash: string },   // the legacy record it came from (kept, never deleted)
 * }} PhotoDoc */
/** @typedef {{
 *   id: string,                      // 'v1', 'v2'… unique within the photo
 *   name: string,                    // 'Main', 'Black and white'…
 *   created: number, modified: number,
 *   origin: 'import' | 'copy' | 'legacy-version' | 'paste',
 *   edit: Edit,
 *   snapshots: { id: string, name: string, created: number, edit: Edit }[],   // ≤ 50, named states (LR "Snapshots")
 *   rating?: number,                 // per variant (C1); the photo's own rating stays on the photo record
 * }} Variant */
/** @typedef {{
 *   process: { v: number,            // engine process version (§2.3); every edit is LATEST (§2.3)
 *              compat?: { push?: 'raf' | 'dr', tintRelative?: boolean } },   // legacy quirks kept for this photo only
 *   start?: { values: Record<string, number>, noise: number },   // what Reset returns to (camera/lens start, ISO noise start)
 *   wb: { mode: 'shot' | 'auto' | 'custom' | 'daylight' | 'cloudy' | 'shade' | 'tungsten' | 'fluorescent' | 'flash', temp: number, tint: number },
 *   light: { exposure: number, contrast: number, highlights: number, shadows: number, whites: number, blacks: number },
 *   presence: { texture: number, clarity: number, dehaze: number, vibrance: number, saturation: number },
 *   curves: null | { rgb?: Pts, r?: Pts, g?: Pts, b?: Pts, luma?: Pts },        // Pts = [x, y][] in 0..1, monotone cubic
 *   levels: null | { black: number, white: number, gamma: number, outBlack: number, outWhite: number },   // per 'rgb' only
 *   color: {
 *     chrome: number, chromeBlue: number,
 *     mixer: Record<'red'|'orange'|'yellow'|'green'|'aqua'|'blue'|'purple'|'magenta', { h: number, s: number, l: number }>,
 *     ranges: ColorRange[],           // advanced colour editor, ≤ 8 (new)
 *     skin: null | { hue: number, sat: number, lum: number, uniformity: { hue: number, sat: number, lum: number }, pick: [number, number] },   // new
 *     grading: { shadows: HSL, midtones: HSL, highlights: HSL, global: HSL, blending: number, balance: number },   // HSL = { h: 0..360, s: 0..100, l: −100..100 }
 *     balance3?: null,                // reserved: 3-way balance is `grading` (one tool, two views)
 *   },
 *   detail: {
 *     sharpen: { amount: number, radius: number, detail: number, masking: number },   // masking new, default 0
 *     noise: { luma: number, color: number, method: 'auto' | 'classic' | 'starfish', starfish: number },   // starfish: strength (= today's Noise dial when Starfish runs)
 *   },
 *   optics: { profile: boolean, distortion: number, vignetting: number, ca: boolean, defringe: { amount: number, purpleHue: [number, number], greenAmount: number, greenHue: [number, number] } },
 *   geometry: Crop,                   // engine/crop.js Crop, unchanged (quarter, flips, angle, vertical, horizontal, scale, rect, aspect, portrait)
 *   effects: { vignette: { amount: number, midpoint: number, roundness: number, feather: number, highlights: number }, grain: { amount: number, size: number, roughness: number } },
 *   look: { profile: string, amount: number, lut: null | { id: string, amount: number } },   // profile id ('' = as shot), DCP RGB-table amount 0..150, a .cube look
 *   layers: Layer[],                  // ≤ 16, bottom first
 *   retouch: Spot[],                  // ≤ 32: engine/heal.js Spot, unchanged
 *   styles: { id: string, name: string, at: number }[],   // provenance only: what was applied, in order
 * }} Edit */
/** @typedef {{
 *   id: string, name: string, on: boolean, opacity: number,   // 0..100
 *   mask: { items: MaskItem[], invert: boolean, feather: number, density: number },   // feather/density apply to the combined mask
 *   adjust: Partial<LocalAdjust>,
 * }} Layer */
/** @typedef {{
 *   id: string, op: 'add' | 'subtract' | 'intersect', invert: boolean, amount: number,
 *   kind: 'all' | 'brush' | 'linear' | 'radial' | 'luma' | 'color' | 'subject' | 'sky',
 *   a?: number[],                    // linear: x0,y0,x1,y1 · radial: cx,cy,rx,ry,angle (mask units)
 *   feather?: number, range?: number, pick?: number[],   // range masks: as engine/local.js today
 *   strokes?: Stroke[],              // engine/brush.js Stroke, unchanged
 *   raster?: { blob: string, model: string, w: number, h: number },   // AI: frozen result in OPFS masks/<photo>/<blob>.png
 * }} MaskItem */
/** Per-layer adjustments (all default 0; display units as the global ones):
 * @typedef {{ exposure: number, contrast: number, highlights: number, shadows: number, whites: number, blacks: number,
 *   temp: number, tint: number, saturation: number, vibrance: number, hue: number,
 *   clarity: number, texture: number, dehaze: number, sharpness: number, noise: number,
 *   grade: { h: number, s: number } }} LocalAdjust */
/** @typedef {{ id: string, center: [number, number],   // Oklab a, b picked
 *   width: number, smooth: number, h: number, s: number, l: number }} ColorRange */
```

Defaults are `doc/schema.js` `emptyEdit(kind)`: today's `ZERO` (`values.js:8`) mapped by §2.6, with `STILL` for
JPEGs, `wb.mode 'shot'`, `look.profile ''` (resolved at open by Settings › Defaults › Starting look), `layers []`,
`retouch []`, `process.v = LATEST`.

**Locally available controls** (Layer `adjust`): everything in `LocalAdjust`. Today's per-mask set is exposure,
contrast, highlights, shadows, whites, blacks, temp, tint, saturation, hue, clarity, texture, dehaze, sharpness
(`local.js:72-87`); this build adds vibrance, a one-wheel colour grade and **noise** (layer noise runs in R5 at
L0 as a per-pixel strength map; at k ≥ 1 it is ignored, labelled "shows at 100 %").

Limits: 16 layers, 8 items a layer, 64 items in all, 8 brush rasters, 8 AI rasters. Layer data is one storage
buffer (§1.9), so the 3632-byte uniform block's mask rows (`wgsl.js:9`, 8 × 7 rows) are retired.

### 2.3 Process versions

`process.v` names the engine behaviour the edit is rendered with. `graph/process.js`:

```js
export const PROCESSES = {
  3: { label: '2 Dec 2026', localWb: 'camera-v2', develop: 'd3', demosaic: 'm2', denoise: 'n2', sharpen: 'rl2', proxy: 'hq1', grain: 'g1' },
};
export const LATEST = 3;
```

**One process (2026-12-02).** The owner ruled that older edits need not keep their looks: process 3 (§9.2) is the
only rendering, and processes 1 and 2 (localWb stops-v1, develop d2, denoise n1, sharpen rl1) are gone from the
engine, with the shader's `v3()` branches and the block's flag. An edit stored under an older number is moved up
when it is read (`app/doc/process.js` `toLatest`, from `schema.js` `validateEdit`, `history.js` `sound` and
`migrate.js` `fromLegacy`): every value kept, and each control process 3 rescaled set to the number that renders
nearest what it did (Contrast, Sharpening Radius, the mixer's Hue and Luminance, grading's Saturation; Starfish's
own strength set to Luminance, Masking to none, as the earlier releases rendered them). A history's `set` ops made while its
edit was older are rescaled the same way. Process 1's masks' Temp/Tint (stops-v1) have no equivalent and render the
camera-v2 way. The Info panel's process row, its update offer, the copy group and Settings › Defaults › Process
are gone.

The mechanism stays for a later process:

- **What is versioned:** any stage whose output an edit's appearance depends on: demosaic, Starfish weights,
  denoise, deconvolution, highlight rebuild, develop maths (tone, colour, local adjustments, grading, Chrome),
  grain, vignette, lens model, L1 producer. Not versioned: presentation, drafts, scheduling, UI.
- **How a variant is kept:** a variant is an implementation a node carries under its id (`NodeDef.variants`); a
  process is a row of variant ids, and the id is part of the node's key. A node missing a variant its stage names
  is refused at registration (`checkVariants`).
- **When a change is a new process:** if it moves any golden by more than mean ΔE2000 0.3 or max 2.0 (truth
  harness). Smaller is a conformance fix in place (e.g. anchoring denoise cells globally, §1.5).
- **Retiring a variant:** by a migration that rewrites affected docs' parameters to their nearest under the newer
  process (as 2026-12-02 did).

### 2.4 History, snapshots, variants

**History is an operation log per variant** (IndexedDB store `history`, key `${photo}/${variant}`):

```js
/** @typedef {
 *   { k: 'set', p: string, v: any, was: any }                                // a control: p = 'light.exposure', 'layers.L3.adjust.temp'
 * | { k: 'layer.add', layer: Layer, at: number } | { k: 'layer.remove', id: string, was: Layer, at: number }
 * | { k: 'layer.move', id: string, from: number, to: number }
 * | { k: 'item.add', layer: string, item: MaskItem } | { k: 'item.remove', layer: string, id: string, was: MaskItem }
 * | { k: 'stroke', layer: string, item: string, stroke: Stroke }               // inverse: drop stroke by id
 * | { k: 'spot.add', spot: Spot } | { k: 'spot.remove', i: number, was: Spot }
 * | { k: 'replace', edit: Edit, was: Edit }                                    // paste, style, reset all, variant switch-in, migrate, process update
 * } OpBody */
/** @typedef {OpBody & { t: number, g?: string, label: string }} Op   // t ms epoch; g gesture id; label 'Exposure +0.80' */
/** @typedef {{ ops: Op[], at: number, base: Edit, checkpoints: Record<number, Edit> }} History */
```

- **Coalescing:** a `set` on the same `p` merges into the previous op (keeping its `was`) when it has the same
  gesture id `g`, or arrives within 1500 ms with no other op between (today's `PAUSE`, `past.js:10`). A
  drag is one op.
- **Undo/redo:** move `at`; apply the inverse of `ops[at]`. A new op after undo truncates the redo tail (as now).
- **Length:** 1000 ops kept; older ops fold into `base`. A checkpoint (whole Edit) every 100 ops, so `goto(i)`
  replays ≤ 99 ops. History is written on idle and on `pagehide`, separately from the doc (the doc save is small).
- **The History list** in the UI shows ops by label with relative time; tapping one is `goto(i)`.
- **Snapshots** are named whole Edits of a variant ("Before grading"); applying one is a `replace` op.
- **Variants** (virtual copies) are siblings: "New variant" copies the current Edit (origin `copy`), each has
  its own history; the Library tile shows a small count; Export and batch actions can take "all variants".
  Today's **versions become variants** (§2.6).

### 2.5 Storage

**Two IndexedDB databases** (opened only by `app/db.js`):

- **`th-editor`, version 1, exactly as the release before made it.** `photos` (`id`: the photo records, still written by
  `app/store.js`) and `edits` (the legacy edit records: read to migrate, **never changed or deleted**; deleting the owner's
  data needs their word, AGENTS.md). It is never upgraded, so an older release opens it as it always did. A photo's record
  also carries `ar`, its tile's width over its height (`app/tile-shape.js`; written with the tile, read back from it for
  older records by `ui/library/meta.js` `shapes`), which the grid lays rows out by; a release that does not know it passes it by.
- **`th-editor-doc`, version 1, what is new.** An older release never opens it.

| Store (in `th-editor-doc`) | Key | Holds |
|---|---|---|
| `docs` | photo id | `PhotoDoc` without histories |
| `history` | `photo/variant` | `History` |
| `collections` | `id` | `{ id, name, kind: 'manual' | 'smart', ids?: string[], rule?: Filter, created }` |
| `styles` | `id` | `Style` (§2.8) |
| `settings` | key | value (§5) |
| `unreadable` | `photo/at` | a stored document that could not be read, copied here before anything was written over it: `{ photo, at, hash, errors, doc }` |

A document made by a newer schema than the build knows is never written over: the photo opens read-only, its changes kept
in memory, with a note. A document that cannot be read is copied to `unreadable` first, then made again from its legacy
record. A document and its histories are written in one transaction.

OPFS (unchanged folders `raw/ jpg/ thumb/ view/ grid/ copy/`) gains `masks/<photo>/<blob>.png` (AI rasters).
Looks' binary tables stay in `th-looks` (`app/looks.js`).

### 2.6 Migration from today's records

Today's record (`session.js:354` `record`) is a flat object: every value of `ZERO` by name, then `noise0`,
`start0?`, `wb`, `profile`, `geo`, `curve`, `cube`, `masks`, `spots`, `v: 2`, `push`, and `past.dump`'s
`steps`, `at`, `versions` (`past.js:44`). `doc/migrate.js` `fromLegacy(record, kind) → { doc, history }`:

| Legacy | New | Rule |
|---|---|---|
| (absent `v`) and `wb === 'Custom'` | `process.compat.tintRelative = true` | Tint was stored relative to the shot's tint (`session.js:174`); the session resolves it at the first open (adds the shot tint) as a `replace` op labelled "Updated white balance", then drops the flag |
| `push` truthy, or no `steps` / one step | `process.compat.push = 'raf'` | the RAF's raw exposure bias is used |
| `push` falsy and `steps.length > 1` | `process.compat.push = 'dr'` | brightness from the DR setting alone, as edited (`session.js:95`) |
| `noise0` | `start.noise` | Reset returns Noise there |
| `start0` | `start.values` | camera/lens start (`starts.js`) |
| `wb` 'As shot' / 'Auto' / 'Custom' / preset | `wb.mode` 'shot' / 'auto' / 'custom' / lower-case preset | `Temp` → `wb.temp`, `Tint` → `wb.tint` |
| `Exposure, Contrast, Highlights, Shadows, Whites, Blacks` | `light.*` | same numbers |
| `Texture, Clarity, Dehaze, Vibrance, Saturation` | `presence.*` | |
| `Chrome`, `Chrome Blue` | `color.chrome`, `color.chromeBlue` | |
| `Mix <Colour> Hue|Sat|Lum` (`grade.js:6,11`) | `color.mixer.<colour>.h|s|l` | colour names lower-case |
| `Grade <Zone> Hue|Sat|Lum`, `Blending`, `Balance` | `color.grading.<zone>.h|s|l`, `.blending`, `.balance` | |
| `curve` `{ RGB, Luma, R, G, B }` | `curves.{ rgb, luma, r, g, b }` | null stays null |
| `Sharpening, Radius, Detail` | `detail.sharpen.amount, radius, detail`; `masking: 0` | |
| `Noise` | `detail.noise.luma` and `detail.noise.starfish` (same value: the one dial served both, STATUS "The network") | `method: 'auto'` |
| `Color noise` | `detail.noise.color` | |
| `Distortion, Vignetting, Defringe` | `optics.distortion, .vignetting, .defringe.amount`; `profile: true`, `ca: true`, hue ranges at defaults matching `finish.js` | |
| `Vignette`, `Grain`, `Grain size` | `effects.vignette.amount`, `effects.grain.amount, .size`; other fields at defaults that reproduce today's shapes | |
| `Amount`, `profile` | `look.amount`, `look.profile` | |
| `cube`, `Cube` | `look.lut = cube ? { id: cube, amount: Cube } : null` | |
| `geo` | `geometry` | `null` → `crop.js` `NONE` |
| `masks[]` (`local.js:30`) | `layers[]`: one layer each, name from `masks.js` `label`, `on: true`, `opacity: 100`, `mask.items = [{ kind: lower(kind), op: 'add', invert, amount: vals.Amount ?? 100, a, pick, strokes, feather: vals.Feather ?? 50, range: vals.Range ?? 30 }]`, `adjust` from `vals` (lower-case keys; `Sharpness` → `sharpness`, `Hue` → `hue`) | |
| `spots[]` | `retouch[]` | unchanged objects |
| `steps[]`, `at` | history: `base` = `steps[0].st` migrated; each later step becomes a `replace` op (`label = name + ' ' + val`); `at` kept | steps share masks' arrays: migrate each step's state independently |
| `versions[]` | variants: `Main` (the current edit) + one variant per version (`origin: 'legacy-version'`, name kept, history = one `replace` op "Made from version") | |
| unknown numeric keys | dropped, listed in `doc.legacy.dropped` | none expected |

Migration runs lazily when a photo opens and in the background over all records after the Library shows
(idle, 20 per batch). The legacy record stays. A golden test renders every fixture record before and after
migration: identical bytes.

### 2.7 Copy/paste, sync, styles

**Groups** (`doc/groups.js`, used by copy/paste, sync, styles, reset section):

| Group | Paths | In "Copy all" by default |
|---|---|---|
| White balance | `wb` | yes |
| Light | `light`, `curves`, `levels` | yes |
| Presence | `presence` | yes |
| Color | `color` | yes |
| Detail: sharpening | `detail.sharpen` | yes |
| Detail: noise | `detail.noise` | yes |
| Optics | `optics` | yes |
| Geometry | `geometry` | **no** |
| Effects | `effects` | yes |
| Look | `look` | yes |
| Layers | `layers` (brush/AI layers mapped by mask units) | **no** |
| Retouch | `retouch` | **no** |
| Process | `process.v` | yes |

Copy takes a selection of groups (sheet with checkboxes, remembered); paste is one `replace` op labelled
"Pasted from DSCF0412 (Light, Color)". Sync = paste onto a Library selection (existing `pasteOn` loop, now
writing docs without opening photos: the doc model does not need the engine). "Match exposure" stays
(`clip.js` `matchOn`).

**Styles** (presets) replace "Mine" looks: `{ id, name, group?, created, from: 'mine' | 'xmp' | 'recipe' | 'pack',
groups: string[], edit: Partial<Edit>, amount?: boolean }`. Apply modes: **replace** the style's groups (default),
or **partial**: the owner unticks groups before applying. Applying records `styles[]` provenance. "Amount" for a
style scales numeric deltas from the current values (C1 style opacity), 0..100 %. `.xmp` packs and Fuji recipes
are styles from their importers (`xmp.js`, `recipe-map.js`, unchanged maths).

**XMP mapping** (`doc/xmp-map.js`, extends `xmp-read.js`):

| crs: | Edit path | Note |
|---|---|---|
| `Exposure2012, Contrast2012, Highlights2012, Shadows2012, Whites2012, Blacks2012` | `light.*` | strengths not yet fitted (ROADMAP stage 4) |
| `Texture, Clarity2012, Dehaze, Vibrance, Saturation` | `presence.*` | |
| `Temperature, Tint, WhiteBalance` | `wb` | `As Shot` → shot |
| `HueAdjustment<Colour>, SaturationAdjustment…, LuminanceAdjustment…` | `color.mixer` | 8 colours |
| `ColorGrade{Shadow,Midtone,Highlight,Global}{Hue,Sat,Lum}, ColorGradeBlending, ColorGradeBalance` | `color.grading` | |
| `ToneCurvePV2012{,Red,Green,Blue}` | `curves.rgb/r/g/b` | points ÷ 255 |
| `Sharpness, SharpenRadius, SharpenDetail, SharpenEdgeMasking` | `detail.sharpen` | |
| `LuminanceSmoothing, ColorNoiseReduction` | `detail.noise.luma, .color` | |
| `PostCropVignette{Amount,Midpoint,Roundness,Feather,HighlightContrast}`, `Grain{Amount,Size,Frequency}` | `effects` | |
| `LensProfileEnable, AutoLateralCA, DefringePurpleAmount/Hue…, DefringeGreenAmount/Hue…` | `optics` | |
| `CropTop/Left/Bottom/Right, CropAngle, PerspectiveVertical/Horizontal/Scale` | `geometry` | export only; import ignores crop in presets |
| `MaskGroupBasedCorrections` | `layers` | **later** (import of LR masks) |
| `Look` block / `CameraProfile` | `look` | as `xmp-read.js` |

Export writes the same names (sidecar `.xmp` beside an exported file, recipe option), with `crs:ProcessVersion`
"11.0" and our own `th:Process` and `th:Doc` (the Edit JSON, base64) so a round-trip into this editor is exact.

### 2.8 The module API (`frontend/photos/app/doc/`)

```js
// doc/types.js — JSDoc typedefs above, no code (wave 0 stub; WP5 owns)
// doc/schema.js
export const SCHEMA = 1;
export function emptyEdit(kind /* 'raf' | 'jpeg' */) {}
export function validate(doc) {}                 // → { ok, errors[] }; clamps into ranges
export function freeze(edit) {}                  // deep Object.freeze (structural sharing with the previous edit)
// doc/controls.js
/** @typedef {{ id: string, path: string, label: string, group: string, min: number, max: number, step: number, def: number,
 *   unit: '' | 'EV' | 'K' | '%' | '°' | 'px', fine: number, local: boolean, xmp?: string, format(v: number): string }} ControlDef */
export const CONTROLS = /** @type {ControlDef[]} */ ([]);
export function control(id) {}
// doc/open.js — the open photo's doc (one at a time; boards import this, not session.js)
export function current() {}                    // → { photo, variant, edit } | null
export function get(path) {}
export function set(path, value, { gesture, label } = {}) {}   // one op (coalesced)
export function batch(ops, label) {}             // a 'replace'-like compound, one undo step
export function undo() {} export function redo() {} export function goto(i) {}
export function history() {}                     // → { items: { label, t }[], at }
export function snapshot(name) {} export function applySnapshot(id) {}
export function variants() {} export function newVariant(fromId, name) {} export function switchVariant(id) {}
export function renameVariant(id, name) {} export function deleteVariant(id) {}
export const events = new EventTarget();         // 'change' { detail: { paths: string[], op: Op | null, source: 'ui' | 'undo' | 'paste' | 'open' } }
// doc/store.js
export async function loadDoc(photoId) {}        // → PhotoDoc (migrating if needed)
export async function saveDoc(doc) {}            // idle-written; flush() on pagehide
export async function loadHistory(photoId, variantId) {} export async function saveHistory(photoId, variantId, h) {}
export async function flush() {}
// doc/migrate.js
export function fromLegacy(record, kind) {}      // → { doc, histories }
// doc/groups.js · doc/clipboard.js · doc/styles.js · doc/xmp-map.js · doc/backup.js (§5)
```

`app/session.js` keeps opening photos and owning the PhotoGraph; it reads the Edit from `doc/open.js` and listens
to its `change` events to ask the viewport to show the new edit. `adjust.js`, `past.js`, `values.js` and
`clip.js` are absorbed into `doc/*` and deleted (WP5).

---

## 3. App shell and navigation

### 3.1 Screens and overlays

One document (`index.html`), one router (`app/router.js`), one persistent viewer element.

| Kind | Name | What |
|---|---|---|
| Screen | `library` | grid, filters, select mode, import |
| Screen | `editor` | the photo + tabs + sheet; modes `edit` (default), `compare`, `survey` |
| Screen | `export` | recipes and progress for the open photo or a selection (a full screen, not a sheet: it has a lot) |
| Screen | `settings` | the editor's settings (§5), pages inside |
| Overlay | `sheet:<id>` | menus and sheets: overflow menu, copy/paste groups, variants, info, import, name, confirm |
| Overlay | `sub:<id>` | a tool sub-panel taking the sheet: curves full editor, layer mask editor, colour range picker, style browser |
| Overlay | `zoom` | the photo zoomed past fit (a rung of the back ladder, not a screen) |

### 3.2 History-state shapes

```js
/** history.state = { ph: Entry } on every entry the router owns.
 * @typedef {{ v: 1, run: string, depth: number, route: Route, overlay?: Overlay, root?: { from: 'home' | 'cold' } }} Entry
 * @typedef {{ screen: 'library', filter?: Filter, collection?: string }
 *   | { screen: 'editor', photo: string, variant?: string, tool: TabId, mode: 'edit' | 'compare' | 'survey',
 *       compare?: { a: Source, b: Source, layout: 'split-v' | 'split-h' | 'side' | 'flip' }, survey?: string[] }
 *   | { screen: 'export', photos: string[] | 'open', recipes?: string[] }
 *   | { screen: 'settings', page?: string }} Route
 * @typedef {{ kind: 'sheet' | 'sub' | 'zoom', id: string }} Overlay
 * @typedef {{ kind: 'original' | 'variant' | 'snapshot' | 'step' | 'photo', id: string, photo?: string }} Source */
```

- `run` is a random id per page load: entries from an earlier load (after a crash) are recognised and stepped
  over (as `th/layers.js` does).
- **Pushes** happen only inside a user activation (GESTURES §7 rule 1). Screen changes and overlays push; tool tab
  changes, sheet heights, selection, filters and zoom percentages `replaceState` (they are not places).
- Closing by tap (×, outside tap, Done) calls `history.back()` once, so the stack never drifts.
- The address mirrors the route by `replaceState`/`pushState`: `/photos/`, `/photos/?open=<id>&v=<variant>&tool=light`,
  `/photos/?compare=<id>&a=original&b=v2`, `/photos/?export=<id>`, `/photos/?settings=rendering`.

### 3.3 The back ladder

System Back, Escape, the header back arrow and the Library's home button all walk one ladder, top first:

| Top of stack | Back does |
|---|---|
| Keyboard | Android closes it |
| `sheet:*` (menu, confirm, picker) | closes it (a confirm chooses Cancel) |
| `sub:*` | returns to the tool's sheet |
| `zoom` | animates back to fit |
| editor mode `compare` / `survey` | returns to `edit` mode on the same photo |
| `export` (from the editor) | the editor; (from the Library) the Library with its selection |
| `editor` | the Library, scrolled to the photo just edited |
| `settings` | where it was opened from |
| `library` (root) | **Thunderhead home** (§3.7) |

### 3.4 What is restored on return

| Returning to | Restored |
|---|---|
| Library | filter, sort, collection, size; scroll anchored on the photo just left (its tile in view, same offset), selection if in select mode |
| Editor (same photo) | variant, tool tab, open sections, sheet height, zoom % and centre (picture-normalised), selected layer and mask item, brush settings |
| Editor (reload, crash) | the same from `sessionStorage` (`ph.ui.<photo>`) and the URL |
| Export | the recipes chosen; a running export continues (it is not tied to the screen) |
| Settings | the page and scroll |

### 3.5 Transitions (one system)

`ui/motion/route.js` runs every screen change with `th/motion.js` springs (`page` 320/.86) on transform and
opacity only; nothing re-mounts the viewer:

- **Library → Editor:** shared element: the tile's picture (kept view, `kept-view.js`) flies to the photo's rect
  (FLIP), the chrome (tabs, sheet) rises 24 px and fades in; the graph's first complete layer replaces the kept
  picture under it when ready (P1). Back reverses it into the tile's current position.
- **Editor ↔ Compare/Survey:** the viewer re-lays out in place (divider slides in from the right edge; panes
  resize by transform); the header swaps its centre actions. No screen change, no jump: this ends the "gap"
  before the versions page.
- **Overlays:** sheets from the bottom (`--d-sheet`), menus scale from their anchor (`--pop`), sub-panels slide
  horizontally inside the sheet.
- **Settings / Export:** slide from the right like the shell's Settings pages, with the same left-edge drag
  to leave (GESTURES §4.4).
- **Reduced motion:** every move is a 150 ms cross-fade; the shared element snaps.
- `data-drafting` keeps its rule: no backdrop blur while a finger works (editor.css).

### 3.6 Deep links

`/photos/?open=<id>` (`/lab/editor/?open=<id>` redirects to it) opens the editor on that photo
with a Library entry beneath it (pushed at the first user activation), so Back reaches the Library. Unknown ids
land on the Library with "That photo is not on this phone". `?settings`, `?export`, `?compare` as §3.2.

### 3.7 Back to Thunderhead home

The shell is the document at `/` (`th/registry/apps.js` lists apps; Photos' path is `APPS.photos.path`,
`frontend/th/contract.js:30`). The Library shows a back arrow at its top-left, labelled "Home":

- The router's root entry carries `root.from`: `'home'` when `document.referrer` is this origin's `/` (opened from
  the ring or a chip), else `'cold'`.
- `from: 'home'` → `history.back()` (the shell comes back from the back/forward cache, instantly).
- `from: 'cold'` → at the first user activation the router inserts a guard entry under the Library (replace the
  current entry with `{ ph: { guard: true } }`, then push the Library entry). Back onto the guard, or the arrow,
  does `location.replace('/')`. Before any activation, Back leaves the tab as the platform does (GESTURES §7: never
  trapped).

### 3.8 The move from `/lab/editor/` to `/photos/` (done, 2026-12-02)

The plan, as it was carried out: mechanical, after every other package had landed. Preparation in wave 0: every
editor → engine import uses the absolute path `/lab/engine/…` (today they are relative, `../../engine/…`, which
would break when the folder moves); the editor's own paths come from one constant `app/where.js` `HOME`.

| # | Change | Where |
|---|---|---|
| 1 | `git mv frontend/lab/editor frontend/photos` (replacing today's redirect page `frontend/photos/index.html`); `app/where.js` `HOME = '/photos/'` | tree |
| 2 | Cross-origin isolation for `/photos/`: `EDITOR()` adds `/photos/`, drops `/lab/editor/` and `/lab/editor/compare/` | `frontend/sw.js:24` |
| 3 | Offline keeping: `LAB` regex and `keepEditor` list include `photos/` | `frontend/sw.js:97`, `scripts/site-config.mjs:115` `keptLab`, `scripts/stage.mjs:89` (`lab/offline.json`) |
| 4 | Registry: `photos.path` → `/photos/`; `EDITOR_PATH` → `/photos/`; `landing()` maps `/lab/editor/…` (old) → `/photos/…` and drops the old `/photos/` special case; `deepLink` photos rule | `shared/contract/feed.ts:55` (then `node scripts/contract.mjs` rewrites `frontend/th/contract.js`), `frontend/th/registry/apps.js:46-53,70` |
| 5 | A redirect page at `frontend/lab/editor/index.html` (meta CSP; `redirect.js` keeps `?open=`, `?…` and `#…`): all that is left of the old folder | new small files |
| 6 | Budgets: `'editor lab bytes'` regex `^lab\/editor\/` → `^photos\/`; shell font exclusion | `scripts/stage.mjs:276-279` |
| 7 | Fast-check scope: `frontend/photos/` counts as the editor's page | `scripts/lab-scope.mjs`, `scripts/test-scope.mjs` |
| 8 | Tests: every `'/lab/editor/'` URL → the helper `tests/helpers/editor.mjs` `EDITOR_URL` (introduced in wave 0, so this step changes one line) | `tests/lab-editor-*.test.mjs` (33 files), `tests/sw-browser.test.mjs`, `tests/site.test.mjs` |
| 9 | Reports and labels: `th/report/fields.js:26` comment path; `boot.js` `isolate('/lab/editor/')` → `HOME`; `engine/fresh.js`, `engine/checked.js` callers | listed files |
| 10 | Site Settings › Photos link row → `/photos/?settings` | `frontend/apps/settings/photos.js`, `shared/contract/settings.ts:204` |
| 11 | Docs: EDITOR.md "In the app", PHOTOS.md, STATUS.md | docs |
| – | Data: none. IndexedDB, OPFS and localStorage are per origin, not per path; the service worker's scope is `/`. | – |

---

## 4. UI layout

### 4.1 Portrait (412 × 915 reference; holds at 390 × 844)

| Band | Height | Holds |
|---|---|---|
| Top bar | 52 | back · title (name + shot line) · undo (hold: the history) · before/after · ⋯ · Export, as signs without boxes |
| Photo | the rest above the sheet | the viewer; overlays (the small histogram, a tap opens it, the busy badge, grid, crop frame, mask overlay) |
| Edit's row | 44 | while Edit is in hand, at the sheet's head: Light · Color · Detail · Effects · Lens in capitals in a box, a red line under the one shown; beside it **Auto** (Looks has its own four here: Profiles · Recipes · Styles · LUTs). A second tap on the tab in hand, or a hold on any, opens its tools above the word (`ui/editor/more.js`), each with what is set in it, **Find** among them |
| Sheet | peek 216: the tab's **strip** (§4.3), one box of tiles; a tool that needs room (curve, levels, mixer, grading, white balance …) opens in the strip's place with Undo, Reset, Redo (when something can be done again) and Done at its foot. full: as tall as the tab's tools are, up to 74 %: the same tools as sections | the tab's tools; the photo shrinks to fit above it (never under it) |
| Tool row | 60 | five tools, a sign over its name: **Edit · Crop · Mask · Heal · Looks**; the one in hand is a white tag |

At < 400 px width the histogram toggle moves into ⋯. The tab row is part of the sheet (it rises with it).

### 4.2 The tool tabs (final list and order)

Tabs 1 to 5 are Edit's own, in its row; 6 to 9 are tools beside it (`ui/editor/sheet.js` `MODES`, `ui/editor/tabs.js`). Edit
opens where it was left. Ids and addresses are unchanged (`light` … `looks`). A section marked `bare` has no header and is
always open: the one thing its tab is for.

| # | Tab | Sections (collapsible, each with an edited dot, a section reset and a section before/after eye) |
|---|---|---|
| 1 | **Light** | Tone (Exposure, Brightness, Contrast, Highlights, Shadows, Whites, Blacks; Auto) · Presence (Texture, Clarity, Dehaze) · Curves (RGB, Luma, R, G, B; levels) |
| 2 | **Color** | White balance (mode menu, picker, Temp, Tint, Auto) · Saturation (Vibrance, Saturation, Chrome, Chrome blue) · Color editor (Basic: eight colours × hue, saturation, lightness as faders · Advanced: colour ranges with picker · Skin tone) · Black & white (the switch, the eight colours' mix, Auto) · Color grading (3-way wheels + Global, Blending, Balance) |
| 3 | **Detail** | Sharpening (Amount, Radius, Detail, Masking; hold Masking to see the mask) · Noise (Luminance, Color, Method: Auto/Classic/Starfish, Starfish strength) |
| 4 | **Effects** | Vignette (Amount, Midpoint, Roundness, Feather, Highlights) · Grain (Amount, Size, Roughness) |
| 5 | **Lens** (`optics`) | Lens profile (on/off, from the RAF; not there for a JPEG, nor is Chromatic aberration) · Distortion · Lens vignetting · Chromatic aberration (auto) · Defringe (Purple amount + hue, Green amount + hue, picker) |
| 6 | **Crop** | Crop & aspect presets (Original, Free, 1:1, 4:5, 5:4, 3:2, 2:3, 16:9, 65:24, 7:5, custom) · Straighten (+ Auto level) · Rotate & flip · Keystone (Vertical, Horizontal, Scale, Aspect) · **Upright**: finds the photo's own leaning edges and stands them up (`uprights`, lab/engine/level.js; the lines can still be drawn by hand) |
| 7 | **Mask** (`layers`) | with no mask yet, or behind **New mask**: big tiles, one tap each (Select for me: Subject, Sky, People, Background · Draw on the photo: Object, Brush, Linear, Radial · By tone or color · Parts of people) · the mask list (reorder by drag handle, on/off, opacity, rename, duplicate, delete) · the selected layer's mask items (Brush, Linear, Radial, Luminance, Color, Subject, Sky; add/subtract/intersect, invert, feather, density) · the mask's adjustments (Light, Color, Effects), there only while a mask is chosen: the photo's own are Edit's |
| 8 | **Heal** (`retouch`) | Heal · Clone · Remove; Size, Feather, Opacity; source drag; Visualize spots; Undo spot; Clear all |
| 9 | **Looks** | Profiles (camera profiles and film simulations, each a roll of film; amount) · Recipes (pictures of the photo; the one on shows its settings as the camera's Q menu does, ≈ on what is only near) · Styles (mine, packs; whole or part; Save) · LUTs (.cube, amount) · Find · Import. A JPEG has Styles and LUTs |

**Find** (`ui/editor/find.js`; in the word's menu, `/` on a keyboard) goes to any control, section or action by its name or by what
people call it, with the control in hand; with nothing typed it lists what was changed on this photo. **Drag on the photo**
(`ui/editor/target.js`; its key stands at the photo's corner in Light and Color) moves the tone or the colours under the finger:
one drag is one step for Undo, and a second finger gives back what the first had moved (`drop`, app/doc/open.js).

Tapping a tab changes the sheet's content and shows its strip; tapping the active word of Edit opens its menu: the rooms, with what each is set to.
**Zoom is there in every tool** (`viewer/viewer.js`, `dataset.zoom`): two fingers anywhere on the photo, also with a brush, a crop frame,
a heal spot, the aim or a compare open; one finger stays the tool's. A second finger takes back what the first had begun. The crop has its own
zoom of the frame (`layers/cropframe.js`), which goes back to the whole frame when its shape or turn changes.
**No swipe between sections or tabs.** Vertical drag on the sheet's grabber or header changes height (snaps to the
three); inside the sheet a vertical drag scrolls its content; a horizontal drag belongs to the control under it.

### 4.3 Sliders

**The strip** (`ui/tools/board.js`, 2027-01-02) is the sheet's lowest height: the tab's controls side by side as tiles. The one in
hand is wide, its name over its number, and the tile itself is the track; a finger that comes down on any tile has it at once
and moves it in the same stroke. Two taps on it reset it, a hold compares. A tile that is no slider opens a tool, does one thing, or
turns a switch. **Faders** (`ui/controls/fader.js`, `rise.js`) are the same touch standing up: the color mixer's and the black & white mix's eight.
A plain range in Settings, Export and the Library is `ui/controls/slide.js`: it goes by the finger's travel too, a tap sets it there, and a list
scrolled over it changes nothing.

Below the strip and in the taller sheet a control is a row: one component (`ui/controls/slider.js`), 48 px tall (2026-12-05; 56 before, the head's keys still 44 px to the finger), label left, value right (− and + beside it on the row last in hand, 2027-01-01), full-width track with a centre
mark for ± controls (fills from the centre, or from the left for 0-up controls, as the dial window does now).

| Gesture | Does |
|---|---|
| Drag horizontally anywhere on the row | moves the value **relatively** (no jump to the touch point), taken as a drag at 3 px across and counted from there; full track width = the control's full range × Settings › Slider sensitivity × a gain from the finger's speed (0.3 slow, 1 quick: `glide`, GESTURES.md §12) |
| Drag across the start (± controls) | stops on the start exactly, the next 10 px are swallowed, then it goes on; no dead zone (replaced the 350 ms hold-for-fine mode, 2026-12-05) |
| Double-tap the label | reset to the start (`start.values` or the control's default) |
| Tap the value | numeric field with the phone's number keyboard; Enter applies, out-of-range clamps |
| Press and hold the label | before/after of **this one control** (the photo shows it at its start while held) |
| Edited | a red dot before the label; the section header counts edited controls |
| Keyboard | focus with Tab; ← → step; Shift + arrows ×10; Alt + arrows ÷10; Delete resets |

Each slider change is one op (coalesced by gesture id). Haptic ticks as today (start value, ends). The track and
thumb use the existing plate materials (engraved labels, Fuji-red fill and glow).

The dial, an input mode until 2027-01-02, went with the strip, which does its work.

**A brush shows its paint at once** (`layers/wet.js`): what the finger has laid and the picture does not show yet is drawn over it in the mask's
red, as soft and as strong as the engine lays it, and goes stroke by stroke as the picture that holds it comes up (`viewer.js` `shownEdit`).

**A sheet can be pulled down** from its title, or from its list once that stands at its top (`ui/controls/pull.js`): it follows the finger and closes
past a third of its height or on a flick, else it springs back.

### 4.4 The top bar's menu (⋯)

One line a row, no explanations under them (2027-01-01): Compare side by side · Scopes · Copy and match (Copy, Paste, Paste some of it,
Match another photo, Match the camera's recipe) · Versions (History, Snapshots, Variants, Reset all) · Presets (Styles, Save as camera
default, XMP in and out) · Info · Settings · Keyboard shortcuts (wide screens). Before/after: tap toggles a split at the middle; hold shows the original while held.

### 4.5 Landscape and wide screens

At width ≥ 840 css px, or landscape with height ≥ 360: the photo fills the left; a 360 px panel docks right
with the tab row along its top and sections scrolling under it (no sheet heights); the top bar spans the photo
only. Library: grid left, an info/filter column right (≥ 1024).

| Key | Action | Key | Action |
|---|---|---|---|
| Ctrl Z / Ctrl Shift Z | undo / redo | Z or Space | toggle 100 % / fit |
| \ | before/after | Y | compare mode |
| 1–9 | tab 1–9 | R / M / Q | Crop / Layers / Retouch |
| Ctrl C / Ctrl V / Ctrl Shift V | copy / paste / paste selected | Ctrl Shift E | Export |
| 0–5 (Library and editor) | rating | P / X / U | pick / reject / unflag |
| 6–9 (Library) | colour labels red/yellow/green/blue | ← → | previous / next photo |
| H / J | histogram / clipping | G or Esc | Library (Esc walks the back ladder) |
| N | survey (Library selection) | Ctrl Alt N | new variant |

### 4.6 The Library

- **Header:** back arrow "Home" (§3.7) · the collection shown ("Photos ⌄"; a tap picks another) with its count · search · filter ·
  select · ⋯ (Order, Tile size, Storage, Settings: what has no key on the screen). Under it one row: All · Picks · Rated ·
  Edited · Rejects in capitals in a box with the red line (dim where there are none); each other
  part of a filter is a chip with × in a row under that.
- **Foot:** **Cull** and **Import**, floating over the photos (not in an empty Library, which has its own Import); in
  select mode the batch keys on a plate.
- **Grid:** grouped by day, each under its number in large figures with the weekday and month beside it (`rows.js` `headOf`; once it
  has gone off the top a small pin says the day), whole photos in rows that fill the width (`rows.js`, from each record's `ar`,
  §2.5), five tile sizes (a pinch, or ⋯ › Tile size), tiles from L3 thumbnails;
  badges: rating, flag, colour label, edited dot, variant count, JPEG/stack kind.
- **Filters** (chips + sheet): rating ≥ n, flags (pick/reject/unflagged), colour labels, edited/unedited, kind,
  camera, lens, ISO range, focal range, date range, collection; text search over name and shot data
  (`LibraryPlate.js` `words`, kept). Smart collections save a filter.
- **Collections:** manual (add/remove in select mode) and smart.
- **Info** (`info.js`): the date, four exposure figures, the histogram, camera and lens with the film simulation, the marks
  it has, keywords and caption, then the file's facts as a short list.
- **Select mode:** long-press a tile, or the select key at the top. Tap toggles; drag across selects a run; Select all/none.
  Batch actions: rate, flag, label, add to collection, copy/paste settings (groups), apply style, update process,
  match exposure, export with recipes, survey, stack (existing), delete (to the 7-day bin, `store.remove`).
- **Import:** Choose files (RAF, JPEG, `.zip` packs go to Looks), from a card (same picker); progress and
  "Recovered" photos as now; on import: apply Settings › Defaults › Style on import.
- **Culling** (`cull.js`): the photos the grid shows, one at a time; under the photo a filmstrip of the run (a tap goes
  there, `filmstrip.js`), five stars (the same star again takes them off; a drag across them sets them) and two wide keys, **Reject** and **Pick**
  (`marks.js`; again takes the flag off). It goes on to the next photo after a mark; that switch, the color labels, 100 %
  and Info are in ⋯. **Edit** opens the editor. On its side the marks stand beside the photo.

### 4.7 Compare (a mode of the editor)

- **Sources:** any two of: original (process-latest empty edit with the photo's start), a variant, a snapshot, a
  history step, another photo (its current variant). Default A = original, B = current.
- **Layouts:** split with a draggable divider (vertical or horizontal), side by side (two panes), hold-to-flip
  (one pane; holding shows A). The divider is 44 px wide to grab; double-tap it centres it.
- **Zoom and pan are synced** in picture-normalised coordinates; another photo is mapped by its own picture size.
  Each pane is a graph `Viewport` with its own edit, so **100 % works in compare** (sensor tiles are shared when
  both panes are the same photo; only develop differs). Each pane has its own stage badge.
- **Editing in compare** changes B (the current variant) live; A stays.
- Diagnostics adds methods compare (classic one look / two looks / Starfish), Difference and Blind from today's
  compare page (`produce` override of the request), behind Settings › Diagnostics.

### 4.8 Survey

From a Library selection (2–6 photos) or ⋯ › Survey: a grid of fitted panes (L2/L3, preview tier); tap one to
select, ✕ removes from the survey, flag/rate keys act on the selected pane, Edit opens it. Zoom on one pane
zooms all to the same normalised spot (for focus checks).

### 4.9 The zoom and stage badges

Top-right over the photo: `100 %` and the stage (`Preview`, `Full`, `Starfish`, `Draft`); a beating red dot and
the next stage's name while it is made; a short reason when the top tier is not reached ("Starfish off in
Settings", "Not enough memory now"). Tapping the badge opens a one-line explainer. The minimap (today's) stays at
zoom > fit.

### 4.10 Viewing aids

| Aid | How | Where set |
|---|---|---|
| Histogram (RGB + luma) | `photo.analyse(edit, 'histogram')` on the L2 develop output (whole picture), GPU reduce (`gpu-aux.js` histogram, 3 KB) | top bar toggle; Settings › Interface › Histogram type |
| Waveform / RGB parade | same input, a 256 × 256 GPU accumulate | the histogram panel's switch |
| Clipping warnings | D1 writes flags into the alpha of view tiles when `aids.clip` (highlights ≥ 1 before the roll-off, shadows ≤ 0 after the curve); the presenter colours red/blue | J / ⋯ |
| Gamut warning / soft proof | request `output.space` = the recipe's; `aids.gamut` flags colours the fit moved; proof view also applies output sharpening at 100 % | ⋯ › Soft proof ▸ recipe |
| Focus mask | presenter Sobel on the shown layer at L0/L1, green overlay above a threshold | ⋯ |
| Grid overlays | SVG: thirds, golden ratio, diagonals, grid n × n | ⋯ › Grid; Crop shows thirds while dragging |
| Before/after | §4.4 | top bar |

### 4.11 Every existing board, mapped

| Now | New home | Fate |
|---|---|---|
| `boards/EditPlate.js` + `EditPlate` template | `ui/tools/light.js`, `color.js`, `detail.js`, `effects.js`, `optics.js` (panels of sliders) | deleted (WP7) |
| `boards/DialPlate.js` | `ui/controls/dial.js` (Dial input mode) | moved, inline styles to CSS; deleted 2027-01-02 (§4.3) |
| `boards/Barrel.js` (swipe sections) | – | deleted |
| `boards/ToolDial.js` (corner dial) | tab row `ui/editor/tabs.js` | deleted |
| `boards/Row.js` | – (sections are lists) | deleted |
| `boards/CurveOverlay.js` | `ui/tools/curves.js` (in the Curves section; full editor as `sub:curves` over the photo's lower half) | rewritten from it |
| `boards/GradeWheel.js` | `ui/tools/grading.js` | kept, moved |
| `boards/Strip.js` | `ui/looks/strip.js` (profiles, styles, LUTs) | kept, moved |
| `boards/LooksPlate.js` | `ui/tools/looks.js` | rewritten from it |
| `boards/CropPlate.js` | `ui/tools/crop.js` (frame over the viewer, handles) | rewritten from it; maths unchanged (`crop.js`) |
| `boards/MaskPlate.js` | `ui/tools/layers.js` + `ui/layers/*` (list, item editors, brush) | rewritten from it |
| `boards/HealPlate.js` | `ui/tools/retouch.js` | rewritten from it |
| `boards/ViewTools.js` (View board: histogram, history, versions) | histogram → viewer aid; history → ⋯ › History sheet; versions → Variants sheet; compare → compare mode | deleted |
| `boards/ExportPlate.js` | `ui/export/*` (Export screen, recipes) | rewritten from it |
| `boards/LibraryPlate.js` | `ui/library/*` (grid, filters, select, import, collections) | rewritten from it |
| `editor/compare/**` (page) | compare mode (§4.7); methods compare under Diagnostics | page deleted at G8 |
| Sample pages `crop/ edit/ export/ heal/ library/ looks/ masks/ screens/ viewing/` (copies of templates) | – | deleted in wave 3 (they play the old boards) |
| `index.html` templates | per-component templates registered from JS (`dc.register`) | `index.html` keeps the shell skeleton only |

### 4.12 The component layer

`dc.js` stays (it patches in place, keeps element identity for pointer capture, and works under the CSP). Wave 0
adds to it, without changing its behaviour:

```js
/** Registers a template by name from a JS module (no edit to index.html). @param {string} name @param {string} html */
export function register(name, html) {}
/** Registers a component's logic class (what boards/<Name>.js exported). @param {string} name @param {typeof DCLogic} Logic */
export function define(name, Logic) {}
```

New UI files are `ui/<area>/<name>.js` (logic + template string) and `ui/<area>/<name>.css`. Inline style
attributes move to classes using editor tokens.

### 4.13 Visual language

As the owner mixed it, 2027-01-02 (EDITOR.md, "Photos' own drawings"): a black page, boxes cut into tiles, Photos' own narrow
lettering (13.5 px and up), a sign for every control (`ui/controls/signs.js`) and glyphs for actions (`ui/controls/glyphs.js`), one
accent, red `#ff4322` / red text `#ff7355`, motion tokens from `ui/tokens.css`, where every `--ed-*` value lives (editor-local, so
they move with it). The type is one token: `Photos` (`scripts/photos-type/cut.py` cuts it, `ui/shell/shell.css` declares it), then **Satoshi**
(the owner, 2026-12-02: "bold and modern"; fetched at build with `scripts/fonts.mjs`) for a letter it has not; Switzer stays the shell's.
At most two live backdrop blurs on screen (DESIGN-SYSTEM rule 9): the sheet uses flat glass; menus over the
photo may blur.

---

## 5. Settings

### 5.1 Where they live

Inside the editor: IndexedDB `th-editor` store `settings` (key → value), read once at boot into memory
(`app/settings.js` `setting(key)` is synchronous after `ready`), written on change, with a `change` event.
Reached from the Library's ⋯ and the editor's ⋯ › Settings; route `/photos/?settings[=page]`. **Why inside:**
the editor's settings are many, typed and editor-specific, and Settings › Photos in the site's app would need
the contract for each (`shared/contract/settings.ts`); the shell keeps one row "Photos settings ›" linking here.
On first run the existing `th.s.photos.*` values (`th/pref.js`) are copied in once; the shell rows for them are
removed at the move (§3.8 #10).

**How a page looks (2027-01-01).** Rows on the page itself, a thin line between them, no cards; a group is a title and
space. A row is its label and its control: two choices stand beside the label, more stand under it, and a long list shows
what is chosen and opens. A switch that is on is light, not red. `help` is one short sentence, and a key marked `quiet`
shows none (search still reads it). Each page's line on the first page says how the page stands now, not what is in it. A
recipe's row opens its page, where Duplicate, its place in the list and Delete are.

### 5.2 The catalogue

`Adv.` = shown under "Advanced" on its page. Keys the code never read were taken off on 2026-12-03 (`render.starfishStrength`, `render.drafts`, `render.fitTier`, `render.gpuBudgetMB`, `render.tileCacheMB`, `render.threads`, `render.wideScreen`, `defaults.sharpenByIso`, `ui.hand`, `storage.cacheMB`): a value stored for one is kept, unread (app/settings.js).

| Key | Type | Default | Applies | Adv. |
|---|---|---|---|---|
| **Rendering** | | | | |
| `render.hdrPreview` | boolean | false | on an HDR screen (`(dynamic-range: high)`) the viewport shows the Ultra HDR export's picture in extended range (`photos/app/hdr-view.js`, `graph/present-hdr.js`: canvas `rgba16float`, `toneMapping` extended; SDR where unsupported) | 2026-12-03 |
| **Defaults** | | | | |
| `defaults.look` | `adobe-color` \| `shot` \| profile id | `adobe-color` | new photos' `look.profile` (today `photos.new_profile`) | |
| `defaults.noiseByIso` | boolean | true | `detail.noise.luma` start by ISO (today `photos.new_noise`) | |
| `defaults.autoTone` | boolean | false | Auto on new photos (`photos.new_auto`) | |
| `defaults.lensProfile` | boolean | true | `optics.profile` | |
| `defaults.ca` | boolean | true | `optics.ca` | |
| `defaults.styleOnImport` | style id \| none | none | applied once at import | |
| `defaults.cameraStarts` | boolean | true | camera/lens starts (`starts.js`) | |
| **Interface** | | | | |
| `ui.haptics` | boolean | true (off under reduced motion) | ticks (today `photos.haptics`) | |
| `ui.histogram` | `rgb` \| `luma` \| `waveform` \| `parade` | `rgb` | | |
| `ui.clipping` | `off` \| `on` | `off` | default of the clipping aid | |
| `ui.clipThreshold` | 0–5 levels | 0 | | Adv. |
| `ui.grid` | `none` \| `thirds` \| `golden` \| `diagonal` \| `grid` | `none` | | |
| `ui.sliderSensitivity` | 0.5–2 | 1 | track = range × this | |
| `ui.doubleTap` | `100` \| `200` \| `fit-toggle` | `100` | photo double-tap (today `photos.double_tap`) | |
| `ui.twoFingerUndo` | boolean | true | `taps.js` `hear()` (off: two and three fingers do nothing) | |
| `ui.sheetStart` | `peek` \| `half` | `peek` | "Tools open with": Strip / All controls | |
| **Export recipes** (list) | | | | |
| `export.recipes` | `Recipe[]` | Full (JPEG 95, full size, sRGB, no sharpening) and Small (JPEG 85, 2048 long, Screen Standard) | the Export screen; several at once | |
| `export.tta` | 1 \| 4 | 1 | Starfish Ultra | Adv. |
| `export.hdr` | boolean | false | JPEGs as Ultra HDR (app/hdr.js gain map, `output.hdr`) | 2026-12-02 |
| `export.keepScreenOn` | boolean | true | wake lock | Adv. |
| **Storage** | | | | |
| `storage.persist` | readout + "Ask Chrome to keep" | – | `navigator.storage.persist()` | |
| `storage.binDays` | 1–30 | 7 | deleted-photo bin (`store.js` `keepDays()`, cleared at start once the settings are read) | Adv. |
| `storage.offline` | boolean | true | keep the editor for offline (today `photos.offline`) | |
| actions | Clear caches · Save all edits to a file · Restore edits from a file · Empty bin | – | §5.3 | |
| **Diagnostics** | | | | |
| `diag.timings` | boolean | true | timings to the flight recorder (`timings.js`) | Adv. |
| `diag.selfTest` | action | – | opens `/lab/selftest/` | |
| `diag.zoomVerify` | boolean | false | run `viewEqualsExport` on the shown region at rest, badge shows ✓/✗ | Adv. |
| `diag.methods` | boolean | false | methods compare, Difference, Blind in compare mode | Adv. |
| `diag.engineBench` | action | – | `/lab/engine/` test page | Adv. |

```js
/** @typedef {{ id: string, name: string, on: boolean,
 *   format: 'jpeg' | 'png' | 'tiff', quality: number, depth: 8 | 16,
 *   space: 'srgb' | 'display-p3', size: { mode: 'full' | 'long' | 'short' | 'mp', value: number },
 *   sharpen: { for: 'none' | 'screen' | 'matte' | 'glossy', amount: 'low' | 'standard' | 'high' },   // 'matte' shows as Print; 'glossy' (one engine sharpening) is kept and read as Print
 *   // depth: kept, not chosen: the engine writes JPEG and PNG 8-bit, TIFF 16-bit; upscale: kept, not acted on (the engine never upscales)
 *   metadata: 'all' | 'copyright' | 'none', location: boolean, sidecar: boolean,
 *   name: string,          // template: '{name}', '{name}_{recipe}', '{date}_{seq}'
 *   method?: 'best' | 'classic', tta?: 1 | 4 }} Recipe */
```

### 5.3 The phone-only backup

`doc/backup.js`: **Save all edits** writes `photos-edits-<date>.zip` (stored, uncompressed entries; built as a
Blob from parts): `manifest.json` (app build, schema, counts), `docs/<photo>.json`, `history/<photo>/<variant>.json`,
`photos.json` (records with `hash`), `styles.json`, `collections.json`, `settings.json`, `luts/<id>.cube`,
`masks/<photo>/<blob>.png`. Option **Include originals** adds `raw/<id>.raf` as File-backed Blobs from OPFS (no
copy in memory; the zip is streamed by the browser as a download). **Restore** reads a chosen zip: photos matched
by `hash`; a doc newer than the phone's asks "Keep phone's / Use backup's / Keep both (as variants)"; originals
in the zip are imported when missing. Restore never deletes anything.

---

## 6. Feature catalogue

Status: **Now** = exists (module); **Build** = this build (work package); **Later** = after this build.

| Tool | C1 / DxO / LrC have it | Status | Where |
|---|---|---|---|
| RAW decode, X-Trans, hot pixels | all | Now | `engine/raw`, `decode-worker.js` |
| Highlight reconstruction | all | Now | `oppose.js`, `wgsl.js` `rawAt` |
| Demosaic (classic, best) | all | Now | `demosaic.js`, `demosaic-again.js` |
| AI demosaic + denoise | DxO DeepPRIME XD, LrC Denoise | Now (Starfish) → Build: tiles 4×4 (WP2) | `neural.js`, `net-*.js` |
| Camera profiles, film simulations, amount | all | Now | `dcp.js`, `profiles.js`, `gpu.js` |
| LUT import (.cube) with amount | C1 (LUT tool), LrC (profiles) | Now | `cube.js`, `looks.js` |
| Styles / presets, partial apply, packs, .xmp | all | Now (whole) → Build: partial, groups, amount (WP5) | `xmp.js`, `pack.js`, `doc/styles.js` |
| Fuji recipes | – | Now | `recipe-map.js`, `recipes.js` |
| White balance: presets, Auto, picker | all | Now | `adjust.js`, `autowhite.js` |
| Exposure, contrast, highlights, shadows, whites, blacks | all | Now | `wgsl.js` |
| HDR sliders (highlight/shadow recovery) | C1 HDR, LrC | Now (Highlights/Shadows reach 2 stops) | `wgsl.js` `relight` |
| Clarity, Texture, Dehaze | all | Now | `mask.js`, `haze.js`, `wgsl.js` |
| Vibrance, Saturation, Color Chrome | all (Chrome: Fuji) | Now | `wgsl.js`, `grade.js` |
| Curves RGB, R, G, B, Luma | all | Now | `grade.js`, `CurveOverlay.js` |
| Levels | C1, LrC (via curve) | Build (WP3 kernel, WP7 UI) | `graph/wgsl/levels.js` |
| Color editor basic (8-colour HSL) | all | Now | `grade.js` mixer |
| Color editor advanced (colour-range picker, ≤ 8 ranges) | C1 Advanced | Build (WP3 kernel, WP7 UI) | `graph/wgsl/ranges.js`, `ui/tools/color-editor.js` |
| Skin tone uniformity | C1 Skin Tone | Build (WP3, WP7) | same files |
| Color balance 3-way + global | C1, LrC Color Grading | Now | `grade.js` grade |
| Sharpening + masking | all | Now (no masking) → Build: masking (WP2) | `deconv.js` |
| Output sharpening | all | Now | `reduce.js` `crisp` |
| Noise: luminance, colour | all | Now | `denoise.js` |
| Noise: Starfish strength | DxO, LrC | Now (Noise dial) → Build: own control (WP5/WP7) | `noise-fit.js` |
| Lens profile from RAF, distortion, vignetting | all | Now | `lens.js`, `warp.js` |
| Lateral CA | all | Now | `demosaic.js` `lead`, `net-cafix.js` |
| Defringe purple/green with hue ranges | all | Now (one amount) → Build: hues (WP2) | `finish.js` → `graph/nodes/detail.js` |
| Keystone vertical/horizontal/scale | all | Now | `crop.js`, `warp.js` |
| Keystone aspect | C1, LrC | Build (WP3) | `crop.js` |
| Upright / auto perspective | DxO ViewPoint, LrC Upright | Later | – |
| Crop, aspect presets, straighten, auto level | all | Now | `crop.js`, `level.js` |
| Heal / clone / remove spots | all | Now | `heal.js`, `mend.js` |
| Content-aware remove (generative) | LrC, DxO | Later | – |
| Grain (amount, size, roughness) | all | Now (no roughness) → Build (WP3) | `wgsl.js` `grain` |
| Vignette post-crop (amount, midpoint, roundness, feather, highlights) | all | Now (amount) → Build (WP3) | `wgsl.js` |
| Layers: brush, linear, radial, luminance, colour | all | Now (8 masks, 1 item each) | `local.js`, `brush.js` |
| Layers: items add/subtract/intersect, opacity, on/off, names, 16 layers | C1, LrC | Build (WP3 kernel, WP8 UI) | `graph/wgsl/layers.js`, `ui/layers/*` |
| Layer noise, vibrance, grade | C1 | Build (WP2 noise map, WP3) | |
| AI subject / sky masks | C1, LrC, DxO | Build, **stretch** (WP11) | `engine/seg/*` |
| AI people / object / background | LrC | Later | – |
| Batch sync / paste selected | all | Now (whole) → Build: groups (WP5, WP9) | `doc/clipboard.js` |
| Export recipes, several at once | C1 Process Recipes | Now (two presets) → Build (WP4) | `ui/export/*` |
| Export TIFF 16, PNG, JPEG, P3, metadata | all | Now | `files.js`, `icc.js`, `exif.js` |
| AVIF / JPEG XL export | LrC (AVIF, JXL) | Later | – |
| Virtual copies / variants | all | Build (WP5) | `doc/open.js` |
| Snapshots, history log | all | Now (60 whole states) → Build (WP5) | `doc/history.js` |
| Process versions | LrC PV, C1 engine | Build (WP1, WP3, WP5) | `graph/process.js` |
| Ratings, flags | all | Now | `store.js` |
| Colour labels, collections, smart collections | all | Build (WP9) | `ui/library/*` |
| Search / filters | all | Now (text) → Build (WP9) | `ui/library/filter.js` |
| Metadata panel (Exif, lens, process) | all | Build (WP9 data, WP7 sheet) | `ui/editor/info.js` |
| Histogram | all | Now | `gpu-aux.js` |
| Waveform / parade | C1 (no), LrC (no), video tools | Build (WP10) | `ui/viewer/scopes.js` |
| Clipping warnings | all | Now (overlay PNG) → Build: in-render (WP3, WP10) | |
| Focus mask | C1 | Build (WP10) | |
| Soft proofing | LrC, C1 | Build: colour space + gamut + output sharpening (WP10, WP4) | |
| Print profiles (ICC) in soft proof | LrC, C1 | Later | – |
| Compare A/B, survey | all | Build (WP10) | `ui/viewer/compare.js`, `survey.js` |
| HDR output / editing | LrC, C1 (2025) | Later (stretch hook in D1) | – |
| Stacking for noise | – | Now | `stack.js` |
| Tethering, camera import over USB | C1, LrC | Later | – |
| Watermark | all | Later | – |

**AI segmentation (WP11, stretch; what was built, and why not ONNX Runtime: §9.2, AI masks and retouching).** Downloaded on first use into the Cache API (`th-models`), never bundled.
Candidates (sizes approximate, to verify at download): **BiRefNet-lite** (MIT; ~45 M params, ~90 MB in f16) for
subject; **U²-Netp** (Apache-2.0; ~4.7 MB) as the small fallback; **MobileSAM** (Apache-2.0; ~40 MB with its
TinyViT encoder) for tap-to-select objects; **SegFormer-B0 ADE20K** (NVIDIA Source Code License, non-commercial;
~15 MB) for sky (ADE20K's sky class); RMBG-2.0 (CC BY-NC 4.0, ~ 1 GB f32) is too large. Inference: **ONNX Runtime
Web with the WebGPU execution provider** (MIT; needs `'wasm-unsafe-eval'`, already in the CSP) at 1024 px on the
long side of the upright picture; Starfish's own WGSL graph runner is the second route if ORT's size or speed is
wrong on the A15. Results are frozen as PNG rasters in the doc's OPFS folder (`MaskItem.raster`), so a model
update never changes a saved edit. Licences and notices go to `frontend/lab/engine/licenses/` (AGENTS.md allows
any licence; the owner sees the list in Settings › About models before the first download).

---

## 7. Work packages

### 7.1 The packages

| WP | Name | Owns (existing files) | Owns (new) | Wave |
|---|---|---|---|---|
| **0** | Foundations and file splits | `editor/dc.js`, `editor/editor.css`, `editor/index.html`, `editor/boot.js` (until WP6 takes them in wave 1) | `editor/ui/tokens.css`, `editor/app/db.js` (IDB v2 schema + upgrade), `editor/app/where.js`, `editor/app/bus.js`, `engine/graph/types.js`, `editor/app/doc/types.js`, `tests/helpers/editor.mjs`, `docs/design/EDITOR-OWNERS.md` (the ownership table, kept current) | 0 |
| **1** | Graph core | `engine/gpu-memory.js`, `engine/work.js`, `engine/gentle.js`, `engine/busy.js` | `engine/graph/{index,node,keys,grid,cache,budget,schedule,present,process,verify,device}.js`, tests `tests/lab-graph-*.test.mjs` | 1 |
| **2** | Sensor and scene stages | `engine/demosaic.js`, `demosaic-again.js`, `oppose.js`, `denoise.js`, `denoise-coarse.js`, `deconv.js`, `noise.js`, `noise-fit.js`, `proxy-hq.js`, `picture.js`, `mend.js`, `heal.js`, `lens.js`, `neural.js`, `net-*.js`, `cpu*.js`, `decode-worker.js`, `stack.js`, `editor/app/decoder.js`, `editor/app/copy-kept.js`, `editor/app/stack.js`; **wave 2:** `engine/tile-cache.js`, `engine/full.js` (to delete) | `engine/graph/nodes/{raw,scene,detail,proxy}.js` | 1 (nodes against G0) / 2 (switch-overs G4, G5, G7) |
| **3** | Develop, colour and geometry | `engine/wgsl.js`, `grade.js`, `local.js`, `brush.js`, `mask.js`, `haze.js`, `light-plane.js`, `fit-sharp.js`, `finish.js`, `warp.js`, `crop.js`, `level.js`, `dcp.js`, `profiles.js`, `look.js`, `cube.js`, `icc.js`, `white.js`, `autowhite.js`, `auto.js`, `gpu.js`, `gpu-aux.js`, `known.js`, `bench*.js`, `checked.js` | `engine/graph/params.js`, `engine/graph/wgsl/*.js`, `engine/graph/nodes/{warp,analysis,masks,develop,finish,output}.js` | 1 (G1, G2) / 2 (G3) |
| **4** | Export | `engine/export.js`, `export-thread.js`, `export-worker.js`, `reduce.js`, `files.js`, `exif.js`, `editor/app/save.js`, `export-kept.js`, `eta.js`, `export-note.js`, `boards/ExportPlate.js` | `engine/graph/export.js`, `editor/ui/export/*` | 2 (G6) |
| **5** | Edit document and session | `editor/app/past.js`, `values.js`, `adjust.js`, `clip.js`, `starts.js`, `xmp.js`, `xmp-read.js`, `recipe-map.js`, `recipes.js`, `looks.js`, `pack.js`, `cube-out.js`, `reset.js`, `kept-view.js`; **wave 2:** `editor/app/session.js` | `editor/app/doc/*` | 1 (doc) / 2 (session on doc + graph) |
| **6** | Shell, navigation, settings, the move | from wave 1: `editor/index.html`, `editor/boot.js`, `editor/dc.js`, `editor/editor.css`, `editor/app/shown.js`, `name-sheet.js`, `haptic.js`, `timings.js`; `frontend/sw.js` (editor parts), `frontend/th/registry/apps.js`, `shared/contract/feed.ts`, `shared/contract/settings.ts` (photos rows), `frontend/apps/settings/photos.js`, `frontend/photos/index.html`, `scripts/site-config.mjs` (keptLab), `scripts/stage.mjs` (editor budget lines), `scripts/lab-scope.mjs`, `scripts/test-scope.mjs` | `editor/app/router.js`, `editor/app/settings.js`, `editor/ui/shell/*`, `editor/ui/motion/*`, `editor/ui/settings/*` (incl. the backup screen; `doc/backup.js` itself is WP5's) | 1 (router, shell, settings) / 3 (move) |
| **7** | Editor tools UI | `boards/EditPlate.js`, `DialPlate.js`, `CurveOverlay.js`, `GradeWheel.js`, `Row.js`, `Barrel.js`, `ToolDial.js`, `Strip.js`, `LooksPlate.js`, `editor/app/told.js` | `editor/ui/editor/{topbar,tabs,sheet,info,menu}.js`, `editor/ui/controls/*` (slider, dial, wheel, curve, picker), `editor/ui/tools/{light,color,color-editor,grading,curves,detail,effects,optics,looks}.js`, `editor/ui/looks/*` | 1 (components on mocks) / 2 (wired) |
| **8** | Layers, retouch and crop UI | `boards/MaskPlate.js`, `HealPlate.js`, `CropPlate.js`, `editor/app/masks.js`, `editor/app/heal.js` | `editor/ui/tools/{layers,retouch,crop}.js`, `editor/ui/layers/*` | 1 / 2 |
| **9** | Library | `boards/LibraryPlate.js`, `editor/app/store.js` | `editor/ui/library/*`, `editor/ui/survey-pick.js` | 1 |
| **10** | Viewer: zoom, compare, survey, aids | **wave 2:** `editor/app/zoom.js`, `zoom-fine.js`, `zoom-tiles.js`, `zoom-note.js`, `pace.js`; from wave 1: `fling.js`, `flip.js`, `moved.js`, `taps.js`, `tiles.js`, `scope.js`, `boards/ViewTools.js`, `editor/compare/**` | `editor/ui/viewer/{viewer,badge,minimap,compare,survey,scopes,overlays}.js` | 1 (overlays, scopes on mocks) / 2 (on graph) |
| **11** | AI masks (stretch) | – | `engine/seg/*`, `engine/licenses/<model>*` | 3 |

Shared-file rules:

- **One owner per file**; a change another package needs is asked of the owner (an issue in the PR thread),
  never made by the asker. The table lives in `docs/design/EDITOR-OWNERS.md` (WP0) and is the reviewer's check.
- `index.html` after wave 0 holds only the shell skeleton (frame, viewer mount, sheet mount, overlay root) and the
  CSP; nobody but WP6 edits it. Components register templates from their own modules.
- `editor.css` after wave 0 is a list of `@import url(...)` lines in a fixed order, one per package CSS file
  (`ui/tokens.css`, `ui/shell/shell.css`, `ui/editor/editor.css`, `ui/tools/tools.css`, `ui/layers/layers.css`,
  `ui/library/library.css`, `ui/viewer/viewer.css`, `ui/export/export.css`, `ui/settings/settings.css`,
  `legacy.css` = today's rules, owned by WP6 and shrunk as boards go). Each package edits only its own file.
- `session.js` is the zoom colleague's until they finish, then WP5's alone. Until then, no package imports
  anything new from it; new UI imports `doc/open.js` and `graph/index.js`.
- `wgsl.js` (WP3) and `neural.js` (WP2) are not split by anyone else.
- `shared/contract/*` changes run `node scripts/contract.mjs` in the same PR (WP6).

### 7.2 Interfaces between packages

| From → To | What | Shape |
|---|---|---|
| WP0 → all | the ownership table; IDB v2 (`db.js` `open()` → `IDBDatabase` with the §2.5 stores); `bus.js` events; `where.js` `HOME`; `dc.register/define` | §2.5, §4.12 |
| WP1 → WP2, WP3 | `registerNode(def)`, `NodeDef`, `Job`, `pool()`, `reserve()`, `submit()`, `hashOf()` | §1.11 |
| WP1 → WP5, WP10, WP4 | `openPhoto(source) → PhotoGraph`; `PhotoGraph.render/viewport/analyse/sample/toMask/fromMask/healSource` | §1.11 |
| WP3 → WP1 | develop nodes; `developParams(edit, ctx, req)`, `colourKey(edit, ctx)` | §1.11 |
| WP2 → WP1 | scene/detail/proxy nodes; `producer(tier)` names `classic1`, `classic2`, `starfish`, `bin`, `hq` | §1.4 |
| WP4 → WP6/WP7 | `exportPhoto(photo, edit, jobs, how)`; `recipesToJobs(recipes, photo)`; progress events `export:progress { done, of, eta }` | §1.11, §5.2 Recipe |
| WP5 → all UI | `doc/open.js` (get/set/batch/undo/redo/goto/variants/snapshots, `events` 'change'), `doc/controls.js` `CONTROLS`, `doc/groups.js` `GROUPS`, `doc/styles.js` `applyStyle(style, { groups, amount })`, `doc/backup.js` `saveAll(opts) → Blob`, `restore(file, decide)` | §2.8 |
| WP5 → WP10 | `session.js`: `open(id) → Promise<void>`, `photo() → PhotoGraph | null`, `events` 'open' `{ id }`, 'lost' | – |
| WP6 → all UI | `router.go(route)`, `router.back()`, `router.overlay(kind, id) → close()`, `router.on('route', fn)`; `registerScreen(name, { mount(el, route), unmount(), restore(state) })`; `settings.setting(key)`, `settings.set(key, v)`, `settings.events`; `motion.route(from, to, sharedEl?)` | §3.2 |
| WP7 → WP8 | `ui/controls/slider.js` `slider({ control, value, onInput, onCommit })`, `ui/editor/sheet.js` `registerTool(tabId, { title, sections: Section[], mount, unmount })`, `Section = { id, title, render(el), edited(): number, reset(), beforeAfter(on) }` | – |
| WP10 → WP7/WP8 | `viewer.mount(el)`, `viewer.overlay(name, el)` (crop frame, mask handles, spot rings: given the photo's transform), `viewer.transform()`, `viewer.toPicture(clientX, clientY) → { u, v }`, events `viewer:zoom`, `viewer:stage` | – |
| WP9 → WP6/WP10 | Library selection `selection() → string[]`, events `library:open { id }`, `library:survey { ids }` | – |

### 7.3 Waves and gates

| Wave | Packages (parallel) | Starts when | Gate to merge each PR |
|---|---|---|---|
| 0 | WP0 (one engineer, ~2 days) | now | `npm test`; the editor looks and behaves exactly as before (tests unchanged; screenshots at 390 × 844 equal); `npm run preflight` |
| 1 | WP1, WP3 (G1–G2), WP5 (doc, migrate, store), WP6 (router, shell, settings), WP7 and WP8 (components against `doc/open.js` and a mock viewer), WP9, WP10 (aids, overlays on mocks), WP2 (nodes against G0, not yet switched) | wave 0 merged | per package below |
| 2 | WP2 (G4, G5, G7), WP3 (G3), WP4 (G6), WP5 (session on doc + graph), WP10 (zoom, compare, survey on graph), WP7/WP8 wired | zoom colleague merged; G0–G2 merged | per package + goldens |
| 3 | deletions (G8, G9; old boards, sample pages, compare page), WP11 (stretch), WP6 the move (§3.8) last | all of wave 2 merged | full suite, goldens, phone self-test on the A15 and A35 by the owner |

Per-package gates (the truth harness — `scripts/truth/**`, goldens from release 20290b67, seam and sharpness
metrics, contact sheets, `/lab/selftest/` — is the colleague's; packages call it, not change it):

| WP | Tests that must pass | Golden comparison |
|---|---|---|
| 1 | `lab-graph-keys`, `-grid`, `-cache` (eviction, pinning, device-loss generation), `-schedule` (cancel, priority), `-budget` | `seamCheck` on synthetic nodes |
| 2 | I2 bit-exact for N1 (classic, Starfish f32 on CI), N2, L1 producers; `lab-engine-quality-*` unchanged; `lab-engine-net-*` | 100 % goldens: mean ≤ 0.3 ΔE, sharpness (Laplacian spread) ≥ golden − 2 %, seam metric 0 |
| 3 | `lab-engine-pictures-browser` bit-identical after G1; `lab-engine-quality-wb`, `-light`, `-brush`, `-grain`; I3 | fitted goldens mean ≤ 0.5 level; per-feature fixtures (each control at ± max) within 0.3 ΔE |
| 4 | `lab-editor-export-*`, `lab-engine-quality-export16*`; I1 on goldens | exported files vs golden exports: mean ≤ 0.3 ΔE, 16-bit ramps keep 65 536 levels |
| 5 | migration fixtures: every legacy record shape (v absent, v 2, push 0/1, start0, noise0, masks of each kind, brush, spots, versions, 60 steps) renders identical bytes before/after; history op/undo/redo/coalesce unit tests; XMP round-trip | fixture renders identical |
| 6 | router back-ladder test (each row of §3.3 with `page.goBack()`), cold-start guard, home return, settings persistence, reload restore, `tests/sw-browser`, `site.test` | – |
| 7, 8 | component tests at 390 × 844 and 412 × 915, light/dark n/a (editor is dark), reduced motion; slider gestures (relative drag, fine, double-tap reset, type value); crop/mask/heal flows on a RAF | a mask/heal/crop fixture edit renders as its golden |
| 9 | Library: filters, select, batch, collections, import, delete/restore | thumbnails of fixtures ≈ fitted (I3) |
| 10 | compare synced pan at 100 %, survey, badge stages, drafts (no frame > 33 ms on CI's soft GPU is not asserted; `moved.js` numbers recorded) | 100 % in compare == single view of the same edit (bit-exact) |
| 11 | model download, frozen raster round-trip, mask item kinds subject/sky | – |

---

## 8. Risks, and what cannot be verified off a real phone

| Risk | Likelihood | Mitigation |
|---|---|---|
| Starfish (210 MB) + pools + resident data exceed a 4 GB phone's real GPU memory | high | budget plan with reserve/evict (§1.6); downgrade with a badge reason; `gpu-memory.js` learns a lower budget after an OOM; export column strips |
| Exact colour maths at 100 % is too slow on the A15 | medium | measured at G4 on the phone; fallback: a 129-point f32 table at `full` (still one path for view and export, so I1 holds) |
| f32 develop textures double memory vs f16 at 100 % | low | 1.4 MP viewport × 16 B = 22 MB; pooled |
| Sensor halo 48 is not enough for some chained setting (R–L radius 3 + denoise) | medium | `seamCheck` with every slider at its maximum in CI; halo is one constant |
| Denoise/deconv re-anchoring changes exports slightly | certain, small | measured against goldens; within thresholds it is a conformance fix, else a new process (§2.3) |
| Shader compile time grows (process variants, exact/LUT, f16/f32 develop pipelines) | medium | compile behind the first picture (as `full.js` does); pipelines cached per variant set; at most 4 develop pipelines live |
| IndexedDB v2 upgrade fails or is interrupted on the phone | low | upgrade only adds stores; legacy `edits` untouched; migration lazy and idempotent; backup file before the first migration offered once |
| Parallel packages collide in shared files | high without rules | wave-0 splits, one owner per file, ownership table checked in review |
| Chrome's history intervention skips entries pushed without activation | known | push only in activations; cold-start guard at first activation (§3.7) |
| Process variants accumulate | low | thresholds decide; migrations retire variants with goldens |
| AI model sizes and licences | medium | stretch package; download on demand with size shown; licences listed before download |
| The owner's feel for the new layout differs from the design | medium | the shell, tabs, sheet and sliders are built in wave 1 on the mock viewer and tried on the phone from a preview link before wave 2 wires them |

**Only a real phone can say:** Mali timings (develop exact vs table, demosaic per tile, Starfish blocks of 16
tiles), whether a 4 × 4 Starfish block submission stays under the driver's reset threshold, real GPU memory and
when Chrome kills the tab, f16 Starfish agreement (the proof runs there), thermal throttling over a 40 MP export,
the P3 screen's colours, touch feel (relative slider drag, fine mode, sheet heights, divider grab), haptics,
the back gesture with Samsung's settings and predictive back, OPFS quota and eviction under storage pressure,
the installed-app (WebAPK) behaviour of home ↔ Photos navigation, and AI model speed. The self-test page
(colleague) carries `verify.js`'s invariants to the phone; the flight recorder's timings (`timings.js`,
`moved.js`) carry the rest.

---

## 9. Amendments (orchestrator's rulings, 2026-11-30, after wave 0)

These override the sections they name.

- **Words.** `where.js` exports `HOME` = the editor's base path (`/photos/`; it was `/lab/editor/` until 2026-12-02) and `SHELL` = `/`, the
  Thunderhead home. §3.7's "home" is `SHELL`.
- **The move (§3.8)**, done, was a search-and-replace of the literal `/lab/editor/` (about 109 places: template asset URLs,
  CSS `url()`s, tests, comments) plus the checklist; it was not a one-constant edit. New code uses `at()` from
  `where.js` in JS and paths relative to its own CSS file in CSS, so the count only falls.
- **No engine → editor imports**, types included. `engine/graph/types.js` declares the edit's shape it needs itself;
  `editor/app/doc/types.js` is the editor's.
- **IndexedDB v2 keys (§2.5):** `docs` keyPath `photo`; `history` and `settings` out-of-line keys; `collections`
  and `styles` keyPath `id`. The legacy `edits` store is written until `doc/` lands (WP5), read-only after.
- **A blocked upgrade** (an older tab holding v1) rejects with `BlockedError`: the Library says "Photos is open in
  another tab: close it" (WP9 shows it, WP6 routes it).
- **CSS order:** `ui/tokens.css`, then `legacy.css`, then the package files: a package's rule beats a legacy one of
  equal specificity.
- **Tokens** are the editor's own (`editor/ui/tokens.css`), not the shell's.
- **Owners after wave 0:** `ui/tokens.css`, `app/where.js`, `app/bus.js`, `index.html`, `boot.js`, `dc.js`,
  `editor.css`, `legacy.css` → WP6. `app/db.js` → WP5. Unassigned engine files (`acr3.js`, `compare.js`, `engine.js`,
  `engine.css`, `index.html`, `build.js`, `fresh.js`, `isolate.js`, `nets/*`) → WP3, except `nets/*` → WP2; `pkg*`,
  `NOTICES.txt`, `licenses/*` are nobody's to edit by hand (`scripts/engine-raw-build.mjs`).
- **Components** not at `boards/<Name>.js` are imported (their module calls `define` and `register`) before they are
  mounted or named in a `<dc-import>`.
- **The font** moves to Switzer with the new shell (WP6), not before: `--ed-font` in `ui/tokens.css`.
- **Machine load.** Browser suites on the software GPU time out when several engineers run them at once: run only your
  own package's tests while building, one browser test file at a time.

### 9.1 Rulings after wave 1 (2026-12-01)

- **The graph is the default pipeline in this build (owner, 2026-12-01: "Flip the engine obviously").** Every picture
  is made by the render graph (§1): `render.pipeline` = `graph` by default. The classic paths stay in the tree for this
  one release as `render.pipeline` = `classic` (Settings › Rendering › Advanced), an escape hatch the owner can reach
  on the phone the moment a Mali disagrees with the software GPU; they are deleted (G8, G9) in the change after the
  phone's self-test (`/lab/selftest/`) has passed. Nothing in the UI may depend on which pipeline is drawing. Starfish
  is the graph's best tier for the sensor stage, exactly as it is the classic path's best view: it is used at 100 %,
  for the better copy and for export in both.
- **The fall-back to classic is automatic, per photo** (`app/session/graph.js`, `ui/viewer/graph-draw.js`, `lab/engine/gpu-memory.js`):
  a photo whose open fails, whose node fails, whose device is lost for good, or that stalls goes to the classic pipeline,
  with the reason in the flight recorder and the stage badge; three in a row put the session on classic. A stall is a
  lack of progress, not a time: nothing shown and no pipeline made, no GPU work going or finished and no change of stage for
  8 s (a photo opened before) or 25 s (a first open), or nothing shown in 90 s. JPEGs, stacks and quick opens always draw classic.
- **New develop features are written once, in the shared shader and parameter code** (`wgsl.js` and its parts,
  `local.js`, `grade.js`, `finish.js`, `warp.js`, and `graph/params.js` `developParams(edit, ctx, req)`), which both
  today's frame pass (`gpu.js`, `full.js`) and the graph's develop nodes call: layers' opacity and combined mask
  items, the colour editor's ranges, skin tone, levels, per-channel curves, keystone, the vignette's and grain's shape
  controls, the defringe hues. A feature exists in both pipelines or in neither.
- **The edit reaches both pipelines through one function**: `developParams(edit, ctx, req)` makes the frame's
  settings from the document. `doc/legacy.js` `toState` remains only for records not yet migrated.
- **The graph's API is as WP1 built it** (its report, 2026-12-01): `run(job)`/`cpu(job)` in place of `plan()`,
  `reserve` + `fallback` in place of `bytes`, `inputs(ctx)` in place of `parents`, levels scaled 1, 3, 6, 12, 24,
  sensor tiles starting on the pattern's period, the edge rule done by the graph's gather, keys holding the variant
  not the process number, drafts never writing to caches, device loss told as `th-graph-lost`.
- **Settings:** `defaults.styleOnImport` is the key (the Library reads that, not `defaults.importStyle`); a Recipe's
  file-name template is `file`; packages' own remembered choices live under their private prefixes (`library.*`,
  `editor.*`, `tools.*`, `layers.*`, `viewer.*`, `export.*`, `survey.*`).
- **Screens** registered with the router give `save` and `keep` so the router restores them; `library:survey` is
  routed by the viewer package (WP10) to the survey mode.
- **Browser tests that open the editor on the software GPU** carry `readback` in the query: presenting a WebGPU canvas
  there destroys the device.

### 9.2 Process 3 (2026-12-02)

Process 3 is the only rendering (`doc/process.js` LATEST; `graph/process.js` row 3: develop `d3`, demosaic `m2`,
denoise `n2`, sharpen `rl2`, proxy `hq1`, grain `g1`, local white balance `camera-v2`). It was first a process beside 1 and
2; on 2026-12-02 the owner ruled that older edits need not keep their looks, so 1 and 2 were removed and an older edit is
mapped to 3 when it opens (§2.3). Statements below that compare with "before" or "the earlier" describe the rendering of
the earlier releases, which no build now draws. A picture (a JPEG) keeps the earlier roll-off, since its camera finished it.
What changed:

- **Highlight shoulder** (`wgsl.js` `shoulder`, in `finish()`; 2026-12-02, a tone mapper with headroom after darktable's
  filmic/sigmoid and ACR's roll-off): on the strongest display channel mx, in stops, so all three are scaled with it and
  hue and saturation ratios hold (the earlier rendering clipped each channel: oranges and skin went yellow) and nothing leaves the
  gamut. From 0.7 of white (slope 1) a cubic Hermite in log2 carries mx to white at `TOP` = 2.0, a stop past white, about
  where a Fuji sensor clips at the default exposure, ending at slope 0.3: x = log2 mx, a = log2 0.7, b = 1, u = (x−a)/(b−a),
  k = (b−a)/−a, h = k(u−2u²+u³) + 3u²−2u³ + 0.3(u³−u²), y = a(1−h). Then, by how far up the shoulder it is (u), mixed
  towards the neutral of the same strength by 0.9·u^1.25 (2026-12-03; was 0.3·(1 − 2^(−c/1.2))): a path to white that
  leaves the strongest channel where the shoulder put it. A bright sky's chroma had stayed at 20–22 where the camera,
  RawTherapee and darktable give 3–18; it is now 8–15. By u alone, not the colour's own saturation, which differs between
  sRGB and P3. A P3 file's mx is the larger of its own and sRGB's strongest channel, so wherever sRGB holds the colour the
  P3 frame matches the sRGB one (the P3 test's worst case 2.2 → 1.2 levels). Past `TOP`: 0.9 of the way to white. Anything under 0.7 is untouched. Measured on five private RAFs
  (default edit, level 2): the old shoulder (0.8 → white at 1.6, flat beyond) left 11.5 % of
  one bright sky and 5.1 % of another with the blue channel flat at 255; the new one leaves 3.4 % and 0 % at ≥ 254, keeps
  highlight chroma within 0.01 and mean level within 0.002. Against the camera's own JPEG (a bright-highlight sample) the camera's highlights are
  flatter still (0.7–1.1 → 0.93–0.97), so the earlier start costs no likeness. A picture (JPEG) keeps the old ease from
  white to 1.6. (History: the first process-3 shoulder eased 0.8 → 1.6 then washed by the earlier amount; an earlier wash
  `1 − e^(−0.55·(mx−1))` paled a blue sky, ΔE 4.9.)
- **Base curve without a profile** (`wgsl.js` `film`, 2026-12-03; the path every RAW takes unless the owner's private
  DCP set has been loaded on that phone through /lab/engine/: none ships with the site). Oklab chroma × (1 + 0.15/(1 + (C/0.13)⁴)) (`strong`:
  × 1.15 for muted colours such as skin, brick and foliage, nothing for strong ones, fading out over the scene's Oklab L
  0.55–0.75 so near-whites stay neutral; hue and Oklab lightness held, the same in every output space), then on luminance, every channel scaled with it: y → A·y(y+P)/((y+Q)(1+R·y)), A 2.414,
  P 0.008, Q 0.046, R 1.5: slope 0.42 at black (the old 1.6·y/(1+0.6y) had 1.6 and no toe: lifted, milky blacks), a toe
  rising like y^1.4 through the shadows, grey 0.18 → 0.57 encoded, easing to A/R ≈ 1.6 into the shoulder. Fitted on
  three private X-E5 RAFs to the camera JPEG and RawTherapee's tone against the scene's luminance (0.5-stop
  bins, −7 to +2.5 stops), the deepest stops leaning towards darktable's. Measured numbers: ENGINE-STATUS.md (Base curve, 2026-12-03).
- **Camera matrix without a profile** (`graph/colour.js` `fallbackOf`, `graph/twist.js`, `engine/raw/src/lib.rs`,
  2026-12-03): the decoder now hands over both of Adobe's calibrations where rawler has them (`xyzToCamA` beside
  `xyzToCamD65`), and the fallback blends them by the shot's white as a DNG's are (`dcp.js` `cameraToProPhoto`: the
  kelvin found by iterating on the blended matrix, weight in 1/T between 2856 and 6504 K); a camera with D65 only (X100VI)
  and a JPEG keep the single matrix. Then a HueSatMap of its own for the matrix it was fitted to (`twistFor`, keyed by the
  D65 matrix): Adobe's ColorMatrix alone turns bright blues and bluish near-whites towards purple and makes them too
  strong. Hue shift and saturation scale over linear ProPhoto's HSV hue, each a two-term Fourier series, the shift held
  within ±12° and the scale within 0.8–1.25 with its mean at 1, the same at every saturation and brightness; it lives in the
  colour table (no per-pixel cost). Only X-Trans V's shared matrix has one, fitted on Provia/Standard JPEGs with neutral
  settings (one X-E5, two X-T5, one X100VI) and checked on Provia files held out (an X-T5, an X-T50); the X-T4 has one
  Provia scene only, so it gets the two matrices alone. A JPEG and the made-up test camera are untouched. Numbers:
  ENGINE-STATUS.md (Camera matrix, 2026-12-03).
- **Gamut fit after the table** (`wgsl.js` `tabled`, `fitIn`, 2026-12-03): the colour table holds `colour()` up to the fit
  and every pixel is fitted after reading it, as the exact path does. The fit's knee bends faster than the table's 4 points
  a stop follow: whole strong patches of the known photo came out 4–7 levels off in their weakest channel. Pixels more than
  3 levels from the exact maths: plain 0.12 → 0.004 %, a stop over 2.36 → 0 %, Saturation 40 + Vibrance 30 3.73 → 1.29 %
  (a 97-point table would also have done it, at 3.3× the bake and 7.3 MB a table).
- **Coarse colour noise** (`denoise-coarse.js` `coarseAt`, `graph/nodes/detail.js` `coarseOf`, `full.js`): the coarse
  wavelet steps run by default, their threshold the Color noise dial's times a share by ISO (none to ISO 400, so
  base-ISO files are untouched; a third at 800; all from 3200).
- **Sharpening Radius** (`deconv.js` `radiusOf`): 1..3 spread over σ 0.7..1.6 (before, nothing above about 2.3 changed it);
  1 and below as before.
- **Colour grading** (`grade.js` `graded3`): the tint grows with lightness from none at black (full from Oklab L 0.2)
  and is shortened where it would leave the working space.
- **Highlights/Shadows** (`mask.js` COARSE and `merge`, `wgsl.js` `coarseArea`, `areas2`): the tone mask also holds the
  same guided filter on cells of 32 (four times the reach) in its z, w; the fine area moves halfway to the coarse one
  where they agree within about a stop, decided against the fine area itself, never the pixel's own brightness, so
  wires and twigs thinner than the fine kernel follow their surroundings (a first blend by the pixel's brightness lifted
  them by up to 72 levels at ±100; this one by at most 16) while the canopy-edge rim at ±100 is still evened out. Its textures are on the analysis node's ledger
  (`mask.js` `maskBytes`: +1/16 of the tone mask).
- **Vignette Highlights** (`graph/wgsl/extras.js` `vignetteShaped`): the brightness it keeps is read once exposed, not
  twice.

- **Luminance noise reduction** (denoise `n2`: `denoise.js`, `denoise-wave.js`, `graph/nodes/detail.js`, `full.js`):
  measured against the photo's own noise (`noise-fit.js` `photoNoise`: the file's, else the X-Trans V sensor's at the
  shot's ISO and DR), not noise.js's darktable table, which on X-H2/X-T4 files put it at a fifteenth of the mosaic's
  variance (Luminance barely acted at ISO 3200+). The patch-weighted blur's strength is Luminance × (2 − Detail), and
  after it five edge-avoiding à-trous levels (holes 1–16) shrink the coarse brightness detail by each level's threshold
  (`BANDS` × Luminance × (1 − 0.85·Contrast)): the mottle of ISO 6400+. Detail and Contrast are Lightroom's
  (`detail.noise.detail`, `contrast`). Reach: +96 sensor pixels (`WAVE_REACH`; the chain reads 94 round a pixel). On an X-H2 ISO 400 frame with the
  sensor's own ISO 6400 noise added (exact truth), RMS error on texture 19.8 → 11.8, flat noise 20.1 → 5.7, mottle 3.1 →
  2.2 (sqrt-luma ×1000). The frame block's sensor row (`params.js` `SENSOR`) carries Detail, Contrast, Masking and
  Starfish strength to the classic pipeline.
- **Starfish strength** (`detail.noise.starfish`): from process 3 the network's own dial (`sensorArgs` `dial`), apart
  from Luminance; **Method** (`detail.noise.method`): Starfish (auto) or Classic, which keeps the network off the photo
  (`sceneProducer`).
- **Sharpening Masking** (`deconv.js` finish pass, sharpen `rl2`): Lightroom's edge mask, from the local span over the
  brightness: 0 sharpens everywhere (as before), 100 only clear edges. Amount runs 0..300 (default 40).

- **Contrast** (`graph/params.js` `frameArgs`): process 3's slope is 2^(0.6c + 0.4c³), c = Contrast/100: the same as
  the earlier 2^(0.6c) near the middle, ×2 and ×½ at ±100 (before: 1.52 and 0.66).
- **Colour mixer** (`grade.js` `wide`): hue turn a·(0.5 + 0.55a²) rad, ±60° at ±100 (before ±29°), ±2.9° at ±10;
  its brightness reaches a stop of Oklab lightness (before: 0.6).
- **Colour grading reach** (`graph/params.js` `wider`): a wheel's tint s·(1 + 0.5s²) of its own, so saturation 100 is an
  Oklab chroma step of 0.12 (before: 0.08), the same near 0.
- **Grain** (`grade.js` `grain3`): resolution-referred (cells held to the picture, a coarser frame's grain weakened by
  cell ÷ pixel), a density change on linear light, spread 4·Y·(1 − Y). **Vignette Highlights** reads brightness once exposed.

**Colour-side features (2026-12-02, every process).**
- **Black & white** (`color.bw`, `graph/wgsl/extras.js` `mono`, rows `XA.mono`): grey = Oklab L, each hue's share ×2^(w·min(1, C/0.1))
  between the mixer's eight hues (±100 = a stop of L, about three of light), neutrals never move; grading tints it after.
  Auto (`ui/tools/bw-auto.js`) sets the mix from the photo's own hue bands, ±60 at most.
- **Brightness** (`light.brightness`, `extras.js` `brighten`): PV2010's midtone lift, up to 0.8 stop at middle grey on a
  skewed bell t^3.24·(1 − t) over the tone curve's span, none at black or white, on max/min channel (hue holds).
- **Swipe** (`ui/viewer/swipe.js`): a horizontal one-finger swipe at fit goes to the next or previous photo of the Library's
  order (a quarter of the width, or a flick); never from the screen's side (Back), at zoom, with two fingers, on chrome,
  overlays (`.vw-overlay`, `.ly-touch`), or on Crop, Layers or Retouch.
- **Brush Auto mask** (`engine/brush-auto.js`, `brush.js` `lay`, `graph/nodes/masks.js` `guideFor`): a stroke's dabs are
  gated by likeness to where it began on a 1024-px guide of the unedited copy (Oklab L, a/L, b/L): d = hypot(0.2·ln(L/Lr),
  Δa', Δb'), gate = 1 − smoothstep(0.06, 0.14, d). Stored per stroke (`auto`), so an edit never moves it.
- **Content-adaptive TTA** (`neural.js` `runExport`, `net-tta.js` `views`): at 4-view TTA each window first runs the plain
  and one flipped view and measures their disagreement on the GPU (a histogram of |v1 − v0| / (0.02 + max v0)); only where
  more than `SPLIT` = 2 % of pixels differ by over 1.6 % do the other two views run. On the X-E5 sample at ISO 250 the two
  detail windows measured 3.4 % and 4.9 % (both four views); flat windows settle on two.
- **Ultra HDR export** (`export.hdr`, `photos/app/hdr.js`, `develop.js` `HDR_STOPS` = 2): the SDR JPEG as primary, a gain
  map from the same render with `output.hdr` (roll-off off, scaled 2^−2 so two stops above white survive), log2 gain
  of (Yhdr + 1/64)/(Ysdr + 1/64) held to 0..2 and eased in over Yhdr 0.6..0.8; hdrgm XMP, GContainer directory and an MPF
  APP2 index (Ultra HDR v1). The editor's view is SDR unless Settings › Rendering › HDR preview (`render.hdrPreview`, off by
  default, 2026-12-03) is on and the screen reports `(dynamic-range: high)`: then each settled layer is also made with
  `output.hdr` and the two are mapped by the Ultra HDR display formula over hdr.js's own `gainMap` (`photos/app/hdr-view.js`,
  full headroom), and put on the canvas as `rgba16float` with `toneMapping: { mode: 'extended' }` (`graph/present-hdr.js`;
  a canvas that does not report extended range falls back to SDR for good, silently; drafts reuse the last rendition).
  The SDR path is the same calls as before (tests/lab-graph-present-hdr.test.mjs). Not seen on an HDR screen yet.

Not process-versioned since 2026-12-02 (the owner: old looks are not kept sacred): the warp's settled passes resample
by Lanczos-3, held to the middle four samples as the cubic was (`warp.js` `lanczos`, mode + 4; graph only, the classic
pipeline's settled `warper.run` uses it too, `sharp`); Lens profile and Chromatic aberration switches (`optics.profile`, `optics.ca`: `lens.js`
`trimLens`; with the fringe off on a scene the demosaic aligned, the warp reads red and blue from `unfringe`, k_g²/k_c);
the graph's pass is two programs since 2026-12-27 (`graph/nodes/warp.js`): `PLAIN`, with no look for the spots near each
read, wherever there is none to lay in (always at L0), and `CODE` with it. The numbers are the same to the bit; on a
software GPU the look was nearly all of the pass's time. An export's log (`save`) says the phone's own: ms a megapixel for
`demosaic`, `sharpen`, `warp`, `colour` and the `whole` piece, over two pieces, with `decode`, `first` and `after` in ms
(the export's own copy opened, its first piece, the HDR brightness map);
Defringe looks ±2 pixels for the edge and borrows colour from ±3 (`finish.js`).
- **Hot pixels** (`detail.noise.hot`: Off / Auto / Strong; `impulse.js`, run by `graph/nodes/raw.js` as each band of the
  mosaic is uploaded, a GPU pass into a scratch band held on the ledger by `reserve`; the CPU backend runs the same rule in
  JS; one photo's answer is kept, so an export of the open photo does not search again): a site further than k × the noise (green's `photoNoise` model, floor 0.004 of the range) past the brightest or
  darkest of its own colour within two is held to that extreme, unless the ring touching it rises with it (a real point of
  light). Auto: off under ISO 1600, k 3 → 1.5 from ISO 1600 to 6400; Strong: k 1. Part of the raw node's key. The classic
  pipeline does not run it.
- **Demosaic ratio floor** (`demosaic.js`, `demosaic-again.js` `follow`): red and blue follow green by
  (c + e)(g + e)/(was + e) − e with e = 2·√b of the sensor's noise at the photo's ISO (at least 1e-4); the old tiny floor
  blew up near black at high ISO into the single red and blue dots. On the X-H2 ISO 400 + synthetic ISO 6400 crop, with
  wavelets and Auto hot pixels: flat noise 20.1 → 5.4, mottle 3.2 → 2.2, texture error 19.8 → 11.6, chroma 12.5 → 6.7.
- **`photoNoise` guard** (`noise-fit.js`): the meta's noise is used only when every value is finite and ≥ 0 with a or b
  above zero per channel; otherwise `sensorNoise(iso, dr)` (a file whose meta carried zeros rendered flat).
- **Layer noise reduction** (`adjust.noise`): the develop shader packs it in the layer alpha (1 + sharpen) + 3·round(20·noise);
  `finish.js` decodes it and blurs bilaterally over ±3 (tolerance 0.015 + 0.05·n), luma by n, chroma by min(1, 1.5·n).
  Tiles stay seamless (lab-graph-develop-browser).
- Measured (lab-graph-sensor-browser): process 3 has no tile seams on the 240 grid and view = export; peak GPU use at
  before and after on the 480 MB budget, 112 and 115 MB (the wavelets reuse the denoise planes: no new buffers).

Not process-versioned (same picture in every process): Temp's slider runs 2,000..15,000 K on a log scale (5,477 K at
mid-travel), the range the white is made from (`dcp.js` `neutralFor`), stored values outside it are held to it as they
always rendered; a draft whose colour key is the settled frame's reads the settled 65-point table instead of baking a
33-point one (`graph/params.js` `settledKey`, `gpu.js`, `graph/nodes/develop.js`), and Highlights and Shadows left the
table's key (they are per pixel), so dragging any tone or place control no longer shifts the picture as it settles.
Drafts carry the fitted sharpening too (2026-12-03, `graph/nodes/output.js` `fitOf`, session.js `fitSharpen` for classic):
a draft is asked at the settled view's own level, so the same pass with the same settings is the right scale. Without it
the fitted draft held 0.71 (made-up photo) and 0.80 (X-E5 window) of the settled view's high-pass energy at Sharpening 40,
and the picture stepped crisp on lift; with it 0.999 and 1.000. Draft time on the software GPU: within noise (+3 % and
−6 % on a loaded machine). Draft develop/finish words are half floats (§1.9); measured banding on a ±2 EV sky gradient
with strong contrast is ≤ 0.72 levels past the exact render's, the same as f32; a draft made while Contrast itself moves
bakes the 33-point table and shows up to 2.8 levels there (the table's interpolation, not storage precision).

**AI masks and retouching (not process-versioned).** Masks are made by our own runner (`engine/seg/`: ONNX and TFLite
read into one channels-first graph, `ir.js`; WebGPU kernels, `gpu.js`, held to the CPU reference, `cpu.js`), at a
quality the owner picks in Settings › Storage (`nets.js` `TIERS`):

| Quality | Networks | Download | GPU while running | Phone time (estimate) |
|---|---|---|---|---|
| Standard | U²-Netp 320 (subject), DeepLabV3+ EdgeTPU 512 (sky) | 8.5 MB | ≤ 125 MB | 1–3 s a mask |
| High | adds IS-Net (DIS) 1024 for Subject/Background, a U²-Net trained for sky (skyseg, MIT, half weights) 320 for Sky, MediaPipe multiclass selfie 256 for People, Hair, Skin, Clothes | +195 MB | ≤ 356 MB (IS-Net: 88 MB half weights + 268 MB live; skyseg 88 + 117 MB) | 5–20 s a Subject mask |

IS-Net's weights are rewritten to half floats at build (`f16.js` `onnxToHalf`; masks within 0.6/255 of float32), kept
half on the GPU and unpacked in the convolution (`unpack2x16float`); activations are float32. The people network's
MobileViT attention is read as views (`tflite.js`: reshape/transpose chains aliased, `psoftmax`, `psum`, broadcast
`bc`). Every map is taken to the photo's edges by a guided filter (`REFINE`). A large network runs only where
`deviceMemory` ≥ 6 GB and is let go after each mask; otherwise the small one makes it and the layer says so.
Background is the Subject raster with the item's `invert`; People and parts are Subject items. An AI item freezes
`raster.source` ({ kind, point? }) beside its model; a missing PNG is made again from them by the named network under
its own blob name (`seg/layer.js` `remake`, `rasters.js` `onMissing`). The export reads the same raster as the view
(`rasters.js` `attach`, through `graph/params.js`). 

**Best quality (ONNX Runtime Web, `seg/best.js`, `ortrun.js`, `bestrun.js`).** Transformers are not hand-run: the
best networks run in ONNX Runtime Web 1.31.1 (MIT), WebGPU execution provider, WebAssembly (threads where isolated)
where WebGPU is missing, fails, or a half-float graph meets a GPU without `shader-f16`. The runtime is read out of the
pinned npm tarball by `scripts/seg-model.mjs` (version, tarball and each file pinned by SHA-256) and served by this
site only; the worker loads it from the `th-seg` cache as blob URLs (the worker has no CSP; the editor's is unchanged).
Each network is downloaded only from Settings › Storage › AI models (size, licence, what it enables, Download/Delete
with progress) or in place the first time a mask needs it (`sheet.js` `prepare({ nets })`), and offered only where
`deviceMemory` reaches its `minMemory`:

| Network | Does | Download | Licence | Phone |
|---|---|---|---|---|
| BiRefNet general, fp16, 1024 | Subject/Background | 490 MB | MIT | ≥ 8 GB and a GPU with shader-f16 (about 2.6 GB at once) |
| BiRefNet general trained at 512, fp16 | Subject/Background on a phone | 473 MB | MIT | ≥ 6 GB (463 MB weights + 1.03 GB live as float32; about 1 GB with half floats). Against the 1024 model on public photos: IoU 0.99 on hair and a hat, 0.79 on bare winter branches, where it loses the thinnest twigs |
| MediaPipe Face Landmarker (iris points), with the face parser | Iris and Sclera | 2.6 MB | Apache-2.0 | with the face parser; runs on this site's own runner (CPU, about a second) |
| SAM 2.1 Hiera-Small, fp16 | Object (tap to select) | 92 MB | Apache-2.0 | ≥ 4 GB |
| SegFormer-B5 face parsing, 512 | eyebrows, eyes, iris, sclera, lips, teeth, face skin | 340 MB | NVIDIA NC + CelebAMask-HQ (research only) | ≥ 6 GB |
| RF-DETR base, fp16, 560 | finds each person (parts parsed per person crop) | 55 MB | Apache-2.0 | ≥ 4 GB |
| LaMa (big-lama), 512 | Remove | 208 MB | Apache-2.0 | ≥ 4 GB |

Object: the encoder runs once a photo and its answer is kept as half floats beside the photo (OPFS
`masks/<photo>/sam.emb`, 33.6 MB); each tap, minus tap or box is one decoding, shown live over the photo
(`ui/layers/pick.js`); the item records `source: { kind: 'object', taps, box }` for `remake`. People's parts: RF-DETR
boxes → MediaPipe's people network per padded crop → for face kinds, the face box from its face class (× 1.7) → the face
parser; iris and sclera are the eye class inside or outside each iris's circle from MediaPipe's face landmarks (points 468–477, on the face crop at 256), with the old lightness split only where the landmarks are missing or miss the eye; laid by max and guided to the photo's edges.

Retouching (`engine/heal.js`): Heal fits a membrane, a multiplicative harmonic field to the third order, by weighted
least squares on 32 ring samples at 1.2 r, with outliers (over 3× the median miss) refitted out and a ridge as
samples thin; Clone copies; Remove searches wider. Source choice scores 32 directions × 3–4 distances by ring misfit,
structure in the source (`busy`) and overlap with other spots and sources (`repeat`). A brush stroke is a spot with a
`path`: discs ≤ 0.8 r apart sharing one offset, the ring masked off the stroke, each disc's opacity 1 − (1 − o)^⅓;
all spots together hold at most 32 shader places (`placesOf`). Visualize spots is a high-pass (luminance less a σ 2
blur, ×4) thresholded to white for detail darker than its surroundings (`ui/layers/spots.js` `dustFilter`, an SVG
filter on the view only). The heal is evaluated per pixel from uniforms in the sensor-stage passes, so view and export
agree at every zoom. Remove (content-aware): the brushed or lassoed region (Retouch › Remove, Brush or Lasso) is cropped with a context
margin (max(24 px, 0.75 × its size)) at the sensor's full resolution (`engine/patch.js` `cropFull`, pixels by
`full.js` `crop` in the copy's form; a crop over 2048 px falls back to the editing copy, `cropFor`), filled by LaMa at
512 for structure in the segmentation worker, and, when the crop is larger than LaMa saw, its fine detail put back by
guided texture transfer (`seg/detail.js`: the fill is the low part, each 16 px block's detail copied from the block
round the hole whose low part matches best, cosine-blended, gain-matched), so the patch is sharp at 100 % and in the
export; taken back to camera values and kept as an RGBA16 patch beside the photo (OPFS
`masks/<photo>/<blob>.patch`); the spot records `patch: { blob, model, rect, w, h, lasso? }`. The warp pass lays
patches in from an atlas texture (binding 3, up to `PATCHES` = 8) at their sensor rectangles, after the raw sample, so
view and export are the same pass; a lost patch is made again from the spot (`seg/remove.js` `remake`). MI-GAN (MIT,
28 MB) was compared and left out: it smears and invents figures where LaMa continues lines and texture.

Sky was compared on trees against the sky (DeepLab EdgeTPU, skyseg, SegFormer-B5 ADE20K): skyseg keeps the sky
between twigs and leaves where DeepLab leaves blobs unmasked and SegFormer halos the branches, so it is the High sky
network; DeepLab stays the Standard one and the fallback. BiRefNet was compared with IS-Net on hair, people, a skater
in a crowd, a dog and bare branches: BiRefNet takes the whole person (IS-Net often only hair and hat) and every branch.
