// The networks behind the editor's AI masks (frontend/lab/engine/seg/, nets.js): open models, each the file its authors
// released, byte for byte, except IS-Net, whose float32 weights are rewritten as half floats here (seg/f16.js
// `onnxToHalf`, deterministic: the same upstream file gives the same bytes). They are not committed (8.5 MB standard,
// 115 MB with the high quality's: binaries the site serves only to a phone that asks for them): this script fetches each
// from its pinned upstream revision, checks the upstream file's hash where it converts it, checks the result is the file
// pinned in nets.js (bytes and SHA-256), and writes it where the site serves it, frontend/lab/engine/seg/models/
// (gitignored).
// The deploy runs it before stage.mjs, which then refuses to publish without them (TH_SEG=required); without them the
// editor still runs, and its AI masks say the networks are missing. Licences: frontend/lab/engine/licenses/u2netp.txt,
// deeplab-edgetpu.txt, isnet.txt, mediapipe-selfie-multiclass.txt (all Apache-2.0).
// The best quality (seg/best.js): larger networks run by ONNX Runtime Web, each file pinned there with its upstream
// URL, and the runtime itself, three files read out of its npm tarball (pinned by hash). Their licences: the notices
// best.js names. `--standard` fetches only the standard and high networks (a quick build).
// Usage: node scripts/seg-model.mjs            fetch what is missing or wrong
//        node scripts/seg-model.mjs --check    exit 1 if anything is missing or wrong (no network)
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NETS } from '../frontend/lab/engine/seg/nets.js';
import { patient } from './fonts.mjs';
import { onnxToHalf } from '../frontend/lab/engine/seg/f16.js';
import { BEST, RUNTIME, RUNTIME_TARBALL } from '../frontend/lab/engine/seg/best.js';
import { gunzipSync } from 'node:zlib';

const repo = fileURLToPath(new URL('../', import.meta.url));

