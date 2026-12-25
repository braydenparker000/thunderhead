"""The packs of a release once more, their pictures as the phone's graphics card reads them (ASTC): a quarter to a ninth of the
memory, sent up as they are, a few rows at a time, with nothing to decode. Belongs in thunderhead-spaces/worlds/py/.

usage: astc.py in=<release folder> out=<release folder> [only=desk,book,light,tex] [src=<folder>] [quality=medium|thorough|fast]
needs: pip install astc-encoder-py (Arm's astcenc, Apache-2.0), numpy, pillow

Beside each `still/<place>.bin`, `room/light.bin` and `room/tex.bin` it writes `<name>-a.bin`, and names them in look.json's
`pressed` (room/look.bin), by which the page knows of them: the same pack (a length, a table, the
files one after another), where a picture `N.webp` has become `N.astc` and its line in the table says more:
[name, bytes, [width, height, block, levels]]. Its blocks lie foot first, row after row, the largest level first, uncompressed
(they do not get smaller: deflate takes 5 % off); so rows of it can be cut out of the file and sent up alone. What must be
exact (masks, whose red numbers the windows; the lamps' shadows), what is tiny and what is no picture stays as it is. The
sealed letter's patch (`Nl`) grows to whole blocks of the picture it is laid on: its line ends in where that is (x, y).
Phones without ASTC go on with the WebP packs, so a release holds both; a phone fetches only one of them.
`src`: where the pictures lie before they became WebP, under the same names as .png (<src>/<place>/N.png, <src>/tex/<name>.png,
<src>/light.png): then nothing is lost twice.

Every picture gets the largest block that keeps it this near to its source (dB, on the numbers as stored):"""
import gzip, io, json, os, struct, sys, time
import numpy as np
from PIL import Image
from astc_encoder import ASTCConfig, ASTCContext, ASTCImage, ASTCProfile, ASTCQualityPreset, ASTCSwizzle, ASTCType
Image.MAX_IMAGE_PIXELS = None
# kind: (the least dB, the blocks to try from the largest down). Looked at on the pictures at a phone's size, and three times nearer (24 Dec
# 2026): of a place 6 x 6 cannot be told from the WebP, 8 x 8 shows its squares in clouds and frays coloured edges once one looks nearer.
KINDS = dict(still=(36, (6, 5, 4)), light=(41, (6, 5, 4)), night=(40, (8, 6, 5)), colour=(37, (6, 5, 4)), normal=(37, (6, 5, 4)), finish=(38, (8, 6, 5, 4)))
LIGHT = dict(light='light', low='light', probe='night', probe0='night', sky='night', city='night', near='night')          # the rest of light.bin stays
SUF = dict(c='colour', n='normal', o='finish')


def unpack(path):
    b = open(path, 'rb').read(); n = struct.unpack('<I', b[:4])[0]; at = 4 + n; out = []
    for name, size, *_ in json.loads(b[4:4 + n]): out.append((name, b[at:at + size])); at += size
    return out


def pack(path, files):
    """files: (name, bytes, what the table says besides, or None)"""
    os.makedirs(os.path.dirname(path), exist_ok=True); head = json.dumps([[n, len(b)] + ([more] if more else []) for n, b, more in files], separators=(',', ':')).encode()
    head += b' ' * (-(4 + len(head)) % 16)          # blocks begin at whole sixteens, as they are copied
    with open(path, 'wb') as f: f.write(struct.pack('<I', len(head))); f.write(head); [f.write(b) for _, b, _ in files]


def encode(im, block, quality, back=False):
    """One level's blocks, foot first; with `back` also what the phone will make of them."""
    a = np.ascontiguousarray(im[::-1]); h, w = a.shape[:2]; solid = a.shape[2] == 3
    if solid: a = np.dstack([a, np.full((h, w), 255, np.uint8)])
    ctx = ASTCContext(ASTCConfig(ASTCProfile.LDR, block, block, 1, quality), max(1, (os.cpu_count() or 2) - 1))
    d = ctx.compress(ASTCImage(ASTCType.U8, w, h, data=a.tobytes()), ASTCSwizzle.from_str('RGB1' if solid else 'RGBA'))
    if not back: return d, None
    o = ctx.decompress(d, ASTCImage(ASTCType.U8, w, h), ASTCSwizzle.from_str('RGBA'))
    return d, np.frombuffer(o.data, np.uint8).reshape(h, w, 4)[::-1, :, :im.shape[2]]


def near(a, b): return 10 * np.log10(255 ** 2 / max(1e-3, np.mean((a.astype(np.float32) - b) ** 2)))


