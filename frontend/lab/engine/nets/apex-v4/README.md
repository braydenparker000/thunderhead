# Anvil (Apex V4 — 3-Scale Winograd X-Trans U-Net + DPI XD Delta)

Joint demosaicing, denoising, and native `+1 EV` highlight-recovery network for Fujifilm `6 × 6` X-Trans sensors (`format: "thunderhead-apex-v4"`, `arch_version: 2`).

## Architecture (`ApexStudentUNet`, `2.53M` parameters)

- **Input (`1/3` res, 32 ch):** Color-aligned `3 × 3` X-Trans cell packing + cell parity + noise standard deviation + soft highlight clip flag (`smoothstep(0.95, 0.99, raw)`), headroom-scaled (`room = max(1, gr, gb)`).
- **Encoder (`1/3 → 1/6 → 1/12` res):** Stem `3×3` (`32 → 64`), 3 pre-activation residual `3×3` blocks (`64`) → `PixelUnshuffle(2) + Conv1×1` (`256 → 96`), 2 residual blocks (`96`) → `PixelUnshuffle(2) + Conv1×1` (`384 → 160`).
- **Bottleneck (`1/12` res):** 4 residual `3×3` blocks (`160`) + `NoiseAwareSCA` global channel attention.
- **Decoder (`1/12 → 1/6 → 1/3` res):** Winograd `3×3` + `PixelShuffle(2)` + linear skip (`160 → 96`, 2 blocks; `96 → 64`, 3 blocks) → `to_up` (`64 → 54`, `PixelShuffle(3)` → 6 full-res channels).
- **Head (full res):** Luminance-edge Huber outlier guard (`prepSafe`) + 36-phase `3×3` (`8 → 48 → 3`) filter bank with residual skip (`out = up_rgb + delta`).
- **Perceptual XD branch (DPI `int8` delta):** Per-tensor symmetric `int8` weight delta blended on GPU (`W_eff = W_pure + xd * delta`) with zero inference overhead.

## Files

- `pure_f16/manifest.json`, `pure_f16/weights.bin` (5,052,018 bytes): half-float weights for WebGPU devices with `shader-f16` (cached offline in `/lab/offline.json`).
- `pure_f32/manifest.json`, `pure_f32/weights.bin` (10,104,036 bytes): full-float weights for WebGPU devices without `shader-f16` (not cached offline).
- `xd_delta_int8/xd_delta_manifest.json`, `xd_delta_int8/xd_delta_int8.bin` (2,526,009 bytes): optional perceptual XD detail `int8` delta (cached offline in `/lab/offline.json`).

Run by `../../net-v4-bridge.js`, `../../net-wino-v4.js`, `../../net-wino-v4-wgsl.js`, and `../../net-delta.js`, selected automatically by `../../neural.js` with X-Trans V3 (`../xtrans-v3/`) and Starfish v0.2 (`../starfish-xtrans/`) retained as automatic fallbacks.
