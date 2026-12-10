// Project Apex V4 pure-Node unit tests: DPI int8 weight blender, Winograd F(2x2, 3x3) filter transform,
// V4 manifest/architecture inspection, and 4-frame X-Trans burst fusion (exact centered 6x6 CFA lattice
// registration, sqrt(N) noise reduction, and local Tukey ghost rejection).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blendWeightsCpu, decodeWeightsCpu, inspectV4Arch, isApexV4Manifest, isDeltaManifest, winoTransformCpu } from '../frontend/lab/engine/net-delta.js';
import { CFA_V4, planV4Convs } from '../frontend/lab/engine/net-wino-v4.js';
import { APEX_V4_DEPLOYED, V4_HALO, V4_WIN, v4ModelName } from '../frontend/lab/engine/net-v4-bridge.js';
import { fuseBurst, ghostWeight, snapXTransLattice } from '../frontend/lab/engine/burst.js';
import { keptLab, precached } from '../scripts/site-config.mjs';

/** Deterministic PRNG for repeatable synthetic weights and sensor noise. */
function rng(seed = 1337) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; };
}

/** Builds a synthetic valid ApexStudentUNet manifest + weights + int8 delta (`archVersion: 1` or `2`). */
export function synthV4Bundle(cfg = { archVersion: 2, c1: 8, c2: 8, c3: 12, enc1N: 1, enc2N: 1, mid3N: 1, dec2N: 1, dec1N: 1, headHidden: 16 }) {
  const { archVersion = 2, c1, c2, c3, enc1N, enc2N, mid3N, dec2N, dec1N, headHidden } = cfg;
  const v2 = archVersion >= 2, scaMid = Math.max(4, Math.floor(c3 / 4));
  const specs = [
    ['stem.conv3.weight', [c1, 32, 3, 3]], ['stem.conv3.bias', [c1]],
    ...Array.from({ length: enc1N }, (_, i) => [[`enc1.${i}.conv.conv3.weight`, [c1, c1, 3, 3]], [`enc1.${i}.conv.conv3.bias`, [c1]]]).flat(),
    ...(v2 ? [['down1_proj.weight', [c2, c1 * 4, 1, 1]], ['down1_proj.bias', [c2]]] : [['down1.conv3.weight', [c2, c1, 3, 3]], ['down1.conv3.bias', [c2]]]),
    ...Array.from({ length: enc2N }, (_, i) => [[`enc2.${i}.conv.conv3.weight`, [c2, c2, 3, 3]], [`enc2.${i}.conv.conv3.bias`, [c2]]]).flat(),
    ...(v2 ? [['down2_proj.weight', [c3, c2 * 4, 1, 1]], ['down2_proj.bias', [c3]]] : [['down2.conv3.weight', [c3, c2, 3, 3]], ['down2.conv3.bias', [c3]]]),
    ...Array.from({ length: mid3N }, (_, i) => [[`mid3.${i}.conv.conv3.weight`, [c3, c3, 3, 3]], [`mid3.${i}.conv.conv3.bias`, [c3]]]).flat(),
    ['mid_sca.fc1.weight', [scaMid, c3 + 1]], ['mid_sca.fc1.bias', [scaMid]],
    ['mid_sca.fc2.weight', [c3, scaMid]], ['mid_sca.fc2.bias', [c3]],
    ...(v2 ? [['up2_shuf.conv3.weight', [c2 * 4, c3, 3, 3]], ['up2_shuf.conv3.bias', [c2 * 4]]] : [['up2_fuse.conv3.weight', [c2, c3 + c2, 3, 3]], ['up2_fuse.conv3.bias', [c2]]]),
    ...Array.from({ length: dec2N }, (_, i) => [[`dec2.${i}.conv.conv3.weight`, [c2, c2, 3, 3]], [`dec2.${i}.conv.conv3.bias`, [c2]]]).flat(),
    ...(v2 ? [['up1_shuf.conv3.weight', [c1 * 4, c2, 3, 3]], ['up1_shuf.conv3.bias', [c1 * 4]]] : [['up1_fuse.conv3.weight', [c1, c2 + c1, 3, 3]], ['up1_fuse.conv3.bias', [c1]]]),
    ...Array.from({ length: dec1N }, (_, i) => [[`dec1.${i}.conv.conv3.weight`, [c1, c1, 3, 3]], [`dec1.${i}.conv.conv3.bias`, [c1]]]).flat(),
    ['to_up.conv3.weight', [54, c1, 3, 3]], ['to_up.conv3.bias', [54]],
    ['head.w0', [36, headHidden, 8, 3, 3]], ['head.b0', [36, headHidden]],
    ['head.w1', [3, headHidden, 1, 1]], ['head.b1', [3]],
  ];
  const r = rng(2026);
  let off = 0;
  const tensors = [], dTensors = [];
  for (const [name, shape] of specs) {
    const numel = shape.reduce((a, b) => a * b, 1);
    tensors.push({ name, shape, offset: off, numel });
    dTensors.push({ name, shape, offset: off, numel, scale: 0.0005 });
    off += numel;
  }
  const base = new Float32Array(off), delta = new Int8Array(off);
  for (let i = 0; i < off; i++) {
    base[i] = (r() - 0.5) * 0.08;
    delta[i] = Math.round((r() - 0.5) * 200);
  }
  const manifest = {
    format: 'thunderhead-apex-v4',
    ...(v2 ? { arch_version: 2, down_op: 'pixel_unshuffle_1x1', up_op: 'wino_pixel_shuffle_add', head_edge_span: 'luminance' } : {}),
    kind: 'f32', total_params: off, weights_bytes: off * 4, tensors,
  };
  const deltaManifest = { format: 'thunderhead-apex-v4-xd-delta-int8', ...(v2 ? { arch_version: 2 } : {}), total_params: off, delta_bytes: off, tensors: dTensors };
  return { manifest, weightsBin: base.buffer, base, deltaManifest, deltaBin: delta.buffer, delta };
}

