# The photo engine: where it stands (2026-12-03)

A short, current account. The long working note, with how each classic stage works and the traps met, is
[engine/raw/STATUS.md](../../engine/raw/STATUS.md). The design contract is
[EDITOR-ARCHITECTURE.md](../design/EDITOR-ARCHITECTURE.md) (§1 the graph, §9 and §9.1 the rulings). How
image quality is measured is [TRUTH.md](TRUTH.md). Before 2026-12-02 this page held the 2026-11-09 handoff; its
account of the decode and colour stages is still true and lives on in STATUS.md.

**Nothing below has been measured on a real phone GPU.** Every number comes from a software GPU (SwiftShader) in
CI or in the agent's session. The phone's own check is `/lab/selftest/` (Settings › Diagnostics › Self-test). Until
the owner has run it on the Galaxy A15 and A35, treat speed, memory and Mali behaviour as unknown.

## The render graph is the default

- Every picture is made by the render graph in `frontend/lab/engine/graph/` (owner, 2026-12-01). Nodes live in
  `graph/nodes/` (raw, sensor, proxy, scene, detail, warp, masks, develop, finish, analysis, output). Develop
  maths is written once in the shared shader and parameter code; `graph/params.js` `developParams(edit, ctx, req)`
  makes the frame's settings from the edit document, and both pipelines call it.
- **One rule holds by construction: the view equals the export.** The view and the export ask the same nodes for
  the same rectangle. `graph/verify.js` has the invariants as runnable checks (tiles against one piece, view against
  export, levels agree, a request made again is identical), and the editor can run the view/export check on the
  open photo (Settings › Diagnostics).
- **The classic pipeline stays for one release.** It is `render.pipeline` = `classic` (Settings › Rendering ›
  Advanced) and an automatic per-photo fallback. If the graph fails for a photo (its open, a node's error, a lost
  device, or a stall), that photo goes to classic, the reason is written to the flight recorder and shown in the
  stage badge. A stall is judged by progress, not by time (`ui/viewer/graph-draw.js` `watch`, with
  `lab/engine/gpu-memory.js` `activity`): nothing shown and no pipeline made, no GPU work going or finished, and no
  change of stage for 8 s (a photo opened before) or 25 s (a first open), or nothing shown in 90 s whatever (180 s until 2026-12-04; an open that does not finish in 45 s goes the classic way, 120 s until then). A first
  open on a phone compiles its shaders for many seconds and is not a stall while it does. Three fallbacks in a row put
  the rest of the session on classic (not saved). The classic code is removed in the change after the phone's
  self-test has passed.
- **One process version** (`graph/process.js`, row 3). An edit saved by an earlier release is mapped to it when it
  opens (`app/doc/process.js`: values kept; Contrast, Sharpening Radius, the mixer's Hue and Luminance and grading's
  Saturation set to the nearest number). A node's frozen variants and the manifest stay for a later process.
- **What opens on classic always:** JPEG photos, stacks (the graph has no source for them yet), and quick opens (a
  photo opened only to pass through, for example to copy settings). A photo with the graph chosen off in Settings
  also draws classic.
- Starfish (open-source neural X-Trans demosaic, v0.2.0) is unchanged. It is the graph's best tier for the sensor
  stage, as it is classic's best view: used at 100 %, for the better copy and for export. Where the sensor clipped or
  nearly clipped (a site at 0.9 of white or above within 18 pixels), the graph's Starfish blocks take the standard
  demosaic's pixels instead, mixed in by a smooth weight (`net-clip.js`, 2026-12-03): the network, never trained on
  clipped sites, drew a checker over bright skies. The same hand-over is made where the local signal to noise is too
  low for the network (the mean of the sites round a pixel against the photo's fitted noise: standard below 2.2,
  Starfish above 3.6, softened so no step passes 0.15): on a dark ISO 6400 scene pushed 2 EV it painted the paving
  flat and lost its colour where the standard demosaic and its noise reduction keep both. The standard's pixels handed
  over carry the full tier's own noise reduction. Blocks with nothing clipped or too dark near are left as the
  network made them; a turn of Noise reduction makes the hand-over again, not the network's window. The classic
  pipeline's Starfish (`full.js`) and the "every level" L1 copy (`proxy.js`) hand over the same way.
  The network is shown the white-balanced mosaic divided by the larger of the red and blue gains (`neural.js` headroom):
  it saturates near 1 of its input, and a bright blue sky's blue passed 1 below the sensor's white (on the known picture
  laid out brighter: 20.7 → 38.0 dB where white-balanced values pass 1, ±0.05 dB elsewhere; on a bright blue sky sample the
  Starfish/standard colour ratios went from 1.011, 1.009, 0.93 to 1.001, 1.000, 1.000). The known picture's bench scores
  only its dim range, where the scaling costs the network 0.16 dB of colour (0.27 dB noisy; psnr 40.25 → 40.25 and
  37.74 → 37.65, green 43.84 → 43.88 and 39.32 → 39.32, colour 38.99 → 38.83 and 38.01 → 37.74); `bench-ref.json`'s
  two network rows are to be made again for it (`node engine/raw/checks/ref.cjs`). A retrained network should be trained with this headroom (inputs divided by the larger gain) so that
  cost goes away. From ISO 800 up, less of
  the dial's grain is put back (`grainShare`: all to ISO 800, half from 6400): at ISO 6400 the dial's start left a flat
  sky with more fine noise than a render with no noise reduction.
  Starfish Ultra (Settings › Export, four views) runs all four views in every block (and every classic export
  piece) since 2026-12-03: the content-adaptive choice (two views where the first two agree, `net-tta.js`) was made
  per block, so a block of two views could meet a block of four along a straight line in the file.

