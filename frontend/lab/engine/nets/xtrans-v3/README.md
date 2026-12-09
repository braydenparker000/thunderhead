# X-Trans V3 Model B (2-Scale Winograd U-Net)

Joint demosaicing and denoising network for Fujifilm 6 × 6 X-Trans sensors (`format: "xtrans-unet-v3"`).

## Architecture (`MobileUNetXTrans`)

- **Input (`1/3` res, 15 ch):** Color-aligned 3 × 3 X-Trans cell packing + cell parity + mean per-site noise standard deviation (`prep_xtrans`).
- **Encoder (`1/3` res):** Stem `3×3` (`15 → 64`) + 3 pre-activation residual `3×3` blocks (`64 → 64`) → `skip1`.
- **Downsample (`1/3 → 1/6` res):** `PixelUnshuffle(2)` (`64 → 256`) → `LeakyReLU(0.1)` → `Conv1×1(256 → 128)`.
- **Bottleneck (`1/6` res):** 4 pre-activation residual `3×3` blocks (`128 → 128`).
- **Upsample (`1/6 → 1/3` res):** `LeakyReLU(0.1)` → `Conv3×3(128 → 256)` → `PixelShuffle(2)` (`64`) + `skip1`.
- **Decoder (`1/3` res):** 3 pre-activation residual `3×3` blocks (`64 → 64`) → `Conv3×3(64 → 27)` → `PixelShuffle(3)` (`3` ch full-res `up`).
- **Head (full res):** 36-phase `3×3` (`5 → 64 → 3`) filter bank with residual skip (`out = up + delta`).

All spatial `3×3` convolutions are Winograd `F(2×2, 3×3)` native (`1.27M` parameters, `30.13 GMAC` per `1056 × 1056` window — 21 % fewer MACs than Starfish v0.2). Trained with `headroom: false` and unclamped below-black sensor noise.

## Files

- `f16/manifest.json`, `f16/weights.bin` (2,540,864 bytes): half-float weights for WebGPU devices with `shader-f16` (cached offline in `/lab/offline.json`).
- `f32/manifest.json`, `f32/weights.bin` (5,081,728 bytes): full-float weights for WebGPU devices without `shader-f16`.

Run by `../../net-wino-v3.js` and `../../net-wino-v3-wgsl.js`, selected automatically by `../../neural.js` with Starfish v0.2 (`../starfish-xtrans/`) retained as fallback.