test('Apex V4 manifest validation, arch v1/v2 inspection, conv/down/head planning, and 960px core alignment', () => {
  assert.equal(V4_WIN - 2 * V4_HALO - 6, 960, 'V4 core must equal STARFISH_CORE (960) for 1 window per block');
  // V4.1 (arch_version 1) compatibility
  const b1 = synthV4Bundle({ archVersion: 1, c1: 64, c2: 96, c3: 160, enc1N: 2, enc2N: 2, mid3N: 4, dec2N: 2, dec1N: 2, headHidden: 48 });
  assert.ok(isApexV4Manifest(b1.manifest));
  assert.ok(isDeltaManifest(b1.deltaManifest));
  const a1 = inspectV4Arch(b1.manifest);
  assert.equal(a1.archVersion, 1); assert.equal(a1.headEdgeSpan, 'cfa');
  const p1 = planV4Convs(b1.manifest);
  assert.equal(p1.convPlans.length, 1 + 2 + 1 + 2 + 1 + 4 + 1 + 2 + 1 + 2 + 1);
  assert.equal(p1.downPlans.length, 0);
  assert.equal(p1.headPlan.nv, 12);

  // V4.2/V4.3 Anvil (Fast) & Anvil Pro (arch_version 2)
  for (const [label, wantName, cfg] of [
    ['Fast', 'Anvil', { archVersion: 2, c1: 48, c2: 96, c3: 144, enc1N: 3, enc2N: 2, mid3N: 4, dec2N: 2, dec1N: 3, headHidden: 48 }],
    ['Pro', 'Anvil Pro', { archVersion: 2, c1: 64, c2: 128, c3: 224, enc1N: 3, enc2N: 3, mid3N: 6, dec2N: 3, dec1N: 3, headHidden: 64 }],
  ]) {
    const b2 = synthV4Bundle(cfg);
    assert.equal(v4ModelName(b2.manifest), wantName, `${label} maps to ${wantName}`);
    assert.equal(v4ModelName({ ...b2.manifest, model_name: 'Supercell' }), 'Supercell', 'explicit manifest model_name wins');
    const a2 = inspectV4Arch(b2.manifest);
    assert.equal(a2.archVersion, 2, label); assert.equal(a2.headEdgeSpan, 'luminance', label);
    assert.equal(a2.c1, cfg.c1); assert.equal(a2.c2, cfg.c2); assert.equal(a2.c3, cfg.c3);
    assert.equal(a2.enc1N, cfg.enc1N); assert.equal(a2.dec1N, cfg.dec1N); assert.equal(a2.headHidden, cfg.headHidden);
    const p2 = planV4Convs(b2.manifest);
    assert.equal(p2.convPlans.length, 1 + cfg.enc1N + cfg.enc2N + cfg.mid3N + 1 + cfg.dec2N + 1 + cfg.dec1N + 1, label);
    assert.equal(p2.downPlans.length, 2, label);
    assert.equal(p2.byConv.get('up2_shuf')?.shuf2, true, label);
    assert.equal(p2.byConv.get('up1_shuf')?.shuf2, true, label);
    assert.equal(p2.headPlan.nv, cfg.headHidden / 4, label);
    assert.ok(p2.winoVec4Count > 0, label);
  }
});