## Supercell, the network after Anvil (2026-12-26)

- **What:** Photos' network, in Anvil's place: 2.4 million numbers to Anvil's 2.5, in a shape made for the phone, and a second
  end as large that draws Enhance's layer. `net-super-pin.js` names its release (`supercell-1`) and its file's fingerprint.
- **Back to Anvil:** name no release there and set `apps/home/boot.js` `NEXT_NET` to false; Anvil is still in the app.
- **Measured** (the training's own tests, kept outside this repository): over Anvil 0.5 dB on average over five groups of
  scenes; on camera scenes never trained on 0.4 dB at ISO 125 to 400, 0.7 at 1600, 1.1 from 6400 up; about 5 specks a megapixel in dark flat
  places where Anvil leaves 294. The owner, not told which was which, on 16 places of their own photos: Supercell 9 times,
  Anvil once, no difference 6 times. On the owner's A35 (self-test, 2026-12-26) one 1056 px window takes 0.90 s to
  Anvil's 1.72. **Enhance** draws, it does not measure: at 100 the picture is 0.5 to 1.7 dB further from the truth and looks
  closer to it (DISTS 0.231 against 0.267, less is better). It is a second pass, so about twice the network's time where it is above 0.
  **Not measured:** that time, and the heat, on the phone.
- **The weights are private.** They lie in the private bucket (API.md §11.32), never here. Home fetches them, signed
  in, a while after it opens, and keeps them on the phone (`net-super-store.js`); Photos' page still reaches no server.
  Until they are there, or where they fail the proof Anvil also has to pass, Anvil runs.
- **The runner** (`net-super.js`, `net-super-wgsl.js`) is written the way the self-test's speed run found quickest on
  the owner's phone: small Winograd tiles, eight outputs at once. One file says its own shape, so a wider or leaner
  network needs no change here.
- **The read noise has a floor** (`noise-fit.js` `noiseFloor`) for Supercell alone: a photo's own flat places often say
  none, and what is all but black then kept its grain. Its answer below 100 % is held to that noise too. Anvil is told
  what it always was (`toldNoise`).
- **What a network made is filed under its name** (`graph/which-net.js` `netTag`, `net-super-store.js` `superNow`): its
  blocks, the small picture it cleaned (`photos/app/copy-kept.js`) and an unfinished export's bands. So the first page
  after Supercell arrives makes them again and joins nothing of Anvil's to them. An export compiles its network before it
  names its bands (`settleModel`), and stops rather than go on if another takes over half-way.
- **The runner's numbers:** on a software GPU they are a plain-JS reference's (tests, a made-up network); a half-trained
  network matched its training code to 3e-5 in full floats.

## The picture below 100 % is Anvil's (2026-12-11)

- **What:** `graph/nodes/small.js`. The decoder's copy (L1: each pixel the mean of one 3 × 3 X-Trans cell, colour by
  colour) is laid back on the X-Trans pattern at phase 0, one colour a pixel, and Anvil is run on that mosaic. Each
  site is told its own noise: the sensor's variance over the sites averaged (red 2, green 5, blue 2). A 40 MP photo is
  six blocks where the sensor is fifty-four.
