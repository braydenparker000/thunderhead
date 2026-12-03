# The photo engine: where it stands (2026-12-02)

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
  device, or no picture shown within 8 s for a photo opened before, 25 s for a first open), that photo goes to
  classic, the reason is written to the flight recorder and shown in the stage badge. Three fallbacks in a row put the
  rest of the session on classic (not saved). The classic code is removed in the change after the phone's
  self-test has passed.
- **What opens on classic always:** JPEG photos, stacks (the graph has no source for them yet), and quick opens (a
  photo opened only to pass through, for example to copy settings). A photo with the graph chosen off in Settings
  also draws classic.
- Starfish (open-source neural X-Trans demosaic, v0.2.0) is unchanged. It is the graph's best tier for the sensor
  stage, as it is classic's best view: used at 100 %, for the better copy and for export. Where the sensor clipped or
  nearly clipped (a site at 0.9 of white or above within 18 pixels), the graph's Starfish blocks take the standard
  demosaic's pixels instead, mixed in by a smooth weight (`net-clip.js`, 2026-12-03): the network, never trained on
  clipped sites, drew a checker over bright skies. Blocks with nothing clipped near are left as the network made them.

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

`gpu-memory.js` sets the phone's budget from its RAM: 480 MB on 4 GB, 720 MB on 8 GB, 240 MB below that. It is
lowered and remembered after an out-of-memory. `graph/budget.js` divides it, and every byte the graph allocates is
taken from a part first.

| Part | 4 GB row | 8 GB row |
|---|---|---|
| Resident (mosaic, scene at level 1, tables, maps, masks) | 177 MB | 177 MB |
| Starfish working set, made by shrinking the pools only while it runs | 210 MB | 210 MB |
| Sensor tile pools, N1 and N2 | 40 and 30 MB | 120 and 100 MB |
| Picture tiles and scratch | 12 and 8 MB | 40 and 20 MB |

Pools never fall below the least one job needs. If pinned tiles alone cannot make room for Starfish, the request
drops to Full and the badge says why. After a lost device every cache is invalid at once and the visible requests are
made again at preview first. Settings › Rendering has Graphics memory and Tile memory.

## What is not done

- **Hidden because the engine cannot draw them yet:** sharpening Masking (`detail.sharpen.masking`), the noise
  Method and Starfish strength (`detail.noise.method`, `detail.noise.starfish`), the off states of the lens
  profile and chromatic aberration (`optics.profile`, `optics.ca`), a layer's Noise (`adjust.noise`), the brush's
  Auto.
- **Not built:** a separate brightness control, HDR sliders, a black-and-white mix, HDR output, a swipe to the
  next photo while editing.
- **Not measured on a phone:** speed, memory, and whether the graph and classic agree on a Mali. The self-test page
  exists to settle this.
- Subject and Sky masks need the two networks fetched at build time (`scripts/seg-model.mjs`); without them those
  two kinds say the networks are missing.
- Starfish at 100 % is not tested in CI (minutes on a software GPU).

## Working rules

- Image-quality changes go through the truth harness ([TRUTH.md](TRUTH.md)). A change to the 100 % view is not
  merged on software-GPU tests alone.
- Headless browser tests that open the editor carry `readback` in the query: presenting a WebGPU canvas on the
  software GPU destroys the device.
- Every source file stays under 500 lines.
