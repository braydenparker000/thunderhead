# The truth harness

What the Photos editor shows at 100 % and what it exports, measured on real 40 MP X-Trans files, against the last good
release and against ground truth, with pictures a person can look at. It exists because a merge (3e911de6) shipped a
100 % view that was soft, ghosted and blocky and no test noticed: every test used a software GPU, a small made-up photo,
and compared new code paths only with each other.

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

`/lab/selftest/` runs on the phone itself, on the GPU the owner has (a Mali on the Galaxy A15 and A35). Pick a photo
from the editor's Library (or a RAF from the phone): the page opens it with the editor's own session, then at three
places (the two most detailed, the centre) makes a 512 × 512 square four ways through the engine's real full-size paths:
the 100 % view (as zoom.js asks), Starfish's view (as zoom-fine.js asks) and the export's path for each. It measures them
on the phone (the same metrics.js): seams, sharpness, false colour, and 100 % against export. A plain verdict says pass
or fail and why, with the squares.

**Send to Thunderhead** puts the report (GPU adapter, memory, cores, build, timings, every measure, zoom.js's stage when
it says one) and the 12 squares as PNGs into the private bucket (`PUT /v1/selftest/:id/:name`, the owner's sign-in
only; `GET /v1/selftest` lists them, `GET /v1/selftest/:id/:name` reads one). Nothing is logged; the daily prune
removes reports after 14 days. An agent reads them with the account's storage, as scripts/workshop.mjs reads the
workshop: `node scripts/truth/selftest-fetch.mjs list`, then `get latest` (into `/home/user/th-truth/selftest/`; it
refuses a folder inside the repository). The report also carries gentle.js's levels (how many resets each job is
blamed for) and the editor's last `detail` and `fine` timings.

The page needs the editor's isolation for its threads: `/lab/selftest/` in sw.js's isolated pages (`EDITOR`), and the
API's address in its CSP at stage time (`OWN_PAGES` in scripts/site-config.mjs).