def half(im, normal):
    """The next level: half as large; a normal keeps its length."""
    h, w = im.shape[:2]; f = np.asarray(Image.fromarray(im).resize((max(1, w // 2), max(1, h // 2)), Image.BOX))
    if normal:
        v = f.astype(np.float32) / 127.5 - 1; v /= np.maximum(np.linalg.norm(v, axis=2, keepdims=True), 1e-3); f = np.clip(np.round((v + 1) * 127.5), 0, 255).astype(np.uint8)
    return f


def picture(im, kind, quality, levels=False):
    """An RGB or RGBA picture as (bytes, [w, h, block, levels], dB)."""
    least, blocks = KINDS[kind]; h, w = im.shape[:2]
    # tried on a few squares of it, so that the choice takes no longer than the work
    S = 480; tries = [im] if h * w < 4 * S * S else [im[y:y + S, x:x + S] for y in (h // 5, h * 3 // 5) for x in (w // 5, w * 3 // 5)]
    for b in blocks:
        got = 10 * np.log10(255 ** 2 / np.mean([255 ** 2 / 10 ** (near(t, encode(t, b, ASTCQualityPreset.MEDIUM, True)[1]) / 10) for t in tries]))
        if got >= least: break
    out = [encode(im, b, quality)[0]]
    while levels and max(im.shape[:2]) > 1: im = half(im, kind == 'normal'); out.append(encode(im, b, quality)[0])
    return b''.join(out), [w, h, b, len(out)], got


def patch(im, over, at, block, quality):
    """A piece `over` laid on a picture at `at` (x, y, w, h, from the foot), as whole blocks of that picture's own grid."""
    H, W = im.shape[:2]; x, y, w, h = (at[k] for k in 'xywh'); full = im.copy(); full[H - y - h:H - y, x:x + w] = over[:, :, :3]
    x0, y0 = x - x % block, y - y % block; x1, y1 = min(W, -(-(x + w) // block) * block), min(H, -(-(y + h) // block) * block)
    return encode(full[H - y1:H - y0, x0:x1], block, quality)[0], [x1 - x0, y1 - y0, block, 1, x0, y0]


def main():
    a = dict(x.split('=', 1) for x in sys.argv[1:] if '=' in x)
    if 'in' not in a or 'out' not in a: sys.exit(__doc__)
    q = getattr(ASTCQualityPreset, a.get('quality', 'medium').upper()); only = set(a.get('only', '').split(',')) - {''}
    head = unpack(a['in'] + '/room/look.bin'); look = json.loads(gzip.decompress(dict(head)['look.json.gz']))
    paths = [f'still/{n}' for n in sorted(os.listdir(a['in'] + '/still')) if n.endswith('.bin') and not n.endswith('-a.bin')] + ['room/light.bin', 'room/tex.bin']
    before = after = 0
    for path in paths:
        name = os.path.basename(path)[:-4]
        if only and name not in only: continue
        t0 = time.time(); files, blocks, worst, card = [], {}, (99, ''), 0
        letters = look['places'].get(name, {}).get('letter') or {} if path.startswith('still/') else {}; whole = {}
        for n, b in unpack(f"{a['in']}/{path}"):
            stem, ext = os.path.splitext(n)
            kind = None if ext != '.webp' else ('still' if stem in 'NESWUD' else None) if path.startswith('still/') else LIGHT.get(stem) if name == 'light' else SUF.get(stem.rsplit('_', 1)[1])
            if path.startswith('still/') and stem[:1] in letters and stem[1:] == 'l':
                over = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')); im, z = whole[stem[0]]
                d, more = patch(im, over, letters[stem[0]], z, q); files.append((stem + '.astc', d, more)); continue
            if not kind: files.append((n, b, None)); continue
            src = f"{a.get('src')}/{'tex/' if name == 'tex' else name + '/' if path.startswith('still/') else ''}{stem}.png"
            i = Image.open(src if a.get('src') and os.path.exists(src) else io.BytesIO(b)); im = np.asarray(i.convert('RGBA' if i.mode in ('RGBA', 'LA', 'P') else 'RGB'))
            d, more, got = picture(im, kind, q, levels=name == 'tex'); files.append((stem + '.astc', d, more))
            if stem in letters: whole[stem] = im, more[2]
            blocks[more[2]] = blocks.get(more[2], 0) + 1; worst = min(worst, (got, stem)); card += len(d)
        files.sort(key=lambda f: f[2] is not None and path.startswith('still/'))          # what is small first: a place is drawn once these and the pictures in sight are up
        pack(f"{a['out']}/{path[:-4]}-a.bin", files); x, y = os.path.getsize(f"{a['in']}/{path}"), os.path.getsize(f"{a['out']}/{path[:-4]}-a.bin"); before += x; after += y
        print(f'{path[:-4]:16s} {x / 1e6:6.2f} -> {y / 1e6:6.2f} MB   on the card {card / 1e6:6.1f} MB   blocks {blocks}   worst {worst[0]:.1f} dB {worst[1]}   {time.time() - t0:.0f} s', flush=True)
    done = [os.path.basename(p)[:-4] for p in paths if os.path.exists(f"{a['out']}/{p[:-4]}-a.bin")]
    if done: look['pressed'] = done; path = a['out'] + '/room/look.bin'; os.path.islink(path) and os.remove(path); pack(path, [(n, gzip.compress(json.dumps(look, separators=(',', ':')).encode(), 9, mtime=0) if n == 'look.json.gz' else b, None) for n, b in head])
    print(f'all {before / 1e6:.1f} -> {after / 1e6:.1f} MB')


if __name__ == '__main__': main()
