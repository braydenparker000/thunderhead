// The networks behind the editor's AI masks (frontend/lab/engine/seg/, nets.js): open models, each the file its authors
// released, byte for byte, except IS-Net, whose float32 weights are rewritten as half floats here (seg/f16.js
// `onnxToHalf`, deterministic: the same upstream file gives the same bytes). They are not committed (8.5 MB standard,
// 115 MB with the high quality's: binaries the site serves only to a phone that asks for them): this script fetches each
// from its pinned upstream revision, checks the upstream file's hash where it converts it, checks the result is the file
// pinned in nets.js (bytes and SHA-256), and writes it to frontend/lab/engine/seg/models/ (gitignored), with a hard
// link at the address the site serves it from, frontend/seg-models/<sha256>.<ext> (nets.js `storeName`, gitignored), so
// the local server serves what the live site does. A release never carries them: the live site's model store is filled
// by scripts/deploy-models.sh (scripts/seg-store.mjs, from `entries` below), only with what it lacks. Without them the
// editor still runs, and its AI masks say the networks are missing. Licences: frontend/lab/engine/licenses/u2netp.txt,
// deeplab-edgetpu.txt, isnet.txt, mediapipe-selfie-multiclass.txt (all Apache-2.0).
// The best quality (seg/best.js): larger networks run by ONNX Runtime Web, each file pinned there with its upstream
// URL, and the runtime itself, three files read out of its npm tarball (pinned by hash). Their licences: the notices
// best.js names. `--standard` fetches only the standard and high networks (a quick build).
// Usage: node scripts/seg-model.mjs            fetch what is missing or wrong
//        node scripts/seg-model.mjs --check    exit 1 if anything is missing or wrong (no network)
import { createHash } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NETS, storeName } from '../frontend/lab/engine/seg/nets.js';
import { patient } from './fonts.mjs';
import { onnxToHalf } from '../frontend/lab/engine/seg/f16.js';
import { BEST, IRIS_TASK, RUNTIME, RUNTIME_TARBALL } from '../frontend/lab/engine/seg/best.js';
import { inflateRawSync } from 'node:zlib';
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

/** Every file the site serves for the AI masks, each once: the standard and high networks, ONNX Runtime Web and the best
 * networks. `name` is its content-addressed name on the site (seg/nets.js `storeName`: its SHA-256 and extension, under
 * /seg-models/, a folder the deploy only ever adds to); `get` fetches it from upstream and checks it.
 * @param {{ standard?: boolean }} [o] @returns {{ file: string, name: string, bytes: number, sha256: string, get: () => Promise<Uint8Array> }[]} */
