# Photos: who owns which file (the reviewer's checklist)

**A snapshot, not kept current (2026-12-03).** It lists the tree as of wave 0 (2026-11-30). `editor/…` here is
`frontend/photos/…` now (the folder moved, EDITOR-ARCHITECTURE.md §3.8); the old boards, the Inter files named below and
some other rows are gone; many files were added with no row. Its note on files held by colleagues is from wave 0 (the
truth harness and the zoom fix are in the tree now). Use it to see why a file was split as it was, not to find an owner.

The ownership table of [EDITOR-ARCHITECTURE.md](EDITOR-ARCHITECTURE.md) §7.1, one row per file or folder, for every
file under `frontend/photos/` and `frontend/lab/engine/` as of wave 0 (2026-11-30), generated from the tree so
nothing is unowned. **A pull request changes only files its package owns**; a change another package needs is asked
of the owner in the PR thread, never made by the asker (§7.1 shared-file rules). Keep this file current: a package
that adds a file adds its row in the same PR; WP0 (then WP6) keeps the table.

Columns: **Owner** is who may change the file now (wave 0 and wave 1); **Then** is who takes it over, and when.
Rows marked **unowned in §7.1** are files the design doc did not name: each carries a proposed owner, to be confirmed
in the doc. Rows in *italics* in Notes are wave-0 decisions the doc did not spell out.

Colleagues hold these until they merge (§0.1): **zoom fix**: `engine/full.js`, `engine/tile-cache.js` (deleted in
their branch), every other `engine/**` file for now (wave-0 instruction), `editor/app/zoom*.js`, `session.js`,
`pace.js`; **truth harness**: `scripts/truth/**`, `frontend/lab/selftest/**`, `backend/src/areas/selftest/**`,
`tests/lab-truth-*`. Nobody else edits them until then; a package's switch-over that touches them waits for wave 2.