- **Measurement wins:** `settle` moves each colour of Anvil's answer back to within `K` = 2 spreads of what the copy
  measured (all three colours are measured at every pixel). A pixel the decoder marked clipped keeps its measurement.
- **Noise below 100 %:** what was taken of each pixel's brightness is kept as a byte beside the copy, and `proxy.js`
  `GRAIN1` puts back the share Noise asks for, as `detail.js` `GRAIN` does at 100 %.
- **Where it runs:** `graph/fill.js` makes these blocks before the sensor's, behind everything else; a 100 % view
  holds the pass off. Each block cleans the copy where it lies (one copy for every reader), `proxy` L1's key counts
  the blocks, and the viewport asks again as each lands. Whole, the copy is kept (`copy-kept.js`, `V` = 3: pixels, the
  byte plane, its unit). If the network cannot run, the copy stays the decoder's and the pass asks again.
- **Not measured:** Anvil has not been run on a mosaic made this way before this change. The self-test's `small` step
  gives the time until whole and, over the middle of the photo, the PSNR against the 100 % picture shrunk to a third
  and how rough each is. Automatic reports time each block as job `small`.
- **Export:** it opened the photo as `export:<id>` and so never found the editor's kept blocks (`scene.js` `ownerOf`
  now names the photo itself). The export choice without the network is removed.

## Gate numbers

From `scripts/truth/gate.json`: ΔE2000 at 100 %, X-E5 sample 8509, three points, no edit, dpr 2, measured
2026-12-02 against the last good release (20290b67).

| | mean (p0, p1, p2) | max (p0, p1, p2) |
|---|---|---|
| Floor: that release against itself, crops 2–3 px apart | 0.522, 0.532, 0.438 (0.532 worst) | 2.62, 2.36, 1.64 (2.62 worst) |
| Graph, this tree | 0.424, 0.457, 0.410 | 3.71, 2.80, 2.35 |
| Classic, this tree | 0.545, 0.521, 0.448 | 3.11, 3.38, 2.09 |

The gate is the re-anchoring that is allowed against the release: a mean of 0.3 and a max of 2.0 above the floor
(limits 0.832 and 4.62). The flip check, the graph against the classic pipeline of the same build, has the same
allowance, and the two tests that assert it (`tests/harness/truth-zoom-browser.test.mjs`,
`tests/lab-flip-browser.test.mjs`) read it from the file. No test asserts the gate against the release
itself; it is a measured number. These are software-GPU numbers on one
photo. The graph's means sit below the floor's. Its worst max (3.71 at p0) is above the floor's 2.62 and inside the
limit of 4.62. None of this says how it looks or runs on a phone.

## Memory budget

`gpu-memory.js` sets the phone's budget from its RAM: 480 MB on 4 GB, 999 MB on 8 GB (900 until 2026-12-12, 720 until 2026-12-04), 240 MB below that. It is
lowered after an out-of-memory and remembered for a day. `graph/budget.js` divides it, and every byte the graph allocates is
taken from a part first.