test('DPI CPU weight blend & Winograd F(2x2, 3x3) exact algebraic equivalence', () => {
  const b = synthV4Bundle();
  const base = decodeWeightsCpu(b.weightsBin, 'f32');
  const w0 = blendWeightsCpu(base, b.delta, b.deltaManifest, 0);
  const w5 = blendWeightsCpu(base, b.delta, b.deltaManifest, 0.5);
  const w1 = blendWeightsCpu(base, b.delta, b.deltaManifest, 1.0);
  for (let i = 0; i < base.length; i++) {
    assert.equal(w0[i], base[i]);
    assert.ok(Math.abs(w5[i] - (base[i] + 0.5 * b.delta[i] * 0.0005)) < 1e-6);
    assert.ok(Math.abs(w1[i] - (base[i] + b.delta[i] * 0.0005)) < 1e-6);
  }
  // Verify Winograd U = G g G^T matches spatial 3x3 convolution on a 4x4 input tile
  const r = rng(99), cout = 4, cin = 4;
  const w = Float32Array.from({ length: cout * cin * 9 }, () => r() - 0.5);
  const x = Float32Array.from({ length: cin * 16 }, () => r() - 0.5);
  const U = winoTransformCpu(w, cout, cin);
  const BT = [[1, 0, -1, 0], [0, 1, 1, 0], [0, -1, 1, 0], [0, 1, 0, -1]];
  const AT = [[1, 1, 1, 0], [0, 1, -1, -1]];
  // Direct 2x2 center output of 3x3 conv on 4x4 tile
  const direct = new Float32Array(cout * 4);
  for (let oc = 0; oc < cout; oc++) for (let oy = 0; oy < 2; oy++) for (let ox = 0; ox < 2; ox++) {
    let s = 0;
    for (let ic = 0; ic < cin; ic++) for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) s += x[ic * 16 + (oy + ky) * 4 + (ox + kx)] * w[(oc * cin + ic) * 9 + ky * 3 + kx];
    direct[oc * 4 + oy * 2 + ox] = s;
  }
  // Winograd F(2x2, 3x3)
  const M = new Float32Array(16 * cout);
  for (let ic = 0; ic < cin; ic++) {
    const tmp = new Float32Array(16), V = new Float32Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) tmp[i * 4 + j] += BT[i][k] * x[ic * 16 + k * 4 + j];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) V[i * 4 + j] += tmp[i * 4 + k] * BT[j][k];
    for (let p = 0; p < 16; p++) for (let oc = 0; oc < cout; oc++) M[p * cout + oc] += U[p * 16 + ic * 4 + oc] * V[p];
  }
  let maxErr = 0;
  for (let oc = 0; oc < cout; oc++) {
    const tmp = new Float32Array(8), Y = new Float32Array(4);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) tmp[i * 4 + j] += AT[i][k] * M[(k * 4 + j) * cout + oc];
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 4; k++) Y[i * 2 + j] += tmp[i * 4 + k] * AT[j][k];
    for (let q = 0; q < 4; q++) maxErr = Math.max(maxErr, Math.abs(Y[q] - direct[oc * 4 + q]));
  }
  assert.ok(maxErr < 1e-5, `Winograd mismatch: ${maxErr}`);
});

