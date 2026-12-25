# The truth harness

What the Photos editor shows at 100 % and what it exports, measured on real 40 MP X-Trans files, against the last good
release and against ground truth, with pictures a person can look at. It exists because a merge (3e911de6) shipped a
100 % view that was soft, ghosted and blocky and no test noticed: every test used a software GPU, a small made-up photo,
and compared new code paths only with each other.

The target is the best picture against the reference raw developers (the camera's own JPEG, darktable, RawTherapee) and against
ground truth, not a match with an earlier render of ours. The last good release is a guard against accidents: moving the
gate (`scripts/truth/gate.json`) on purpose is allowed, with the measurement beside the change.

## Where the data lives (read this first)

This repository is public. **No personal photo, its pixels, name, EXIF or any crop or picture derived from one ever
enters it**, nor a test log, nor an Actions artifact.

| What | Where |
| --- | --- |
| Public CC0 RAFs (raw.pixls.us), listed with URL and SHA-256 in `scripts/truth/public.json` | the OS temp folder: `$TMPDIR/th-truth-public/` (the CI sample at `$TMPDIR/th-photos-engine-sample/`) |
| The owner's own RAFs, camera JPEGs and anything made from them (crops, sheets, reports) | `/home/user/th-truth/private/` and `/home/user/th-truth/out/`: outside the repository, never copied in |
| The phone's self-test reports and crops | the private bucket, `selftest/<day>/<id>/`, behind the owner's sign-in; kept 14 days |
| Committed | code, `public.json`, and `golden-xe5-8509.json`: numbers measured on the public sample, no pixels |

The owner's RAFs come from the workshop (Settings › Files for the workshop): `node scripts/workshop.mjs list`, then
`node scripts/workshop.mjs get <name> /home/user/th-truth/private` (it only reads). The Drive connector cannot fetch
them (Google refuses files over 10 MB through it).

## The parts

`scripts/truth/measure.mjs` is the one yardstick for picture changes (named cases, one definition per metric, a table per commit, `--compare`): see `scripts/truth/README.md`.

All are Node scripts that drive headless Chromium with a software WebGPU (SwiftShader), the same flags as the browser
tests. `CHROMIUM_PATH=/opt/pw-browsers/chromium` in agent sessions.

| Script | Does |
| --- | --- |
| `scripts/truth/fetch.mjs [id…]` | fetches the public corpus, checks each SHA-256 |
| `scripts/truth/render.mjs` | one build, one RAF, through the real editor (below); lossless PNGs and a manifest |
| `scripts/truth/compare.mjs` | two renders of a photo: lined up, measured, a contact sheet |
| `scripts/truth/synth.mjs` | truth by construction: a scene whose every pixel is known, mosaicked, noised, demosaiced, scored |
| `scripts/truth/camera.mjs` | colour (ΔE2000) and lens geometry against the camera's own JPEG |
| `scripts/truth/golden.mjs` | writes the CI check's reference numbers from a render of the public sample |
| `scripts/truth/selftest-fetch.mjs` | lists and fetches the phone's self-test reports (outside the repository) |
| `frontend/lab/selftest/metrics.js` | the measures, shared by the Node scripts and the phone page |
| `tests/harness/truth-zoom-browser.test.mjs` | the check (below; a harness check since 2026-12-02: too long for a CI part) |

### A build to compare against

The last good release before the regression is 20290b67. Check it out read-only beside the working tree:

```sh
git worktree add --detach <scratch>/rel 20290b67
ln -s "$PWD/node_modules" <scratch>/rel/node_modules
mkdir -p <scratch>/rel/frontend/ui/fonts && cp frontend/ui/fonts/* <scratch>/rel/frontend/ui/fonts/
```

render.mjs serves a checkout with its own `scripts/serve.mjs`, so each build runs exactly its own code.

### render.mjs

```sh
node scripts/truth/render.mjs --root <checkout> --raf <file> --out <folder> --label rel \
  [--edit local] [--interact] [--export] [--gentle 1] [--neural --starfish-points 1] [--dpr 2] [--n 6] [--fitted-only]
```

It opens the RAF the way the owner does (the Library's store, then the session) at 412 × 915 CSS pixels, reads the fitted
view, then for each place double-taps the photo there (the zoom keeps that point under the finger at 100 %), waits until
the view is made and nothing more is being made, and reads the 100 % canvas ("Full detail", the classic demosaic) and,
with `--neural`, Starfish's canvas laid over it. Each crop is saved with the sensor rectangle it holds. The places are
chosen once a photo (`<out>/points.json`: the most detailed windows by local variance, the centre, a corner) and
reused, so every build looks at the same scene.

- `--edit local` moves Highlights −40, Shadows +40, Clarity 30, Texture 20 first: the controls that read the tone mask.
  The 3e911de6 ghost shows only with these.
- `--interact` captures the first place again after a pan away and back, a tone edit, the edit undone, and a sharpening
  and noise change.
- `--export` also makes the middle 512 × 512 of each view through the export's path (a deep view, as engine/export.js
  asks): the 100 % view must equal it within dither.
- `--gentle 1` starts the page as if the GPU had reset once while making the full detail and Starfish (engine/gentle.js):
  the 100 % view is then drawn as several smaller regions, as on a phone that reset (the A15). 3e911de6's blocks were
  worst on this path.
- `--fitted-only` reads the fitted view alone (for camera.mjs).
- Time on the software GPU: about a minute to open a 40 MP RAF and a minute a 100 % view (826 × 1301 at `--dpr 2`).
  Starfish is far slower there: use `--dpr 1` and one place.

### compare.mjs and reading a contact sheet

```sh
node scripts/truth/compare.mjs --a <out>/rel --b <out>/new --out <sheet folder> --title "…"
```

Private photos: the sheet folder must be under `/home/user/th-truth/out/`.

Each crop of B is lined up with A's by cross-correlation of gradients (the releases' decoders start the mosaic up to
3 sensels apart: 7728 wide on 20290b67, 7725 now) and cut to what both hold. `index.html` then shows, per place and step:

