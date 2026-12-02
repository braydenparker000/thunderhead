// The networks behind the editor's AI Subject and Sky masks (frontend/lab/engine/seg/, nets.js): open models, each the
// file its authors released, byte for byte. They are not committed (8.5 MB of binaries the site serves only to a phone
// that asks for them): this script fetches each from its pinned upstream revision, checks it is the file pinned in
// nets.js (bytes and SHA-256), and writes it where the site serves it, frontend/lab/engine/seg/models/ (gitignored).
// The deploy runs it before stage.mjs, which then refuses to publish without them (TH_SEG=required); without them the
// editor still runs, and its AI masks say the networks are missing. Licences: frontend/lab/engine/licenses/u2netp.txt,
// deeplab-edgetpu.txt (both Apache-2.0).
// Usage: node scripts/seg-model.mjs            fetch what is missing or wrong
//        node scripts/seg-model.mjs --check    exit 1 if anything is missing or wrong (no network)
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NETS } from '../frontend/lab/engine/seg/nets.js';
import { patient } from './fonts.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));

/** Where each network comes from: its upstream file at a pinned revision (Hugging Face mirrors of the authors' releases). */
export const SOURCES = /** @type {Record<string, string>} */ ({
  // U²-Netp (github.com/xuebinqin/U-2-Net, Apache-2.0), rembg's ONNX export, as mirrored with its licence at this revision
  u2netp: 'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8/onnx/model.onnx',
  // DeepLabV3+ MobileNetEdgeTPUV2-XS, ADE20K 32 classes, fused argmax, int8 (TensorFlow Model Garden, Apache-2.0), NXP's unmodified copy
  'deeplab-edgetpu-ade32': 'https://huggingface.co/nxp/deeplabv3-ade20k-imx/resolve/d3f9d37a424a7f9da97d4bc14a07165fe82271b3/assets/quantized_tflite_model/deeplabv3plus_mobilenet_edgetpuv2_xs_fused_quant.tflite',
});
/** Where the site serves a network from. @param {(typeof NETS)[number]} n */
export const fileOf = (n) => join(repo, 'frontend/lab/engine/seg/models', n.file);
const sha = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest('hex');

/** 'ok', 'wrong' or 'missing'. @param {(typeof NETS)[number]} n */
export async function present(n) {
  const b = await readFile(fileOf(n)).catch(() => null);
  return b ? (b.length === n.bytes && sha(b) === n.sha256 ? 'ok' : 'wrong') : 'missing';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let bad = 0;
  for (const n of NETS) {
    const state = await present(n);
    if (state === 'ok') { console.log(`${n.file}: ok`); continue; }
    if (check) { console.error(`${n.file}: ${state} (run node scripts/seg-model.mjs)`); bad++; continue; }
    const res = await patient(SOURCES[n.id], 120_000);
    if (!res.ok) throw new Error(`${n.file}: upstream answered ${res.status}`);
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length !== n.bytes || sha(b) !== n.sha256) throw new Error(`${n.file}: upstream's file changed (${b.length} bytes, sha256 ${sha(b)}); check it, then pin the new one in frontend/lab/engine/seg/nets.js`);
    await mkdir(dirname(fileOf(n)), { recursive: true });
    await writeFile(fileOf(n), b);
    console.log(`${n.file}: fetched, ${b.length} bytes, sha256 checked`);
  }
  if (bad) process.exit(1);
}