test('burst.js: X-Trans centered 6x6 lattice preserves every CFA site, 4-frame fusion halves noise and rejects ghosts', () => {
  // Verify exact CFA invariance for both (6, 0) and (3, 3) lattice shifts
  for (const [dx, dy] of [[0, 0], [6, 0], [0, 6], [3, 3], [-3, 3], [9, -3]]) {
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
      const a = CFA_V4[y * 6 + x], b = CFA_V4[(((y + dy) % 6 + 6) % 6) * 6 + (((x + dx) % 6 + 6) % 6)];
      assert.equal(a, b, `CFA mismatch at (${x},${y}) shift (${dx},${dy})`);
    }
  }
  const sn = snapXTransLattice(3.2, 2.9);
  assert.equal(sn.dx, 3); assert.equal(sn.dy, 3); assert.ok(Math.abs(sn.residual - Math.hypot(0.2, -0.1)) < 1e-12);
  assert.equal(ghostWeight(0.5), 1); assert.equal(ghostWeight(3.5), 0);

  // Build 4 noisy X-Trans RAW frames with known lattice shifts + a moving bright ghost in frame 2
  const W = 144, H = 144, pw = W / 3, ph = H / 3, black = 1024, white = 16383, sigma = 100;
  const r = rng(4242);
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-7, r()))) * Math.cos(2 * Math.PI * r());
  const clean = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    clean[y * W + x] = black + 3500 + 1800 * Math.sin(x * 0.08) * Math.cos(y * 0.07) + 900 * ((x + y) / (W + H));
  }
  const makeProxy = (mos) => {
    const p = new Uint16Array(pw * ph * 4);
    for (let py = 0; py < ph; py++) for (let px = 0; px < pw; px++) {
      let s = 0;
      for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) s += mos[(py * 3 + dy) * W + px * 3 + dx];
      const v = Math.max(0, Math.min(65535, Math.round(((s / 9 - black) / (white - black)) * 65535)));
      const o = (py * pw + px) * 4; p[o] = v; p[o + 1] = v; p[o + 2] = v;
    }
    return p;
  };
  const shifts = [[0, 0], [6, 0], [3, 3], [-3, 3]];
  const frames = shifts.map(([dx, dy], fi) => {
    const mos = new Uint16Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = Math.max(0, Math.min(W - 1, x - dx)), sy = Math.max(0, Math.min(H - 1, y - dy));
      let v = clean[sy * W + sx] + gauss() * sigma;
      // Moving bright ghost patch only in frame 2 (top-left quadrant)
      if (fi === 2 && sx >= 18 && sx < 48 && sy >= 18 && sy < 48) v += 5500;
      mos[y * W + x] = Math.max(0, Math.min(white, Math.round(v)));
    }
    return { mosaic: mos, proxy: makeProxy(mos), width: W, height: H, proxyWidth: pw, proxyHeight: ph };
  });

  const fused = fuseBurst(frames, { black, white, iso: 6400 });
  assert.equal(fused.used, 4);
  assert.equal(fused.rejected, 0);
  const finer = fused.meta.white / white;
  // Measure static noise reduction in bottom-right interior (away from ghost & borders)
  let err0 = 0, errF = 0, nStat = 0;
  for (let y = 72; y < 126; y++) for (let x = 72; x < 126; x++) {
    const i = y * W + x, c = clean[i];
    err0 += (frames[0].mosaic[i] - c) ** 2;
    errF += (fused.mosaic[i] / finer - c) ** 2;
    nStat++;
  }
  const std0 = Math.sqrt(err0 / nStat), stdF = Math.sqrt(errF / nStat), gain = std0 / stdF;
  assert.ok(gain > 1.75, `expected ~2x noise reduction from 4-frame burst, got ${gain.toFixed(2)}x (std0=${std0.toFixed(1)}, stdF=${stdF.toFixed(1)})`);

  // Verify moving ghost in frame 2 was cleanly rejected (not blended at +5500/4 = +1375 DN!)
  let ghostBias = 0, nGhost = 0;
  for (let y = 21; y < 45; y++) for (let x = 21; x < 45; x++) {
    const i = y * W + x;
    ghostBias += fused.mosaic[i] / finer - clean[i];
    nGhost++;
  }
  ghostBias /= nGhost;
  assert.ok(Math.abs(ghostBias) < 120, `ghost leaked into fused raw: mean bias ${ghostBias.toFixed(1)} DN (unrejected would be ~1375 DN)`);
  assert.ok(fused.meta.iso < 6400 / 2, `effective ISO should drop sharply, got ${fused.meta.iso}`);
});