- **A | B | |A−B| × 8**: the middle 512 × 512 at 1:1. Where the builds agree the difference is black with faint
  dither. A ghost shows as a shape from elsewhere in the photo; seams as straight lines on a grid; softness as edges.
- **shift** and its correlation: should be within ±3 px and above 0.9.
- **mean / max, PSNR, SSIM** between A and B.
- **sharpness A → B**: the variance of the Laplacian, and the ratio. Under 0.9 is softer.
- **seams A, B, |A−B|** at periods 96, 32, 16, 6, 3 px (96 is engine/tile-cache.js's tile): how far the strongest
  phase of the luminance step at that period stands above the median phase. A natural crop scores up to about 0.5 at 96
  (only 8 periods fit), so read B **against A at the same place**, and read the seams of |A−B| (near 0 when nothing
  tiles). Marked red above 0.25.
- **false colour**: the chroma's high-frequency energy against the luminance's.
- **100 % against the fitted picture**: each view averaged to the fitted scale and compared with the fitted picture
  there (mean and 99th percentile in levels). About 2 / 14 on a sound build; a ghost is far larger. (A capture after a
  tone edit is compared with the fitted picture from before it, so it is large by design.)
- **zoom vs export**: within each build, the 100 % view against the export's path for the same rectangle.
- `summary.json` holds every number.

### synth.mjs: truth by construction

```sh
node scripts/truth/synth.mjs --roots rel=<checkout>,new=. --crops <png>,<png> --out <folder> [--n 480]
```

A clean base-ISO 100 % crop is taken down 3× (Lanczos), so each pixel is the mean of nine measured ones: that is the
scene truth. It is turned into white-balanced camera values as engine/known.js does, laid on the X-Trans pattern the
decoder reports, and given the sensor's own shot and read noise (engine/noise.js) at ISO 160, 1600 and 6400. Each build's
classic demosaic, classic followed by its noise reduction at the editor's starting strength, and Starfish make it back;
the floats are scored before any tone curve with known.js `score` (PSNR, colour-only PSNR) plus SSIM and a chroma error.
This is fair to a neural demosaic: the truth is a picture, not another demosaic's output.

### camera.mjs

```sh
node scripts/truth/camera.mjs --render <out>/<label> --raf <file> [--jpeg <beside.jpg>]
```

The fitted view against the JPEG the camera embedded (or one beside it): the brightness gap in stops and ΔE2000 mean,
p90, p95 after it (engine/compare.js), and a radial model fitted to block shifts: `k` is the lens distortion the two
disagree by, the residual what is left. The owner's Adobe profiles are private and not in the repository: the editor
uses what it has, and the report says which.

## The CI check

`tests/harness/truth-zoom-browser.test.mjs` opens the public X-E5 sample in the real editor (skipped when the sample cannot be
fetched), moves the tone-mask controls, double-taps to 100 % at a detailed place and asserts, reading the canvas:

1. no seams beyond the release's at that place (+0.1) at 96, 32 and 16 px, after the zoom, after a pan away and back
   (which must give the same picture) and after a tone edit while zoomed;
2. the 100 % view equals the export path's render of the same rectangle within dither (mean ≤ 1, max ≤ 12);
3. its sharpness is 0.9–1.15 × the release's (`scripts/truth/golden-xe5-8509.json`, measured by render.mjs on 20290b67);
4. averaged down, it agrees with the fitted picture as well as the release's did (catches a ghost).

A second case opens the page as if the GPU had reset once (gentle.js level 1), so 100 % is drawn in tiles, the path a
phone takes after a reset, and checks seams, sharpness, the fitted picture and the export the same way against the
release's tiled numbers (`tiled` in the golden file). 3e911de6 failed both: in one pass at sharpness ×0.84 and a ghost
(10.3 against 2.1 from the fitted picture); in tiles with a hard seam (96 px: 1.42 against 0.56).

Classic only: Starfish at 100 % takes many minutes on a software GPU. To renew the golden numbers after a deliberate
change of the picture: render the public sample on the new reference build with `--edit local`, then
`node scripts/truth/golden.mjs --render <out>/<label> --tiled <gentle out>/<label> --write scripts/truth/golden-xe5-8509.json`.

## The phone as the instrument

`/lab/selftest/` runs on the phone itself, on the GPU the owner has (a Mali on the Galaxy A15 and A35). It is run once
and measures everything the editor's tuning needs (2026-12-10; about 15 to 20 minutes for the full run, 3 for the quick
one). Pick a photo from the editor's Library and press Run. A run is a list of stages (`plan.js`), each in a page of
its own: the page reloads between them, so each starts with a chip nothing else holds and with its own switches set
before the engine loads. What is done is kept in localStorage, so a stage that kills the page is itself a finding: open
the page again and the run marks that stage `died` and goes on with the next (a stage is never tried twice).