/** Where each network comes from: its upstream file at a pinned revision (Hugging Face mirrors of the authors' releases). */
export const SOURCES = /** @type {Record<string, string>} */ ({
  // the high sky network (xiongzhu666/Sky-Segmentation-and-Post-processing, MIT), the ONNX file at this revision (MIT); converted to half floats (CONVERT)
  skyseg: 'https://huggingface.co/JianyuanWang/skyseg/resolve/3ba8c6df1d9ba9ff26f637c7ba9568ac11a9aa7f/skyseg.onnx',
  // U²-Netp (github.com/xuebinqin/U-2-Net, Apache-2.0), rembg's ONNX export, as mirrored with its licence at this revision
  u2netp: 'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8/onnx/model.onnx',
  // DeepLabV3+ MobileNetEdgeTPUV2-XS, ADE20K 32 classes, fused argmax, int8 (TensorFlow Model Garden, Apache-2.0), NXP's unmodified copy
  'deeplab-edgetpu-ade32': 'https://huggingface.co/nxp/deeplabv3-ade20k-imx/resolve/d3f9d37a424a7f9da97d4bc14a07165fe82271b3/assets/quantized_tflite_model/deeplabv3plus_mobilenet_edgetpuv2_xs_fused_quant.tflite',
  // IS-Net general use (github.com/xuebinqin/DIS, Apache-2.0), rembg's isnet-general-use.onnx (its v0.0.0 release asset,
  // the same 178,648,008 bytes), from the Apache-2.0 copy at this revision; converted to half floats (CONVERT)
  'isnet-general': 'https://huggingface.co/jellybox/isnet-general-use/resolve/bc3706ce4ee38a3db2c3c58082a92582fcdfcfdc/isnet-general-use_1024.onnx',
  // MediaPipe's multiclass selfie segmenter (Google, Apache-2.0), byte-identical to storage.googleapis.com/mediapipe-models'
  'selfie-multiclass': 'https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass/resolve/c7b7e9e0f1e73c10a12114379077b5257e60c25c/selfie_multiclass_256x256.tflite',
});
/** Networks served converted: the upstream file's size and hash, and the conversion. */
export const CONVERT = /** @type {Record<string, { bytes: number, sha256: string, run: (b: Uint8Array) => Uint8Array }>} */ ({
  skyseg: { bytes: 175_997_079, sha256: 'ab9c34c64c3d821220a2886a4a06da4642ffa14d5b30e8d5339056a089aa1d39', run: onnxToHalf },
  'isnet-general': { bytes: 178_648_008, sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a', run: onnxToHalf },
});
/** Where the site serves a network from. @param {(typeof NETS)[number]} n */
export const fileOf = (n) => join(repo, 'frontend/lab/engine/seg/models', n.file);
const sha = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest('hex');

/** 'ok', 'wrong' or 'missing'. @param {(typeof NETS)[number]} n */
export async function present(n) {
  const b = await readFile(fileOf(n)).catch(() => null);
  return b ? (b.length === n.bytes && sha(b) === n.sha256 ? 'ok' : 'wrong') : 'missing';
}

/** A best-quality file's state (seg/best.js Asset): 'ok', 'wrong' or 'missing'. @param {{ file: string, bytes: number, sha256: string }} a */
export async function presentAsset(a) {
  const b = await readFile(join(repo, 'frontend/lab/engine/seg/models', a.file)).catch(() => null);
  return b ? (b.length === a.bytes && sha(b) === a.sha256 ? 'ok' : 'wrong') : 'missing';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let bad = 0;
  for (const n of NETS) {
    const state = await present(n);
    if (state === 'ok') { console.log(`${n.file}: ok`); continue; }
    if (check) { console.error(`${n.file}: ${state} (run node scripts/seg-model.mjs)`); bad++; continue; }
    const res = await patient(SOURCES[n.id], 600_000);
    if (!res.ok) throw new Error(`${n.file}: upstream answered ${res.status}`);
    let b = new Uint8Array(await res.arrayBuffer());
    const cv = CONVERT[n.id];
    if (cv) {
      if (b.length !== cv.bytes || sha(b) !== cv.sha256) throw new Error(`${n.file}: upstream's file changed (${b.length} bytes, sha256 ${sha(b)}); check it, then pin the new one here and in nets.js`);
      b = cv.run(b);
    }
    if (b.length !== n.bytes || sha(b) !== n.sha256) throw new Error(`${n.file}: upstream's file changed (${b.length} bytes, sha256 ${sha(b)}); check it, then pin the new one in frontend/lab/engine/seg/nets.js`);
    await mkdir(dirname(fileOf(n)), { recursive: true });
    await writeFile(fileOf(n), b);
    console.log(`${n.file}: fetched, ${b.length} bytes, sha256 checked`);
  }
  if (!process.argv.includes('--standard')) bad += await best(check);
  if (bad) process.exit(1);
}

/** Every file of the best quality, and the runtime. Resolves how many are missing or wrong (with --check). @param {boolean} check */
async function best(check) {
  let bad = 0, tar = /** @type {Uint8Array | null} */ (null);
  const assets = [...RUNTIME, ...new Map(BEST.flatMap((n) => n.assets).map((a) => [a.file, a])).values()];
  for (const a of assets) {
    const path = join(repo, 'frontend/lab/engine/seg/models', a.file), b0 = await readFile(path).catch(() => null);
    if (b0 && b0.length === a.bytes && sha(b0) === a.sha256) { console.log(`${a.file}: ok`); continue; }
    if (check) { console.error(`${a.file}: ${b0 ? 'wrong' : 'missing'} (run node scripts/seg-model.mjs)`); bad++; continue; }
    let b;
    if (a.url.startsWith('npm:')) {
      if (!tar) {
        const res = await patient(RUNTIME_TARBALL.url.replace(/^npm-tarball:/, 'https://registry.npmjs.org/'), 600_000); if (!res.ok) throw new Error(`the runtime's tarball: ${res.status}`);
        const gz = new Uint8Array(await res.arrayBuffer());
        if (sha(gz) !== RUNTIME_TARBALL.sha256) throw new Error(`the runtime's tarball changed (sha256 ${sha(gz)})`);
        tar = new Uint8Array(gunzipSync(gz));
      }
      b = untar(tar, `package/${a.url.split('/').slice(1).join('/')}`);
    } else {
      const res = await patient(a.url.replace(/^hf:/, 'https://huggingface.co/'), 1_800_000); if (!res.ok) throw new Error(`${a.file}: upstream answered ${res.status}`);
      b = new Uint8Array(await res.arrayBuffer());
    }
    if (b.length !== a.bytes || sha(b) !== a.sha256) throw new Error(`${a.file}: upstream's file changed (${b.length} bytes, sha256 ${sha(b)}); check it, then pin the new one in frontend/lab/engine/seg/best.js`);
    await mkdir(dirname(path), { recursive: true }); await writeFile(path, b);
    console.log(`${a.file}: fetched, ${b.length} bytes, sha256 checked`);
  }
  return bad;
}
/** One file out of a tar archive (ustar: 512-byte headers, the size in octal). @param {Uint8Array} tar @param {string} name */
function untar(tar, name) {
  const text = (/** @type {number} */ o, /** @type {number} */ n) => new TextDecoder().decode(tar.subarray(o, o + n)).replace(/\0.*$/s, '');
  for (let o = 0; o + 512 <= tar.length;) {
    const n = text(o, 100), size = parseInt(text(o + 124, 12).trim() || '0', 8);
    if (!n) break;
    if (n === name) return tar.slice(o + 512, o + 512 + size);
    o += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${name} is not in the runtime's tarball`);
}