Shared-file rules in one place: `index.html` holds only the shell skeleton and the CSP (WP6 alone edits it; boards
and components register their templates from their own modules with `dc.register`, `dc.define`); `editor.css` is
the ordered `@import` list (each package edits only its own CSS file under `ui/`; `legacy.css` is today's rules,
WP6's, only ever shrinking); no package imports anything new from `session.js` until it is WP5's; `wgsl.js` (WP3)
and `neural.js` (WP2) are split by nobody else; `shared/contract/*` changes run `node scripts/contract.mjs` (WP6).

## frontend/photos and frontend/lab/engine

Paths are under `frontend/lab/`.

| File or folder | Owner | Then | Notes |
|---|---|---|---|
| `editor/app/adjust.js` | WP5 |  | deleted by WP5 |
| `editor/app/bus.js` | WP0 | WP6 (wave 1) | *owner after wave 0 not named; each event's owner adds its type* |
| `editor/app/clip.js` | WP5 |  | deleted by WP5 |
| `editor/app/copy-kept.js` | WP2 |  |  |
| `editor/app/cube-out.js` | WP5 |  |  |
| `editor/app/db.js` | WP0 | WP5 (wave 1) | *owner after wave 0 not named in §7.1* |
| `editor/app/decoder.js` | WP2 |  |  |
| `editor/app/doc/types.js` | WP0 | WP5 (wave 1) |  |
| `editor/app/eta.js` | WP4 |  |  |
| `editor/app/export-kept.js` | WP4 |  |  |
| `editor/app/export-note.js` | WP4 |  |  |
| `editor/app/fling.js` | WP10 |  |  |
| `editor/app/flip.js` | WP10 |  |  |
| `editor/app/haptic.js` | WP6 |  |  |
| `editor/app/heal.js` | WP8 |  |  |
| `editor/app/kept-view.js` | WP5 |  |  |
| `editor/app/looks.js` | WP5 |  |  |
| `editor/app/masks.js` | WP8 |  |  |
| `editor/app/moved.js` | WP10 |  |  |
| `editor/app/name-sheet.js` | WP6 |  |  |
| `editor/app/pace.js` | zoom fix (colleague) | WP10 (wave 2) |  |
| `editor/app/pack.js` | WP5 |  |  |
| `editor/app/past.js` | WP5 |  | deleted by WP5 (absorbed into doc/) |
| `editor/app/recipe-map.js` | WP5 |  |  |
| `editor/app/recipes.js` | WP5 |  |  |
| `editor/app/reset.js` | WP5 |  |  |
| `editor/app/save.js` | WP4 |  |  |
| `editor/app/scope.js` | WP10 |  |  |
| `editor/app/session.js` | zoom fix (colleague) | WP5 (wave 2) | no new imports from it until then (§7.1) |
| `editor/app/shown.js` | WP6 |  |  |
| `editor/app/stack.js` | WP2 |  |  |
| `editor/app/starts.js` | WP5 |  |  |
| `editor/app/store.js` | WP9 |  |  |
| `editor/app/taps.js` | WP10 |  |  |
| `editor/app/tiles.js` | WP10 |  | internals deleted at G2 (WP3) |
| `editor/app/timings.js` | WP6 |  |  |
| `editor/app/told.js` | WP7 |  |  |
| `editor/app/values.js` | WP5 |  | deleted by WP5 |
| `editor/app/where.js` | WP0 | WP6 (wave 1) | *owner after wave 0 not named; WP6 does the move* |
| `editor/app/xmp-read.js` | WP5 |  |  |
| `editor/app/xmp.js` | WP5 |  |  |
| `editor/app/zoom-fine.js` | zoom fix (colleague) | WP10 (wave 2) | deleted at G5 |
| `editor/app/zoom-note.js` | zoom fix (colleague) | WP10 (wave 2) |  |
| `editor/app/zoom-tiles.js` | zoom fix (colleague) | WP10 (wave 2) | deleted at G4 |
| `editor/app/zoom.js` | zoom fix (colleague) | WP10 (wave 2) |  |
| `editor/assets/INTER-LICENSE.txt` | **unowned in §7.1** → WP6 proposed |  | went with the Inter files (gone; the editor's face is Satoshi) |
| `editor/assets/dial-strip.webp` | **unowned in §7.1** → WP7 proposed |  |  |
| `editor/assets/inter-400.woff2` | **unowned in §7.1** → WP6 proposed |  | dropped (gone) |
| `editor/assets/inter-500.woff2` | **unowned in §7.1** → WP6 proposed |  | dropped (gone) |
| `editor/assets/inter-600.woff2` | **unowned in §7.1** → WP6 proposed |  | dropped (gone) |
| `editor/assets/inter-700.woff2` | **unowned in §7.1** → WP6 proposed |  | dropped (gone) |
| `editor/assets/plate.webp` | **unowned in §7.1** → WP7 proposed | gone 2027-01-01: the plate is flat (EDITOR.md) |  |
| `editor/assets/sample.jpg` | **unowned in §7.1** → WP6 proposed |  | the boards' demo photo; also compare.js SAMPLE |
| `editor/assets/weekly-fuji-recipes.json` | **unowned in §7.1** → WP5 proposed |  | read by recipes.js |
| `editor/boards/Barrel.js` | WP7 |  | deleted |
| `editor/boards/CropPlate.js` | WP8 |  |  |
| `editor/boards/CurveOverlay.js` | WP7 |  |  |
| `editor/boards/DialPlate.js` | WP7 |  | moved to ui/controls/dial.js, deleted 2027-01-02 |
| `editor/boards/EditPlate.js` | WP7 |  | deleted (WP7) |
| `editor/boards/ExportPlate.js` | WP4 |  | rewritten as ui/export/* |
| `editor/boards/GradeWheel.js` | WP7 |  |  |
| `editor/boards/HealPlate.js` | WP8 |  |  |
| `editor/boards/LibraryPlate.js` | WP9 |  |  |
| `editor/boards/LooksPlate.js` | WP7 |  |  |
| `editor/boards/MaskPlate.js` | WP8 |  |  |
| `editor/boards/Row.js` | WP7 |  | deleted |
| `editor/boards/Strip.js` | WP7 |  |  |
| `editor/boards/ToolDial.js` | WP7 |  | deleted |
| `editor/boards/ViewTools.js` | WP10 |  | deleted |
| `editor/boot.js` | WP0 | WP6 (wave 1) |  |
| `editor/compare/` (8 files) | WP10 |  | page deleted at G8 |
| `editor/crop/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 (§4.11) |
| `editor/dc.js` | WP0 | WP6 (wave 1) |  |
| `editor/edit/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `editor/editor.css` | WP0 | WP6 (wave 1) | the @import list only |
| `editor/export/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `editor/heal/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `editor/index.html` | WP0 | WP6 (wave 1) |  |
| `editor/legacy.css` | WP6 |  | today's rules; shrinks as boards go |
| `editor/library/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `editor/looks/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `editor/masks/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `editor/screens/` (2 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `editor/ui/editor/` (1 files) | WP7 |  |  |
| `editor/ui/export/` (1 files) | WP4 |  |  |
| `editor/ui/layers/` (1 files) | WP8 |  |  |
| `editor/ui/library/` (1 files) | WP9 |  |  |
| `editor/ui/settings/` (1 files) | WP6 |  |  |
| `editor/ui/shell/` (1 files) | WP6 |  |  |
| `editor/ui/tokens.css` | WP0 | WP6 (wave 1) | *not named after wave 0 in §7.1* |
| `editor/ui/tools/tools.css` | WP7 |  | tools.css; layers/retouch/crop tool files are WP8's |
| `editor/ui/viewer/` (1 files) | WP10 |  |  |
| `editor/viewing/` (1 files) | **unowned in §7.1** → WP6 proposed |  | sample page, deleted in wave 3 |
| `engine/NOTICES.txt` | **unowned in §7.1** → WP2 proposed |  | decoder/network notices |
| `engine/acr3.js` | **unowned in §7.1** → WP3 proposed |  | Adobe Color look tables (colour) |
| `engine/auto.js` | WP3 |  |  |
| `engine/autowhite.js` | WP3 |  |  |
| `engine/bench-ref.json` | WP3 |  | bench.js, bench-ui.js, bench-ref.json |
| `engine/bench-ui.js` | WP3 |  | bench.js, bench-ui.js, bench-ref.json |
| `engine/bench.js` | WP3 |  | bench.js, bench-ui.js, bench-ref.json |
| `engine/brush.js` | WP3 |  |  |
| `engine/build.js` | **unowned in §7.1** → WP6 proposed |  | release label, rewritten by stage.mjs |
| `engine/busy.js` | WP1 |  |  |
| `engine/checked.js` | WP3 |  |  |
| `engine/compare.js` | **unowned in §7.1** → WP10 proposed |  | the engine test page's compare |
| `engine/cpu-bench.js` | WP2 |  |  |
| `engine/cpu-conv.js` | WP2 |  |  |
| `engine/cpu-worker.js` | WP2 |  |  |
| `engine/cpu/` (2 files) | WP2 |  | *not named in §7.1 (cpu*.js's wasm)* |
| `engine/crop.js` | WP3 |  |  |
| `engine/cube.js` | WP3 |  |  |
| `engine/dcp.js` | WP3 |  |  |
| `engine/decode-worker.js` | WP2 |  |  |
| `engine/deconv.js` | WP2 |  |  |
| `engine/demosaic-again.js` | WP2 |  |  |
| `engine/demosaic.js` | WP2 |  |  |
| `engine/denoise-coarse.js` | WP2 |  |  |
| `engine/denoise.js` | WP2 |  |  |
| `engine/engine.css` | **unowned in §7.1** → WP1 proposed |  | the engine test page |
| `engine/engine.js` | **unowned in §7.1** → WP1 proposed |  | the engine test page's script |
| `engine/exif.js` | WP4 |  |  |
| `engine/export-thread.js` | WP4 |  |  |
| `engine/export-worker.js` | WP4 |  |  |
| `engine/export.js` | WP4 |  |  |
| `engine/files.js` | WP4 |  |  |
| `engine/finish.js` | WP3 |  |  |
| `engine/fit-sharp.js` | WP3 |  |  |
| `engine/fresh.js` | **unowned in §7.1** → WP6 proposed |  | boot.js; §3.8 #9 names it |
| `engine/full.js` | zoom fix (colleague) | WP2 (wave 2) | deleted at G9 |
| `engine/gentle.js` | WP1 |  |  |
| `engine/gpu-aux.js` | WP3 |  |  |
| `engine/gpu-memory.js` | WP1 |  |  |
| `engine/gpu.js` | WP3 |  |  |
| `engine/grade.js` | WP3 |  |  |
| `engine/graph/types.js` | WP0 | WP1 (wave 1) |  |
| `engine/haze.js` | WP3 |  |  |
| `engine/heal.js` | WP2 |  |  |
| `engine/icc.js` | WP3 |  |  |
| `engine/index.html` | **unowned in §7.1** → WP1 proposed |  | the engine test page /lab/engine/ |
| `engine/isolate.js` | **unowned in §7.1** → WP6 proposed |  | boot.js, compare.js |
| `engine/known.js` | WP3 |  |  |
| `engine/lens.js` | WP2 |  |  |
| `engine/level.js` | WP3 |  |  |
| `engine/licenses/` (4 files) | **unowned in §7.1** → WP2 proposed (WP11 adds models') |   |  |
| `engine/light-plane.js` | WP3 |  |  |
| `engine/local.js` | WP3 |  |  |
| `engine/look.js` | WP3 |  |  |
| `engine/mask.js` | WP3 |  |  |
| `engine/mend.js` | WP2 |  |  |
| `engine/net-auto.js` | WP2 |  |  |
| `engine/net-bench.js` | WP2 |  |  |
| `engine/net-both.js` | WP2 |  |  |
| `engine/net-cafix.js` | WP2 |  |  |
| `engine/net-cpu-worker.js` | WP2 |  |  |
| `engine/net-cpu.js` | WP2 |  |  |
| `engine/net-fringe.js` | WP2 |  |  |
| `engine/net-pace.js` | WP2 |  |  |
| `engine/net-tta.js` | WP2 |  |  |
| `engine/net-tune.js` | WP2 |  |  |
| `engine/net-ui.js` | WP2 |  |  |
| `engine/net-ways.js` | WP2 |  |  |
| `engine/net-wino.js` | WP2 |  |  |
| `engine/nets/` (33 files) | WP2 |  | *not named in §7.1: Starfish weights* |
| `engine/neural.js` | WP2 |  |  |
| `engine/noise-fit.js` | WP2 |  |  |
| `engine/noise.js` | WP2 |  |  |
| `engine/oppose.js` | WP2 |  |  |
| `engine/picture.js` | WP2 |  |  |
| `engine/pkg-threads/` (3 files) | **unowned in §7.1** → WP2 proposed |  | built RAW decoder, threads |
| `engine/pkg/` (2 files) | **unowned in §7.1** → WP2 proposed |  | built RAW decoder (node scripts/engine-raw-build.mjs) |
| `engine/profiles.js` | WP3 |  |  |
| `engine/proxy-hq.js` | WP2 |  |  |
| `engine/reduce.js` | WP4 |  |  |
| `engine/stack.js` | WP2 |  |  |
| `engine/warp.js` | WP3 |  |  |
| `engine/wgsl.js` | WP3 |  |  |
| `engine/white.js` | WP3 |  |  |
| `engine/work.js` | WP1 |  |  |

New files a package creates (§7.1 "Owns (new)") are its own from the start: `engine/graph/{index,node,keys,grid,cache,budget,schedule,present,process,verify,device}.js` WP1;
`engine/graph/nodes/{raw,scene,detail,proxy}.js` WP2; `engine/graph/params.js`, `engine/graph/wgsl/*`,
`engine/graph/nodes/{warp,analysis,masks,develop,finish,output}.js` WP3; `engine/graph/export.js`, `editor/ui/export/*`
WP4; `editor/app/doc/*` WP5; `editor/app/router.js`, `editor/app/settings.js`, `editor/ui/shell/*`, `editor/ui/motion/*`,
`editor/ui/settings/*` WP6; `editor/ui/editor/*`, `editor/ui/controls/*`, `editor/ui/tools/{light,color,color-editor,grading,curves,detail,effects,optics,looks}.js`,
`editor/ui/looks/*` WP7; `editor/ui/tools/{layers,retouch,crop}.js`, `editor/ui/layers/*` WP8; `editor/ui/library/*`,
`editor/ui/survey-pick.js` WP9; `editor/ui/viewer/*` WP10; `engine/seg/*`, `engine/licenses/<model>*` WP11.

## Outside the editor's folders

| File or folder | Owner | Notes |
|---|---|---|
| `frontend/sw.js` (editor parts: `EDITOR`, `LAB`, `keepEditor`, `lab()`) | WP6 | the move (§3.8 #2, #3) |
| `frontend/th/registry/apps.js`, `shared/contract/feed.ts`, `shared/contract/settings.ts` (photos rows) | WP6 | `node scripts/contract.mjs` after a contract change |
| `frontend/apps/settings/photos.js`, `frontend/photos/index.html` | WP6 | |
| `scripts/site-config.mjs` (`keptLab`), `scripts/stage.mjs` (editor budget lines), `scripts/lab-scope.mjs`, `scripts/test-scope.mjs` | WP6 | WP0 in wave 0 (the editor budget's wave-0 raise) |
| `tsconfig.json` (`/lab/*` path) | WP0, then WP6 | *added in wave 0 so JSDoc `import('/lab/engine/…')` types resolve* |
| `tests/helpers/editor.mjs` | WP0, then WP6 | `EDITOR_URL`: the move changes its one line (§3.8 #8) |
| `tests/lab-editor-foundations.test.mjs`, `tests/editor-dc-register-browser.test.mjs`, `tests/lab-editor-db-browser.test.mjs` | WP0, then WP6 (db: WP5) | wave-0 tests |
| `tests/lab-graph-*.test.mjs` | WP1 | |
| `tests/lab-editor-*.test.mjs` | the package that owns the file under test | a test that spans packages is changed by asking its owner |
| `scripts/truth/**`, `frontend/lab/selftest/**`, `backend/src/areas/selftest/**`, `tests/lab-truth-*` | truth harness (colleague) | packages call it, never change it |
| `docs/design/EDITOR-ARCHITECTURE.md` | the lead (orchestrator) | |
| `docs/design/EDITOR-OWNERS.md` (this file) | WP0, then WP6 | |