export function entries(o = {}) {
  let tar = /** @type {Promise<Uint8Array> | null} */ (null);
  const tarball = () => (tar ||= (async () => {
    const res = await patient(RUNTIME_TARBALL.url.replace(/^npm-tarball:/, 'https://registry.npmjs.org/'), 600_000); if (!res.ok) throw new Error(`the runtime's tarball: ${res.status}`);
    const gz = new Uint8Array(await res.arrayBuffer());
    if (sha(gz) !== RUNTIME_TARBALL.sha256) throw new Error(`the runtime's tarball changed (sha256 ${sha(gz)})`);
    return new Uint8Array(gunzipSync(gz));
  })());
  const checked = (/** @type {{ file: string, bytes: number, sha256: string }} */ a, /** @type {Uint8Array} */ b) => {
    if (b.length !== a.bytes || sha(b) !== a.sha256) throw new Error(`${a.file}: upstream's file changed (${b.length} bytes, sha256 ${sha(b)}); check it, then pin the new one in frontend/lab/engine/seg/`);
    return b;
  };
  const nets = NETS.map((n) => ({ file: n.file, name: storeName(n), bytes: n.bytes, sha256: n.sha256, get: async () => {
    const res = await patient(SOURCES[n.id], 600_000); if (!res.ok) throw new Error(`${n.file}: upstream answered ${res.status}`);
    let b = new Uint8Array(await res.arrayBuffer());
    const cv = CONVERT[n.id];
    if (cv) { if (b.length !== cv.bytes || sha(b) !== cv.sha256) throw new Error(`${n.file}: upstream's file changed (${b.length} bytes, sha256 ${sha(b)})`); b = cv.run(b); }
    return checked(n, b);
  } }));
  if (o.standard) return nets;
  const assets = [...RUNTIME, ...new Map(BEST.flatMap((n) => n.assets).map((a) => [a.file, a])).values()];
  return [...nets, ...assets.map((a) => ({ file: a.file, name: storeName(a), bytes: a.bytes, sha256: a.sha256, get: async () => {
    if (a.url.startsWith('npm:')) return checked(a, untar(await tarball(), `package/${a.url.split('/').slice(1).join('/')}`));
    if (a.url.startsWith('mediapipe:')) {   // a file out of a MediaPipe task bundle (a zip), the bundle pinned by hash
      const [path, member] = a.url.slice('mediapipe:'.length).split('#'), res = await patient(`https://storage.googleapis.com/mediapipe-models/${path}`, 600_000);
      if (!res.ok) throw new Error(`${a.file}: upstream answered ${res.status}`);
      const zip = new Uint8Array(await res.arrayBuffer());
      if (zip.length !== IRIS_TASK.bytes || sha(zip) !== IRIS_TASK.sha256) throw new Error(`${a.file}: the task bundle changed (${zip.length} bytes, sha256 ${sha(zip)})`);
      return checked(a, unzip(zip, member));
    }
    const res = await patient(a.url.replace(/^hf:/, 'https://huggingface.co/'), 1_800_000); if (!res.ok) throw new Error(`${a.file}: upstream answered ${res.status}`);
    return checked(a, new Uint8Array(await res.arrayBuffer()));
  } }))];
}
/** The content-addressed copy the local server serves (frontend/seg-models/, gitignored): a hard link to the named file. @param {{ file: string, name: string }} e */
async function linkStore(e) {
  const to = join(repo, 'frontend/seg-models', e.name);
  await mkdir(dirname(to), { recursive: true });
  await rm(to, { force: true }); await link(join(repo, 'frontend/lab/engine/seg/models', e.file), to);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let bad = 0;
  for (const e of entries({ standard: process.argv.includes('--standard') })) {
    const path = join(repo, 'frontend/lab/engine/seg/models', e.file), b0 = await readFile(path).catch(() => null);
    if (b0 && b0.length === e.bytes && sha(b0) === e.sha256) { await linkStore(e); console.log(`${e.file}: ok`); continue; }
    if (check) { console.error(`${e.file}: ${b0 ? 'wrong' : 'missing'} (run node scripts/seg-model.mjs)`); bad++; continue; }
    const b = await e.get();
    await mkdir(dirname(path), { recursive: true }); await writeFile(path, b); await linkStore(e);
    console.log(`${e.file}: fetched, ${b.length} bytes, sha256 checked`);
  }
  if (bad) process.exit(1);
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
/** One file out of a zip (stored or deflated), by name, read by its central directory. @param {Uint8Array} z @param {string} name */
export function unzip(z, name) {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  let e = z.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  for (let p = dv.getUint32(e + 16, true), k = dv.getUint16(e + 10, true); k > 0; k--) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), n = dv.getUint16(p + 28, true), skip = dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true), local = dv.getUint32(p + 42, true);
    const file = new TextDecoder().decode(z.subarray(p + 46, p + 46 + n));
    if (file === name) {
      const at = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      return method === 0 ? z.slice(at, at + size) : new Uint8Array(inflateRawSync(z.subarray(at, at + size)));
    }
    p += 46 + n + skip;
  }
  throw new Error(`${name} is not in the zip`);
}
