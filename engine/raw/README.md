# engine/raw

The new photo engine's RAW stage ([ENGINE-RESEARCH.md](../../docs/engineering/ENGINE-RESEARCH.md)):
[rawler](https://github.com/dnglab/dnglab) (LGPL-2.1) opens the RAF in all three Fujifilm encodings, and
this crate hands the browser the metadata the colour pipeline needs and the editing proxy, each 3 x 3
X-Trans cell averaged per colour (2576 x 1717 for a 40 MP frame, no demosaic).

For the highlight rebuild (after darktable's "inpaint opposed"), the proxy's alpha says which of a pixel's
colours had a clipped sensel (bits 0 to 2: R, G, B; clipped is within 3 % of the white level, since this
sensor's blue stops about 2 % short of it), and the metadata's `chroma` is how far the photo's own colours
sit from the rebuild's estimate, measured on the unclipped pixels beside the clipped ones.

For 100 % and export, `mosaic()` hands over the sensor's own pixels (one 16-bit value a pixel, the black level
still on, cropped to whole cells so it lines up with the proxy three to one), and the metadata says where black
and white are and how the X-Trans pattern lies (`black`, `white`, `cfa`, `cfaWidth`, `fullWidth`, `fullHeight`).
The page demosaics only what is looked at, on the GPU (`frontend/lab/engine/demosaic.js`: green as Markesteijn's
method makes it, after darktable's code, GPL 3; red and blue after vkdt's, BSD 2-clause). `quality/` measures it.

Before anything is made from the sensor data, hot sensels are mended (`src/hot.rs`): a site that reads at least
three times every site of its colour within two of it, clear of noise, while the sites touching it are not lifted
with it (a lens spreads a real point of light onto its neighbours; a hot sensel stands alone). It takes the mean
of those same-colour sites. The metadata's `hot` says how many. Cautious on purpose: on nine 40 MP X-Trans photos
it changes nothing; of sensels planted 3 to 50 % of the range above a photo it mends 60 to 80 %, and those it
leaves sit on bright ground. `cargo test` holds it to that on a made-up mosaic (a hot sensel, a star, a plain field).

For export, `jpeg()` encodes one band of a JPEG with [jpeg-encoder](https://github.com/vstroebel/jpeg-encoder)
(MIT or Apache-2.0, and the IJG licence). Every band shares its tables, so the page joins the bands' scans with
restart markers into one file (`frontend/lab/engine/files.js`) and a 40 MP photo is never held whole.

Build both packages, end to end (writes `frontend/lab/engine/pkg/` and `pkg-threads/`, and `build.json`):

    node scripts/engine-raw-build.mjs           # from the repository root
    node scripts/engine-raw-build.mjs --check   # the committed files and inputs against build.json

It needs rustup with the stable Rust `rust-toolchain.toml` pins (1.97.0, target wasm32-unknown-unknown) and the
nightly the script pins for the threads build (`NIGHTLY`, with `rust-src`), and the two binary tools at the
versions build.json records: `cargo install wasm-bindgen-cli --version 0.2.129 --locked` and
`cargo install wasm-opt --version 0.133.0 --locked`. Every crate version is exact in Cargo.toml and the build is
`--locked`. The one-thread build is plain `cargo build --release --lib --target wasm32-unknown-unknown` with
SIMD (`+simd128`); the threads build (pkg-threads/) is the same crate with `--features threads` on the nightly,
its std rebuilt with atomics (`-Z build-std=std,panic_abort`), shared memory up to 2 GiB and the TLS exports
wasm-bindgen's thread start needs. rawler decodes the RAF's strips with rayon, here on Web Workers through
wasm-bindgen-rayon (Apache-2.0), and the proxy bins its rows the same way. The decode worker loads it when the
page is cross-origin isolated (our service worker gives `/lab/engine/` COOP and COEP), else the one-thread build.
Both are bound with wasm-bindgen (`--target web`) and run through `wasm-opt -O3`; this machine's paths are
remapped out. `build.json` records every output's SHA-256 and a hash of the inputs (src/, Cargo.toml,
Cargo.lock, rust-toolchain.toml, the script), and `tests/lab-engine-raw-build.test.mjs` fails when either differs:
edit the crate, rebuild. The licences of what is linked in, and where its source is, are in
`frontend/lab/engine/NOTICES.txt` (texts in `frontend/lab/engine/licenses/`).

The proxy's 3 x 3 cells start where every cell has green at its corners and centre (searched in the pattern,
`src/cells.rs`), so red's, green's and blue's centroids all sit on the cell's centre; the mosaic is cropped to the
same cells, and `cfa` is the pattern from that origin (for the 40 MP X-Trans, vkdt's own layout).

Measured on the X-H2 lossless sample (4-core x86 VM): native 1.5 s on one thread, 0.5 s on four; in Chrome
2.1 s on one, 1.2 s on four. The clip flags and `chroma` add about 4 % on one thread.

Time it natively: `cargo run --release --example time -- file.RAF`. Public test RAFs from the same
40 MP sensor (CC0): raw.pixls.us, Fujifilm X-H2 (all three encodings), X-T5, X100VI.