test('shipped Anvil (apex-v4) pure_f16, pure_f32 and xd_delta_int8 bundles are valid, finite, arch v2, and staged cleanly offline', () => {
  assert.equal(APEX_V4_DEPLOYED, true);
  const root = new URL('../frontend/lab/engine/nets/apex-v4/', import.meta.url);
  const dm = JSON.parse(readFileSync(new URL('xd_delta_int8/xd_delta_manifest.json', root), 'utf8'));
  const db = readFileSync(new URL('xd_delta_int8/xd_delta_int8.bin', root));
  assert.equal(isDeltaManifest(dm), true);
  assert.equal(db.byteLength, dm.delta_bytes);
  const deltaI8 = new Int8Array(db.buffer, db.byteOffset, db.byteLength);

  for (const kind of /** @type {const} */ (['f16', 'f32'])) {
    const m = JSON.parse(readFileSync(new URL(`pure_${kind}/manifest.json`, root), 'utf8'));
    const wb = readFileSync(new URL(`pure_${kind}/weights.bin`, root));
    const ab = wb.buffer.slice(wb.byteOffset, wb.byteOffset + wb.byteLength);
    assert.equal(isApexV4Manifest(m), true);
    assert.equal(m.kind, kind);
    assert.equal(ab.byteLength, m.weights_bytes);
    assert.equal(v4ModelName(m), 'Anvil');
    const arch = inspectV4Arch(m);
    assert.equal(arch.archVersion, 2);
    assert.equal(arch.headEdgeSpan, 'luminance');
    assert.equal(arch.c1, 64); assert.equal(arch.c2, 96); assert.equal(arch.c3, 160);
    assert.equal(arch.headHidden, 48);
    const plan = planV4Convs(m);
    assert.equal(plan.downPlans.length, 2);
    assert.ok(plan.winoVec4Count > 0);

    const w = decodeWeightsCpu(ab, kind);
    assert.equal(w.length, m.total_params);
    let maxAbs = 0;
    for (let i = 0; i < w.length; i++) {
      assert.ok(Number.isFinite(w[i]), `non-finite weight in pure_${kind} at ${i}`);
      maxAbs = Math.max(maxAbs, Math.abs(w[i]));
    }
    assert.ok(maxAbs > 0.1 && maxAbs < 25, `sane pure_${kind} weight peak (${maxAbs})`);
    const blended = blendWeightsCpu(w, deltaI8, dm, 1.0);
    let diff = 0;
    for (let i = 0; i < w.length; i++) {
      assert.ok(Number.isFinite(blended[i]), `non-finite blended weight at ${i}`);
      diff = Math.max(diff, Math.abs(blended[i] - w[i]));
    }
    assert.ok(diff > 1e-4, `XD delta must move weights (maxDiff=${diff})`);
  }

  assert.equal(keptLab('lab/engine/nets/apex-v4/pure_f16/weights.bin'), true);
  assert.equal(keptLab('lab/engine/nets/apex-v4/xd_delta_int8/xd_delta_int8.bin'), true);
  assert.equal(keptLab('lab/engine/nets/apex-v4/pure_f32/weights.bin'), false);
  assert.equal(keptLab('lab/engine/nets/apex-v4/pure_f32/manifest.json'), false);
  assert.equal(precached('lab/engine/nets/apex-v4/pure_f16/weights.bin'), false);
  assert.equal(precached('lab/engine/nets/apex-v4/xd_delta_int8/xd_delta_int8.bin'), false);
});