| Stage | What it is | What it measures |
|---|---|---|
| `editor-kept` | the real editor in a frame (`/photos/?open=<id>`, driven from inside by `inside.js`): opened from its kept copy, fitted, the warm-up, 100 %, two pans, a control dragged at 100 % and fitted (a finger as app/pace.js counts them; a preview, nothing saved), an export's pieces with the viewer up | each step's time to rest, long tasks, frames' pace while dragging, resets of the chip and how the viewport waited, faults, the budget's peaks and refusals, the editor's own timings, the network that ran |
| `editor-fresh` | the same, the photo as if for the first time (`thFlip.noKept`, `noBlocks`): decoded, its copy made | the same; this is the open that reset the chip in a loop in 2026-12 |
| `editor-fresh-nowarm`, `-oldbackdrop` | a fresh open with one suspect switched: no warm-up (`warm: false`), the backdrop copied from the canvas on every layer as before (`backdrop: 'canvas'`) | which of them, if any, brings the resets back (a reset here is a note, not a failure) |
| `engine-auto` | the engine alone (`stages.js`, `run.js`), the shipped network | the network compiled and proved and its first 1024 px square; that square searched for a block border (`seamScan`); three places made by the 100 % view and by the export, classic and the network's, and whether they agree (metrics.js); an export's pieces timed one by one and the whole export at that rate; a piece asked again (its blocks kept?); Ultra's pieces |
| `engine-f32` | the same network with full floats (`thFlip.f32`), where the chip has half floats | half floats against full: time, and the picture's difference from the shipped square |
| `shaders` | every network compiled and run on a made-up 960 px block, half floats and full, no photo | compile and pipeline times, a block's time, compile errors, a silent fall-back |

The verdict is plain words: what failed (the shipped network not running, a reset in the editor as shipped, a stage
that killed the page, squares that disagree) and what was measured. The switches are test switches on `globalThis.thFlip`
(app/session/graph.js); a frame named `th-selftest` reads its own from the tab's session storage, and photos/boot.js
loads `inside.js` in that frame only. A RAF picked from the phone runs the engine's stage alone (it lives in one page).