| Part | 4 GB row | 8 GB row |
|---|---|---|
| Resident (mosaic, scene at level 1, tables, maps, masks) | 177 MB | 280 MB |
| Starfish working set, made by shrinking the pools only while it runs | 210 MB | 210 MB |
| Sensor tile pools, N1 and N2 | 40 and 26 MB | 130 and 80 MB |
| Picture tiles and scratch | 12 and 12 MB | 16 and 184 MB (a view is made as one piece in scratch, 2026-12-04) |
| Draft develop/finish words (job scratch, never cached) | 8 B a pixel (half floats; were 16 B f32) | the same |
| HDR preview, when on (outside the graph's budget) | canvas `rgba16float`: 8 B a screen pixel (SDR 4 B), about 10 MB more at 2.5 MP; CPU: the rendition's words and 24 B a pixel while a layer is mapped | the same |

Measured 2026-12-03 (software GPU, X-E5 window, 480 MB budget): drafts at L1 and a 512² region at L0, with half floats and
with f32, peaked at 49.5 MB in all with scratch at its 12 MB cap either way (the scratch pool hands out sized classes it
keeps); no part was refused. The rows above are unchanged.

Pools never fall below the least one job needs. If pinned tiles alone cannot make room for Starfish, the request
drops to Full and the badge says why. After a lost device every cache is invalid at once and the visible requests are
made again at preview first. The budget is read from the phone (gpu-memory.js); there is no setting for it.

## What the engine does now (2026-12-02 and 2026-12-03)

The maths is in EDITOR-ARCHITECTURE.md §9.2; this is the short list. All of it is in both pipelines unless noted.

- **Highlights:** a hue-keeping shoulder on the strongest channel from 0.7 of white to a stop past it, with the colour
  drawn towards neutral as it nears white (`wgsl.js` `shoulder`); Highlights and Shadows have a second, wider scale.
  A JPEG keeps the earlier roll-off.
- **Base curve (no profile, 2026-12-03):** a toe curve with a little more chroma for muted, not-bright colours (`wgsl.js`
  `film`; no DCP ships, so every RAW gets it unless the owner loaded their own set). ΔE2000 against the camera JPEG
  (shoot-out metric), three private X-E5 RAFs (A/B/C): 4.4 / 7.2 / 5.4 → 2.7 / 4.7 / 2.8 (darktable sigmoid
  4.0 / 8.6 / 2.3, RawTherapee 3.4 / 6.5 / 4.8); a public X-T4 (ISO 400, Provia JPEG): 4.8 → 2.9. Darkest 1 %: 0.061 /
  0.035 / 0.047 → 0.022 / 0.011 / 0.016 (camera 0.019 / 0.014 / 0.023); X-T4 0.0065 → 0.0024 (camera 0.0017). Sky L*/C*:
  sample B 81.9/22.3 → 86.0/14.3, sample C 76.9/20.2 → 83.1/8.5, no channel ≥ 254 (was 3.3 % of sample C). Skin C* 13.7 → 15.0 at the
  same hue (camera 19.1). The gamut fit now runs per pixel after the colour table (`fitIn`). Not measured: a phone.
- **Camera matrix (no profile, 2026-12-03):** both of Adobe's calibrations (A and D65) blended by the shot's white, and
  for X-Trans V a smooth hue/saturation table (`graph/twist.js`, ±12°, 0.8–1.25) that turns the matrix's purple-leaning,
  too-strong blues back. ΔE2000 against the camera JPEG, software GPU, the classic engine's fitted frame (fitted on Provia
  files marked f, held out h; film-simulation shots only as checks): private X-E5 A f 2.72 → 2.71; X-T5 6122 f 3.48 → 2.68,
  7271 f 3.66 → 3.39; X100VI 7302 f 2.31 → 2.11; X-T5 6123 h 3.63 → 2.68; X-T50 7807 h 4.89 → 4.30; X-T4 54 (Provia,
  two matrices only) 2.91 → 2.83 (2.72 → 2.64 on the shoot-out metric); checks: sample B (Astia +2) 4.72 → 4.48, sample C
  (Nostalgic Neg) 2.77 → 2.68, X-T4 20 (Eterna) 2.83 → 2.87. Sample A's bright neutral fabric C* 16.5 h 289° → 12.9 h 282° (camera 12.2,
  284°); skin C* 15.0 → 19.0, hue 31° → 30° (camera 19.1, 31°); a dark blue fabric C* 12.0 → 9.2 (camera 11.9), a sunlit wall's
  hue 59° → 54° (camera 66°). The remaining sample B/C gap is their film simulation, which the RAF records (maker note
  0x1401, read in `decode-worker.js` `recipe`). Not measured: a phone, the graph pipeline's own frame.
- **Demosaic:** a second look that chooses among the greens by colour as well as brightness (`demosaic-again.js`), and a
  floor under red and blue that follows the sensor's noise, so high ISO no longer leaves single coloured dots.
- **Noise reduction:** measured against the photo's own noise (`noise-fit.js`; a sensor of another size is scaled by
  its megapixels), a patch-weighted blur and five wavelet levels (`denoise-wave.js`), coarse colour by ISO
  (`denoise-coarse.js`), Detail and Contrast controls, Method (Starfish or Classic) and Starfish strength. **Hot
  pixels** (Off, Auto, Strong; `impulse.js`) run on the mosaic in the graph only: the classic pipeline does not run them.
