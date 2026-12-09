# measure.mjs: one yardstick for picture changes

`scripts/truth/measure.mjs` renders the working tree's picture for each named case in `cases.json` (a 512 px crop at 1:1
from a decoded 1152 px sensor window, through the render graph, default edit, software GPU) and scores it with
`measure.py` against every reference that exists, with one definition per metric (they are listed at the top of
`measure.py`). Judge every later change with it, before and after, on the same cases.

    export CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome
    export TH_MEASURE_DIR=<scratch>/measure        # outputs: <dir>/<commit>/<case>.png, .metrics.json, .sheet.png, table.md
    export TH_PYTHON=<python with numpy opencv scikit-image rawpy; torch+timm+einops for the neural column>
    node scripts/truth/measure.mjs --list
    node scripts/truth/measure.mjs x20-path x54         # one or more cases: renders, scores, prints a table
    node scripts/truth/measure.mjs --all                # every case: <dir>/<commit>/table.md and a sheet per case
    node scripts/truth/measure.mjs --compare A B        # deltas of "ours" between two commits' tables
    TH_PROFILES=<the owner's profile zip> node scripts/truth/measure.mjs x54 --profile PROVIA   # through a camera profile (label regex)
    node scripts/truth/measure.mjs --all --score-only   # re-score existing renders (cheap); --force re-renders

Inputs, all outside the repository: `TH_TRUTH_DIR` (default `/home/user/th-truth`: `private/`, `public-hi/`, and an
optional `private-cases.json` merged automatically when present), `TH_REF_DIR` (default `<TH_TRUTH_DIR>/ref`: reference
renders `dt_<id>`, `dts_`, `rt_`, `rth_`, `lr_` as `.tif`/`.tiff` or `.npy`; the camera JPEG is read from the RAF),
`TH_MEASURE_DIR`. A reference that is missing is a missing column. `cases.json` holds only public CC0 cases; private
case definitions stay outside the repository. The label is the git short hash (`+dirty` when tracked files
differ); `--commit <label>` names it, `--root <checkout>` measures another checkout (a `git worktree`), so before/after
needs two runs. A render takes minutes on the software GPU and longer on a shared machine; run one at a time.

The studio pair (`pair-D`, `pair-E`) scores node `detail.l0` of the ISO 6400 frame against the ISO 400 frame of the
same scene (`<out>/ref-truth/`, made once). The neural column is SCUNet (real-noise) run once per noise case on a plain
render and cached in `<out>/ref-neural/`; it needs `<out>/neural-src/` (network file and weights, not in the repo).

Pictures made from the owner's files never go into the repository; only the numbers may be quoted.