**Send to Thunderhead** puts the report (`v: 2`: the device, the plan, every stage's numbers, the verdict) and up to 12
squares as PNGs into the private bucket (`PUT /v1/selftest/:id/:name`, the owner's sign-in
only; `GET /v1/selftest` lists them and `GET /v1/selftest/:id/:name` reads one, for the owner's
phone or a read-only `ci` key). Nothing is logged; the daily prune removes reports after 14 days.
An agent reads them via a `ci` key or with the account's storage, as scripts/workshop.mjs reads the
workshop: `node scripts/truth/selftest-fetch.mjs list`, then `get latest` (into `/home/user/th-truth/selftest/`; it
refuses a folder inside the repository). The report also carries gentle.js's levels (how many resets each job is
blamed for), the GPU budget the phone has settled on, and the editor's own timings made during each editor stage.
Each stage also names the slowest programs the chip compiled (`shaders.slow`: the entry point and the size of its code,
when it was asked and how long it took; the editor's frame watches its own), and a dragged control says where its time
went (`steps.drag100.sched`: the scheduler's grants, ms given to the page and ms waited behind the GPU's queue; `nodes`:
each node's runs and ms during the drag). `shaders.devices` and `shaders.ended` count the graphics devices the page made
and say when and why each ended: this repository's software browser ends the device itself after each canvas picture
('destroyed', no fault told), so every program compiles again there; the phone's times show no sign of it.

The A35's run of 2026-12-10 (release 39ef280, 948 s, pass): no reset in any stage, Anvil ran, half floats a quarter
faster than full (a 960 px block 1.22 s against 1.67 s). What it changed: the geometry pass took 5.4 s to compile, asked
only when the first picture reached it, so the programs are now compiled when the engine is made (`warmPipelines`); a
100 % view's first Starfish part waited for four blocks (7 to 8 s), so parts now come fewest-blocks-first (`soonest`);
a pan made a full layer only to replace it (3 s), so the network now follows the preview. A dragged control drew about
5 pictures a second at either zoom, each of seven or eight submissions, with no long task on the page and display
frames up to 166 ms apart: the chip was the limit. So a picture is spared the work it repeated (eval.js `SPARE`): the
geometry is kept from one draft to the next while a tone control moves (`steady`), a finishing pass with no effect on
hands its input on (`through`), and a layer made as one piece is written straight into its back buffer (`dest`); no
pixel changes. What that is worth was not measured on the phone: the self-test now drags the control both ways
(`steps.drag100`, and `steps.drag100long` with `SPARE` off) and says the pictures a second of each.

**The speed test** (2026-12-24; its own button, no photo, up to 11 minutes) says what a network costs on this chip before
one is trained (`speed.js`; Supercell's own runner `super.js`, the layers `ways.js`, the shapes and choices `shapes.js`, the stopwatch `clock.js`). Its numbers
and weights are made up; nothing of the owner's is read, and its report goes the same way with no squares.

| Stage | What it measures |
|---|---|
| `speed-anvil` | the shipped network's 1056 px window: each layer (`layers`: least and middle ms), one fine and one coarse layer's two kinds of pass apart (`split`), the whole window at first (`windowMs` the least of five, `firstMs` the middle) and over and over for a minute (`soak`, `lastMs`): a photo is a minute of this, and a warm chip slows |
| `speed-super` | Supercell's own runner (`engine/net-super.js`) on untrained numbers, in the shapes in training (`SUPER`), whole 1056 px windows as Photos would run them, first and last passes too, with the shipped network's window before, between and after (`supers`; `share` as below) |
| `speed-ways` | the chip's most (`peak`: sums, and reads from 16 KB, 256 KB and 8 MB, in a buffer and a texture), then one residual layer made many ways on five sizes: as shipped, Winograd F(2,3) and F(4,3) in three passes (`parts`: in, multiply, back), nine plain taps, 1 × 1, each channel by itself; how the multiply is best cut (`best`: outputs at once `N` × 4, weights in a texture, the layer's counts written in, and for each Winograd its own rows of tiles at a time, on the fine layer and on the coarse one). At the end each way as it is best cut, one after the other (`last`): only those rows say which is quickest. `off` is the most a way strays from plain sums, as a share of what the layer gives: what half floats lose. 0.1 or more is `wrong`: never chosen |
| `speed-designs` | untrained shapes (`DESIGNS`), each a chain of its real layers made the ways found quickest, by part (`by`), against the yardstick: the shipped shape made the shipped way (`anvil`, `now`), read first, between the ways and last. `share` is a shape's part of the shipped network's time by what the yardstick took at that moment (`at`: seconds into the stage), a line drawn between its readings |

A shape's chain ends with the layer that makes the numbers its head turns into colours. The head itself is about an
eighth of the shipped network's multiplies: a bank of small networks, one for each of the pattern's 36 places (`prepSafe` and `head` in
`speed-anvil`'s layers). `anvil`, `slim` and `full` have that `bank`; `half`, `six` and `slimd` (`slim` with no bank) are `direct`:
the last layer's numbers are the colours. A bank's time is not measured again but added: that part of the yardstick it was in
`speed-anvil` (`head`: its ms, `of` those layers' ms), so it slows as the rest does. `full` and `share` are with it, `ms` and
`by` without; when `speed-anvil` told no time, the words say that the head is left out.

Read it with care: the small passes that fold the sensor's pattern in (`prep`), weigh the bottom's channels (`sca`) and, for
a direct head, lay the picture out are left out of every shape and of the yardstick, so compare `share`, not `ms` with
`windowMs`. `drift` is the last reading beside the first: away from 1 and the chip had warmed, or had not been awake. The rows
that tell the most come first and each is kept as it is made, the minute's curve too, so a stage out of time (`cut`) or a page
that died still says what it had. No submission is longer than about 0.4 s (or one layer) by the chip's clock or the page's, two
are queued at most, and work the chip refuses, a chip reset on the way and a time of 0 are errors (`err`), never a quick way.
Times are the chip's own clock (`timed: chip`; the browser rounds it to 0.1 ms, so short work is repeated to about 30 ms), else
the page's, which also takes over from a chip's clock that stands still. A strip of tiles fills the chip's groups of 16 lanes
as nearly as it can (`fitRows`): cut like small tiles, large ones left two lanes of three idle on the coarsest layers.

The network's shaders are also compiled with no GPU at all in CI (tests/lab-net-shaders.test.mjs: Dawn's null backend
from the `webgpu` dev package, with `shader-f16` on, every network and float kind), since the software GPU has no half
floats and a half-float compile error once left every phone on the older network unseen. So is the speed test, every way and
option and its three stages at the phone's own sizes (tests/lab-selftest-speed.test.mjs); that each way's sums are right is
checked in full floats on the software GPU (tests/lab-selftest-speed-browser.test.mjs), and what the stopwatch and the choice of
the best make of known times with no GPU at all (tests/selftest-clock.test.mjs).

The page needs the editor's isolation for its threads: `/lab/selftest/` in sw.js's isolated pages (`EDITOR`), and the
API's address in its CSP at stage time (`OWN_PAGES` in scripts/site-config.mjs).

## Fast fixtures and caches (2026-12-02)

A 100 % render of a 40 MP X-Trans RAF takes about 150 s on the software GPU, and the editor's first open of a RAF makes a
full-size "hq" kept copy that takes about 12 minutes. Most checks do not need 40 MP: they need real sensor values, the real
pattern and levels. `tests/helpers/real-crop.mjs` gives them that on about 1/16 of the pixels.

- **The window.** The RAF is decoded once by the engine's own decoder (`decode-worker.js`, in headless Chromium) and a
  1920 × 1278 sensor window around the centre is cut on the 6 × 6 pattern's grid (origin a multiple of 6, so `meta.cfa` and the
  phase are unchanged; the decoder's 3 × 3 editing copy is cut from its own). It keeps black, white, white balance, colour
  matrices, ISO, DR and orientation; `meta.crop` says where it was cut. It is the test's `decoded` source for
  `graph/index.js openPhoto` (`__real.decoded` in the page, via `prepare(page)`), or, for editor-level tests, a RAF-kind
  photo in the Library whose file is only the RAF's header and camera JPEG, with the window laid as its kept copy and handed to
  the graph's sensor side (`importCrop`: the editor opens it on the graph from the kept copy; stack-format photos, `engine/stack.js`,
  open on the classic pipeline only, so they cannot stand in).
- **Lens correction is off in a window** (`meta.lens = null`). The RAF's lens tables are splines of the distance from the
  frame's centre, normalised to the frame's diagonal; the engine has no notion of a window's offset in the frame, so applying
  them to a window would bend and darken it about the wrong centre. A window therefore renders with no distortion, vignetting
  or fringing correction. Checks about the lens itself need the whole file. (A product hook, if wanted: `meta.crop` is already
  there; `lens.js` `lensTable`/`fringeOf` would take the window's offset and the frame's size from it.)
- **Switches** (environment, or `--full` on the command line): `TH_FULL=1` the whole file (the harness tests' old behaviour);
  `TH_RAF=<path>` any local RAF, a private one included (nothing here writes it, a window of it or a cache of either anywhere but
  the cache folder, outside the repository); `TH_WINDOW=WxH@cx,cy` the window; `TH_CACHE_DIR` the cache; `TH_RESULT_DIR` where
  `report()` also writes each result as JSON. `npm run test:harness` runs the windows; `TH_FULL=1 npm run test:harness` the files.
- **Caches** (`TH_CACHE_DIR`, default `<os.tmpdir()>/th-test-cache`; CI: `actions/cache` on `$RUNNER_TEMP/th-test-cache`):
  the window (`crop-<key>.json/.bin`, key = SHA-256 of the RAF + the decoder's build + the window; a hit opens in milliseconds, a
  miss costs one decode, about 10 s) and an editor kept copy (`kept-<key>`, key = RAF's SHA-256 + the engine's build, `keptKey`,
  `saveKept` after the better copy is made, `restoreKept` before the photo is opened: no twelve-minute copy the second time).
  The RAF's own hash is remembered by path, size and mtime (`hashes.json`).
- Measured: the window's first cut 9.5 s, from the cache 16 ms. Everything else on the software GPU is first-render cost: the
  made-up photo's first 100 % render takes about 60 s on SwiftShader (the shaders and pipelines are compiled on first use) and
  the second 22 ms. A persistent browser profile (Dawn's own `DawnWebGPUCache`) does not shorten it (61 s, then 66 s): SwiftShader
  compiles again whatever is cached.

### A faster software GPU: Mesa lavapipe (tried, not available)

Tried 2026-12-02 on Chromium 158 (Chrome for Testing) with `mesa-vulkan-drivers` 25.2 installed from apt (`lvp_icd.json`; the
Vulkan loader enumerates "llvmpipe (LLVM 20.1.2, 256 bits)"): `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json` with
`--use-vulkan=native`, `--use-angle=vulkan`, `--use-webgpu-adapter=vulkan` or `default`, `--ignore-gpu-blocklist`,
`--disable-gpu-sandbox`, `--enable-webgpu-developer-features`. Every combination exposes the same adapter, "SwiftShader Device
(Subzero)" (a bad ICD path gives no adapter at all, so the loader path is used, but lavapipe is never offered to WebGPU), and the
made-up photo's first render took 41–77 s on all of them, as on SwiftShader (64 s): the same renderer. There is therefore no
opt-in switch; the flags stay in `gpuArgs()` (tests/helpers/real-crop.mjs). A Chromium build whose Dawn offers the system's
Vulkan CPU adapter would be needed.

## The fan-out (`.github/workflows/fan.yml`)

Run by hand (Actions minutes are free on this public repository, and parallel jobs are cheap):

```sh
gh api repos/braydenparker000/thunderhead/actions/workflows/fan.yml/dispatches \
  -f ref=<branch that holds fan.yml> -f 'inputs[ref]=<full commit SHA or branch to test>' [-f 'inputs[what]=all|heavy|harness|truth'] [-f 'inputs[full]=true']
```

- **heavy**: `scripts/test-part.mjs k 12 --slow` in 12 parts dealt by `ciWeights` (the `ci` times in
  `scripts/test-durations.json`: what CI measured on 2026-12-02, and an estimate, listed in `ciEstimated`, for each file those
  runs never finished), a 45 minute limit, a progress line a minute (`TH_HEARTBEAT_S`) and a stall limit of 25 minutes of
  silence (`TH_QUIET_S=1500`; the default five minutes ended three of five parts in the 2026-12-02 runs, each on a single test
  that is silent for longer). Each part prints its `test-durations` line: replace the estimates in `ci` with what it prints.
- **harness**: each `tests/harness/*-browser.test.mjs` on the window (or the whole file with `full`).
- **truth**: `render.mjs --pipeline graph --n 3 --only <i>` and `pair.mjs` for each public photo × place (8 × 3 jobs): the
  classic 100 % view and the graph's crop of the same rectangle, side by side with the difference × 8, and the ΔE2000 numbers
  against `gate.json` (floor + flip, as the harness tests have it).
- **gather**: `gather.mjs` puts every job's numbers in one table in the run's summary and is red if a pair is past the gate (floor + flip).

Jobs hand their results to `gather` through `actions/cache` (one key a job and run), not artifacts: SECURITY.md §12.2 forbids
`actions/upload-artifact`. The side-by-side PNGs are therefore in the cache (`gh cache list`), the numbers in the summary. To
have downloadable PNGs, an owner who accepts public-corpus pictures as artifacts adds `actions/upload-artifact` (pinned by SHA)
after the `truth` job's last step. Only the made-up photo and the public CC0 corpus are used; no private photo enters CI.