- **Sharpening:** Amount 0 to 100 (Process 5, `sensor-photo.js` `sharpOf`: to 35 the deconvolution's own step, past it
  the step grows to 9.25 and the 3 × 3 halo clamp widens to five times, `deconv.js` `wide`), Radius over its whole
  travel, Masking (an edge mask). **Noise** (Process 5): Anvil is told the photo's own noise whatever the dial says and
  keeps what it took from each site in the pixel's spare byte (`net-v4-bridge.js` `place`); `detail.l0` puts a share
  back (`detail.js` `GRAIN`, `grainOf`), so the dial never re-runs the network. **Highlights and Shadows** (Process 5,
  `wgsl.js` `relight`): a hinge each way from middle grey, −3.5 stops at the top for Highlights −100 (−1.9 at white),
  +3.5 from 4.7 stops under grey for Shadows +100 (+2.4 at three stops under). The fitted draft carries the fitted
  sharpening too (2026-12-03, `graph/nodes/output.js` `fitOf`; classic `fitSharpen`): draft/settled high-pass energy 0.999
  (made-up photo) and 1.000 (X-E5 window), was 0.71 and 0.80; draft time within noise on the software GPU.
- **Draft precision:** a draft's develop and finish words are half floats (`develop.js` `halfOf`, two words a pixel in
  place of four). A ±2 EV sky gradient at strong contrast steps ≤ 0.72 output levels past the exact render, as in f32.
  While Contrast itself moves, the draft's 33-point table still steps up to 2.8 levels on that gradient (interpolation,
  not storage; a 65-point bake per frame would cost the draft about 2.4× on the software GPU).
- **Geometry:** Lanczos-3 in the warp's settled passes; the lens profile and chromatic aberration can be switched off.
- **Colour:** Brightness, Black & white with a mix, a wider Contrast, mixer and grading range, resolution-true grain.
- **Layers:** Noise on a layer (at 100 % and in the export; at lower zoom it is not drawn), a brush's Auto mask.
- **Output:** Ultra HDR JPEG (a gain map). **HDR preview** (Settings › Rendering, off by default, 2026-12-03): on a screen
  reporting `(dynamic-range: high)` the view shows the export's gain map applied (Ultra HDR display formula over hdr.js's
  `gainMap`, `photos/app/hdr-view.js`) on an `rgba16float` canvas with extended tone mapping (`graph/present-hdr.js`),
  SDR where unsupported. The mapping and the unchanged SDR path are unit-tested; the HDR picture has never been seen on
  an HDR screen.
- **Masks and retouching:** three tiers of AI masks (Standard, High, Best), Remove by LaMa at full size, a rebuilt Heal.
  Models are not in a release. The site serves them from its model store, `/seg-models/<sha256>.<ext>`, which
  `scripts/deploy-models.sh` fills before each publish and nothing deletes (README.md). `scripts/prune-models.mjs` is run by hand
  only. Each network's licence is under `frontend/lab/engine/licenses/`.

### Seams (2026-12-03)

- **Margin.** The classic pipeline's rectangle (`full.js`) carries 36 + `WAVE_REACH` (96) pixels of margin without the
  network, because the wavelet noise chain (`denoise-wave.js`) reads 94 px round a pixel. Before it was 36, so tiles and
  view edges were not the export's.
- **Photo edge.** Both pipelines mirror the frame on the sensor pattern the same way (`denoise-wave.js` `waveEdges`, the
  graph's `fold1` rule); the classic one clamped before. Inside the frame the two differ by at most 1 level (was 133).
- **Rectangle edge.** `full.js` `EDGE` = 4: each rectangle is laid out and finished with 4 more pixels round it
  (`finish.js` reads a 4-px neighbourhood for a mask's sharpening or Noise and for Defringe), and the shown pixels are cut
  from inside. Before, the outermost row and column and tile joins differed by up to 4 codes of 65535.
- **Sharpening's noise gate** (`deconv.js` `gateLeft`) fades in with the Luminance slider and is off at Luminance 0.

## What is not done

- **Not built:** HDR sliders, a graph source for JPEG photos and stacks (they draw classic).
- **Not measured on a phone:** speed, memory, and whether the graph and classic agree on a Mali. The self-test page
  exists to settle this.
- A mask network not downloaded yet is offered in place when a mask needs it; with none on the phone the AI kinds say so.
- Starfish at 100 % is not tested in CI (minutes on a software GPU); the long real-file tests and the truth renders run
  by hand (`slow.yml` › Run workflow, `fan.yml`) on windows of the public sample.

## Working rules

- Image-quality changes go through the truth harness ([TRUTH.md](TRUTH.md)). A change to the 100 % view is not
  merged on software-GPU tests alone.
- Headless browser tests that open the editor carry `readback` in the query: presenting a WebGPU canvas on the
  software GPU destroys the device.
- Every source file stays under 500 lines.
- The gate numbers above guard against an accidental change of the picture. The aim is the best picture against the
  reference developers (the camera's JPEG, darktable, RawTherapee), not the earlier render.
